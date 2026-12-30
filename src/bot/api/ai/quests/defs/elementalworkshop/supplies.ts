import { QUEST_RATIONS } from '../../food.js';
import { questPickaxe } from '../../pickaxe.js';
import { planItemFromBank } from '../../engine/provisioning.js';
import { prepareItem, waitStep } from '../../engine/questSteps.js';
import { UNBANKABLE_IDS } from '../../engine/room.js';
import {
    bankedName as bankCountByName,
    cachedBankId as banked,
    heldId as held,
    heldName,
    inventoryAndBankCount as owned
} from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { Skills } from '../../../../skills/Skills.js';
import { itemName } from '../../../../../data/itemName.js';
import { EW_ITEM, COAL_ROCKS, PICKAXES, PICKAXE_SPAWN, SEERS_BANK, type EwItem } from './areas.js';
import { MELEE_WEAPONS, bestBanked, bestHeld, packWeapon, wieldedWeapon } from '../../weapons.js';

export { banked, held, heldName, owned };

export const COAL_NEED = 4;
const THREAD_NEED = 1;
/** Food withdrawn before entering so Sustain can work inside the workshop. */
export const FOOD_WITHDRAW = 8;

/** Official quest skill gates (journal / wiki). Combat isn't a server gate; the workshop has aggressive elementals. */
export const EW_OFFICIAL_SKILLS = {
    mining: 20,
    smithing: 20,
    crafting: 20
} as const;

// Why: lowest non-required combat profile that has completed a full headed harness on a realistic bank seed at the official skill minimums.
// Why: headed runs so far: max combat on an inventory seed passed (mid-quest loop); Att/Str 40, Def 25, HP 40 on a bank seed died to the Water elemental; Att/Str 50, Def 40, HP 50 on a bank seed passed (about 270s, 2026-08-01).
// Why: the polish goal is to push this down and branch tactics by power level, so update it when a headed run moves the floor.
export const EW_PROVEN_COMBAT_FLOOR = {
    attack: 50,
    strength: 50,
    defence: 40,
    hitpoints: 50
} as const;

/** Profiles known to fail a full clear (do not treat as "close enough"). */
export const EW_FAILED_COMBAT = {
    attack: 40,
    strength: 40,
    defence: 25,
    hitpoints: 40
} as const;

/** Next headed probe (between failed 40 and proven 50). Not a guarantee. */
export const EW_PROBE_COMBAT = {
    attack: 45,
    strength: 45,
    defence: 30,
    hitpoints: 45
} as const;

/** @deprecated Prefer EW_PROVEN_COMBAT_FLOOR. */
export const EW_TESTED_COMBAT = EW_PROVEN_COMBAT_FLOOR;
/** @deprecated Prefer EW_PROVEN_COMBAT_FLOOR for "safe"; EW_PROBE_COMBAT for search. */
export const EW_RECOMMENDED_COMBAT = EW_PROVEN_COMBAT_FLOOR;

/** One-shot advisory when the account is below the proven combat floor (or only max is proven). Soft; doesn't block the queue. See docs/QUESTS.md polish goal. */
export function warnElementalWorkshopReadiness(): string | null {
    const have = {
        attack: Skills.level('attack'),
        strength: Skills.level('strength'),
        defence: Skills.level('defence'),
        hitpoints: Skills.level('hitpoints'),
        mining: Skills.level('mining'),
        smithing: Skills.level('smithing'),
        crafting: Skills.level('crafting')
    };

    const missingOfficial: string[] = [];
    for (const [skill, need] of Object.entries(EW_OFFICIAL_SKILLS)) {
        const n = have[skill as keyof typeof have] ?? 1;
        if (n < need) {
            missingOfficial.push(`${skill} ${n}/${need}`);
        }
    }
    if (missingOfficial.length > 0) {
        return `official skill reqs not met (${missingOfficial.join(', ')}) — bot will wait or fail gates`;
    }

    const floor = EW_PROVEN_COMBAT_FLOOR;
    const atOrBelowFailed =
        have.attack <= EW_FAILED_COMBAT.attack
        && have.strength <= EW_FAILED_COMBAT.strength
        && have.defence <= EW_FAILED_COMBAT.defence
        && have.hitpoints <= EW_FAILED_COMBAT.hitpoints;
    if (atOrBelowFailed) {
        return (
            `combat ≤ failed harness floor (Att/Str ${EW_FAILED_COMBAT.attack}, `
            + `Def ${EW_FAILED_COMBAT.defence}, HP ${EW_FAILED_COMBAT.hitpoints}) — `
            + 'died on Water elemental in headed test. Expect death risk; no low-power tactics yet.'
        );
    }

    const short: string[] = [];
    for (const skill of ['attack', 'strength', 'defence', 'hitpoints'] as const) {
        if (have[skill] < floor[skill]) {
            short.push(`${skill} ${have[skill]}/${floor[skill]}`);
        }
    }
    if (short.length === 0) {
        return null;
    }
    return (
        `combat below proven floor (${short.join(', ')}; headed PASS at `
        + `${floor.attack}/${floor.strength}/${floor.defence}/${floor.hitpoints}). `
        + `Next probe ${EW_PROBE_COMBAT.attack}/${EW_PROBE_COMBAT.strength}/`
        + `${EW_PROBE_COMBAT.defence}/${EW_PROBE_COMBAT.hitpoints}. Untested — may fail or need low-power tactics later.`
    );
}

