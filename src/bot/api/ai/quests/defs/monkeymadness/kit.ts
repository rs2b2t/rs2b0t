import { itemName } from '#/bot/data/itemName.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { ESCAPE_JEWELLERY } from '../../fight/escape.js';
import { QUEST_FOOD_ITEMS, carriedRations } from '../../food.js';
import { PRAYER_POTION_IDS } from '../../prayer.js';
import { MM_GREEGREES, MM_OBJ, inAway } from './areas.js';
import { bestFood, healing } from './noPrayer.js';

// Why: the atoll has no bank, its archers and guards hit humans, and a death there drops the pack, so every trip off the mainland starts with a bare pack and this kit.

export const ATOLL_FOOD = 18;
/** Food below which a trip to the islands is not started. */
export const ATOLL_FOOD_MIN = 10;
/** Prayer potions a trip takes when the bank has them: Protect from Missiles in the ravine and Protect from Melee under the temple. The trap dungeon's walk renews its own and hardly drinks. */
export const ATOLL_PRAYER = 2;
/** Food under which the trap dungeon's walk in turns back. */
export const DUNGEON_FOOD_FLOOR = 4;
// Why: the ravine wait, then about 4 of the jail guards' punches of a fifth of the hitpoints each on the way out of the cell.
export const RAVINE_FOOD = 9;

const PACK_SLOTS = 28;
const COINS = 995;
/** Coins over this are banked before a trip; nothing on the islands costs a coin. */
const COIN_LIMIT = 10_000;
const ANTIPOISONS: readonly number[] = [2446, 175, 177, 179, 2448, 181, 183, 185];
export const RUNES: readonly number[] = Array.from({ length: 13 }, (_, i) => 554 + i);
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

/** The runes of one Varrock Teleport, the spell every account fit for the quest can cast. */
export const EXIT_CAST: ReadonlyMap<number, number> = new Map([[MM_OBJ.LAW_RUNE, 1], [MM_OBJ.AIR_RUNE, 3], [MM_OBJ.FIRE_RUNE, 1]]);

export interface KitLine {
    id: number;
    qty: number;
    /** Drawn when the bank has it; a trip goes without it otherwise. */
    optional?: boolean;
    /** Any number of it takes one slot; runes always do. */
    stack?: boolean;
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
export function packDirt(snap: QuestSnapshot, keepToo: readonly number[] = []): string | null {
    const bad: number[] = [];
    for (const [id, count] of snap.invIds ?? []) {
        if (count <= 0 || ATOLL_KEEP_SET.has(id) || keepToo.includes(id)) continue;
        if (id === COINS && count <= COIN_LIMIT) continue;
        bad.push(id);
    }
    return bad.length ? `${bad.length} item type(s) the islands do not need (ids ${bad.slice(0, 8).join(' ')})` : null;
}

// Why: a deposit that repeats without progress holds something the bank refuses, and asking again only loops.

/** The bare deposit before an islands trip, or null; `keepToo` stays in the pack beside the islands' kit. */
export function atollDeposit(snap: QuestSnapshot, keepOut: readonly number[] = [], keepToo: readonly number[] = []): QuestStep | null {
    if (inAway(snap.tile) || snap.noProgress >= 2) return null;
    const dirt = packDirt(snap, keepToo);
    const spent = keepOut.some(id => held(snap, id) > 0);
    if (!dirt && !spent) return null;
    const out = new Set(keepOut);
    return {
        kind: 'deposit', keep: [], keepIds: [...ATOLL_KEEP.filter(id => !out.has(id)), ...keepToo],
        reason: dirt ? `nothing but the islands' kit goes to Ape Atoll: banking ${dirt}` : "chapter 2's spent items out of the pack"
    };
}

/** True when the pack and the body hold a way off the atoll: a charged ring, necklace or amulet, or a teleport spell's runes. */
export function exitHeld(snap: QuestSnapshot): boolean {
    if (ESCAPE_JEWELLERY.some(jewel => owned(snap, jewel.id))) return true;
    return (snap.magic ?? 1) >= 25 && [...EXIT_CAST].every(([id, qty]) => held(snap, id) >= qty);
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
        for (const [id, qty] of EXIT_CAST) {
            const lack = 2 * qty - held(snap, id);
            if (lack > 0 && banked(snap, id) >= lack) lines.push({ id, qty: lack });
        }
    }
    return lines;
}

