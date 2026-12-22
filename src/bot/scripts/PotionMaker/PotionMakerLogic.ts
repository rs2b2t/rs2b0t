export { POTION_HERBS as HERBS, potionHerbByName as herbByName, type PotionHerb as HerbDef } from '../../data/herbs.js';
export { BREWING_SECONDARIES as SECONDARIES, potionSecondaryByName as secondaryByName, type PotionSecondary as SecondaryDef } from '../../data/potionSecondaries.js';

/** What the bot withdraws to pair with the herb in the first step. */
export const VIAL_OF_WATER_ID = 227;

/** How many of each half the bot withdraws and combines per batch. */
export const BATCH = 14;
