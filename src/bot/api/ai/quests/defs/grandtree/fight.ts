import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { bodyOrigin } from '../../../../combat/hunting/logic.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { findSceneTarget, driveUntil, settleScene } from '../../exec/prompts.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { atCover, DEMON_COVER, readyStrikes } from '../../strikeCombat.js';
import { runFight } from '../fightarena/fights.js';
import { GT_LOC, GT_NPC, GT_TILE, inCaves } from './areas.js';
import { climbToPillars, leaveCaves } from './legs.js';

type Log = (m: string) => void;

// Why: the usual cover lies 19 steps from the landing on the far side of the demon, who has time for about three hits of up to 16 on the way.
const DEMON_WALK_COST = 3 * 16;

/** An account the walk past the demon could kill; it fights him from beside the landing instead. */
export const isLow = (snap: QuestSnapshot): boolean => (snap.hitpoints ?? 99) <= DEMON_WALK_COST;

// Why: the server moves an npc east or west first and never round a corner, so from where the speech leaves him the rocks stop him two tiles short.

/** The corner two steps from the landing, good while the south-west tile of his body is on row 9864 or north of it. */
export const DEMON_CORNER = new Tile(2492, 9865, 0);
/** Where he stops short when he has come down to row 9863. */
export const DEMON_SOUTH = new Tile(2490, 9860, 0);
/** A tile he can stand beside from nowhere; no spell reaches him from it either. */
export const DEMON_REFUGE = new Tile(2487, 9859, 0);

/** The tile he cannot reach the account on, by the south-west tile of his body. */
export function demonCover(body: { z: number }): Tile {
    if (body.z >= DEMON_CORNER.z - 1) return DEMON_CORNER;
    return body.z === DEMON_CORNER.z - 2 ? DEMON_SOUTH : DEMON_REFUGE;
}

/** The tile for where he stands now; null when he is gone. */
function coverFromDemon(): Tile | null {
    const target = demon();
    return target && demonCover(bodyOrigin(target.networkTile(), target.size));
}

/** Ticks of clicks towards the cover: Glough's speech lets the account go nine ticks after the demon is there. */
const ASIDE_TICKS = 40;

// Why: the server drops a click it gets during the speech, and the demon strikes two ticks after it, so one goes out every tick.

/** Step out of the demon's reach; null when he is gone or the way was shut. */
export async function stepAside(log: Log): Promise<Tile | null> {
    for (let tick = 0; tick < ASIDE_TICKS && !EventSignal.pending(); tick++) {
        const cover = coverFromDemon();
        if (!cover) return null;
        if (atCover(cover)) return cover;
        await DirectNavigator.walk(cover);
        await Execution.delayTicks(1);
    }
    log('could not step out of the Black Demon\'s reach');
    return null;
}

/** `glough.rs2` adds the demon for 1,000 ticks. */
const DEMON_STAYS_TICKS = 1000;

/** Ticks the demon gets before the fight counts as stuck; it has 157 hitpoints and 152 defence. */
const DEMON_GUARD = 1200;

function demon(): Npc | null {
    return Npcs.query().where(n => n.id === GT_NPC.BLACK_DEMON).within(20).nearest();
}

function here(): Tile | null {
    const t = Game.tile();
    return t ? new Tile(t.x, t.z, t.level) : null;
}

// Why: the trapdoor is ground decor and blocks its own tile, so the stand is the tile north of it and the server paths the last step.
// Why: `[oploc1,grandtree_trapdoorclosed]` opens at every stage from 130 up, so a death after the demon is recoverable; the caves have no other way in until the quest is done.

export async function descendTrapdoor(log: Log): Promise<boolean> {
    if (inCaves(here())) {
        return true;
    }
    if (!(await climbToPillars(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(GT_TILE.trapdoorStand, { radius: 0, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const trapdoor = await findSceneTarget(() => Locs.query().where(l => l.id === GT_LOC.TRAPDOOR_SHUT).action('Open').within(4).nearest());
    if (!trapdoor) {
        log(`no trapdoor at (${GT_TILE.trapdoorStand.x},${GT_TILE.trapdoorStand.z})`);
        return false;
    }
    if (!(await trapdoor.interact('Open'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => inCaves(here()), 12_000))) {
        log('the trapdoor did not drop us into the caves');
        return false;
    }
    await settleScene();
    return true;
}

// Why: Glough's speech ends in `if_close`, a camera move and an `npc_add`, so the demon appearing is what ends the cutscene.
// Why: `ai_timer` deletes the demon once you're more than 17 tiles away and only stage 130 re-runs the cutscene, so after wandering off you climb out and drop in again.

/** Take the trapdoor, sit through Glough's speech, kill the demon. */
export async function fightBlackDemon(low: boolean, log: Log): Promise<boolean> {
    if (!(await readyStrikes(log))) return false;
    const dropping = !inCaves(here());
    if (!(await descendTrapdoor(log))) {
        return false;
    }
    if (!demon()) {
        if (dropping) {
            log('waiting out Glough\'s speech for the demon to land');
        }
        await driveUntil(() => demon() !== null, [], log, dropping ? 90_000 : 15_000);
    }
    const target = demon();
    if (!target) {
        log('no Black Demon in the caves — climbing back out to re-enter the trapdoor');
        await leaveCaves(log);
        return false;
    }
    const cover = low ? await stepAside(log) : DEMON_COVER;
    if (!cover) return false;
    // Why: a step that keeps failing ends in the engine's recovery, which walks the account out past him, so this wait lasts until he is gone.
    if (cover.equals(DEMON_REFUGE)) {
        log('the Black Demon stands too far south for a cast: waiting out of his reach until he leaves');
        await Execution.delayUntilTicks(() => EventSignal.pending() || !coverFromDemon()?.equals(DEMON_REFUGE), DEMON_STAYS_TICKS);
        return false;
    }
    const result = await runFight({ what: 'Black Demon', npcId: GT_NPC.BLACK_DEMON, guard: DEMON_GUARD, cover }, log);
    return result === 'won';
}
