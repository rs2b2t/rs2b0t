import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Players } from '../../../../players/Players.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { inOctagram } from './areas.js';

// Why: `player_in_fire_octagram` lets one player in at a time: the pure water and the Touch both answer anyone else "The shaman looks busy." and do nothing.

/** Whether another player stands inside the flames. */
export function ringBusy(): boolean {
    return Players.query().where(player => inOctagram(player.tile())).exists();
}

// Why: a demon fight in there is allowed 7 minutes, and giving up sooner starts a recovery that cannot bank a filled bowl.
const RING_MS = 480_000;
// Why: everybody waiting out here goes for the same free moment, so a refusal is worth another wait only when the ring has filled again.
const RING_TRIES = 4;

/** Wait outside until the ring is free, then go in with `enter`. */
export async function enterFreeRing(enter: () => Promise<boolean>, log: (m: string) => void): Promise<boolean> {
    const until = performance.now() + RING_MS;
    for (let i = 0; i < RING_TRIES; i++) {
        if (ringBusy()) {
            log('another player is inside the octagram, waiting outside until the ring is free');
        }
        while (ringBusy()) {
            if (EventSignal.pending()) {
                return false;
            }
            if (performance.now() > until) {
                log('eight minutes and the octagram is still taken');
                return false;
            }
            await Sustain.run();
            await Execution.delayTicks(2);
        }
        if (await enter()) {
            return true;
        }
        if (!ringBusy()) {
            return false;
        }
    }
    return false;
}