export function hasPickaxe(snap: QuestSnapshot): boolean {
    return !!bestHeldPickaxe(snap);
}

/** A knife or a blade. The quest's own food list holds Swordfish, which is neither. */
export function isSlashName(name: string): boolean {
    const n = name.toLowerCase();
    return n === 'knife'
        || n.includes('scimitar')
        || (n.includes('sword') && !n.includes('swordfish'))
        || n.includes('dagger')
        || n.includes('battleaxe');
}

/** Melee weapons for the Earth elemental; a knife doesn't count (ensureMeleeWeapon ignores it). */
export function isCombatWeaponName(name: string): boolean {
    const n = name.toLowerCase();
    return (n !== 'knife' && isSlashName(n)) || n.includes('mace') || n.includes('warhammer');
}

// Why: the book spine accepts a knife or any slash weapon, as the server checks slashattack_anim.
// Why: `useOn` needs a pack item, so worn blades come off first (see slashBookForKey) or a knife is withdrawn.

/** True when the pack holds something that can slash the book open. */
export function hasHeldSlashTool(snap: QuestSnapshot): boolean {
    if (held(snap, EW_ITEM.KNIFE.id) > 0) {
        return true;
    }
    if (packWeapon(snap) !== null) {
        return true;
    }
    for (const name of snap.inv.keys()) {
        if (isSlashName(name)) {
            return true;
        }
    }
    return false;
}

/** Pack or worn slash tool, i.e. do we own something that can cut the book once unequipped. Worn-only doesn't skip the bank withdraw. */
export function hasSlashTool(snap: QuestSnapshot): boolean {
    if (hasHeldSlashTool(snap)) {
        return true;
    }
    if (wieldedWeapon(snap) !== null) {
        return true;
    }
    for (const name of snap.worn) {
        if (isSlashName(name)) {
            return true;
        }
    }
    return false;
}

export function hasWeapon(snap: QuestSnapshot): boolean {
    if (bestHeld(snap) !== null) {
        return true;
    }
    return [...snap.inv.keys(), ...snap.worn].some(isCombatWeaponName);
}

export function bestHeldPickaxe(snap: QuestSnapshot): EwItem | null {
    return questPickaxe(snap, { carriedOnly: true });
}

export function bestBankPickaxe(snap: QuestSnapshot): EwItem | null {
    const pick = questPickaxe(snap);
    return pick?.carried ? null : pick;
}

export function bestBankWeapon(snap: QuestSnapshot): EwItem | null {
    return bestBanked(snap);
}

export function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: SEERS_BANK };
}

export function withdraw(items: { name: string; qty: number; id?: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: SEERS_BANK };
}

export function fromBank(snap: QuestSnapshot, item: EwItem, qty = 1): QuestStep | null {
    const plan = planItemFromBank(snap, item, qty);
    if (plan === 'scanBank') return scanBank();
    return plan ? withdraw([plan]) : null;
}

function keepNamesForEntry(): string[] {
    return [
        'battered book', 'battered key', 'knife', 'hammer', 'needle', 'thread', 'leather',
        'coal', 'bronze pickaxe', 'iron pickaxe', 'steel pickaxe', 'mithril pickaxe',
        'adamant pickaxe', 'rune pickaxe', 'elemental ore', 'elemental metal', 'elemental shield',
        'a stone bowl', 'coins', ...QUEST_RATIONS.map(name => name.toLowerCase()),
        ...MELEE_WEAPONS.map(w => w.name.toLowerCase()),
        ...Array.from(UNBANKABLE_IDS, id => itemName(id).toLowerCase())
    ];
}

