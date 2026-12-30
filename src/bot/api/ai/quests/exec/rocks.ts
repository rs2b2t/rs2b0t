import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Locs, type Loc } from '../../../locs/Locs.js';

// Why: a quest mines nothing slower than silver and gold, back after 200 ticks (`mine.dbrow`) or sooner when more players are on.
// Why: the engine recovers a quest after eight failed steps or five minutes without progress, so two empty turns pass before that.
const TURN_MS = 125_000;
const SWING_MS = 20_000;
/** The ore and the emptied rock come in the same tick, in either order. */
const ORE_LANDS_MS = 1200;

type Swing = 'mined' | 'gone' | 'unpaid';

// Why: the server drops a swing when the rock empties or a limestone pile shrinks a stage, and a smoking rock breaks the pickaxe.
// Why: no rock at all on the tile is a scene still loading.
function rockGone(rock: Loc): boolean {
    const standing = Locs.query().action('Mine').withinOf(rock.tile(), 0).results();
    return standing.length > 0 && standing.every(loc => loc.id !== rock.id);
}

/** Waits on a clicked rock until the ore lands, somebody else empties the rock, `stop` holds, or the swings paid nothing. */
async function awaitSwing(rock: Loc, mined: () => boolean, stop: () => boolean): Promise<Swing> {
    await Execution.delayUntil(() => mined() || stop() || rockGone(rock), SWING_MS);
    const gone = !mined() && rockGone(rock);
    if (gone) {
        await Execution.delayUntil(() => mined() || stop(), ORE_LANDS_MS);
    }
    return mined() ? 'mined' : gone ? 'gone' : 'unpaid';
}

/** Mines one ore at the rocks `find` sees, waiting for one to come back while other players keep them empty; `stop` ends the turn early. */
export async function mineOre(find: () => Loc | null, mined: () => boolean, log: (m: string) => void, stop: () => boolean = () => false): Promise<boolean> {
    const interrupted = (): boolean => EventSignal.pending() || Game.inCombat() || stop();
    const deadline = performance.now() + TURN_MS;
    // Why: a rock lost to somebody else is not a failed step, as eight lost in a row would restart the quest.
    for (let left = TURN_MS; left > 0; left = deadline - performance.now()) {
        let rock = find();
        if (!rock) {
            log('every rock in reach is empty; waiting for one to come back');
            await Execution.delayUntil(() => interrupted() || find() !== null, left);
            rock = interrupted() ? null : find();
        }
        if (!rock || !(await rock.interact('Mine'))) {
            return false;
        }
        // Why: a fight that was on before the click does not end the swing, or every pass would click the rock again.
        const fighting = Game.inCombat();
        const swing = await awaitSwing(rock, mined, () => EventSignal.pending() || (!fighting && Game.inCombat()) || stop());
        if (swing !== 'gone' || interrupted()) {
            return swing === 'mined';
        }
    }
    return false;
}
