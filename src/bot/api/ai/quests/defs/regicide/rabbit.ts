import type Tile from '../../../../../geometry/Tile.js';
import { RG_RABBIT_SITES } from './areas.js';
import { ARDOUGNE, planRoute, pocketAt } from './pockets.js';

/** What this session has seen at the catapult; the guard's rabbit bit is a perm varp the client is never sent. */
export const CatapultState = {
    /** The catapult refused the bomb since the guard was last fed. */
    refused: false
};

/** A rabbit site in the player's own pocket, else the one the fewest crossings away; the first listed on a tie or from outside Tirannwn. */
export function rabbitSite(here: { x: number; z: number; level: number } | null | undefined, stage: number, sites: readonly Tile[] = RG_RABBIT_SITES): Tile {
    const from = pocketAt(here) ?? ARDOUGNE;
    let best = sites[0]!;
    let bestLegs = Infinity;
    for (const site of sites) {
        const to = pocketAt(site) ?? ARDOUGNE;
        if (to === from) {
            return site;
        }
        const legs = planRoute(from, to, stage)?.length;
        if (legs !== undefined && legs < bestLegs) {
            best = site;
            bestLegs = legs;
        }
    }
    return best;
}
