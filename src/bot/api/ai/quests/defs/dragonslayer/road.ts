/** What brings the quest from Oziach's briefing to the ship, each in any order. */
export type Errand = 'maze' | 'oracle' | 'wormbrain' | 'shield';

/** The places those errands touch, and the ones an account may set out from. */
export type Place = 'edgeville' | 'maze' | 'sarim' | 'falador' | 'clay' | 'varrock' | 'wheel' | 'oracle' | 'door' | 'bank'
    | 'wormbrain' | 'duke' | 'ship';

/** How far a cellar or a mine lies below the ground above it. */
const DOWN = 6400;

/** One tile for each place, to tell which one an account is nearest to. */
export const PLACE_AT: Record<Place, { x: number; z: number; level: number }> = {
    edgeville: { x: 3069, z: 3517, level: 0 },
    maze: { x: 2941, z: 3248, level: 0 },
    sarim: { x: 3013, z: 3225, level: 0 },
    falador: { x: 2957, z: 3371, level: 0 },
    clay: { x: 3181, z: 3373, level: 0 },
    varrock: { x: 3204, z: 3417, level: 0 },
    wheel: { x: 3087, z: 3410, level: 0 },
    oracle: { x: 3015, z: 3504, level: 0 },
    door: { x: 3050, z: 9840, level: 0 },
    /** Draynor's; the walk picks the nearest one itself, and this one is near enough to it for the sum. */
    bank: { x: 3093, z: 3243, level: 0 },
    wormbrain: { x: 3012, z: 3186, level: 0 },
    duke: { x: 3212, z: 3220, level: 1 },
    ship: { x: 3047, z: 3204, level: 0 }
};

export const PLACES = Object.keys(PLACE_AT) as Place[];

// Why: PathFinder's cost on the baked collision pack, on foot; each row lists the places before it in `PLACE_AT`, both directions averaged.
const LEGS: Record<Place, readonly number[]> = {
    edgeville: [],
    maze: [333],
    sarim: [323, 83],
    falador: [234, 171, 197],
    clay: [199, 355, 325, 256],
    varrock: [223, 379, 349, 280, 77],
    wheel: [111, 249, 227, 150, 118, 143],
    oracle: [220, 329, 338, 185, 243, 267, 137],
    door: [243, 248, 272, 198, 265, 290, 159, 123],
    bank: [280, 167, 122, 216, 272, 302, 180, 295, 291],
    wormbrain: [355, 88, 46, 226, 357, 381, 259, 370, 301, 154],
    duke: [405, 365, 320, 414, 225, 274, 309, 432, 455, 212, 352],
    ship: [346, 107, 46, 224, 347, 371, 249, 361, 299, 144, 53, 342]
};

/** Tiles walked between two places. */
export function roadLeg(a: Place, b: Place): number {
    const i = PLACES.indexOf(a);
    const j = PLACES.indexOf(b);
    return i === j ? 0 : LEGS[PLACES[Math.max(i, j)]][Math.min(i, j)];
}

/** The place an account is nearest to; below ground counts as the ground above it. */
export function nearestPlace(tile: { x: number; z: number }): Place {
    const surface = (z: number): number => (z >= DOWN ? z - DOWN : z);
    const away = (place: Place): number =>
        Math.max(Math.abs(PLACE_AT[place].x - tile.x), Math.abs(surface(PLACE_AT[place].z) - surface(tile.z)));
    return PLACES.reduce((best, place) => (away(place) < away(best) ? place : best));
}

export interface ErrandRoad {
    errand: Errand;
    /** The places it leads over, in order. */
    over: readonly Place[];
}

function* orders(errands: readonly ErrandRoad[]): Generator<readonly ErrandRoad[]> {
    if (errands.length === 0) {
        yield [];
        return;
    }
    for (const first of errands) {
        for (const rest of orders(errands.filter(e => e !== first))) {
            yield [first, ...rest];
        }
    }
}

/** Tiles from `from` over every errand in the order given, ending at the ship. */
export function roadLength(from: Place, errands: readonly ErrandRoad[]): number {
    let at = from;
    let tiles = 0;
    for (const place of [...errands.flatMap(e => e.over), 'ship' as const]) {
        tiles += roadLeg(at, place);
        at = place;
    }
    return tiles;
}

/** The order of errands that walks least; the order given wins a tie. */
export function shortestRoad(from: Place, errands: readonly ErrandRoad[]): readonly ErrandRoad[] {
    let best = errands;
    let least = roadLength(from, errands);
    for (const order of orders(errands)) {
        const tiles = roadLength(from, order);
        if (tiles < least) {
            best = order;
            least = tiles;
        }
    }
    return best;
}