export interface KitPlan {
    /** Pack slots left free for what the islands hand over (the parts, the sigil, the talisman). */
    reserve?: number;
    /** Doses the trip must carry, beyond the optional potions. */
    doses?: number;
    /** Healing in hitpoints the trip must carry, for an account that pays for every blow with food: then all the room is food, and only a spell is the way home. */
    heal?: number;
    why: string;
}

/** Slots a draw takes: a stack one, none when the pack holds some of it. */
function slotsOf(snap: QuestSnapshot, { id, qty, stack = RUNES.includes(id) }: KitLine): number {
    if (!stack) return qty;
    return held(snap, id) > 0 ? 0 : 1;
}

/** The account once these are out of the bank. */
function afterDraw(snap: QuestSnapshot, lines: readonly KitLine[]): QuestSnapshot {
    const invIds = new Map(snap.invIds);
    const bankIds = new Map(snap.bankIds);
    for (const { id, qty } of lines) {
        invIds.set(id, (invIds.get(id) ?? 0) + qty);
        bankIds.set(id, (bankIds.get(id) ?? 0) - qty);
    }
    return { ...snap, invIds, bankIds };
}

/** The bank's potions that bring the pack to `doses`, the fullest first. */
function doseLines(snap: QuestSnapshot, doses: number): KitLine[] {
    const lines: KitLine[] = [];
    let lack = doses - prayerDoses(snap.invIds);
    for (const [id, each] of PRAYER_DOSES) {
        const qty = Math.min(Math.ceil(lack / each), banked(snap, id));
        if (qty <= 0) continue;
        lines.push({ id, qty });
        lack -= qty * each;
    }
    return lines;
}

/** What a trip takes only when there is room, one slot a line: potions up to `ATOLL_PRAYER`, then an antipoison. */
function spareLines(snap: QuestSnapshot): KitLine[] {
    const potions = PRAYER_POTION_IDS.flatMap(id => Array.from({ length: Math.min(banked(snap, id), ATOLL_PRAYER) }, () => ({ id, qty: 1 })));
    const lines = potions.slice(0, Math.max(ATOLL_PRAYER - PRAYER_POTION_IDS.reduce((sum, id) => sum + held(snap, id), 0), 0));
    const antidote = ANTIPOISONS.some(id => held(snap, id) > 0) ? undefined : ANTIPOISONS.find(id => banked(snap, id) > 0);
    return antidote === undefined ? lines : [...lines, { id: antidote, qty: 1 }];
}

/** The bank's food for `bites` more slots, the best first. */
export function foodLines(snap: QuestSnapshot, bites: number): KitLine[] {
    const lines: KitLine[] = [];
    for (const { id } of QUEST_FOOD_ITEMS) {
        const qty = Math.min(bites, banked(snap, id));
        if (qty <= 0) continue;
        lines.push({ id, qty });
        bites -= qty;
    }
    return lines;
}

/** Deposit caps that bank `surplus` of the food held, the worst first. */
function foodCaps(snap: QuestSnapshot, surplus: number): { id: number; qty: number }[] {
    const caps: { id: number; qty: number }[] = [];
    for (const { id } of [...QUEST_FOOD_ITEMS].reverse()) {
        const shed = Math.min(held(snap, id), surplus);
        if (shed <= 0) continue;
        caps.push({ id, qty: held(snap, id) - shed });
        surplus -= shed;
    }
    return caps;
}

/** One withdrawal of these lines, an item named twice drawn once. */
function drawStep(lines: readonly KitLine[]): QuestStep {
    const total = new Map<number, number>();
    for (const { id, qty } of lines) total.set(id, (total.get(id) ?? 0) + qty);
    return { kind: 'withdraw', items: [...total].map(([id, qty]) => line(id, qty)) };
}