function gatherCoal(snap: QuestSnapshot): QuestStep | null {
    const short = COAL_NEED - held(snap, EW_ITEM.COAL.id);
    const inBank = banked(snap, EW_ITEM.COAL.id);
    if (short <= inBank) return null;

    const mining = snap.mining ?? 1;
    const best = questPickaxe(snap, { mining });

    if ((snap.freeSlots ?? 28) < short + (best?.carried ? 0 : 1)) {
        const keep = [EW_ITEM.BATTERED_BOOK, EW_ITEM.BATTERED_KEY, EW_ITEM.ELEMENTAL_ORE,
            EW_ITEM.ELEMENTAL_METAL, EW_ITEM.ELEMENTAL_SHIELD, EW_ITEM.COAL, ...(best?.carried ? [best] : [])];
        const keepIds = [...UNBANKABLE_IDS, ...keep.map(item => item.id)];
        return { kind: 'deposit', keep: keep.map(item => item.name), keepIds, bank: SEERS_BANK, exactKeep: true };
    }
    if (inBank > 0) return withdraw([{ ...EW_ITEM.COAL, qty: Math.min(short, inBank) }]);
    if (mining < 30) return waitStep(`need Mining 30 to mine Coal, or ${short} Coal in the bank`);
    if (!best?.carried) {
        return best
            ? withdraw([{ name: best.name, id: best.id, qty: 1 }])
            : { kind: 'grabGround', item: 'Bronze pickaxe', anchor: PICKAXE_SPAWN, waitIfMissing: true };
    }
    return { kind: 'mineRock', rock: 'Coal', item: EW_ITEM.COAL.name, qty: short, anchor: COAL_ROCKS };
}

