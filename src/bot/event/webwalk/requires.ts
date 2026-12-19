import type { QuestProgress, TransportRequires, WorldState } from './types.js';

const QUEST_RANK: Record<QuestProgress, number> = {
    not_started: 0,
    unknown: 0,
    started: 1,
    complete: 2
};

type RequiresFailure =
    | { ok: true }
    | { ok: false; reason: string };

/** The toll or fare an edge takes from the pack, or undefined when it has none or its quest waives it. */
export function paidFare(requires: TransportRequires | undefined, state: WorldState | undefined): { name: string; amount: number } | undefined {
    if (!requires?.currency) return undefined;
    if (state && requires.questWaivesItems !== undefined && state.questStatus(requires.questWaivesItems) === 'complete') return undefined;
    return requires.currency;
}

/** Whether a planned edge is usable under the world state; an unknown quest status fails closed. */
export function meetsRequires(requires: TransportRequires | undefined, state: WorldState): RequiresFailure {
    if (!requires) {
        return { ok: true };
    }

    if (requires.members === true && !state.members) {
        return { ok: false, reason: 'members-only' };
    }

    if (requires.freeSlots !== undefined && state.freeSlots < requires.freeSlots) {
        return { ok: false, reason: `need ${requires.freeSlots} free inventory slots (have ${state.freeSlots})` };
    }

    if (requires.minQuestPoints !== undefined && (state.questPoints ?? 0) < requires.minQuestPoints) {
        return { ok: false, reason: `need ${requires.minQuestPoints} quest points (have ${state.questPoints ?? 0})` };
    }
    if (requires.skills) {
        for (const sk of requires.skills) {
            const have = state.skills[sk.name.toLowerCase()] ?? state.skills[sk.name] ?? 0;
            if (have < sk.level) {
                return { ok: false, reason: `need ${sk.name} ${sk.level} (have ${have})` };
            }
        }
    }

    // Why: completing Prince Ali Rescue removes the Al Kharid toll, so a full quest status waives
    // both the currency and item gates instead of failing them (unknown/incomplete still require coins).
    const questWaivesItems =
        requires.questWaivesItems !== undefined
        && state.questStatus(requires.questWaivesItems) === 'complete';

    if (requires.currency) {
        const have = state.itemCount(requires.currency.name);
        if (!questWaivesItems && have < requires.currency.amount) {
            return {
                ok: false,
                reason: `need ${requires.currency.amount}× ${requires.currency.name} (have ${have})`
            };
        }
    }

    if (requires.items) {
        for (const it of requires.items) {
            const have = state.itemCount(it.name);
            if (!questWaivesItems && have < it.count) {
                return { ok: false, reason: `need ${it.count}× ${it.name} (have ${have})` };
            }
        }
    }

    if (requires.worn) {
        for (const it of requires.worn) {
            const have = state.wornCount(it.name);
            if (have < it.count) {
                return { ok: false, reason: `need to wear ${it.name} (have ${have})` };
            }
        }
    }

    if (requires.forbidEntranaRestricted === true && state.entranaRestrictedGear) {
        return { ok: false, reason: 'remove weapons/armour before Entrana' };
    }

    // Web slash (web.rs2): Knife use-on or bladed weapon; fails open when canSlashWeb is unset (offline probes).
    if (requires.slashTool === true && state.canSlashWeb === false) {
        return { ok: false, reason: 'need Knife or a bladed weapon to slash webs' };
    }

    if (requires.quests) {
        for (const q of requires.quests) {
            const status = state.questStatus(q.quest);
            if (status === 'unknown' && q.maxStatus !== undefined) {
                return { ok: false, reason: `need known quest status for ${q.quest}` };
            }
            if (q.maxStatus !== undefined && QUEST_RANK[status] > QUEST_RANK[q.maxStatus]) {
                return { ok: false, reason: `need quest ${q.quest} at most ${q.maxStatus} (have ${status})` };
            }
            if (q.minStatus !== undefined && QUEST_RANK[status] < QUEST_RANK[q.minStatus]) {
                return {
                    ok: false,
                    reason: `need quest ${q.quest} ${q.minStatus} (have ${status})`
                };
            }
        }
    }

    // Why: an essence exit is a session dest, so a state carrying a known return that does not match fails closed, while an unset `essenceExitReturn` fails open for the offline pack.
    // Why: PathFinder re-checks this against the path-local return after entry hops.
    if (requires.essenceExitReturn !== undefined) {
        const live = state.essenceExitReturn;
        if (live !== undefined && live !== requires.essenceExitReturn) {
            return {
                ok: false,
                reason: `essence exit returns to ${live}, not ${requires.essenceExitReturn}`
            };
        }
    }

    // essenceEntrySetsReturn is a PathFinder path-state effect and gates nothing here.

    return { ok: true };
}

/** True when `requires` has at least one gate. */
export function hasGatingRequires(requires: TransportRequires | undefined): boolean {
    if (!requires) {
        return false;
    }
    return (
        requires.members === true
        || requires.minQuestPoints !== undefined
        || requires.freeSlots !== undefined
        || (requires.skills !== undefined && requires.skills.length > 0)
        || (requires.items !== undefined && requires.items.length > 0)
        || (requires.worn !== undefined && requires.worn.length > 0)
        || requires.currency !== undefined
        || requires.questWaivesItems !== undefined
        || (requires.quests !== undefined && requires.quests.length > 0)
        || requires.forbidEntranaRestricted === true
        || requires.slashTool === true
        || requires.essenceExitReturn !== undefined
    );
}

// Why: matches search policy: no gates means allowed, gated without state fails closed, same as PathFinder skipping gated edges without a WorldState.

/** Convenience predicate for PathFinder filters. */
export function isEdgeAllowed(requires: TransportRequires | undefined, state: WorldState | undefined): boolean {
    if (!hasGatingRequires(requires)) {
        return true;
    }
    if (!state) {
        return false;
    }
    return meetsRequires(requires, state).ok;
}
