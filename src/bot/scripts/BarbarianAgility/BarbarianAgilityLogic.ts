import type { WorldTile } from '../../adapter/ClientAdapter.js';
import Tile from '../../geometry/Tile.js';

export const OUTPOST_MIN_AGILITY = 35;
export const SEERS_BANK = new Tile(2725, 3491, 0);

export interface Obstacle {
    step: string;
    loc: string;
    op: string;
    tile: Tile;
    /** A tile beside the obstacle, on the side it is used from. */
    start: Tile;
    // Why: the server walks a click to the nearest tile beside the obstacle, and refuses the two that have this when that is the wrong side.
    /** Whether a click from here ends on the right side; without it, every click does. */
    clickFrom?(here: WorldTile): boolean;
}

/** One lap in order. Every obstacle but the ladder gives xp. */
export const LAP: readonly Obstacle[] = [
    { step: 'rope swing', loc: 'Ropeswing', op: 'Swing-on', tile: new Tile(2551, 3550, 0), start: new Tile(2551, 3554, 0), clickFrom: here => here.z >= 3554 },
    { step: 'log balance', loc: 'Log balance', op: 'Walk-across', tile: new Tile(2550, 3546, 0), start: new Tile(2551, 3546, 0) },
    { step: 'obstacle net', loc: 'Obstacle net', op: 'Climb-over', tile: new Tile(2538, 3545, 0), start: new Tile(2539, 3546, 0), clickFrom: here => here.x >= 2539 && (here.z === 3545 || here.z === 3546) },
    { step: 'balancing ledge', loc: 'Balancing ledge', op: 'Walk-across', tile: new Tile(2535, 3547, 1), start: new Tile(2536, 3547, 1) },
    { step: 'ladder', loc: 'Ladder', op: 'Climb-down', tile: new Tile(2532, 3545, 1), start: new Tile(2532, 3546, 1) },
    { step: 'first wall', loc: 'Crumbling wall', op: 'Climb-over', tile: new Tile(2536, 3553, 0), start: new Tile(2535, 3553, 0) },
    { step: 'second wall', loc: 'Crumbling wall', op: 'Climb-over', tile: new Tile(2539, 3553, 0), start: new Tile(2538, 3553, 0) },
    { step: 'third wall', loc: 'Crumbling wall', op: 'Climb-over', tile: new Tile(2542, 3553, 0), start: new Tile(2541, 3553, 0) }
];

// Why: a fall lands before the obstacle it came from, so counting back never skips one the lap bonus needs.

/** The obstacle to run next: the one due, or the closest before it the character can walk to. -1 when it can reach none. */
export function reachableStep(due: number, canReach: (start: WorldTile) => boolean): number {
    for (let back = 0; back < LAP.length; back++) {
        const index = (due - back + LAP.length) % LAP.length;
        if (canReach(LAP[index].start)) {
            return index;
        }
    }
    return -1;
}
