import { actions, reader } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Game } from '../../../../game/Game.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { safeRun, storeroomLegs } from './patrols.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { findSceneTarget, promptLoc } from '../../exec/prompts.js';
import { eatForRoom } from '../../exec/room.js';
import { ER_ITEM, ER_LOC, ER_TILE } from './areas.js';

const heldId = (id: number): number => Inventory.countById(id);

/** Open the kitchen drawers, then search the fake bottom for the Storeroom key. */
export async function takeStoreroomKey(log: (m: string) => void): Promise<boolean> {
    if (heldId(ER_ITEM.STOREROOM_KEY.id) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(ER_TILE.KITCHEN_DRAWERS, { radius: 2, attempts: 3, timeoutMs: 240_000, log }))) {
        return false;
    }
    const shut = await findSceneTarget(() => Locs.query().where(loc => loc.id === ER_LOC.KITCHEN_DRAWERS).action('Open').within(6).nearest());
    if (shut) {
        if (!(await shut.interact('Open'))) {
            return false;
        }
        await Execution.delayUntil(
            () => Locs.query().where(loc => loc.id === ER_LOC.KITCHEN_DRAWERS_OPEN).within(6).nearest() !== null,
            8000
        );
    }
    // Why: with a full pack the search only shows the key, and every search after it says the same.
    if (!(await eatForRoom(1, 'the Storeroom key', log))) {
        return false;
    }
    return promptLoc(
        {
            name: 'Kitchen Drawers',
            op: 'Search',
            near: ER_TILE.KITCHEN_DRAWERS,
            id: ER_LOC.KITCHEN_DRAWERS_OPEN,
            within: 6,
            expect: () => heldId(ER_ITEM.STOREROOM_KEY.id) > 0
        },
        log
    );
}

// Why: the door reads the key out of the pack, so a spent key is the only client-visible proof the unlock landed; the stage varp is not transmitted.

/** Unlock the Storeroom Door from the corridor south of it. */
export async function unlockStoreroom(log: (m: string) => void): Promise<boolean> {
    if (heldId(ER_ITEM.STOREROOM_KEY.id) === 0) {
        log('no Storeroom key in the pack');
        return false;
    }
    if (!(await Traversal.walkResilient(ER_TILE.STOREROOM_DOOR_OUT, { radius: 1, attempts: 3, timeoutMs: 240_000, log }))) {
        return false;
    }
    return promptLoc(
        {
            name: 'Storeroom Door',
            op: 'Open',
            near: ER_TILE.STOREROOM_DOOR_OUT,
            id: ER_LOC.STOREROOM_DOOR,
            within: 4,
            expect: () => heldId(ER_ITEM.STOREROOM_KEY.id) === 0
        },
        log
    );
}

function guardTiles(ids: number[]) {
    return new Map(Npcs.all().filter(npc => ids.includes(npc.id)).map(npc => [npc.id, npc.networkTile()]));
}

export async function takeGoutweed(log: (m: string) => void): Promise<boolean> {
    if (heldId(ER_ITEM.GOUTWEED.id) > 0) return true;
    const here = reader.serverTile();
    if (!here) return false;

    const crateStand = storeroomLegs[2].tiles.at(-1)!;
    if (crateStand.equals(here)) {
        const crate = Locs.query().where(loc => loc.id === ER_LOC.GOUTWEED_CRATE && ER_TILE.GOUTWEED_CRATE.equals(loc.tile())).action('Search').nearest();
        return !!crate && await crate.interact('Search') && Execution.delayUntilTicks(() => heldId(ER_ITEM.GOUTWEED.id) > 0, 8);
    }

    for (const leg of storeroomLegs) {
        const offset = leg.tiles.findIndex(tile => tile.equals(here));
        if (offset < 0 || offset === leg.tiles.length - 1) continue;
        const remaining = leg.tiles.slice(offset);
        const target = remaining.at(-1)!;
        const ticks = Math.ceil((remaining.length - 1) / 2);
        log(`waiting for a patrol window to ${target}`);
        const ready = await Execution.delayUntilTicks(() => Game.energy() >= 2 * ticks || EventSignal.pending(), 180);
        if (!ready || EventSignal.pending()) return false;
        if (!Game.runEnabled() && (!actions.setRun(true) || !await Execution.delayUntilTicks(() => Game.runEnabled(), 5))) return false;

        let previous = guardTiles(leg.guards);
        for (let wait = 0; wait < 120; wait++) {
            await Execution.delayTicks(1);
            const at = reader.serverTile();
            if (!at || !remaining[0].equals(at) || EventSignal.pending() || !Game.runEnabled()) return false;
            const current = guardTiles(leg.guards);
            if (safeRun(leg.guards, remaining, previous, current)) {
                log(`running to ${target}`);
                if (!await DirectNavigator.walk(target)) return false;
                return Execution.delayUntilTicks(() => {
                    const arrived = reader.serverTile();
                    return !!arrived && target.equals(arrived);
                }, ticks + 4);
            }
            previous = current;
        }
        log('no safe crossing observed during the patrol watch');
        return false;
    }
    return Traversal.walkResilient(storeroomLegs[0].tiles[0], { radius: 0, attempts: 3, timeoutMs: 240_000, log });
}

/** Take the parrot back out from under the torture rack. */
export function retrieveParrot(log: (m: string) => void): Promise<boolean> {
    return promptLoc(
        {
            name: 'Rack',
            op: 'Search',
            near: ER_TILE.RACK,
            id: ER_LOC.RACK,
            within: 6,
            expect: () => heldId(ER_ITEM.DRUNK_PARROT.id) > 0
        },
        log
    );
}
