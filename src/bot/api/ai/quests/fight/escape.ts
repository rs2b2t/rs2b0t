// docs/reference/quest-death-guard.md
import { STAFF_RUNES } from '../../../../data/spelldb.js';
import { JEWELLERY_TELEPORTS, SPELL_TELEPORTS, teleportAllowedFromOrigin, type TeleportDestination } from '../../../../event/webwalk/teleportCatalog.js';
import type { NavPoint } from '../../../../event/webwalk/types.js';

/** When a fight step that is left goes by teleport: `unsafe` only when the walk out could kill, `always` when the walk is the danger. */
export type EscapePlan = 'unsafe' | 'always';

interface EscapeJewel {
    id: number;
    name: string;
}

function charged(name: string, mostId: number, idStep: number, most: number): EscapeJewel[] {
    return Array.from({ length: most }, (_, i) => ({ id: mostId + i * idStep, name: `${name}(${most - i})` }));
}

/** Why: the ring lands in the open at the Duel Arena and the glory in Edgeville, so they rank first; within a kind the most charges come first. */
export const ESCAPE_JEWELLERY: readonly EscapeJewel[] = [
    ...charged('Ring of dueling', 2552, 2, 8),
    ...charged('Amulet of glory', 1712, -2, 4),
    ...charged('Games necklace', 3853, 2, 8)
];

/** The best escape jewellery among counts keyed by object id, or null when there is none. */
export function bestEscapeJewellery(counts: ReadonlyMap<number, number>): EscapeJewel | null {
    return ESCAPE_JEWELLERY.find(jewel => (counts.get(jewel.id) ?? 0) > 0) ?? null;
}

/** At or under this share of max hitpoints, with few bites left, the walk out is not safe. */
export const ESCAPE_DANGER_PERCENT = 30;
/** Bites at or under which the danger line sends the account out by teleport. */
const ESCAPE_FEW_BITES = 2;
/** The most teleports one escape sends, each by the next way out in turn. */
export const ESCAPE_SENDS = 4;

interface WalkOutReading {
    hp: number;
    maxHp: number;
    /** Bites left in the pack. */
    food: number;
    /** The foe's hardest hit; 0 when unknown. */
    peakHit: number;
}

/** Why the walk out of a left fight could kill, or null when walking is safe; a walk stays in reach for several more hits. */
export function walkOutRisk(r: WalkOutReading, plan: EscapePlan): string | null {
    if (plan === 'always') return 'the step leaves by teleport: its walk out is the danger';
    if (r.maxHp <= 0 || r.hp <= 0) return null;
    if (r.peakHit > 0 && r.hp <= r.peakHit) return `${r.hp}/${r.maxHp} hitpoints and its next hit, up to ${r.peakHit}, can kill`;
    if (r.food <= 0 && r.peakHit > 0 && r.hp <= 2 * r.peakHit) {
        return `${r.hp}/${r.maxHp} hitpoints with no food against hits of up to ${r.peakHit}: two can kill`;
    }
    if (r.hp * 100 <= r.maxHp * ESCAPE_DANGER_PERCENT && r.food <= ESCAPE_FEW_BITES) {
        return `${r.hp}/${r.maxHp} hitpoints, under ${ESCAPE_DANGER_PERCENT}%, with ${r.food} bite(s) left`;
    }
    return null;
}

export interface EscapePack {
    /** Pack counts keyed by lower-case item name. */
    items: ReadonlyMap<string, number>;
    magic: number;
    questDone: (quest: string) => boolean;
    /** Where the account stands; null skips the Wilderness check. */
    from: NavPoint | null;
    /** Names of the worn items; an elemental staff among them pays its runes. */
    worn?: readonly string[];
}

/** The lower-case rune names the worn staves supply without limit. */
function staffRunes(worn: readonly string[]): Set<string> {
    const wornNames = new Set(worn.map(name => name.toLowerCase()));
    return new Set(Object.entries(STAFF_RUNES).filter(([staff]) => wornNames.has(staff.toLowerCase())).flatMap(([, runes]) => runes.map(rune => rune.toLowerCase())));
}

function paysSpell(dest: TeleportDestination, pack: EscapePack, staffed: ReadonlySet<string>): boolean {
    const needs = dest.requires;
    return (needs?.skills ?? []).every(skill => skill.name !== 'magic' || pack.magic >= skill.level)
        && (needs?.quests ?? []).every(q => pack.questDone(q.quest))
        && (needs?.items ?? []).every(item => staffed.has(item.name.toLowerCase()) || (pack.items.get(item.name.toLowerCase()) ?? 0) >= item.count);
}

/** Why: the glory's four destinations share one item, so each held jewel is one way out and a resend tries another, not the same rub. */
function heldJewellery(pack: EscapePack): TeleportDestination[] {
    const seen = new Set<string>();
    return JEWELLERY_TELEPORTS.filter(dest => {
        const match = dest.itemNameMatch?.[0]?.toLowerCase();
        if (!match || seen.has(match)) return false;
        const held = [...pack.items].some(([name, count]) => count > 0 && name.includes(match));
        if (held) seen.add(match);
        return held;
    });
}

/** The ways out the pack pays for from where the account stands, in the order an escape sends them: spells first, then jewellery. */
export function escapeTeleports(pack: EscapePack): TeleportDestination[] {
    const from = pack.from;
    const staffed = staffRunes(pack.worn ?? []);
    const ways = [...SPELL_TELEPORTS.filter(dest => paysSpell(dest, pack, staffed)), ...heldJewellery(pack)];
    return from ? ways.filter(dest => teleportAllowedFromOrigin(dest, from).ok) : ways;
}
