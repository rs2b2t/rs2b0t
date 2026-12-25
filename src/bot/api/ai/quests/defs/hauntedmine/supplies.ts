import { ITEM_BONUS_DB } from '../../../../../data/itembonusdb.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { fighterVs, wornBonuses, type Fighter } from '../../fight/melee.js';
import { customStep } from '../../engine/questSteps.js';
import { restorePrayer } from '../horror/bossKit.js';
import { PRAYER_DOSES, countDoses, doseDraw } from '../horror/prayer.js';
import { RUNE_SHOP } from '../horror/areas.js';
import { ZAFF } from '../witchshouse/areas.js';
import { EXITS, HM_ID, HM_LEVEL, HM_STAGE, RUNE_NAMES, type HmExit } from './areas.js';
import { HM_FOODS, HM_FOOD_IDS, bitesOf } from './body.js';
import { HM_FIGHT, TREUS, exitCost, exitFor, fightStock, kitSpell, priceTreus } from './rules.js';

// Why: the boss's kit is priced before the walk in, and a pack the gate would send back out wastes the hour down.

/** The food the kit asks: about what the model eats against him, with the walk out's bites over. */
export const FOOD_ASK = 16;
/** Under this many bites outside, food is drawn before the walk in. */
const FOOD_LOW = 6;
/** One four-dose potion for an account that prays Protect from Missiles, renewed through the fight. */
const PRAYER_DOSES_ASK = 4;
/** Casts of the exit spell the kit carries: the fight tries the teleport twice. */
const EXIT_KIT_CASTS = HM_FIGHT.EXIT_CASTS;
const STAFF_OF_AIR = 1381;

const scanBank: QuestStep = { kind: 'scanBank' };

const withdraw = (items: { name: string; qty: number; id: number; stackable?: boolean }[]): QuestStep => ({ kind: 'withdraw', items });

function runeName(id: number): string {
    return RUNE_NAMES.get(id) ?? `rune ${id}`;
}

/** The worn names, lowercase: staves that pay runes are matched without case. */
export function wieldedNames(snap: QuestSnapshot): string[] {
    return [...snap.worn];
}

export function magicBonusWorn(snap: QuestSnapshot): number {
    return [...snap.wornIds ?? []].reduce((n, id) => n + (ITEM_BONUS_DB[id]?.magicAttack ?? 0), 0);
}

function isStaff(id: number): boolean {
    const row = ITEM_BONUS_DB[id];
    return !!row && row.magicAttack > 0 && row.name.toLowerCase().includes('staff');
}

/** A staff with a magic bonus, worn or held. */
function staffReady(snap: QuestSnapshot): boolean {
    return [...snap.wornIds ?? []].some(isStaff) || [...snap.invIds ?? []].some(([id, n]) => n > 0 && isStaff(id));
}

/** A staff with a magic bonus when the worn gear's is not above 0: the bank's, else a Staff of air from Zaff. */
function staffStep(snap: QuestSnapshot): QuestStep | null {
    if (magicBonusWorn(snap) > 0 || staffReady(snap)) return null;
    if (!snap.bankKnown) return scanBank;
    const banked = [...snap.bankIds ?? []].find(([id, n]) => n > 0 && isStaff(id));
    if (banked) return withdraw([{ name: ITEM_BONUS_DB[banked[0]]!.name, qty: 1, id: banked[0] }]);
    return { kind: 'buy', item: 'Staff of air', qty: 1, shop: ZAFF, estGp: 2000 };
}

/** The exit the kit carries: the one the pack and bank pay already, else the lowest the Magic level casts. */
export function kitExit(snap: QuestSnapshot): HmExit | null {
    const magic = snap.magic ?? 0;
    const both = new Map<number, number>();
    for (const id of RUNE_NAMES.keys()) both.set(id, heldId(snap, id) + bankedId(snap, id));
    return exitFor(both, wieldedNames(snap), magic) ?? EXITS.find(e => e.level <= magic) ?? null;
}

/** One rune line topped up to `want`: the bank's, then Aubury's (law only from the bank). */
function runeStep(snap: QuestSnapshot, id: number, want: number): QuestStep | null {
    const held = heldId(snap, id);
    if (held >= want) return null;
    if (!snap.bankKnown) return scanBank;
    const banked = bankedId(snap, id);
    if (banked > 0) return withdraw([{ name: runeName(id), qty: Math.min(want - held, banked), id, stackable: true }]);
    if (id === HM_ID.LAW_RUNE) return { kind: 'wait', reason: `no law runes for ${EXITS[0]!.name}: the fight is entered only with a teleport out` };
    return { kind: 'buy', item: runeName(id), qty: want - held, shop: RUNE_SHOP, estGp: 10 * (want - held) + 500 };
}