/** Tools and materials needed before committing to the spiral stairs. Bank first: scan, deposit junk, withdraw the missing kit (food and weapon included). */
export function surfaceLoadout(snap: QuestSnapshot, needBellowsFix: boolean, needSmelt: boolean): QuestStep | null {
    if (!snap.bankKnown) {
        return scanBank();
    }
    if (needSmelt) {
        const coal = gatherCoal(snap);
        if (coal) return coal;
    }

    // Drop junk before packing so a full pack of misc loot cannot block withdraws.
    // Entry kit can need ~12 free slots (tools + coal + food).
    const keep = keepNamesForEntry();
    // Why: coal is kept by name, so a pack of it left by another script kept every slot; the furnace takes 4.
    const spareCoal = held(snap, EW_ITEM.COAL.id) > COAL_NEED;
    const hasJunk = spareCoal || [...snap.inv.keys()].some(n => !keep.includes(n.toLowerCase()));
    const free = snap.freeSlots ?? 28;
    const bankJunk: QuestStep = {
        kind: 'deposit',
        keep,
        keepIds: workshopKeepIds(snap),
        ...(spareCoal ? { caps: [{ id: EW_ITEM.COAL.id, qty: COAL_NEED }] } : {}),
        bank: SEERS_BANK,
        exactKeep: true
    };
    if (hasJunk && free < 12) {
        return bankJunk;
    }

    const needed: { name: string; qty: number; id?: number }[] = [];

    const pushMissing = (item: EwItem, qty: number): void => {
        const short = qty - held(snap, item.id);
        if (short <= 0) {
            return;
        }
        const inBank = banked(snap, item.id);
        if (inBank > 0) {
            needed.push({ name: item.name, id: item.id, qty: Math.min(short, inBank) });
        }
    };

    // Quest keys/book if re-entering mid-run.
    pushMissing(EW_ITEM.BATTERED_BOOK, 1);
    pushMissing(EW_ITEM.BATTERED_KEY, 1);

    // Prefer a knife for the book; any slash weapon in the pack also works.
    if (!hasHeldSlashTool(snap)) {
        const knife = banked(snap, EW_ITEM.KNIFE.id);
        if (knife > 0) {
            needed.push({ name: EW_ITEM.KNIFE.name, id: EW_ITEM.KNIFE.id, qty: 1 });
        } else {
            const w = bestBankWeapon(snap);
            if (w) {
                needed.push({ name: w.name, id: w.id, qty: 1 });
            }
        }
    }

    if (needSmelt) {
        const pick = bestBankPickaxe(snap);
        if (pick) {
            needed.push({ name: pick.name, id: pick.id, qty: 1 });
        }
    }

    if (held(snap, EW_ITEM.HAMMER.id) === 0) {
        pushMissing(EW_ITEM.HAMMER, 1);
    }

    if (needSmelt && held(snap, EW_ITEM.COAL.id) < COAL_NEED) {
        const short = COAL_NEED - held(snap, EW_ITEM.COAL.id);
        const inBank = banked(snap, EW_ITEM.COAL.id);
        if (inBank > 0) {
            needed.push({ name: EW_ITEM.COAL.name, id: EW_ITEM.COAL.id, qty: Math.min(short, inBank) });
        }
    }

    if (needBellowsFix) {
        if (held(snap, EW_ITEM.THREAD.id) < THREAD_NEED) {
            pushMissing(EW_ITEM.THREAD, THREAD_NEED);
        }
        // Leather/needle: bank preferred; crates inside workshop are the fallback in decide().
        pushMissing(EW_ITEM.LEATHER, 1);
        pushMissing(EW_ITEM.NEEDLE, 1);
    }

    // Combat food for the Earth elemental + traversal sustain.
    const foodHeld = QUEST_RATIONS.reduce((total, name) => total + heldName(snap, name), 0);
    if (foodHeld < 3) {
        const name = QUEST_RATIONS.find(food => bankCountByName(snap, food) > 0);
        if (name) needed.push({ name, qty: Math.min(FOOD_WITHDRAW - foodHeld, bankCountByName(snap, name)) });
    }

    // Weapon for the elemental if we only have a knife for the book.
    if (needSmelt && !hasWeapon(snap)) {
        const w = bestBankWeapon(snap);
        if (w && !needed.some(n => n.id === w.id)) {
            needed.push({ name: w.name, id: w.id, qty: 1 });
        }
    }

    if (needed.length > 0) {
        // If the batch cannot fit, deposit junk first even when freeSlots looked "ok".
        if (hasJunk && free < needed.length) {
            return bankJunk;
        }
        return withdraw(needed);
    }

    if (needSmelt && !hasPickaxe(snap) && !bestBankPickaxe(snap)) {
        return { kind: 'grabGround', item: 'Bronze pickaxe', anchor: PICKAXE_SPAWN, waitIfMissing: true };
    }
    if (held(snap, EW_ITEM.HAMMER.id) === 0 && banked(snap, EW_ITEM.HAMMER.id) === 0) {
        return prepareItem(EW_ITEM.HAMMER.name);
    }
    if (needBellowsFix && held(snap, EW_ITEM.THREAD.id) < THREAD_NEED && banked(snap, EW_ITEM.THREAD.id) === 0) {
        return prepareItem(EW_ITEM.THREAD.name, THREAD_NEED);
    }
    if (needSmelt && !hasWeapon(snap) && !bestBankWeapon(snap)) {
        return waitStep('need a melee weapon in the bank for the Earth elemental');
    }
    if (!hasHeldSlashTool(snap) && !hasSlashTool(snap)
        && banked(snap, EW_ITEM.KNIFE.id) === 0 && !bestBankWeapon(snap)) {
        // sourceKnife falls back to the ground knife spawn, so no wait here.
        return null;
    }

    return null;
}

function workshopKeepIds(snap: QuestSnapshot): number[] {
    const ids = [
        ...UNBANKABLE_IDS,
        EW_ITEM.BATTERED_BOOK.id,
        EW_ITEM.BATTERED_KEY.id,
        EW_ITEM.STONE_BOWL.id,
        EW_ITEM.STONE_BOWL_FULL.id,
        EW_ITEM.ELEMENTAL_ORE.id,
        EW_ITEM.ELEMENTAL_METAL.id,
        EW_ITEM.ELEMENTAL_SHIELD.id,
        EW_ITEM.KNIFE.id,
        EW_ITEM.NEEDLE.id,
        EW_ITEM.THREAD.id,
        EW_ITEM.LEATHER.id,
        EW_ITEM.COAL.id,
        EW_ITEM.HAMMER.id,
        EW_ITEM.COINS.id,
        ...PICKAXES.map(p => p.id),
        ...MELEE_WEAPONS.map(w => w.id)
    ];
    void snap;
    return ids;
}
