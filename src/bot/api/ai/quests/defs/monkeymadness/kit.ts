import { itemName } from '#/bot/data/itemName.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { ESCAPE_JEWELLERY } from '../../fight/escape.js';
import { QUEST_FOOD_ITEMS, carriedRations } from '../../food.js';
import { PRAYER_POTION_IDS } from '../../prayer.js';
import { MM_GREEGREES, MM_OBJ, inAway } from './areas.js';

// Why: the atoll has no bank, its archers and guards hit humans, and a death there drops the pack, so every trip off the mainland starts with a bare pack and this kit.

export const ATOLL_FOOD = 18;
/** Food below which a trip to the islands is not started. */
export const ATOLL_FOOD_MIN = 10;
/** Prayer potions a trip takes when the bank has them: Protect from Missiles in the ravine, Protect from Melee under the temple and in the trap dungeon. */
export const ATOLL_PRAYER = 4;
/** Food under which the trap dungeon's walk in turns back. */
export const DUNGEON_FOOD_FLOOR = 4;
// Why: the ravine wait, then about 4 of the jail guards' punches of a fifth of the hitpoints each on the way out of the cell.
export const RAVINE_FOOD = 9;

const PACK_SLOTS = 28;
const COINS = 995;
/** Coins over this are banked before a trip; nothing on the islands costs a coin. */
const COIN_LIMIT = 10_000;
const ANTIPOISONS: readonly number[] = [2446, 175, 177, 179, 2448, 181, 183, 185];
const RUNES: readonly number[] = Array.from({ length: 13 }, (_, i) => 554 + i);
const FOOD_IDS: readonly number[] = QUEST_FOOD_ITEMS.map(item => item.id);
const PRAYER_DOSES: readonly (readonly [number, number])[] = [[2434, 4], [139, 3], [141, 2], [143, 1]];

/** The quest's own items, never banked between its steps. */
export const MM_TOOLS: readonly number[] = [
    MM_OBJ.SEAL, MM_OBJ.ORDERS, MM_OBJ.DENTURES, MM_OBJ.ENCHANTED_BAR, MM_OBJ.MOULD, MM_OBJ.AMULET, MM_OBJ.AMULET_UNSTRUNG,
    MM_OBJ.TALISMAN, MM_OBJ.BACKPACK_MONKEY, MM_OBJ.SIGIL, MM_OBJ.MONKEY_BONES, MM_OBJ.GOLD_BAR, MM_OBJ.BALL_OF_WOOL, MM_OBJ.BANANA,
    ...MM_GREEGREES
];

/** Chapter 2's items, done with once the greegree and the amulet are made. */
export const MM_SPENT: readonly number[] = [
    MM_OBJ.SEAL, MM_OBJ.ORDERS, MM_OBJ.DENTURES, MM_OBJ.ENCHANTED_BAR, MM_OBJ.MOULD, MM_OBJ.AMULET_UNSTRUNG, MM_OBJ.TALISMAN,
    MM_OBJ.MONKEY_BONES, MM_OBJ.GOLD_BAR, MM_OBJ.BALL_OF_WOOL, MM_OBJ.BANANA
];

/** What an islands trip keeps in the pack at its bare deposit. */
export const ATOLL_KEEP: readonly number[] = [
    ...MM_TOOLS, ...FOOD_IDS, ...PRAYER_POTION_IDS, ...ANTIPOISONS, ...ESCAPE_JEWELLERY.map(jewel => jewel.id), ...RUNES
];
const ATOLL_KEEP_SET = new Set(ATOLL_KEEP);

export interface KitLine {
    id: number;
    qty: number;
    /** Drawn when the bank has it; a trip goes without it otherwise. */
    optional?: boolean;
}

export function held(snap: QuestSnapshot, id: number): number {
    return snap.invIds?.get(id) ?? 0;
}

export function banked(snap: QuestSnapshot, id: number): number {
    return snap.bankKnown ? snap.bankIds?.get(id) ?? 0 : 0;
}

export function worn(snap: QuestSnapshot, id: number): boolean {
    return snap.wornIds?.has(id) ?? false;
}

export function owned(snap: QuestSnapshot, id: number): boolean {
    return held(snap, id) > 0 || worn(snap, id);
}

export function prayerDoses(counts: ReadonlyMap<number, number> | undefined): number {
    return PRAYER_DOSES.reduce((sum, [id, doses]) => sum + (counts?.get(id) ?? 0) * doses, 0);
}

/** Points one dose restores at a Prayer level. */
export function dosePoints(level: number): number {
    return 7 + Math.floor(level / 4);
}

