// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { foodHealAmount } from '../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { FOOD_FLOAT, QUEST_RATIONS, QuestFood } from '../food.js';
import { strikeCasts, strikesFor, strikesLeft } from '../strike.js';
import type { CastFoe } from './casts.js';
import type { Cover } from './covers.js';
import { fightAccount, leastBites, rationStep, type PlannedFight } from './plan.js';

export type FightStyle = 'melee' | 'cast';

/** A fight the account may take hand to hand or with Strikes from a cover. */
export interface OpenFight {
    melee: PlannedFight;
    cast: readonly CastFoe[];
    cover: Cover;
}

const TOP_LEVEL = 99;
/** Tiles from a stand within which a fight broken off is still under way. */
const STILL_THERE = 15;

// Why: a random event ends the step with some of the runes spent, and the trip to the bank to make them up costs more than the casts the pack still holds.
/** Whether the account is by one of a cover's stands with a Strike left to cast. */
export const stillShooting = (snap: QuestSnapshot, { stands }: Pick<Cover, 'stands'>): boolean =>
    stands.some(stand => snap.tile && stand.distanceTo(snap.tile) <= STILL_THERE) && strikesLeft(snap);

const castable = (snap: QuestSnapshot, fight: OpenFight): boolean => strikeCasts(snap, fight.cast) !== null;

// Why: an account that wins by hand on the food every quest carries is done sooner that way, so only one that would need more goes for runes.
/** How the account takes the fight; by hand while a level is unread or neither way wins. */
export function fightStyle(snap: QuestSnapshot, fight: OpenFight): FightStyle {
    const me = fightAccount(snap, fight.melee.foe);
    if (!me || leastBites(fight.melee, me, foodHealAmount(QuestFood.name ?? 'Trout'), FOOD_FLOAT) !== null) return 'melee';
    return castable(snap, fight) ? 'cast' : 'melee';
}

/** The step that packs what the fight takes in its style; null when the pack has it. */
export function fightSupplies(snap: QuestSnapshot, fight: OpenFight, bank?: Tile, keep: readonly string[] = []): QuestStep | null {
    if (fightStyle(snap, fight) === 'cast') return stillShooting(snap, fight.cover) ? null : strikesFor(snap, fight.cast, keep);
    const step = rationStep(snap, fight.melee, QUEST_RATIONS, bank);
    if (step?.kind !== 'wait' || step.prepareFood) return step;
    for (let magic = (snap.magic ?? 1) + 1; magic <= TOP_LEVEL; magic++) {
        if (castable({ ...snap, magic }, fight)) return { ...step, reason: `${step.reason}; Strikes from out of its reach win from Magic ${magic}` };
    }
    return step;
}
