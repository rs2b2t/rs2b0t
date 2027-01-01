// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { foodHealAmount } from '../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { FOOD_FLOAT, QUEST_RATIONS, QuestFood } from '../food.js';
import { kitStep, meleeKit, weaponStep } from '../kit.js';
import { strikeCasts, strikeLevel, strikesFor, strikesLeft } from '../strike.js';
import type { CastFoe } from './casts.js';
import type { Cover } from './covers.js';
import { spoilsSpells } from './melee.js';
import { leastFood, packWins, rowRations, wearing, type PlannedFight } from './plan.js';

export type FightStyle = 'melee' | 'cast';

/** A fight the account may take hand to hand or with Strikes. */
export interface OpenFight {
    melee: PlannedFight;
    cast: readonly CastFoe[];
    /** Where it is shot from out of its reach; without one the Strikes are thrown within it, on food. */
    cover?: Cover;
    /** The most bites it is taken by hand on before Strikes are packed for it, where the way there eats from the same pack. */
    most?: number;
}

/** The fight taken with Strikes within the foe's reach. */
export const upClose = ({ melee: { foe, flick, lasts, healTicks } }: Pick<OpenFight, 'melee'>): PlannedFight => ({ foe, flick, lasts, healTicks, strikes: true });

/** Tiles from a stand within which a fight broken off is still under way. */
const STILL_THERE = 15;
const PACK = 28;
/** Bites up to which a fight by hand saves the trip for runes, where casting takes food as well. */
const HALF_PACK = PACK / 2;
/** Magic levels tried for the one from which Strikes win: where a better one is learnt, then every tenth. */
const MAGIC_STEPS = [5, 9, 13, 20, 30, 40, 50, 60, 70, 80, 90, 99];

// Why: an altar fills the bar on the way to the fight, so a low one does not send the account for runes.
/** The fewest bites that win a fight on a full prayer bar; null when `most` do not. */
const least = (snap: QuestSnapshot, plan: PlannedFight, most: number): number | null =>
    leastFood({ ...snap, prayer: snap.prayerLevel }, [plan], foodHealAmount(QuestFood.name ?? 'Trout'), most);

// Why: a random event ends the step with some of the runes spent, and the trip to the bank to make them up costs more than the casts the pack still holds.
/** Whether the account is by one of a cover's stands with a Strike left to cast. */
export const stillShooting = (snap: QuestSnapshot, { stands }: Pick<Cover, 'stands'>): boolean =>
    stands.some(stand => snap.tile && stand.distanceTo(snap.tile) <= STILL_THERE) && strikesLeft(snap);

// Why: an account that wins by hand on the food every quest carries is done sooner that way, so only one that would need more goes for runes.
/** How the account takes the fight; by hand while a level is unread or neither way wins. */
export function fightStyle(snap: QuestSnapshot, fight: OpenFight): FightStyle {
    if (least(snap, fight.melee, fight.most ?? (fight.cover ? FOOD_FLOAT : HALF_PACK)) !== null) return 'melee';
    if (fight.cover) return strikeCasts(snap, fight.cast) !== null ? 'cast' : 'melee';
    const casting = least(snap, upClose(fight), PACK);
    return casting !== null && least(snap, fight.melee, casting) === null ? 'cast' : 'melee';
}

// Why: a fight within the foe's reach has its food planned on the strongest Strike, so its runes are packed whatever a worn staff would save.
/** The step that packs the runes for a row of fights cast the way the first of them is; null when the pack has them. */
const runesFor = (snap: QuestSnapshot, row: readonly OpenFight[], keep: readonly string[] = []): QuestStep | null =>
    strikesFor(snap, row.flatMap(({ cast }) => cast), keep, row[0]!.cover ? [...snap.worn] : []);

/** The style the pack wins the fight in as it stands, by hand before casting; null when it has to be packed for. */
export function packedStyle(snap: QuestSnapshot, fight: OpenFight): FightStyle | null {
    if (packWins(snap, [fight.melee], QUEST_RATIONS)) return 'melee';
    return runesFor(snap, [fight]) === null && (fight.cover || packWins(snap, [upClose(fight)], QUEST_RATIONS)) ? 'cast' : null;
}

/** The style a packed account fights in: the one its pack wins in, else the one it would be packed for. */
export const styleNow = (snap: QuestSnapshot, fight: OpenFight): FightStyle => packedStyle(snap, fight) ?? fightStyle(snap, fight);

/** The lowest Magic level whose Strikes win the fight; null when none does. */
function strikesWinFrom(snap: QuestSnapshot, fight: OpenFight): number | null {
    if (fight.cover) return strikeLevel(fight.cast);
    return MAGIC_STEPS.find(magic => magic > (snap.magic ?? 1) && least({ ...snap, magic }, upClose(fight), PACK) !== null) ?? null;
}

/** The step that packs the food a fight takes by hand, and as many of those after it as one pack wins; where no pack of it wins, the wait names the Magic level whose Strikes do. */
export function handSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, after: readonly OpenFight[] = []): QuestStep | null {
    const step = rowRations(snap, [fight, ...after].map(({ melee }) => melee), QUEST_RATIONS, bank);
    if (step?.kind !== 'wait' || step.prepareFood) return step;
    const magic = strikesWinFrom(snap, fight);
    return magic === null ? step : { ...step, reason: `${step.reason}; Strikes ${fight.cover ? 'from out of its reach ' : ''}win from Magic ${magic}` };
}

/** The step that packs what the fight takes in its style, and the fights after it where one pack holds that too; null when the pack has it. */
export function fightSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = [], after: readonly OpenFight[] = []): QuestStep | null {
    if (fightStyle(snap, fight) === 'melee') return handSupplies(snap, fight, bank, after);
    if (fight.cover && stillShooting(snap, fight.cover)) return null;
    const row = [fight, ...after];
    const runes = runesFor(snap, row, keep);
    if (runes || fight.cover) return runes;
    // Why: metal comes off for the spells, and each piece of it needs a slot.
    const metal = [...snap.wornIds ?? []].filter(spoilsSpells).length;
    return rowRations({ ...snap, freeSlots: Math.max(0, (snap.freeSlots ?? PACK) - metal) }, row.map(upClose), QUEST_RATIONS, bank);
}

/** The same for an account that puts its own melee kit on first, where the fight is won by hand in it. */
export function kittedSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = [], after: readonly OpenFight[] = []): QuestStep | null {
    const kit = meleeKit(snap);
    const byHand = fightStyle(wearing(snap, kit.map(({ name }) => name)), fight) === 'melee';
    return (byHand ? kitStep(snap, kit) : null) ?? fightSupplies(snap, fight, bank, keep, after);
}

// Why: a trip to the bank for armour costs a strong account more than the blows it turns, so its weapon is all it is sent for.
/** The same for fights met on the way: the account's own weapon goes on, and one that wins them with that and its pack fetches nothing more. */
export function armedSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = [], after: readonly OpenFight[] = []): QuestStep | null {
    const wield = weaponStep(snap);
    if (wield) return wield;
    const packed = packWins(snap, [fight, ...after].map(({ melee }) => melee), QUEST_RATIONS) || (after.length === 0 && packedStyle(snap, fight));
    return packed ? null : kittedSupplies(snap, fight, bank, keep, after);
}

/** The same for a foe so weak that an account which wins as it stands does not go for its weapon either. */
export const newcomerSupplies = (snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = []): QuestStep | null =>
    packWins(snap, [fight.melee], QUEST_RATIONS) ? null : armedSupplies(snap, fight, bank, keep);
