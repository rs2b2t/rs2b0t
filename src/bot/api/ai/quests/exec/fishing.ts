import type Tile from '../../../../geometry/Tile.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Npcs, type Npc } from '../../../npcs/Npcs.js';

/** What a net, harpoon or line prints once the server has kept the click. */
const CAST_LINE = /you cast out|start harpooning/i;
// Why: a click inside the last cast's five-tick delay can be dropped without a word, and the next one works once that delay has run out.
const QUIET_TICKS = 7;
const MAX_UNANSWERED = 3;

// Why: kept between calls, so a server with other wording costs three early clicks and then only the caller's window.
let unanswered = 0;

export function forgetUnansweredCasts(): void {
    unanswered = 0;
}

export type CastEnd = 'caught' | 'event' | 'moved' | 'silent' | 'timeout';

interface Cast {
    readonly index: number;
    readonly id: number;
    readonly tile: Tile;
    readonly mark: number;
    answered: boolean;
}

/** Click a fishing spot, null when the click is refused. */
export async function castAt(spot: Npc, op: string): Promise<Cast | null> {
    const cast: Cast = { index: spot.index, id: spot.id, tile: spot.networkTile(), mark: GameMessages.mark(), answered: false };
    return await spot.interact(op) ? cast : null;
}

/**
 * Wait out one cast: a catch, a random event, a spot that moved, changed or went, or up to `windowMs`.
 * `readsCast` also ends it as 'silent' when no cast line answers a player beside the spot.
 */
export async function waitForCatch(cast: Cast, caught: () => boolean, windowMs: number, readsCast = true): Promise<CastEnd> {
    let end = 'timeout' as CastEnd;
    let beside: number | null = null;
    const look = (): CastEnd | null => {
        if (caught()) {
            cast.answered = true;
            return 'caught';
        }
        if (EventSignal.pending()) return 'event';
        const spot = Npcs.all().find(npc => npc.index === cast.index && npc.id === cast.id);
        if (!spot || !spot.networkTile().equals(cast.tile)) return 'moved';
        if (!cast.answered && GameMessages.sawSince(cast.mark, CAST_LINE)) {
            cast.answered = true;
            unanswered = 0;
        }
        if (!readsCast || cast.answered || unanswered >= MAX_UNANSWERED) return null;
        if (spot.distance() > 1) {
            beside = null;
            return null;
        }
        beside ??= Game.tick();
        return Game.tick() - beside >= QUIET_TICKS ? 'silent' : null;
    };
    await Execution.delayUntil(() => {
        const seen = look();
        if (seen) end = seen;
        return seen !== null;
    }, windowMs);
    if (end === 'silent') unanswered++;
    return end;
}
