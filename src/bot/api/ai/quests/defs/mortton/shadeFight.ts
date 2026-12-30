import { STAFF_RUNES } from '../../../../../data/spelldb.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { CAST_TICKS, fightStartHp, foodBites, judgeFight, meleePhase, simulateFight, type FightPhase } from '../../fight/model.js';
import { fighterVs, foeByNpc, foePeakHit, foePerAttack, wornBonuses } from '../../fight/melee.js';
import { QUEST_RATIONS } from '../../food.js';
import { inMortton, SM_ID, SM_NPC_ID, SM_STAGE, SM_TILE } from './areas.js';
import { bankedId, carriedFood, foodDraw, heldId } from './supplies.js';

/** Razmire wants 5 sets of remains in one pack before he takes any. */
export const REMAINS_WANTED = 5;

// Why: a Loar Shade is undead with no Magic level, so this lands nearly every time; `SPELL_DB` holds only what a staff autocasts, and this is not in it.
/** `crumble_undead`: level, maxhit and runes from magic_combat_spells.dbrow. */
export const CRUMBLE_UNDEAD = {
    name: 'Crumble Undead',
    level: 39,
    maxHit: 15,
    runes: [
        { name: 'Chaos rune', id: 562, count: 1 },
        { name: 'Air rune', id: 556, count: 2 },
        { name: 'Earth rune', id: 557, count: 2 }
    ]
} as const;

/** Casts drawn for the hunt: 5 shades take about 7 each, and splashes and a second shade want the rest. */
export const SHADE_CASTS = 50;
/** Food an account draws when the shades would beat it on the usual pack. */
export const SHADE_FOOD = 12;
const RUNES_GP = 10_000;
const AUBURY = { npc: 'Aubury', anchor: SM_TILE.AUBURY };
// Why: `judgeFight` keeps a bite for the walk out, which would send a strong account on its last lobster back over the swamp for food it does not need.
/** Share of the maximum hitpoints that makes a won fight safe on any pack. */
const EASY_LEAVES = 0.5;
/** A cast's expected damage is its maximum over this, as in `castPlan`. */
const CAST_DAMAGE_DIVISOR = 2.6;

/** The runes one cast spends with these items wielded. */
export function crumbleCost(wielded: Iterable<string>): { name: string; id: number; count: number }[] {
    const paid = new Set<string>();
    const names = new Set([...wielded].map(name => name.toLowerCase()));
    for (const [staff, runes] of Object.entries(STAFF_RUNES)) {
        if (names.has(staff.toLowerCase())) runes.forEach(rune => paid.add(rune));
    }
    return CRUMBLE_UNDEAD.runes.filter(rune => !paid.has(rune.name)).map(rune => ({ ...rune }));
}

/** Casts of Crumble Undead a rune stock pays for; 0 under its level. */
export function crumbleCasts(magic: number, count: (id: number) => number, wielded: Iterable<string>): number {
    if (magic < CRUMBLE_UNDEAD.level) return 0;
    return Math.min(...crumbleCost(wielded).map(rune => Math.floor(count(rune.id) / rune.count)));
}

export interface ShadeFighter {
    attack: number;
    strength: number;
    defence: number;
    magic: number;
    maxHp: number;
    wornIds: Iterable<number>;
    bites: readonly number[];
    casts: number;
}

// Why: the shades are aggressive and stand in groups, so one is seldom met alone; the second is priced as hitting for the whole fight.

/** Whether the account beats a Loar Shade with a second one on it, by its casts first and its weapon after them. */
export function shadeOdds(p: ShadeFighter): { ok: boolean; why: string } {
    const foe = foeByNpc(SM_NPC_ID.SHADE);
    if (!foe) return { ok: true, why: '' };
    const fighter = fighterVs(p, wornBonuses(p.wornIds), foe);
    const phases: FightPhase[] = [];
    if (p.casts > 0) {
        phases.push({ name: CRUMBLE_UNDEAD.name, perAction: CRUMBLE_UNDEAD.maxHit / CAST_DAMAGE_DIVISOR, actionTicks: CAST_TICKS, actions: p.casts });
    }
    const swing = meleePhase(fighter, foe);
    if (swing) phases.push(swing);
    const res = simulateFight({
        foe,
        fighter,
        hp: fightStartHp(p.maxHp, foePeakHit(foe)),
        maxHp: p.maxHp,
        phases,
        bites: p.bites,
        extra: foePerAttack(foe, fighter) / foe.attackTicks
    });
    if (res.won && res.minHp >= p.maxHp * EASY_LEAVES) return { ok: true, why: '' };
    return judgeFight(res, foe, p.bites.length);
}

type Levels = Pick<ShadeFighter, 'attack' | 'strength' | 'defence' | 'magic' | 'maxHp'>;