export function castPaid(snap: QuestSnapshot): boolean {
    return [...EXIT_CAST].every(([id, qty]) => held(snap, id) >= qty);
}

/** The healing in the pack. */
export function packHealing(snap: QuestSnapshot): number {
    return healing(id => held(snap, id), snap.hitpoints ?? 99);
}

/** The share of a trip's healing one that has left the mainland goes on with. */
const HEAL_UNDERWAY = 0.75;

/** `atollKitStep` for a trip whose food is counted by what it heals. */
function healKitStep(snap: QuestSnapshot, extra: readonly KitLine[], plan: KitPlan, heal: number): QuestStep | null {
    const lacks = (l: KitLine): number => l.qty - held(snap, l.id) - (worn(snap, l.id) ? 1 : 0);
    if (inAway(snap.tile)) {
        const short = packHealing(snap) < heal * HEAL_UNDERWAY || !castPaid(snap) || extra.some(l => !l.optional && lacks(l) > 0);
        return short ? { kind: 'scanBank' } : null;
    }
    // Why: a blow shuts a rub's menu, so the way home is Varrock Teleport and jewellery would only take a slot of food.
    const keep = [...MM_TOOLS, ...FOOD_IDS, ...EXIT_CAST.keys(), ...extra.map(l => l.id)];
    if (snap.noProgress < 2 && [...snap.invIds ?? []].some(([id, qty]) => qty > 0 && !keep.includes(id))) {
        return { kind: 'deposit', keep: [], keepIds: keep, reason: `only food, runes and the quest's items for ${plan.why}` };
    }
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const needs = extra.filter(l => lacks(l) > 0).map(l => ({ ...l, qty: lacks(l) }));
    // Why: a kit whose lines count the teleport's runes with the casts' asks for them itself.
    for (const [id, qty] of EXIT_CAST) if (held(snap, id) < qty && !needs.some(l => l.id === id)) needs.push({ id, qty: qty - held(snap, id) });
    const missing = needs.find(l => !l.optional && banked(snap, l.id) < l.qty);
    if (missing) return { kind: 'wait', reason: `${missing.qty} ${itemName(missing.id)} for ${plan.why}: neither the pack nor the bank holds ${missing.qty > 1 ? 'them' : 'it'}` };
    const draw = needs.filter(l => banked(snap, l.id) >= l.qty);
    const food = carriedRations(snap);
    const others = Math.max(PACK_SLOTS - freeSlots(snap) - food, 0);
    const room = PACK_SLOTS - others - (plan.reserve ?? 0) - draw.reduce((sum, l) => sum + slotsOf(snap, l), 0);
    const pick = bestFood(id => held(snap, id) + banked(snap, id), Math.max(room, 0), snap.hitpoints ?? 99);
    const healed = healing(id => pick.get(id) ?? 0, snap.hitpoints ?? 99);
    if (healed < heal) {
        return { kind: 'wait', reason: `food that heals ${heal} hitpoints for ${plan.why}, which an account without protection prayers needs: the best ${Math.max(room, 0)} pieces of the pack and the bank heal ${healed}` };
    }
    const caps = FOOD_IDS.filter(id => held(snap, id) > (pick.get(id) ?? 0)).map(id => ({ id, qty: pick.get(id) ?? 0 }));
    if (caps.length && snap.noProgress < 2) return { kind: 'deposit', keep: [], keepIds: keep, caps, reason: `the best food only, and room for ${plan.why}` };
    for (const [id, qty] of pick) if (qty > held(snap, id)) draw.push({ id, qty: qty - held(snap, id) });
    return draw.length && !caps.length ? drawStep(draw) : null;
}

