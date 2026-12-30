import { actions, reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import type { DangerZoneRect } from '../../../../../event/webwalk/data/dangerZones.js';
import { WalkExecutor } from '../../../../../event/webwalk/WalkExecutor.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import {
    HM_NPC, HM_THIRD_LEVEL_CARTS, LANE, TRACK, cheb, headingOf, laneGo, laneHit, laneSouthOf, onThirdLevel, onTrackSouth, trackGo
} from './areas.js';
import { eatAt, hitpoints, runOn } from './body.js';

type Log = (m: string) => void;

const LANE_TRIES = 3;
/** The lane cart's cycle is twelve ticks; one wait gets several. */
const LANE_WATCH_MS = 40_000;
/** From either wait tile the cart is within five tiles, so this long unseen is the client's view failing. */
const LANE_UNSEEN_MS = 20_000;
/** Under this no crossing starts: a crossing gone wrong costs a few shoves of 0 to 2. */
const LANE_LOW_HP = 12;
const TRACK_WATCH_MS = 90_000;
/** Eat line on the third level's crossings. */
export const CROSS_EAT_AT = 20;

function same(a: WorldTile | null, b: WorldTile): boolean {
    return a !== null && a.x === b.x && a.z === b.z && a.level === b.level;
}

function cartAt(id: number, within: number): WorldTile | null {
    return Npcs.query().where(n => n.id === id).within(within).nearest()?.networkTile() ?? null;
}

/** The third level's carts where they stand, as single-tile zones the walker routes round. */
function cartZones(): DangerZoneRect[] {
    const here = Game.tile();
    if (!here || !onThirdLevel(here)) return [];
    return Npcs.query().where(n => HM_THIRD_LEVEL_CARTS.includes(n.id)).within(32).results()
        .map(n => n.networkTile()).map(t => ({ minX: t.x, maxX: t.x, minZ: t.z, maxZ: t.z, level: 0 }));
}

/** The tiles the lane's cart shoves from. */
export const LANE_ZONES: readonly DangerZoneRect[] = [
    { minX: LANE.X, maxX: LANE.X, minZ: LANE.SOUTH_Z, maxZ: LANE.NORTH_Z, level: 0 },
    { minX: LANE.X - 1, maxX: LANE.X - 1, minZ: LANE.SOUTH_Z, maxZ: LANE.SOUTH_Z, level: 0 }
];

function noRoute(): boolean {
    return WalkExecutor.lastOutcome === 'unreachable' || WalkExecutor.lastOutcome === 'failed';
}

// Why: the walker has no transports into the mine and may hold no ground for it, so a walk it cannot plan falls back to the client's own walk in the loaded scene.

/** A walk inside the mine: the walker with `zones` avoided, else the client's walk. */
export async function walkInMine(to: Tile, log: Log, zones: readonly DangerZoneRect[] = [], timeoutMs = 60_000): Promise<boolean> {
    if (await WalkExecutor.walkTo(to, { radius: 0, timeoutMs, avoidZones: zones, log })) return same(Game.tile(), to);
    if (!noRoute()) return same(Game.tile(), to);
    return stepTo(to, timeoutMs);
}

/** A walk on the third level round the lane and the carts; without a route round them, round the carts alone. */
export async function walkAvoiding(to: Tile, log: Log, timeoutMs = 60_000): Promise<boolean> {
    const carts = cartZones();
    if (await WalkExecutor.walkTo(to, { radius: 0, timeoutMs, avoidZones: [...LANE_ZONES, ...carts], log })) return same(Game.tile(), to);
    if (!noRoute()) return same(Game.tile(), to);
    return walkInMine(to, log, carts, timeoutMs);
}

// Why: the crossings are a few tiles each, timed to the tick on the cart's cycle, so each leg is one client walk to a tile whose shortest path is the one wanted.

/** One client walk to a tile of the loaded scene; true when it ends there. */
export async function stepTo(to: WorldTile, ms: number): Promise<boolean> {
    const local = reader.toLocal(to.x, to.z);
    if (!local || !actions.walkTo(local.lx, local.lz)) return false;
    const deadline = performance.now() + ms;
    let last = Game.tile();
    let still = performance.now();
    while (performance.now() < deadline) {
        await Execution.delay(100);
        const cur = Game.tile();
        if (same(cur, to)) return true;
        if (cur && last && cur.x === last.x && cur.z === last.z) {
            if (performance.now() - still > 2000) break;
        } else {
            last = cur;
            still = performance.now();
        }
    }
    return same(Game.tile(), to);
}

/** Off the tiles the lane's cart shoves from, to the wait tile of the side the account stands nearer; true once off them. */
export async function laneOff(log: Log): Promise<boolean> {
    for (let i = 0; i < LANE_TRIES; i++) {
        const here = Game.tile();
        if (!here || !laneHit(here)) return true;
        let south = laneSouthOf(here);
        const cart = cartAt(HM_NPC.LANE_CART, 20);
        if (cart && cart.x === LANE.X && here.x === LANE.X) {
            // Not toward the cart: it stands between the account and that end.
            if (!south && cart.z > here.z) south = true;
            else if (south && cart.z < here.z) south = false;
        }
        const to = south ? LANE.SOUTH_WAIT : LANE.NORTH_WAIT;
        log(`hauntedmine: off the lane's cart's tiles from (${here.x},${here.z}) to (${to.x},${to.z})`);
        await walkAvoiding(to, log, 5000);
    }
    const t = Game.tile();
    return !!t && !laneHit(t);
}

