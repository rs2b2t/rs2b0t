import { eligibleItems } from '../../data/eligibleItems.js';
import { HERBS, type HerbDef } from '../../data/herbs.js';
export { HERBS, HERB_OPTIONS, type HerbDef } from '../../data/herbs.js';

// Pure data and decisions for the HerbCleaner script.

// Why: 2004scape unids all render as the same display name ("Unidentified herb"), so matches go through the numeric id, never the name.
// Why: `unidId` is the grimy or unidentified form and `id` is the cleaned form.

/** How the bot cleans a grimy herb (the first/held op; same as RoguesPurse). */
export const IDENTIFY_OP = 'Identify';

export function herbById(id: number): HerbDef | null {
    return HERBS.find(h => h.unidId === id || h.id === id) ?? null;
}

export function herbByCleanId(id: number): HerbDef | null {
    return HERBS.find(h => h.id === id) ?? null;
}

export function herbByUnidId(id: number): HerbDef | null {
    return HERBS.find(h => h.unidId === id) ?? null;
}

// Why: the pack and a Withdraw-All load are finite, so the highest tier the level allows is cleaned first.

/** The herbs the player can clean this run, highest level first: those Herblore allows, restricted to `selected` when non-empty. */
export function eligibleHerbs(herbloreLevel: number, selected: readonly string[]): HerbDef[] {
    return eligibleItems(HERBS, herbloreLevel, selected).sort((a, b) => b.level - a.level);
}

/** Chat refusal from the engine when Herblore is below the herb's level, or the world is non-members. */
export const CANNOT_IDENTIFY = /you cannot identify this herb|need to be on a members['’]? world/i;

/** 1-based button op index matching `pattern`, or -1. */
export function opIndex(ops: readonly (string | null)[], pattern: RegExp): number {
    for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op !== null && pattern.test(op)) {
            return i + 1;
        }
    }
    return -1;
}
