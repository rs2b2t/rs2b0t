// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { foodHealAmount } from '../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { FOOD_FLOAT, QUEST_RATIONS, QuestFood } from '../food.js';
import { kitStep, meleeKit } from '../kit.js';
import { strikeCasts, strikeLevel, strikesFor, strikesLeft } from '../strike.js';
import type { CastFoe } from './casts.js';
import type { Cover } from './covers.js';
import { fightAccount, leastBites, rationStep, wearing, type PlannedFight } from './plan.js';

export type FightStyle = 'melee' | 'cast';

/** A fight the account may take hand to hand or with Strikes from a cover. */
export interface OpenFight {
    melee: PlannedFight;
    cast: readonly CastFoe[];
    cover: Cover;
}

/** Tiles from a stand within which a fight broken off is still under way. */
const STILL_THERE = 15;

// Why: a random event ends the step with some of the runes spent, and the trip to the bank to make them up costs more than the casts the pack still holds.
/** Whether the account is by one of a cover's stands with a Strike left to cast. */
export const stillShooting = (snap: QuestSnapshot, { stands }: Pick<Cover, 'stands'>): boolean =>
    stands.some(stand => snap.tile && stand.distanceTo(snap.tile) <= STILL_THERE) && strikesLeft(snap);

// Why: an account that wins by hand on the food every quest carries is done sooner that way, so only one that would need more goes for runes.
/** How the account takes the fight; by hand while a level is unread or neither way wins. */
export function fightStyle(snap: QuestSnapshot, fight: OpenFight): FightStyle {
    const me = fightAccount(snap, fight.melee.foe);
    if (!me || leastBites(fight.melee, me, foodHealAmount(QuestFood.name ?? 'Trout'), FOOD_FLOAT) !== null) return 'melee';
    return strikeCasts(snap, fight.cast) !== null ? 'cast' : 'melee';
}

/** The step that packs the food a fight takes by hand; where no pack of it wins, the wait names the Magic level whose Strikes do. */
export function handSupplies(snap: QuestSnapshot, fight: Pick<OpenFight, 'melee' | 'cast'>, bank?: Tile): QuestStep | null {
    const step = rationStep(snap, fight.melee, QUEST_RATIONS, bank);
    if (step?.kind !== 'wait' || step.prepareFood) return step;
    const magic = strikeLevel(fight.cast);
    return magic === null ? step : { ...step, reason: `${step.reason}; Strikes from out of its reach win from Magic ${magic}` };
}

/** The step that packs what the fight takes in its style; null when the pack has it. */
export function fightSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = []): QuestStep | null {
    if (fightStyle(snap, fight) === 'melee') return handSupplies(snap, fight, bank);
    return stillShooting(snap, fight.cover) ? null : strikesFor(snap, fight.cast, keep);
}

/** The same for an account that puts its own melee kit on first, where the fight is won by hand in it. */
export function kittedSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = []): QuestStep | null {
    const kit = meleeKit(snap);
    const byHand = fightStyle(wearing(snap, kit.map(({ name }) => name)), fight) === 'melee';
    return (byHand ? kitStep(snap, kit) : null) ?? fightSupplies(snap, fight, bank, keep);
}
