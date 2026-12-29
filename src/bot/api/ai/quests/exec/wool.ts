import { Execution } from '../../../execution/Execution.js';
import { Reachability } from '../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../geometry/Tile.js';
import { findSceneTarget } from '../../../walking/Reach.js';
import { Traversal } from '../../../walking/Traversal.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import type { QuestSnapshot, QuestStep } from '../engine/types.js';

export const UNSHEARED_SHEEP_ID = 43;

// Why: one shear in four fails and another player may have been faster, and no wool follows either answer.
const NO_WOOL = /manages to get away from you|already been shorn/i;

export interface WoolSites {
    pen: Tile;
    wheelStand: Tile;
    shearsSpawn: Tile;
    spinLabel: string;
}

const WOOL_SHOP = { npc: 'Aemad', anchor: new Tile(2613, 3293, 0) };

// Why: Aemad keeps 30 balls at 2 to 3 gp each, and shearing and spinning 20 takes minutes; from Lumbridge the way to Ardougne and back costs more than that.
// Why: `noProgress` tells that the last purchase brought nothing, and then the sheep are the way.

/** Buy the balls in East Ardougne when it is nearer than the sheep; null otherwise. */
export function buyWool(snap: QuestSnapshot, need: number, pen: Tile): Extract<QuestStep, { kind: 'buy' }> | null {
    const here = snap.tile;
    if (!here || here.z >= 6400 || snap.noProgress > 0 || need <= 0 || (snap.inv.get('wool') ?? 0) > 0) {
        return null;
    }
    const away = (to: Tile): number => Math.max(Math.abs(here.x - to.x), Math.abs(here.z - to.z));
    return away(WOOL_SHOP.anchor) < away(pen) ? { kind: 'buy', item: 'Ball of wool', qty: need, shop: WOOL_SHOP, estGp: need * 5 } : null;
}

async function shearOne(pen: Tile, log: (m: string) => void): Promise<boolean> {
    const before = Inventory.count('Wool');
    const sheep = Npcs.query()
        .name('Sheep')
        .within(8)
        .where(n => n.id === UNSHEARED_SHEEP_ID && Reachability.canReach(n.tile(), { adjacentOk: true }))
        .nearest();
    if (!sheep) {
        await Traversal.walkResilient(pen, { radius: 2, attempts: 2, timeoutMs: 60_000, log });
        return false;
    }
    const shears = Inventory.first('Shears');
    log('shearing a sheep for its wool');
    const mark = GameMessages.mark();
    if (!shears || !(await shears.useOn(sheep))) {
        return false;
    }
    const gained = () => Inventory.count('Wool') > before;
    await Execution.delayUntil(() => gained() || GameMessages.sawSince(mark, NO_WOOL), 6000);
    return gained();
}

/** @see docs/decisions/level-change-lag.md, a wheel on an upper floor reads empty for a tick. */
async function spinAllWool(wheelStand: Tile, log: (m: string) => void): Promise<boolean> {
    const ballsBefore = Inventory.count('Ball of wool');
    if (!ChatDialog.isMakeMenu()) {
        const findWheel = () => Locs.query().name('Spinning wheel').action('Spin').within(8).nearest();
        let wheel = findWheel();
        if (!wheel) {
            if (!(await Traversal.walkResilient(wheelStand, { radius: 2, attempts: 3, timeoutMs: 300_000, log }))) return false;
            wheel = await findSceneTarget(findWheel);
            if (!wheel) return false;
        }
        log('spinning wool into a ball at the spinning wheel');
        if (!(await wheel.interact('Spin'))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => ChatDialog.isMakeMenu(), 8000))) {
            log('Spin menu never opened');
            return false;
        }
    }
    if (!(await ChatDialog.makeX('Wool', Inventory.count('Wool')))) {
        log(`Spin menu open but couldn't Make-X — products: [${ChatDialog.makeProducts().join(', ')}]`);
        return false;
    }
    let last = Inventory.count('Wool');
    let idle = 0;
    while (Inventory.count('Wool') > 0 && idle < 10) {
        await Execution.delayTicks(2);
        const now = Inventory.count('Wool');
        if (now < last) {
            last = now;
            idle = 0;
        } else {
            idle++;
        }
    }
    return Inventory.count('Ball of wool') > ballsBefore;
}

export function gatherWool(snap: QuestSnapshot, need: number, sites: WoolSites): QuestStep {
    if ((snap.inv.get('wool') ?? 0) >= need) {
        return { kind: 'custom', name: sites.spinLabel, run: log => spinAllWool(sites.wheelStand, log) };
    }
    if (!snap.inv.has('shears')) {
        return { kind: 'grabGround', item: 'Shears', anchor: sites.shearsSpawn };
    }
    return { kind: 'custom', name: 'shear a sheep', run: log => shearOne(sites.pen, log) };
}
