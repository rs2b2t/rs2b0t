import { EventSignal } from '../../../../execution/EventSignal.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Navigator } from '../../../../../event/webwalk/Navigator.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { settleScene } from '../../exec/prompts.js';
import { UPASS_AREAS, UPASS_CROSSINGS, type UpassCrossing } from './route.js';
import { UP_LOC } from './areas.js';
import { picksRailings, sitOutFall } from './railings.js';
import { verdictSince } from './verdict.js';

// Why: Resolve the current area once instead of repeatedly scoring distance, walls, and spent crossings.

/** Item-uses that are crossings: the loc carries no op the client can send. */
const USED_ON: Record<number, { item: number; name: string }> = {
    [UP_LOC.ROCKSWING_ANCHOR]: { item: 954, name: 'Rope' },
    3216: { item: 952, name: 'Spade' }
};

/** The level every area in the table sits on, the caverns. The platforms are `PLATFORM_LINKS`. */
const TABLE_LEVEL = 0;
/** How long a crossing gets to land once its script has spoken. */
const CROSS_MS = 12_000;
/** What a silent op gets; 3 ticks covers a teleport door end to end. */
const QUIET_MS = 1_800;

const here = (): { x: number; z: number; level: number } | null => Game.tile();

async function routes(from: { x: number; z: number; level: number }, to: Tile): Promise<boolean> {
    return (await Navigator.findPath(from, to, { policy: { useTeleports: false } })).ok;
}

/** Current walkable area, or null on blocked tiles such as the ledge column. */
export async function areaAt(me: { x: number; z: number; level: number }): Promise<string | null> {
    for (const area of UPASS_AREAS) {
        if (await routes(me, area.anchor)) {
            return area.area;
        }
    }
    return null;
}

/** The first crossing along the shortest chain of areas from `from` to `goal`, or null when there is none; `picks` false leaves out the two Thieving 50 railings. */
export function chainFrom(from: string, goal: string, stage = 3, picks = true): UpassCrossing | null {
    if (from === goal) {
        return null;
    }
    const seen = new Set<string>([from]);
    const crossings = UPASS_CROSSINGS.filter(edge => stage >= (edge.minStage ?? 0) && stage <= (edge.maxStage ?? Infinity)
        && (picks || edge.loc !== UP_LOC.RAILINGS_HARD));
    let frontier: { area: string; first: UpassCrossing }[] = [];
    for (const edge of crossings) {
        if (edge.from === from && !seen.has(edge.to)) {
            seen.add(edge.to);
            frontier.push({ area: edge.to, first: edge });
        }
    }
    while (frontier.length > 0) {
        const hit = frontier.find(step => step.area === goal);
        if (hit) {
            return hit.first;
        }
        const next: { area: string; first: UpassCrossing }[] = [];
        for (const step of frontier) {
            for (const edge of crossings) {
                if (edge.from === step.area && !seen.has(edge.to)) {
                    seen.add(edge.to);
                    next.push({ area: edge.to, first: step.first });
                }
            }
        }
        frontier = next;
    }
    return null;
}

/** Send the crossing's op, or use the item it wants on the loc. */
async function operate(edge: UpassCrossing, log: (m: string) => void): Promise<boolean> {
    const loc = Locs.query().where(l => l.id === edge.loc && edge.at.equals(l.tile())).within(8).nearest();
    if (!loc) {
        log(`pass: loc ${edge.loc} is not in the scene from (${here()?.x},${here()?.z})`);
        return false;
    }
    const use = USED_ON[edge.loc];
    if (use) {
        const item = Inventory.items().find(inv => inv.id === use.item);
        if (!item) {
            log(`pass: the crossing at (${edge.stand.x},${edge.stand.z}) wants a ${use.name} and the pack has none`);
            return false;
        }
        return item.useOn(loc);
    }
    return loc.interact(edge.op);
}

/**
 * Take one crossing out of the current area toward `dest`.
 * Returns 'crossed' when the area changed, 'same' when it did not, and 'nowhere' when there is no chain.
 */