function freeSlots(snap: QuestSnapshot): number {
    return snap.freeSlots ?? PACK_SLOTS;
}

function line(id: number, qty: number): { name: string; qty: number; id: number } {
    return { name: itemName(id), qty, id };
}

/** What the pack holds that an islands trip does not take, or null when nothing. */
export function packDirt(snap: QuestSnapshot): string | null {
    const bad: number[] = [];
    for (const [id, count] of snap.invIds ?? []) {
        if (count <= 0 || ATOLL_KEEP_SET.has(id)) continue;
        if (id === COINS && count <= COIN_LIMIT) continue;
        bad.push(id);
    }
    return bad.length ? `${bad.length} item type(s) the islands do not need (ids ${bad.slice(0, 8).join(' ')})` : null;
}

// Why: a deposit that repeats without progress holds something the bank refuses, and asking again only loops.

/** The bare deposit before an islands trip, or null. */
export function atollDeposit(snap: QuestSnapshot, keepOut: readonly number[] = []): QuestStep | null {
    if (inAway(snap.tile) || snap.noProgress >= 2) return null;
    const dirt = packDirt(snap);
    const spent = keepOut.some(id => held(snap, id) > 0);
    if (!dirt && !spent) return null;
    const out = new Set(keepOut);
    return {
        kind: 'deposit', keep: [], keepIds: ATOLL_KEEP.filter(id => !out.has(id)),
        reason: dirt ? `nothing but the islands' kit goes to Ape Atoll: banking ${dirt}` : "chapter 2's spent items out of the pack"
    };
}

/** True when the pack and the body hold a way off the atoll: a charged ring, necklace or amulet, or a teleport spell's runes. */
export function exitHeld(snap: QuestSnapshot): boolean {
    if (ESCAPE_JEWELLERY.some(jewel => owned(snap, jewel.id))) return true;
    return (snap.magic ?? 1) >= 25 && held(snap, MM_OBJ.LAW_RUNE) >= 1 && held(snap, MM_OBJ.AIR_RUNE) >= 3 && held(snap, MM_OBJ.FIRE_RUNE) >= 1;
}

// Why: a monkey has no magic tab and the arena shuts a rub's menu, so a ring or necklace and Varrock Teleport's runes go together when the bank has both.

/** The way-out lines the bank can supply for what the pack lacks. */
function exitLines(snap: QuestSnapshot): KitLine[] {
    const lines: KitLine[] = [];
    if (!ESCAPE_JEWELLERY.some(jewel => owned(snap, jewel.id))) {
        const jewel = ESCAPE_JEWELLERY.find(j => banked(snap, j.id) > 0);
        if (jewel) lines.push({ id: jewel.id, qty: 1 });
    }
    if ((snap.magic ?? 1) >= 25) {
        for (const [id, qty] of [[MM_OBJ.LAW_RUNE, 2], [MM_OBJ.AIR_RUNE, 6], [MM_OBJ.FIRE_RUNE, 2]] as const) {
            if (held(snap, id) < qty && banked(snap, id) >= qty - held(snap, id)) lines.push({ id, qty: qty - held(snap, id) });
        }
    }
    return lines;
}

export interface KitPlan {
    /** Pack slots left free for what the islands hand over (the parts, the sigil, the talisman). */
    reserve?: number;
    /** Doses the trip must carry, beyond the optional potions. */
    doses?: number;
    why: string;
}

/**
 * The next bank step that readies the pack for the islands, or null once it is ready.
 * Why: the food is sized to the room the extra lines, the potions and the reserve leave, so a kit never asks for a slot the pack does not have.
 */
