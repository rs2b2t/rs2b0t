import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Locs } from '../../../../locs/Locs.js';
import type { Loc } from '../../../../model/Loc.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { GRID_PIT, GRID_ZONE, UP_LOC, UP_TILE, pastGridTile } from './areas.js';
import { travelTo } from './pass.js';
import { releaseJournal, stalledCrossing } from './stall.js';

// Why: the safe path through the spiked grid is 3 digits in `%ibanmulti` bits 22-31, and `ibanmulti` is `scope=perm` with no `transmit`, so the client can't read it. The journal stall walks over all of it instead.

/** What `upass_fail_grid` takes for every fall. */
const FALL_DAMAGE = 15;

/** How long one crossing waits on the lip for the lever; three pulls back to back keep it down 45 ticks. */
const LEVER_WAIT_TICKS = 50;

/** How often the walk to the lip is made again after a fall on the way. */
const APPROACH_TRIES = 3;

/** Where `upass_grilltrap_hand_holds` climbs back to. */
const HANDHOLD_RETURN = UP_TILE.GRID_EAST;

function here(): { x: number; z: number; level: number } | null {
    return Game.tile();
}

export function inGrid(): boolean {
    const t = here();
    return t !== null && t.x >= GRID_ZONE.minX && t.x <= GRID_ZONE.maxX && t.z >= GRID_ZONE.minZ && t.z <= GRID_ZONE.maxZ;
}

export function inPit(): boolean {
    const t = here();
    return t !== null && t.z >= GRID_PIT.minZ && t.z <= GRID_PIT.maxZ;
}

/** West of the grid, on the portcullis side. The crossing is done. */
export function pastGrid(): boolean {
    return pastGridTile(here());
}

/** West of the trapped columns, beside the lever. The walk is over, the lever's script has not run. */
export function atLever(): boolean {
    const t = here();
    return t !== null && t.x < GRID_ZONE.minX && t.z >= GRID_ZONE.minZ && t.z <= GRID_ZONE.maxZ;
}

async function climbOutOfPit(log: (m: string) => void): Promise<boolean> {
// Why: `p_teleport` can leave the old scene visible for two ticks, so wait before querying the rocks.
    for (let attempt = 0; attempt < 8 && inPit(); attempt++) {
        const rocks = Locs.query().where(loc => loc.id === UP_LOC.GRID_HANDHOLDS).action('Climb').within(12).nearest();
        if (rocks && (await rocks.interact('Climb')) && (await Execution.delayUntil(() => !inPit(), 8_000))) {
            return true;
        }
        await Execution.delayTicks(2);
    }
    if (inPit()) {
        log('grid: no protruding rocks in the pit to climb');
        return false;
    }
    return true;
}

/**
 * Back to the staging tile the stall is launched from.
 * Why: the launch tile has to sit outside the trapped rectangle by more than the walk covers before the journal lands, and Koftik's lip is the only tile east of the grid the route reaches.
 */
async function walkToApproach(log: (m: string) => void): Promise<boolean> {
    if (inPit() && !(await climbOutOfPit(log))) {
        return false;
    }
    // Why: with the grid behind you a `travelTo` at the east side hunts seams across the cavern. The lever counts as behind: the pack calls the portcullis blocked, so the lip is unreachable from there too.
    if (pastGrid() || atLever()) {
        return true;
    }
    const t = here();
    if (t && UP_TILE.GRID_APPROACH.distanceTo(t) <= 1) {
        return true;
    }
    // Why: the rope swing is in travelTo's vocabulary, so the approach is one call and the caller doesn't pick seams.
    return travelTo(UP_TILE.GRID_APPROACH, 1, log, undefined, inPit);
}

// Why: a walk that stalls on the grid leaves the player on trapped columns, so the fall can come after the look for the pit, with the walk to the lip already planned; the pit joins no route, so that walk only fails.

/** `walkToApproach`, made again from the pit when the trap fires on the way. */
async function toApproach(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < APPROACH_TRIES; attempt++) {
        if (await walkToApproach(log)) {
            return true;
        }
        if (!inPit()) {
            return false;
        }
        log('grid: in the pit under the grid, climbing back to the lip');
    }
    return false;
}

function lever(): Loc | null {
    return Locs.query().where(loc => loc.id === UP_LOC.PORTCULLIS_LEVER).action('Pull').within(40).nearest();
}

// Why: `loc_change(upass_lever_down, 15)` takes the Pull away for 15 ticks after anyone's pull, so a click asked for then sends nothing and the crossing spends its attempts in seconds.

/** Wait on the safe lip until a crossing can be started: the lever offers its Pull, and a fall would not kill. */
async function readyToCross(log: (m: string) => void): Promise<boolean> {
    await Sustain.run();
    const hp = Skills.effective('hitpoints');
    if (hp > 0 && hp <= FALL_DAMAGE) {
        log(`grid: ${hp} hitpoints and a fall onto the spikes takes ${FALL_DAMAGE}, not crossing`);
        return false;
    }
    if (lever()) {
        return true;
    }
    log('grid: the portcullis lever is down, waiting on the lip for it to come back');
    if (await Execution.delayUntilTicks(() => lever() !== null, LEVER_WAIT_TICKS)) {
        return true;
    }
    log(`grid: no portcullis lever offered Pull in ${LEVER_WAIT_TICKS} ticks`);
    return false;
}

/**
 * Close the journal, pull the lever, and wait for its forced movement.
 * Why: `Player.tryInteract` cannot send the lever op while the journal blocks access.
 */
async function pullThrough(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 3 && !pastGrid(); attempt++) {
        await releaseJournal();
        if (await Execution.delayUntilTicks(pastGrid, 20)) {
            return true;
        }
        // Why: `loc_change(upass_lever_down, 15)` swaps the lever for 15 ticks after a pull, so nothing in reach means the pull landed and its forced move is on its way; wait, don't click again.
        const target = lever();
        if (target) {
            await target.interact('Pull');
        }
    }
    if (!(await Execution.delayUntilTicks(pastGrid, 20))) {
        const t = here();
        log(`grid: the lever would not carry us through — standing at (${t?.x},${t?.z})`);
    }
    return pastGrid();
}

/** East to west over the spiked grid, ending west of the portcullis. */
export async function crossGrid(log: (m: string) => void): Promise<boolean> {
    if (pastGrid()) {
        return true;
    }
    if (atLever()) {
        return pullThrough(log);
    }
    if (!(await toApproach(log))) {
        return false;
    }
    // Why: the stalled walk owns the trapped columns only and ends beside the lever, because the op that finishes the job can't run until the journal comes down.
    const carried = await stalledCrossing({
        find: lever,
        op: 'Pull',
        arrived: () => pastGrid() || atLever(),
        abort: inPit,
        ready: () => readyToCross(log),
        recover: () => toApproach(log),
        log
    });
    if (!carried) {
        return false;
    }
    return pullThrough(log);
}

export { HANDHOLD_RETURN };