/** The exit's runes for two casts, then the best spell's for the kit's casts. */
function runesStep(snap: QuestSnapshot): QuestStep | null {
    const exit = kitExit(snap);
    if (!exit) return { kind: 'wait', reason: `Magic ${snap.magic ?? 0}: ${EXITS[0]!.name} (Magic ${EXITS[0]!.level}) is the fight's way out` };
    const want = new Map<number, number>();
    for (const r of exitCost(exit, wieldedNames(snap))) want.set(r.id, (want.get(r.id) ?? 0) + r.count * EXIT_KIT_CASTS);
    for (const [id, qty] of want) {
        const step = runeStep(snap, id, qty);
        if (step) return step;
    }
    const spell = kitSpell(snap.magic ?? 0, wieldedNames(snap), HM_FIGHT.KIT_CASTS);
    for (const r of spell?.runes ?? []) {
        // Half is the top-up mark, so a part-spent stack is not a trip.
        const total = r.qty + (want.get(r.id) ?? 0);
        if (heldId(snap, r.id) < (want.get(r.id) ?? 0) + Math.ceil(r.qty / 2)) {
            const step = runeStep(snap, r.id, total);
            if (step) return step;
        }
    }
    return null;
}

/** Food for him: the bank's best first, up to the ask; with too little anywhere, the host prepares some. */
function foodStep(snap: QuestSnapshot): QuestStep | null {
    const held = bitesOf(snap.invIds).length;
    if (held >= FOOD_ASK) return null;
    if (!snap.bankKnown) return held < FOOD_LOW ? scanBank : null;
    let need = FOOD_ASK - held;
    const lines: { name: string; qty: number; id: number }[] = [];
    for (const food of HM_FOODS) {
        const banked = bankedId(snap, food.id);
        if (need <= 0 || banked <= 0) continue;
        const qty = Math.min(banked, Math.ceil(need / food.bites));
        lines.push({ name: food.name, qty, id: food.id });
        need -= qty * food.bites;
    }
    if (lines.length > 0) return withdraw(lines);
    if (held >= FOOD_LOW) return null;
    return { kind: 'wait', reason: "restock food for Treus Dayth's fight", prepareFood: { item: 'Lobster', count: FOOD_ASK } };
}

/** Prayer potions for an account that prays Protect from Missiles, from the bank only. */
function prayerStep(snap: QuestSnapshot): QuestStep | null {
    if ((snap.prayerLevel ?? 0) < HM_LEVEL.PROTECT) return null;
    const short = PRAYER_DOSES_ASK - countDoses(snap.invIds);
    if (short <= 0 || !snap.bankKnown) return null;
    const draw = doseDraw(short, snap.bankIds ?? new Map<number, number>());
    return draw.lines.length > 0 ? withdraw(draw.lines) : null;
}

/** The account's levels and worn bonuses against him; only Magic and Defence count for a caster. */
function fighterOf(snap: QuestSnapshot): Fighter {
    const levels = { attack: snap.attack ?? 1, strength: 1, defence: snap.defence ?? 1, magic: snap.magic ?? 0 };
    return fighterVs(levels, wornBonuses(snap.wornIds ?? []), TREUS);
}