export function atollKitStep(snap: QuestSnapshot, extra: readonly KitLine[], plan: KitPlan): QuestStep | null {
    if (inAway(snap.tile)) {
        // Why: no bank is reached from the hangars or the islands, so only a kit under the floor sends the account home for one.
        const short = carriedRations(snap) < ATOLL_FOOD_MIN || !exitHeld(snap) || extra.some(l => !l.optional && held(snap, l.id) + (worn(snap, l.id) ? 1 : 0) < l.qty);
        return short ? { kind: 'scanBank' } : null;
    }
    const deposit = atollDeposit(snap);
    if (deposit) return deposit;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const draw: { name: string; qty: number; id: number }[] = [];
    let room = freeSlots(snap) - (plan.reserve ?? 0);
    const take = (id: number, qty: number): void => {
        const stack = RUNES.includes(id);
        const slots = stack ? (held(snap, id) > 0 ? 0 : 1) : qty;
        if (qty <= 0 || slots > room) return;
        draw.push(line(id, qty));
        room -= slots;
    };
    for (const l of extra) {
        const need = l.qty - held(snap, l.id) - (worn(snap, l.id) ? 1 : 0);
        if (need <= 0) continue;
        const have = banked(snap, l.id);
        if (have <= 0) {
            if (l.optional) continue;
            return { kind: 'wait', reason: `${itemName(l.id)} for the islands (${plan.why}) is in neither the pack nor the bank` };
        }
        take(l.id, Math.min(need, have));
    }
    for (const l of exitLines(snap)) take(l.id, l.qty);
    const potions = PRAYER_POTION_IDS.reduce((sum, id) => sum + held(snap, id), 0);
    const wantDoses = plan.doses ?? 0;
    let potionDraw = Math.max(ATOLL_PRAYER - potions, 0);
    if (prayerDoses(snap.invIds) < wantDoses) potionDraw = Math.max(potionDraw, Math.ceil((wantDoses - prayerDoses(snap.invIds)) / 4));
    const antidote = ANTIPOISONS.some(id => held(snap, id) > 0) ? 0 : 1;
    // Why: the food is fitted last, round the potions and the antipoison it leaves room for.
    const food = carriedRations(snap);
    const foodRoom = room - Math.min(potionDraw, PRAYER_POTION_IDS.reduce((s, id) => s + banked(snap, id), 0)) - (antidote && ANTIPOISONS.some(id => banked(snap, id) > 0) ? 1 : 0);
    const foodWant = Math.max(Math.min(ATOLL_FOOD, food + Math.max(foodRoom, 0)), ATOLL_FOOD_MIN) - food;
    if (foodWant > 0 && food < ATOLL_FOOD) {
        let left = foodWant;
        for (const item of QUEST_FOOD_ITEMS) {
            const qty = Math.min(left, banked(snap, item.id), room);
            if (qty <= 0) continue;
            draw.push({ name: item.name, qty, id: item.id });
            room -= qty;
            left -= qty;
            if (left <= 0) break;
        }
        if (food + (foodWant - left) < ATOLL_FOOD_MIN) {
            return draw.length
                ? { kind: 'withdraw', items: draw }
                : { kind: 'wait', reason: `${food} food for the islands, under the ${ATOLL_FOOD_MIN} a trip needs, and the bank has no more (${plan.why})` };
        }
    }
    for (const id of PRAYER_POTION_IDS) {
        if (potionDraw <= 0) break;
        const qty = Math.min(potionDraw, banked(snap, id), room);
        if (qty <= 0) continue;
        draw.push(line(id, qty));
        room -= qty;
        potionDraw -= qty;
    }
    if (antidote) {
        const id = ANTIPOISONS.find(a => banked(snap, a) > 0);
        if (id !== undefined && room > 0) draw.push(line(id, 1));
    }
    if (prayerDoses(snap.invIds) + draw.reduce((s, d) => s + prayerDoses(new Map([[d.id, d.qty]])), 0) < wantDoses) {
        return { kind: 'wait', reason: `${wantDoses} prayer potion doses for ${plan.why}, and the pack and the bank hold fewer` };
    }
    if (draw.length) return { kind: 'withdraw', items: draw };
    if (!exitHeld(snap)) {
        return { kind: 'wait', reason: `no way off Ape Atoll: a charged Ring of dueling, Games necklace or Amulet of glory, or Varrock Teleport's runes (${plan.why})` };
    }
    return roomStep(snap, plan.reserve ?? 0, `what the islands hand over (${plan.why})`);
}

/** Free `need` slots by banking surplus food down to the trip's floor, or null. */
export function roomStep(snap: QuestSnapshot, need: number, why: string): QuestStep | null {
    if (inAway(snap.tile) || snap.noProgress >= 2 || freeSlots(snap) >= need) return null;
    let lack = need - freeSlots(snap);
    const caps: { id: number; qty: number }[] = [];
    for (const item of [...QUEST_FOOD_ITEMS].reverse()) {
        const n = held(snap, item.id);
        if (n <= 0 || lack <= 0) continue;
        const spare = Math.max(0, carriedRations(snap) - ATOLL_FOOD_MIN);
        const shed = Math.min(n, lack, spare);
        if (shed <= 0) continue;
        caps.push({ id: item.id, qty: n - shed });
        lack -= shed;
    }
    if (!caps.length) return null;
    return { kind: 'deposit', keep: [], keepIds: ATOLL_KEEP, caps, reason: `room for ${why}: ${freeSlots(snap)} free, ${need} wanted` };
}