export async function crossOnce(dest: Tile, log: (m: string) => void, stage = 3): Promise<'crossed' | 'same' | 'nowhere' | 'refused'> {
    const me = here();
    if (!me) {
        return 'nowhere';
    }
    // Why: every area in the table is level 0, so on the level-1 platforms no anchor matches and the "off the graph" branch would walk at level-0 anchors from level 1. `PLATFORM_LINKS` covers up there.
    if (me.level !== TABLE_LEVEL || dest.level !== TABLE_LEVEL) {
        return 'nowhere';
    }
    const from = await areaAt(me);
    if (from === null) {
        // Why: standing on a tile the pack calls blocked, so nothing about the graph applies until the nearest anchor puts you back on it.
        log(`pass: (${me.x},${me.z}) is not on the walkable graph — stepping back onto it`);
        for (const area of UPASS_AREAS) {
            if (EventSignal.pending()) return 'refused';
            if (await Traversal.walkResilient(area.anchor, { radius: 2, attempts: 1, timeoutMs: 15_000 })) {
                return 'crossed';
            }
        }
        return 'nowhere';
    }
    const goal = await areaAt(dest);
    if (goal === null) {
        log(`pass: (${dest.x},${dest.z}) is in no area the route knows`);
        return 'nowhere';
    }
    if (from === goal) {
        return 'nowhere';
    }
    const edge = chainFrom(from, goal, stage, picksRailings());
    if (!edge) {
        log(`pass: no chain of crossings from ${from} to ${goal}`);
        return 'nowhere';
    }
    log(`pass: in ${from}, heading for ${goal} — ${edge.op} ${edge.loc} from (${edge.stand.x},${edge.stand.z}), lands (${edge.lands.x},${edge.lands.z}) in ${edge.to}`);
    if (!(await Traversal.walkResilient(edge.stand, { radius: 0, attempts: 1, timeoutMs: 20_000 }))) {
        log(`pass: could not stand on (${edge.stand.x},${edge.stand.z})`);
        return 'same';
    }
    const mark = GameMessages.mark();
    if (!(await operate(edge, log))) {
        return 'same';
    }
    // Why: the script says what it did in the tick the op resolves, and only a crossing is worth waiting out.
    await Execution.delayUntil(() => verdictSince(mark) !== null, QUIET_MS);
    const said = verdictSince(mark);
    if (said === 'refused' || said === 'failed') {
        await sitOutFall(edge.loc, mark);
        log(`pass: ${edge.op} ${edge.loc} ${said} — ${GameMessages.since(mark).map(m => m.text).slice(-2).join(' / ')}`);
        return said === 'refused' ? 'refused' : 'same';
    }
    // Why: `delayUntil` polls every frame and can't await, so watch the landing tile and ask the area once after.
    await Execution.delayUntil(() => {
        const t = here();
        return verdictSince(mark) === 'failed' || verdictSince(mark) === 'refused'
            || (t !== null && t.x === edge.lands.x && t.z === edge.lands.z && t.level === edge.lands.level);
    }, edge.loc === UP_LOC.LEDGE || edge.loc === UP_LOC.PIPE_AREA2 ? 30_000
        : said === 'crossing' || edge.loc === UP_LOC.ROCKSWING_ANCHOR || edge.loc === UP_LOC.ROCK_BRIDGE ? CROSS_MS : QUIET_MS);
    if (!(await sitOutFall(edge.loc, mark))) await settleScene();
    const now = here() ?? me;
    const landed = await areaAt(now);
    if (landed === edge.to) {
        log(`pass: ${edge.op} ${edge.loc} → (${now.x},${now.z}), now in ${landed}`);
        return 'crossed';
    }
    log(`pass: ${edge.op} ${edge.loc} left the character in ${landed ?? 'no area'} at (${now.x},${now.z}), wanted ${edge.to}`
        + ` — it said: ${GameMessages.since(mark).map(m => m.text).slice(-3).join(' / ') || 'nothing'}`);
    return 'same';
}
