import { reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import type Tile from '../../../../../geometry/Tile.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { clearBoxes, driveBoxes, findSceneTarget, settleScene } from '../../exec/prompts.js';
import {
    EDGES, HM_TILE, POCKETS, cheb, crossesLane, crossesTrack, inHauntedPocket, laneHit, laneSouthOf, nearLane, onThirdLevel, route,
    type HmEdge, type PocketName
} from './areas.js';
import { CROSS_EAT_AT, crossLane, crossTrack, laneOff, walkAvoiding, walkInMine } from './lane.js';
import { eatAt, legFloor } from './body.js';

type Log = (m: string) => void;

/** How long a join gets to move the account: a crawl's delay and teleport, a ladder's climb, the lift's forcemoves. */
const HOP_MS = 20_000;
/** The longest walk through the joins, the fungus caves to the cart's end, is eight. */
const MAX_HOPS = 16;
const WALK_TRIES = 4;
/** The flood that tells the pockets apart covers the loaded scene. */
const FLOOD_STEPS = 12_000;
const FLOOD_RANGE = 88;

/** The pocket a tile stands in: outside for any tile the walker reaches, else the pocket whose landmark its ground reaches; null for none. */
export function pocketAt(t: WorldTile | null): PocketName | null {
    if (!t) return null;
    if (!inHauntedPocket(t)) return 'outside';
    const reaches = Reachability.routeProbe(t, FLOOD_STEPS);
    for (const p of POCKETS) {
        if (p.mark.level === t.level && cheb(t, p.mark) <= FLOOD_RANGE && reaches(p.mark)) return p.name;
    }
    // Why: the flood covers only the loaded scene, so a pocket whose landmark lies past its edge is the nearest landmark no flood can disprove.
    const unseen = POCKETS.filter(p => p.mark.level === t.level && cheb(t, p.mark) <= FLOOD_RANGE && !reader.toLocal(p.mark.x, p.mark.z))
        .sort((a, b) => cheb(t, a.mark) - cheb(t, b.mark));
    return unseen[0]?.name ?? null;
}

/** The pocket the account stands in, once more after a tick when the scene is still loading. */
export async function where(): Promise<PocketName | null> {
    const first = pocketAt(Game.tile());
    if (first !== null) return first;
    await settleScene();
    return pocketAt(Game.tile());
}

function said(mark: number): string {
    return GameMessages.since(mark).map(m => m.text).join(' | ');
}

function same(a: WorldTile | null, b: WorldTile): boolean {
    return a !== null && a.x === b.x && a.z === b.z && a.level === b.level;
}

async function walkOnce(stand: Tile, log: Log): Promise<boolean> {
    const here = Game.tile();
    if (!here) return false;
    if (onThirdLevel(here)) return walkAvoiding(stand, log);
    if (!inHauntedPocket(here) && !inHauntedPocket(stand)) {
        return Traversal.walkResilient(stand, { radius: 0, attempts: 3, timeoutMs: 600_000, log });
    }
    return walkInMine(stand, log, [], 90_000);
}

// Why: a walk across the third level's lane or track is timed on the cart first; walked like open ground the cart shoves the account the length of it.

/** Walks to a join's stand; `floor` asks the leg floor, which a way out never does: a way out eats as it goes. */
export async function walkStand(stand: Tile, log: Log, floor = true): Promise<boolean> {
    for (let i = 0; i < WALK_TRIES; i++) {
        const here = Game.tile();
        if (!here) return false;
        if (same(here, stand)) return true;
        if (onThirdLevel(here) && laneHit(here) && !(await laneOff(log))) return false;
        const cur = Game.tile() ?? here;
        if (crossesLane(cur, stand)) {
            if (!(await crossLane(!laneSouthOf(stand), log))) return false;
            continue;
        }
        if (crossesTrack(cur, stand)) {
            if (!(await crossTrack(stand, log))) return false;
            continue;
        }
        if (floor && !legFloor(log)) return false;
        if (!floor) await eatAt(CROSS_EAT_AT);
        if ((await walkOnce(stand, log)) && same(Game.tile(), stand)) return true;
        await Execution.delay(2000);
    }
    const end = Game.tile();
    return !!end && end.level === stand.level && cheb(end, stand) <= 1;
}

/** Works one join and waits for the account to stand in the pocket it leads to. */
export async function hop(e: HmEdge, log: Log, floor = true): Promise<boolean> {
    if (e.stand && !e.direct && !(await walkStand(e.stand, log, floor))) {
        const t = Game.tile();
        log(`hauntedmine: the stand (${e.stand.x},${e.stand.z}) of '${e.op}' (${e.from} to ${e.to}) was not reached from (${t?.x},${t?.z})`);
        return false;
    }
    const loc = await findSceneTarget(() => Locs.query().action(e.op).where(l => l.id === e.loc && cheb(l.tile(), e.at) <= 2).nearest(), 4);
    if (!loc) {
        log(`hauntedmine: no '${e.op}' loc ${e.loc} at (${e.at.x},${e.at.z}) from ${e.from}`);
        return false;
    }
    await clearBoxes();
    const mark = GameMessages.mark();
    if (!(await loc.interact(e.op))) {
        log(`hauntedmine: '${e.op}' on loc ${e.loc} was not sent`);
        return false;
    }
    const arrived = (): boolean => pocketAt(Game.tile()) === e.to;
    if (!(await driveBoxes(arrived, HOP_MS)) && !(await Execution.delayUntil(arrived, 2000))) {
        const t = Game.tile();
        log(`hauntedmine: '${e.op}' at (${e.at.x},${e.at.z}) did not take the account from ${e.from} to ${e.to} (it is at (${t?.x},${t?.z}), in ${pocketAt(t)}; the server said '${said(mark)}')`);
        return false;
    }
    await settleScene();
    // The crumbled fungus's box, if one was carried out through a tunnel.
    await clearBoxes();
    return true;
}

/** Walks the joins from wherever the account is to the goal pocket. */
export async function navTo(goal: PocketName, log: Log, floor = true): Promise<boolean> {
    for (let n = 0; n < MAX_HOPS; n++) {
        const here = await where();
        if (here === goal) return true;
        const t = Game.tile();
        if (here === null || !t) {
            log(`hauntedmine: (${t?.x},${t?.z}) is in no pocket the module knows`);
            return false;
        }
        if (here === 'outside' && cheb(t, HM_TILE.ZEALOT) > 30
            && !(await Traversal.walkResilient(HM_TILE.ZEALOT_STAND, { radius: 3, attempts: 3, timeoutMs: 900_000, log }))) {
            log('hauntedmine: the ridge was not reached');
            return false;
        }
        const path = route(here, goal, e => e.needs === undefined || Inventory.countById(e.needs) > 0);
        if (path.length === 0) {
            log(`hauntedmine: no way from ${here} to ${goal}`);
            return false;
        }
        if (!(await hop(path[0], log, floor))) return false;
    }
    return (await where()) === goal;
}

/** Out of the cart's reach when the way out failed by the lane: off its tiles and, from the south side, down the lift ladder beside it. */
async function laneRetreat(log: Log): Promise<boolean> {
    const here = Game.tile();
    if (!here || !nearLane(here)) return true;
    await laneOff(log);
    const now = Game.tile();
    if (!now || !laneSouthOf(now)) return !!now && !laneHit(now);
    const down = EDGES.find(e => e.from === 'mid2A' && e.to === 'lowLift')!;
    log(`hauntedmine: the lane holds the account at (${now.x},${now.z}): down the lift ladder out of the cart's reach`);
    return hop(down, log, false);
}

/** The way out of the mine and the ridge's pockets, to the walker's side of the ridge cart. */
export async function leaveMine(log: Log): Promise<boolean> {
    if (await navTo('outside', log, false)) return true;
    const here = Game.tile();
    if (here && nearLane(here)) await laneRetreat(log);
    return false;
}
