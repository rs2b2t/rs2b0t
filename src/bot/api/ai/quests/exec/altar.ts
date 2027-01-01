// docs/reference/prayer-flicking.md
import { nearestAltar } from '../../../altar/Altars.js';
import { Game } from '../../../game/Game.js';
import { Prayer } from '../../../prayer/Prayer.js';
import { Reach } from '../../../walking/Reach.js';

/** Fills the prayer bar at the nearest altar. */
export async function restorePrayer(log: (message: string) => void): Promise<boolean> {
    const here = Game.tile();
    const altar = here && await nearestAltar(here);
    return !!altar && await Reach.locOp({ name: altar.loc, near: altar.tile, op: 'Pray-at', expect: () => Prayer.full(), log }) === 'done';
}