/** Until `laneGo` lets the crossing start, reading the cart every tick; a cart out of sight long enough lets it go. */
async function laneWatch(log: Log): Promise<boolean> {
    const deadline = performance.now() + LANE_WATCH_MS;
    let last = cartAt(HM_NPC.LANE_CART, 20);
    let seenAt = performance.now();
    while (performance.now() < deadline) {
        await Execution.delayTicks(1);
        const now = cartAt(HM_NPC.LANE_CART, 20);
        if (now) {
            seenAt = performance.now();
        } else if (performance.now() - seenAt > LANE_UNSEEN_MS) {
            log("hauntedmine: the lane's cart has not been in sight for 20s: crossing anyway");
            return true;
        }
        if (now && now.x === LANE.X && laneGo(true, now.z, headingOf(last, now))) return true;
        last = now;
    }
    log("hauntedmine: the lane's cart never came down for the crossing in 40s");
    return false;
}

/**
 * Crosses the lift ladder's lane to the north side or the south: off the cart's tiles, to the side's wait tile, the wait for the
 * cart coming down to its south end, then the run past it. False leaves the account off the lane on whichever side it ended.
 */
export async function crossLane(north: boolean, log: Log): Promise<boolean> {
    await runOn();
    for (let i = 0; i < LANE_TRIES; i++) {
        if (!(await laneOff(log))) continue;
        const here = Game.tile();
        if (!here) return false;
        if (laneSouthOf(here) !== north) return true;
        const { hp, max } = hitpoints();
        if (max > 0 && hp <= LANE_LOW_HP) {
            log(`hauntedmine: ${hp}/${max} hitpoints: no crossing of the lane`);
            return false;
        }
        await eatAt(CROSS_EAT_AT);
        const wait = north ? LANE.SOUTH_WAIT : LANE.NORTH_WAIT;
        const end = north ? LANE.NORTH_WAIT : LANE.SOUTH_WAIT;
        if (!same(Game.tile(), wait) && !(await walkAvoiding(wait, log, 20_000))) {
            log(`hauntedmine: the lane's wait tile (${wait.x},${wait.z}) was not reached`);
            continue;
        }
        if (!(await laneWatch(log))) return false;
        // Why: 2738,4529 is never looked at by the cart, and from it each leg's shortest path is the lane itself, never the tile the cart waits on.
        const crossed = (await stepTo(LANE.SAFE_MID, 3000)) && (await stepTo(end, 4000));
        if (crossed) {
            log(`hauntedmine: across the lift ladder's lane to (${end.x},${end.z})`);
            return true;
        }
        const t = Game.tile();
        log(`hauntedmine: the lane's crossing stopped at (${t?.x},${t?.z}) (try ${i + 1} of ${LANE_TRIES})`);
    }
    await laneOff(log);
    const t = Game.tile();
    return !!t && laneSouthOf(t) !== north && !laneHit(t);
}

async function trackWatch(south: boolean, second: boolean, log: Log): Promise<boolean> {
    const deadline = performance.now() + TRACK_WATCH_MS;
    let last = cartAt(HM_NPC.TRACK_CART, 30);
    while (performance.now() < deadline) {
        await Execution.delayTicks(1);
        const now = cartAt(HM_NPC.TRACK_CART, 30);
        if (trackGo(south, second, !!now && !!last, now?.z ?? 0, headingOf(last, now))) return true;
        last = now;
    }
    log('hauntedmine: the cart never cleared the track for the crossing in 90s');
    return false;
}

/**
 * Crosses the fungus track to the side of `stand` in two legs, an alcove between, each started on the cart's cycle: to the wait tile
 * beside the track's end, the run into the alcove, the wait there while the cart goes by, the run out.
 */
export async function crossTrack(stand: Tile, log: Log): Promise<boolean> {
    const south = onTrackSouth(stand);
    const wait = south ? TRACK.NORTH_WAIT : TRACK.SOUTH_WAIT;
    const alcove = south ? TRACK.SOUTH_ALCOVE : TRACK.NORTH_ALCOVE;
    const out = south ? stand : TRACK.NORTH_WAIT;
    if (!same(Game.tile(), wait) && !same(Game.tile(), alcove)
        && !(await WalkExecutor.walkTo(wait, { radius: 0, timeoutMs: 60_000, log }))) {
        log(`hauntedmine: the track's wait tile (${wait.x},${wait.z}) was not reached`);
        return false;
    }
    await runOn();
    if (!same(Game.tile(), alcove)) {
        if (!(await trackWatch(south, false, log))) return false;
        if (!(await stepTo(alcove, 6000))) {
            log(`hauntedmine: the track's alcove (${alcove.x},${alcove.z}) was not reached`);
            return false;
        }
    }
    if (!(await trackWatch(south, true, log))) return false;
    log(`hauntedmine: the cart has gone by: out of the alcove to (${out.x},${out.z})`);
    return (await stepTo(out, 8000)) || cheb(Game.tile() ?? out, out) <= 1;
}