/** The pack priced against Treus Dayth as it would stand with the kit drawn and the account rested; `points` is the bar it prays from, a full one when absent. */
export function bossPrice(snap: QuestSnapshot, points?: number): { ok: boolean; why: string } {
    const pack = new Map<number, number>(snap.invIds ?? []);
    const add = (id: number, qty: number): void => {
        const short = qty - (pack.get(id) ?? 0);
        if (short > 0) pack.set(id, (pack.get(id) ?? 0) + Math.min(short, bankedId(snap, id)));
    };
    let bites = bitesOf(pack).length;
    for (const food of HM_FOODS) {
        if (bites >= FOOD_ASK) break;
        const before = pack.get(food.id) ?? 0;
        add(food.id, before + Math.ceil((FOOD_ASK - bites) / food.bites));
        bites += ((pack.get(food.id) ?? 0) - before) * food.bites;
    }
    const exit = kitExit(snap);
    const wielded = wieldedNames(snap);
    for (const r of exit ? exitCost(exit, wielded) : []) add(r.id, r.count * EXIT_KIT_CASTS);
    for (const r of kitSpell(snap.magic ?? 0, wielded, HM_FIGHT.KIT_CASTS)?.runes ?? []) add(r.id, r.qty);
    const level = snap.prayerLevel ?? 0;
    let doses = countDoses(pack);
    if (level >= HM_LEVEL.PROTECT && doses < PRAYER_DOSES_ASK && snap.bankIds) {
        doses += PRAYER_DOSES_ASK - doses - doseDraw(PRAYER_DOSES_ASK - doses, snap.bankIds).missing;
    }
    if (!exitFor(pack, wielded, snap.magic ?? 0)) return { ok: false, why: 'no teleport out of his room is payable' };
    const maxHp = snap.hitpoints ?? 0;
    const price = priceTreus({
        fighter: fighterOf(snap),
        hp: maxHp,
        maxHp,
        bites: bitesOf(pack),
        stock: fightStock(pack, exitFor(pack, wielded, snap.magic ?? 0), wielded),
        wielded,
        prayer: level >= HM_LEVEL.PROTECT ? { points: points ?? level, level, doses } : null
    });
    return { ok: price.ok, why: price.why };
}

/** Before the walk in, the fight's kit: staff, runes, food, potions. Null when the pack is ready. */
export function fightKit(snap: QuestSnapshot): QuestStep | null {
    return staffStep(snap) ?? runesStep(snap) ?? foodStep(snap) ?? prayerStep(snap);
}

// Why: the gate prices him on a full bar and the fight prays from whatever is left in it, so a win that hangs on the bar has it filled above ground, where the altars are.

/** The nearest altar when the bar as it stands loses to him and a full one wins. */
export function prayerBar(snap: QuestSnapshot): QuestStep | null {
    if (snap.prayer === undefined || snap.prayer >= (snap.prayerLevel ?? 0)) return null;
    if (bossPrice(snap, snap.prayer).ok || !bossPrice(snap).ok) return null;
    return customStep('fill the prayer bar for Treus Dayth at an altar', restorePrayer);
}

/** The chisel and ball of wool from the bank, and the Crystal-mine key back from it at stages 9 and 10. */
export function toolKit(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (!snap.bankKnown) return null;
    const lines: { name: string; qty: number; id: number }[] = [];
    const done = heldId(snap, HM_ID.SHARD) > 0 || heldId(snap, HM_ID.SALVE) > 0;
    if (!done && heldId(snap, HM_ID.CHISEL) === 0 && bankedId(snap, HM_ID.CHISEL) > 0) lines.push({ name: 'Chisel', qty: 1, id: HM_ID.CHISEL });
    if (heldId(snap, HM_ID.SALVE) === 0 && heldId(snap, HM_ID.BALL_OF_WOOL) === 0 && bankedId(snap, HM_ID.BALL_OF_WOOL) > 0) {
        lines.push({ name: 'Ball of wool', qty: 1, id: HM_ID.BALL_OF_WOOL });
    }
    if (stage >= HM_STAGE.BOSS_DEFEATED && !done && heldId(snap, HM_ID.MINE_KEY) === 0 && bankedId(snap, HM_ID.MINE_KEY) > 0) {
        lines.push({ name: 'Crystal-mine key', qty: 1, id: HM_ID.MINE_KEY });
    }
    return lines.length > 0 ? withdraw(lines) : null;
}

/** Everything a bank visit keeps in the pack. */
export const HM_KEEP_IDS: readonly number[] = [
    HM_ID.ZEALOT_KEY, HM_ID.MINE_KEY, HM_ID.FUNGUS, HM_ID.SHARD, HM_ID.SALVE, HM_ID.CHISEL, HM_ID.BALL_OF_WOOL, ...RUNE_NAMES.keys(),
    ...HM_FOOD_IDS, ...PRAYER_DOSES.map(p => p.id), STAFF_OF_AIR
];

/** A deposit for one free slot: what the kit does not name is banked, and then the food down to two under the ask. */
export function roomStep(reason: string): QuestStep {
    return {
        kind: 'deposit', keep: [], keepIds: [...HM_KEEP_IDS], room: 1, reason,
        roomKeep: { foods: HM_FOOD_IDS, foodFloor: FOOD_ASK - 2 }
    };
}
