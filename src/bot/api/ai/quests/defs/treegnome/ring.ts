import Tile from '../../../../../geometry/Tile.js';
import { TG_TILE } from './areas.js';

type Spot = { x: number; z: number };

export const away = (a: Spot, b: Spot): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** Why: `Npc.targetWithinMaxRange` drops a target more than one tile past his maxrange of 10, counted from where he spawns. */
const OUT_OF_REACH = 12;
/** The last tile of the warlord's ring with the most of his ground in sight, and the tile beside it that is out of his reach. */
export const RING_EDGE = new Tile(2458, 3291, 0);
export const RING_OUTSIDE = new Tile(2458, 3290, 0);

export const outOfReach = (spot: Spot): boolean => away(spot, TG_TILE.WARLORD) >= OUT_OF_REACH;

export const WARLORD_MAX_HIT = 9;
/** `player_magic.rs2` lets the next spell go five ticks after the last. */
const CAST_TICKS = 5;
/** The server casts from ten tiles; one is left for the step he takes before it reads the click. */
const CAST_FROM = 9;
/** Any nearer and a click read late leaves the account beside him when his answer falls due. */
const CAST_TO = 4;
/** How near he may come before the account steps out. */
const NEAR = 5;
/** Ticks he may be after the account without a sight of him before it steps out to be rid of him. */
const UNSEEN_TICKS = 3;

/** `magic_combat_spells.dbrow`: the ticks from a spell that hits to his answer. */
export const answerTicks = (far: number): number => Math.floor((46 + 10 * far) / 30) + 1;

/** One tick of the fight as the account sees it. */
export interface RingLook {
    tick: number;
    here: Spot;
    lord: Spot;
    /** He faces the account: he is after it, or running from it. */
    onMe: boolean;
    /** His next blow could kill the account. */
    hurt: boolean;
}

export type RingMove = 'stay' | 'cast' | 'in' | 'out';

// Why: hit from outside his ring he runs for the far side of it, and waiting until he wanders back into sight takes 25 minutes.
// Why: what he does hangs on where the account stands when his answer falls due: inside he comes for it, and once it has stepped out he forgets it where he is.

/** Casts from the last tile of the ring and steps out as he comes: he stays near and does not strike. */
export class RingFight {
    private castAt = -Infinity;
    private answerAt = -Infinity;
    private unseen = 0;

    constructor(private readonly sight: (from: Spot, to: Spot) => boolean) {}

    /** Notes the tick a spell left the account on, and how far off he stood. */
    cast(tick: number, far: number): void {
        this.castAt = tick;
        this.answerAt = tick + answerTicks(far);
    }

    /** The account's move, which the server reads on the tick after the look. */
    next({ tick, here, lord, onMe, hurt }: RingLook): RingMove {
        const since = tick - this.castAt;
        if (outOfReach(here)) {
            this.unseen = 0;
            if (hurt) return since + 1 >= CAST_TICKS && this.reaches(here, lord) ? 'cast' : 'stay';
            return since + 2 >= CAST_TICKS && this.reaches(RING_EDGE, lord) ? 'in' : 'stay';
        }
        if (hurt || away(here, RING_EDGE) > 0) return 'out';
        const answers = tick + 1 >= this.answerAt && tick <= this.answerAt;
        if ((onMe || answers) && away(here, lord) <= NEAR) return 'out';
        if (this.sight(here, lord)) {
            this.unseen = 0;
            return since + 1 >= CAST_TICKS && this.reaches(here, lord) ? 'cast' : 'stay';
        }
        return onMe && ++this.unseen >= UNSEEN_TICKS ? 'out' : 'stay';
    }

    private reaches(from: Spot, lord: Spot): boolean {
        const far = away(from, lord);
        return far >= CAST_TO && far <= CAST_FROM && this.sight(from, lord);
    }
}
