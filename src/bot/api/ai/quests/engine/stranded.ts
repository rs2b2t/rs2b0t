// docs/reference/quest-stranded.md
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import { STAFF_RUNES } from '../../../../data/spelldb.js';
import { JEWELLERY_TELEPORTS, SPELL_TELEPORTS, teleportAllowedFromOrigin, type TeleportDestination } from '../../../../event/webwalk/teleportCatalog.js';
import type { NavPoint } from '../../../../event/webwalk/types.js';
import type { QuestModule, QuestPocket } from './types.js';

/** How long a tile no bank walk, way out or teleport left is not walked from again. */
export const STRAND_HOLD_MS = 10 * 60_000;
/** How long a way out that failed from a tile is not tried again from that tile. */
export const LEAVE_HOLD_MS = 3 * 60_000;
/** Pockets one walk-out leaves in turn, as one pocket's exit can land in another. */
export const MAX_POCKET_CHAIN = 4;
/** A teleport that lands this near where it was cast from, on the same level, has not left. */
const LEFT_DISTANCE = 30;
/** Teleports one walk-out sends, each by the next way the pack pays for. */
export const TELEPORT_SENDS = 3;

export function tileKey(tile: NavPoint): string {
    return `${tile.x},${tile.z},${tile.level}`;
}

/** Whether the account at `now` has left `from`: another level, or more than {@link LEFT_DISTANCE} tiles away. */
export function leftTile(from: NavPoint, now: NavPoint): boolean {
    return now.level !== from.level || Math.max(Math.abs(now.x - from.x), Math.abs(now.z - from.z)) > LEFT_DISTANCE;
}

export type BankRoute = 'routable' | 'stranded' | 'unknown';

// Why: `unreachable` is the planner's only answer that searched everything it could reach, while a timeout or a spent budget says nothing.
// Why: so a tile is stranded only when every bank asked answers it, and one other answer keeps the old failure path.

/** The verdict on the planner's answers to the nearest banks, in the order asked. */
export function bankRouteVerdict(answers: readonly ({ ok: true } | { ok: false; reason: string })[]): BankRoute {
    if (answers.length === 0) return 'unknown';
    if (answers.some(answer => answer.ok)) return 'routable';
    return answers.every(answer => !answer.ok && answer.reason === 'unreachable') ? 'stranded' : 'unknown';
}

/** Tiles found stranded and ways out that failed, each held for a while from the tile it failed on. */
export class StrandLedger {
    private strand: { key: string; at: number; why: string } | null = null;
    private readonly leaves = new Map<string, { key: string; at: number }>();

    note(tile: NavPoint, why: string, now: number): void {
        this.strand = { key: tileKey(tile), at: now, why };
    }

    /** Why the account is stranded where it stands, or null once it stands elsewhere or the hold has run out. */
    held(tile: NavPoint, now: number): string | null {
        const strand = this.strand;
        return strand && strand.key === tileKey(tile) && now - strand.at < STRAND_HOLD_MS ? strand.why : null;
    }

    noteLeaveFailed(name: string, tile: NavPoint, now: number): void {
        this.leaves.set(name, { key: tileKey(tile), at: now });
    }

    leaveHeld(name: string, tile: NavPoint, now: number): boolean {
        const failed = this.leaves.get(name);
        return failed !== undefined && failed.key === tileKey(tile) && now - failed.at < LEAVE_HOLD_MS;
    }

    clearLeave(name: string): void {
        this.leaves.delete(name);
    }
}

/** The first declared pocket the tile lies in. */
export function pocketAt(modules: readonly QuestModule[], tile: WorldTile): QuestPocket | null {
    for (const module of modules) {
        const pocket = module.pockets?.find(p => p.contains(tile));
        if (pocket) return pocket;
    }
    return null;
}

/** The quests whose own legs go on from this tile: a declared pocket or `resumeAt` covers it. */
export function pocketQuests(modules: readonly QuestModule[], tile: WorldTile): Set<string> {
    return new Set(modules
        .filter(module => module.resumeAt?.(tile) === true || module.pockets?.some(p => p.contains(tile)) === true)
        .map(module => module.record.id));
}

export interface EscapePack {
    /** Pack counts keyed by lower-case item name. */
    items: ReadonlyMap<string, number>;
    magic: number;
    /** Worn item names; an elemental staff among them supplies its runes. */
    worn?: readonly string[];
    questDone: (quest: string) => boolean;
    from: WorldTile;
}

function staffRunes(worn: readonly string[]): Set<string> {
    const wornNames = new Set(worn.map(name => name.toLowerCase()));
    return new Set(Object.entries(STAFF_RUNES)
        .filter(([staff]) => wornNames.has(staff.toLowerCase()))
        .flatMap(([, runes]) => runes.map(rune => rune.toLowerCase())));
}

function paysSpell(dest: TeleportDestination, pack: EscapePack): boolean {
    const needs = dest.requires;
    const supplied = staffRunes(pack.worn ?? []);
    return (needs?.skills ?? []).every(skill => skill.name !== 'magic' || pack.magic >= skill.level)
        && (needs?.quests ?? []).every(q => pack.questDone(q.quest))
        && (needs?.items ?? []).every(item => supplied.has(item.name.toLowerCase()) || (pack.items.get(item.name.toLowerCase()) ?? 0) >= item.count);
}

// Why: a glory's 4 destinations share one item, so each held piece is one way out and the next send tries another item, not the same rub.
// Why: landings that do not leave are dropped first, so a glory beside Edgeville still offers Karamja.

function heldJewellery(pack: EscapePack, lands: (dest: TeleportDestination) => boolean): TeleportDestination[] {
    const seen = new Set<string>();
    return JEWELLERY_TELEPORTS.filter(dest => {
        const match = dest.itemNameMatch?.[0]?.toLowerCase();
        if (!match || seen.has(match) || !lands(dest)) return false;
        const held = [...pack.items].some(([name, count]) => count > 0 && name.includes(match));
        if (held) seen.add(match);
        return held;
    });
}

/** The teleports the pack pays for from where it stands, spells first, that land away from it and outside `inside`. */
export function payableTeleports(pack: EscapePack, inside: (tile: WorldTile) => boolean = () => false): TeleportDestination[] {
    const lands = (dest: TeleportDestination): boolean =>
        teleportAllowedFromOrigin(dest, pack.from).ok && leftTile(pack.from, dest.to) && !inside(dest.to);
    return [...SPELL_TELEPORTS.filter(dest => paysSpell(dest, pack) && lands(dest)), ...heldJewellery(pack, lands)];
}