/** The next bank step that readies the pack for the islands, or null once it is ready. */
export function atollKitStep(snap: QuestSnapshot, extra: readonly KitLine[], plan: KitPlan): QuestStep | null {
    if (plan.heal !== undefined) return healKitStep(snap, extra, plan, plan.heal);
    if (inAway(snap.tile)) {
        // Why: no bank is reached from the hangars or the islands, so only a kit under the floor sends the account home for one.
        const short = carriedRations(snap) < ATOLL_FOOD_MIN || !exitHeld(snap) || extra.some(l => !l.optional && held(snap, l.id) + (worn(snap, l.id) ? 1 : 0) < l.qty);
        return short ? { kind: 'scanBank' } : null;
    }
    const own = extra.map(l => l.id);
    const deposit = atollDeposit(snap, [], own);
    if (deposit) return deposit;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const short = extra.map(l => ({ ...l, qty: l.qty - held(snap, l.id) - (worn(snap, l.id) ? 1 : 0) })).filter(l => l.qty > 0);
    const missing = short.find(l => !l.optional && banked(snap, l.id) < l.qty);
    if (missing) return { kind: 'wait', reason: `${itemName(missing.id)} for the islands (${plan.why}) is in neither the pack nor the bank` };
    // Why: the slots of everything the trip needs are counted before the food's, so no line is dropped in silence and the food is banked down once.
    const needs: KitLine[] = [...short.filter(l => !l.optional), ...doseLines(snap, plan.doses ?? 0)];
    const likes: KitLine[] = [];
    for (const l of exitLines(afterDraw(snap, needs))) (exitHeld(afterDraw(snap, needs)) ? likes : needs).push(l);
    likes.push(...short.filter(l => l.optional && banked(snap, l.id) >= l.qty));
    const ready = afterDraw(snap, needs);
    if (prayerDoses(ready.invIds) < (plan.doses ?? 0)) {
        return { kind: 'wait', reason: `${plan.doses} prayer potion doses for ${plan.why}, and the pack and the bank hold fewer` };
    }
    if (!exitHeld(ready)) {
        return { kind: 'wait', reason: `no way off Ape Atoll: a charged Ring of dueling, Games necklace or Amulet of glory, or Varrock Teleport's runes (${plan.why})` };
    }
    likes.push(...spareLines(ready));

    const food = carriedRations(snap);
    // Why: a deposit that repeats without progress holds food the bank refuses, so the kit is then fitted round it.
    const foodKept = snap.noProgress >= 2 ? Math.max(food, ATOLL_FOOD_MIN) : ATOLL_FOOD_MIN;
    const others = Math.max(PACK_SLOTS - freeSlots(snap) - food, 0);
    let room = Math.max(PACK_SLOTS - others - (plan.reserve ?? 0) - foodKept, 0);
    let taken = 0;
    const draw: KitLine[] = [];
    for (const l of [...needs, ...likes]) {
        const slots = slotsOf(afterDraw(snap, draw), l);
        if (slots <= room) {
            draw.push(l);
            room -= slots;
            taken += slots;
        } else if (needs.includes(l)) {
            return { kind: 'wait', reason: `no slot for ${l.qty} ${itemName(l.id)} (${plan.why}): the pack's other items take ${others} and ${foodKept} food stays` };
        }
    }
    const foodFits = foodKept + room;
    if (food > foodFits) {
        return {
            kind: 'deposit', keep: [], keepIds: [...ATOLL_KEEP, ...own], caps: foodCaps(snap, food - foodFits),
            reason: `room for ${plan.why}: ${food - foodFits} of ${food} food to the bank`
        };
    }
    const bites = foodLines(snap, Math.min(Math.min(ATOLL_FOOD, foodFits) - food, freeSlots(snap) - taken));
    if (food + bites.reduce((sum, l) => sum + l.qty, 0) < ATOLL_FOOD_MIN) {
        return { kind: 'wait', reason: `${food} food for the islands, under the ${ATOLL_FOOD_MIN} a trip needs, and the bank or the pack's room has no more (${plan.why})` };
    }
    const lines = [...draw, ...bites];
    return lines.length ? drawStep(lines) : null;
}