/** The levels a price needs, or null while the client has none to read. */
function readLevels(): Levels | null {
    const levels = {
        attack: Skills.level('attack'),
        strength: Skills.level('strength'),
        defence: Skills.level('defence'),
        magic: Skills.level('magic'),
        maxHp: Skills.level('hitpoints')
    };
    return levels.attack > 0 && levels.strength > 0 && levels.maxHp > 0 ? levels : null;
}

/** Casts the pack pays for now. */
export function liveCrumbleCasts(): number {
    return crumbleCasts(Skills.effective('magic'), id => Inventory.countById(id), Equipment.items().flatMap(item => item.name ? [item.name] : []));
}

/** True when the weapon alone would lose to the shades and the pack holds the runes to cast instead. */
export function castsAtShades(): boolean {
    const levels = readLevels();
    if (!levels || liveCrumbleCasts() === 0) return false;
    const held = new Map<string, number>();
    for (const item of Inventory.items()) {
        const name = item.name?.toLowerCase();
        if (name && !item.noted) held.set(name, (held.get(name) ?? 0) + item.count);
    }
    return !shadeOdds({ ...levels, wornIds: Equipment.items().map(item => item.id), bites: foodBites(held, QUEST_RATIONS), casts: 0 }).ok;
}

/** Whether the quest still has a shade to kill at this stage. */
export function shadesOwed(snap: QuestSnapshot, stage: number): boolean {
    const remains = heldId(snap, SM_ID.REMAINS);
    if (stage <= SM_STAGE.KILLED_5) return remains < REMAINS_WANTED;
    return stage >= SM_STAGE.CREATED_SACRED_OIL && stage < SM_STAGE.LOGS_ON_PYRE && remains === 0;
}

/** Slots the pack still has to find for the remains, and before the serums for the diary, the herbs and the glass. */
function slotsReserved(snap: QuestSnapshot, stage: number): number {
    if (stage > SM_STAGE.KILLED_5) return 1;
    return REMAINS_WANTED - Math.min(REMAINS_WANTED, heldId(snap, SM_ID.REMAINS)) + (stage < SM_STAGE.MADE_SERUM ? 5 : 0);
}

// Why: the town has no bank and its shades start the fight, so an account they beat is stopped on the approach, and one already there leaves before it waits.

/** What an account the shades would beat needs before it hunts: runes, then food, else a wait outside the town. Null when it wins. */
export function shadeKit(snap: QuestSnapshot, stage: number): QuestStep | null {
    const levels = shadesOwed(snap, stage) ? readLevels() : null;
    if (!levels) return null;
    const wielded = [...snap.worn];
    const casts = crumbleCasts(levels.magic, id => heldId(snap, id), wielded);
    const bites = foodBites(snap.inv, QUEST_RATIONS);
    const price = (heals: readonly number[]): { ok: boolean; why: string } => shadeOdds({ ...levels, wornIds: snap.wornIds ?? [], bites: heals, casts });
    const now = price(bites);
    if (now.ok) return null;
    if (!snap.bankKnown) return { kind: 'scanBank' };

    const room = Math.max(0, (snap.freeSlots ?? 0) - slotsReserved(snap, stage));
    const food = foodDraw(snap, Math.min(room, SHADE_FOOD - carriedFood(snap)));
    const fed = [...bites, ...foodBites(new Map(food.map(item => [item.name.toLowerCase(), item.qty])), QUEST_RATIONS)];
    if (levels.magic >= CRUMBLE_UNDEAD.level && casts < SHADE_CASTS && !price(fed).ok) {
        const short = crumbleCost(wielded)
            .map(rune => ({ name: rune.name, id: rune.id, qty: rune.count * SHADE_CASTS - heldId(snap, rune.id) }))
            .filter(rune => rune.qty > 0);
        const banked = short.map(rune => ({ ...rune, qty: Math.min(rune.qty, bankedId(snap, rune.id)) })).filter(rune => rune.qty > 0);
        if (banked.length > 0) return { kind: 'withdraw', items: banked };
        // Why: Aubury is beside the Varrock bank the approach draws at; from Morytania his shop is the whole swamp away, so only the first crossing buys.
        const next = short[0];
        if (next && stage === SM_STAGE.NOT_STARTED && !inMortton(snap.tile) && heldId(snap, SM_ID.COINS) + snap.bankCoins >= RUNES_GP) {
            return { kind: 'buy', item: next.name, qty: next.qty, shop: AUBURY, estGp: RUNES_GP };
        }
    }
    if (food.length > 0) return { kind: 'withdraw', items: food };
    if (inMortton(snap.tile)) {
        return customStep("leave Mort'ton before waiting", log => {
            log(`not hunting the Loar Shades: ${now.why}`);
            return Traversal.walkResilient(SM_TILE.CANIFIS_BANK, { radius: 4, attempts: 3, timeoutMs: 240_000, log });
        });
    }
    // Why: the engine counts a wait by its reason, so nothing in it may change from one look to the next.
    return waitStep(`the Loar Shades would win: more food, better armour, or Magic ${CRUMBLE_UNDEAD.level} with runes for ${CRUMBLE_UNDEAD.name}`);
}
