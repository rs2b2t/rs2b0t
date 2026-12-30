import Tile from '../../../../../geometry/Tile.js';

/** A lit fire (`firemaking_success`'s loc_add); a tile with one refuses the next light. */
export const FIRE_LOC = 2732;

// Why: both log spawns are inside the log house, among furniture and a door whose open leaf lands on the tile beside the south spawn, so a light there is refused or its ashes end up behind the door.

/** Open ground in the alley east of the log house: walkable, wall-free, loc-free and open to the push west, tried row by row from the east. */
export const BURN_TILES: readonly Tile[] = [3394, 3393, 3395].flatMap(z => [3252, 3251, 3250, 3249].map(x => new Tile(x, z, 0)));

export interface Spot {
    x: number;
    z: number;
    level: number;
}

export const same = (a: Spot, b: Spot): boolean => a.x === b.x && a.z === b.z && a.level === b.level;

/** True when the player stands on a burn tile that takes a fire now. */
export function canLightHere(me: Spot, blocked: (t: Spot) => boolean): boolean {
    return BURN_TILES.some(t => same(t, me)) && !blocked(me);
}

/** The nearest burn tile with no fire on it and no refusal this burn; null when every one is taken. */
export function nextBurnTile(me: Spot, blocked: (t: Spot) => boolean): Tile | null {
    let best: Tile | null = null;
    let bestD = Infinity;
    for (const t of BURN_TILES) {
        if (blocked(t)) {
            continue;
        }
        const d = Math.max(Math.abs(t.x - me.x), Math.abs(t.z - me.z));
        if (d < bestD) {
            best = t;
            bestD = d;
        }
    }
    return best;
}

/** True when the player stands in one of the given map squares (the maze's or the mime's). */
export function inEventSquare(me: Spot, squares: readonly { mx: number; mz: number }[]): boolean {
    return squares.some(s => me.x >> 6 === s.mx && me.z >> 6 === s.mz);
}

/** The maze's and the mime's map squares, where the event's solver holds the player. */
export const EVENT_SQUARES: readonly { mx: number; mz: number }[] = [{ mx: 45, mz: 71 }, { mx: 31, mz: 74 }];

// Why: the ashes wait polls every 600 ms, so a longer gap between its samples is the script held while an event's solver ran.
export const HELD_GAP_MS = 5000;

/** How long an event may hold one burn before the wait gives up, so an interrupt that never clears still ends it. */
export const EVENT_HOLD_CAP_MS = 360_000;

/** A budget clock that stops while a random event holds the player, and remembers how long it was held. */
export class EventClock {
    private last: number;
    spent = 0;
    held = 0;

    /** `gapMs`: a step between samples longer than this counts as held; for a loop that does nothing else between samples. */
    constructor(now: number, private readonly gapMs = Infinity) {
        this.last = now;
    }

    /** Count the time since the last sample, against the budget or as event time. */
    sample(now: number, eventHolds: boolean): void {
        const step = Math.max(0, now - this.last);
        this.last = now;
        if (eventHolds || step > this.gapMs) {
            this.held += step;
        } else {
            this.spent += step;
        }
    }

    /** Move time an inner wait saw held by an event off the budget. */
    credit(ms: number): void {
        const moved = Math.min(ms, this.spent);
        this.spent -= moved;
        this.held += moved;
    }
}

export type BurnOutcome = 'ashes' | 'refused' | 'lost' | 'failed';

/**
 * How a lit log ended that brought no ashes back.
 * Why: the ashes lie only 100 ticks after the fire (`obj_addall ..., 100`), so an event that held the player past them lost them, and the log is burnt again rather than the burn failing.
 */
export function burnVerdict(gotAshes: boolean, eventHeldMs: number): BurnOutcome {
    if (gotAshes) {
        return 'ashes';
    }
    return eventHeldMs > 0 ? 'lost' : 'failed';
}
