import { CB_STAGE } from './areas.js';

// Why: the clearing is shared, and `bloated_toad.rs2` ties each toad, the bird it brings and the right to shoot it to the player who put the toad down.

type Spot = { x: number; z: number; level: number };

/** One bird or carcass in view: its npc index, tile and distance from the player. */
export interface ChompyView {
    index: number;
    tile: Spot;
    distance: number;
}

/** `spawn_chompy_bird` lands the bird within 10 tiles of the toad that rolled it. */
export const BIRD_REACH = 10;
/** The carcass is added on the tile the bird died on, so it lies within a step or two of where it was last seen. */
export const CARCASS_REACH = 2;

const chebyshev = (a: Spot, b: Spot): number =>
    a.level !== b.level ? Number.POSITIVE_INFINITY : Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** True while a bloated toad still stands on the tile this player dropped one on. */
export function ownToadPresent(toads: readonly Spot[], own: Spot | null): boolean {
    return own !== null && toads.some(toad => chebyshev(toad, own) <= 1);
}

/** The bird to shoot: never one the game called another's; near the player's own toad when its tile is known. */
export function pickOwnBird<T extends ChompyView>(birds: readonly T[], ownToad: Spot | null, refused: ReadonlySet<number>): T | null {
    const free = birds.filter(bird => !refused.has(bird.index));
    if (ownToad === null) {
        return [...free].sort((a, b) => a.distance - b.distance)[0] ?? null;
    }
    return free
        .filter(bird => chebyshev(bird.tile, ownToad) <= BIRD_REACH)
        .sort((a, b) => chebyshev(a.tile, ownToad) - chebyshev(b.tile, ownToad))[0] ?? null;
}

/** The dead chompy lying where the player's own bird was last seen, or null. */
export function pickOwnCarcass<T extends ChompyView>(dead: readonly T[], lastSeen: Spot | null): T | null {
    if (lastSeen === null) {
        return null;
    }
    return dead
        .filter(carcass => chebyshev(carcass.tile, lastSeen) <= CARCASS_REACH)
        .sort((a, b) => chebyshev(a.tile, lastSeen) - chebyshev(b.tile, lastSeen))[0] ?? null;
}

// Why: a toad already placed on a tile refuses the next one ("There is a bloated toad already placed at this location").

/** The tile to drop a toad on: here when free, else the nearest free tile of the clearing within 2; null when none. */
export function pickBaitTile(here: Spot, occupied: readonly Spot[], inZone: (t: Spot) => boolean): Spot | null {
    const free = (t: Spot) => inZone(t) && !occupied.some(o => chebyshev(o, t) === 0);
    if (free(here)) {
        return here;
    }
    for (let ring = 1; ring <= 2; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dz = -ring; dz <= ring; dz++) {
                const t = { x: here.x + dx, z: here.z + dz, level: here.level };
                if (Math.max(Math.abs(dx), Math.abs(dz)) === ring && free(t)) {
                    return t;
                }
            }
        }
    }
    return null;
}

/** Before the first kill the stage moves only on a kill of the player's own, so a raw chompy already held does not count. */
export function chompyKillNeeded(stage: number): boolean {
    return stage < CB_STAGE.KILLED_CHOMPY;
}
