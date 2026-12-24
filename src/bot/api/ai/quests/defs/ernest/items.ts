import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GroundItems, type GroundItem } from '../../../../grounditems/GroundItems.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { findSceneTarget, promptLoc, settleScene, useOnLoc } from '../../exec/prompts.js';
import { healToFull } from '../waterfall.js';
import { EC_ID, EC_NAME, EC_TILE } from './areas.js';

const held = (id: number): number => Inventory.countById(id);

/** Walk to a ground spawn and take it. */
async function takeSpawn(id: number, name: string, at: Tile, log: (m: string) => void): Promise<boolean> {
    if (held(id) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(at, { radius: 1, attempts: 4, timeoutMs: 180_000, log }))) {
        log(`could not reach the ${name} spawn at (${at.x},${at.z},${at.level})`);
        return false;
    }
    const item = await findSceneTarget(() => GroundItems.query().name(name).within(6).nearest());
    if (!item) {
        log(`no ${name} on the ground at (${at.x},${at.z},${at.level})`);
        return false;
    }
    if (!(await item.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => held(id) > 0, 8000);
}

/** Dig the compost heap. `op1=Search` answers "I'm not looking through that with my hands!". The key is an oplocu with a spade, re-issued whenever none is held. */
async function digClosetKey(log: (m: string) => void): Promise<boolean> {
    if (held(EC_ID.CLOSET_KEY) > 0) {
        return true;
    }
    return useOnLoc(
        EC_ID.SPADE,
        { name: 'Compost heap', near: EC_TILE.COMPOST_STAND },
        [],
        () => held(EC_ID.CLOSET_KEY) > 0,
        log
    );
}

/** The 10 walkable tiles behind the closet door, from a flood of the pack. */
const CLOSET_BOX = { minX: 3108, maxX: 3112, minZ: 3366, maxZ: 3368 };

/** Pure, so `decide()` can branch on the snapshot tile without a client. */
export function inCloset(tile: { x: number; z: number; level: number } | null | undefined): boolean {
    return Boolean(tile) && tile!.level === 0
        && tile!.x >= CLOSET_BOX.minX && tile!.x <= CLOSET_BOX.maxX
        && tile!.z >= CLOSET_BOX.minZ && tile!.z <= CLOSET_BOX.maxZ;
}

// Why: the closet is a sealed 10-tile room, `open_and_close_door2` shuts the door behind whoever crosses it and `op1=Open` answers "The door is locked".
// Why: the key is the only way in and out, and it is never consumed.

/** Cross the closet door in the named direction. */
async function crossClosetDoor(want: 'in' | 'out', log: (m: string) => void): Promise<boolean> {
    const done = (): boolean => inCloset(Game.tile()) === (want === 'in');
    if (done()) {
        return true;
    }
    if (held(EC_ID.CLOSET_KEY) === 0) {
        log(`no key in the pack — cannot get ${want} of the closet`);
        return false;
    }
    return useOnLoc(
        EC_ID.CLOSET_KEY,
        { name: 'Door', near: want === 'in' ? EC_TILE.CLOSET_STAND : EC_TILE.CLOSET_INSIDE, within: 4 },
        [],
        done,
        log
    );
}

// Why: nothing routes out of the closet, so any leg that starts in there has to key its way out before it walks anywhere.
// Why: `decide()` calls this ahead of everything else, including the bank trip.

/** Key out of the closet before any leg that walks. */
export async function leaveCloset(log: (m: string) => void): Promise<boolean> {
    await Sustain.run();
    return crossClosetDoor('out', log);
}

/** The tube lies in the closet again 100 ticks after somebody took it. */
const TUBE_RESPAWN_MS = 70_000;
/** Two blows of the closet skeleton, at 3 hitpoints each, and some to spare. */
const CLOSET_HP = 10;

const tubeInCloset = (): GroundItem | null => GroundItems.query()
    .name(EC_NAME.RUBBER_TUBE)
    .where(item => inCloset(item.tile()))
    .nearest();

// Why: the skeleton attacks whoever stands in the closet but does not see through its shut door. The tube shows through it, so eating and waiting belong out here.

/** Stand fed at the closet door until the tube lies behind it. */
async function awaitTube(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(EC_TILE.CLOSET_STAND, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        log('could not reach the closet door');
        return false;
    }
    if (Skills.effective('hitpoints') < CLOSET_HP) {
        await healToFull(log, 'Closet door');
    }
    if (!(await findSceneTarget(tubeInCloset))) {
        log('somebody took the rubber tube, waiting outside the closet for its respawn');
        await Execution.delayUntil(() => tubeInCloset() !== null || EventSignal.pending(), TUBE_RESPAWN_MS);
    }
    return tubeInCloset() !== null;
}

/** Take the tube with a single click, which walks the three tiles to it as well. */
async function takeTube(log: (m: string) => void): Promise<boolean> {
    const tube = tubeInCloset();
    if (!tube || !(await tube.interact('Take'))) {
        log('the rubber tube was gone before it could be taken');
        return false;
    }
    await Execution.delayUntil(() => held(EC_ID.RUBBER_TUBE) > 0 || tubeInCloset() === null, 8000);
    // The ground item can vanish a tick before the pack shows it.
    return Execution.delayUntil(() => held(EC_ID.RUBBER_TUBE) > 0, 1200);
}

export async function fetchRubberTube(log: (m: string) => void): Promise<boolean> {
    if (held(EC_ID.RUBBER_TUBE) > 0) {
        return crossClosetDoor('out', log);
    }
    await Sustain.run();
    if (held(EC_ID.SPADE) === 0) {
        log('no spade in the pack — cannot dig the compost heap');
        return false;
    }
    if (!(await digClosetKey(log))) {
        log('the compost heap did not give up a key');
        return false;
    }
    await Sustain.run();
    if (!(await awaitTube(log))) {
        return false;
    }
    if (!(await crossClosetDoor('in', log))) {
        log('the closet door did not open to the key');
        return false;
    }
    const taken = await takeTube(log);
    // Leaving matters more than the tube; stranded in here, every later leg burns its budget failing to walk out.
    return (await crossClosetDoor('out', log)) && taken;
}

// Why: `[oploc1,hauntedfountain]` runs 2 `~chatplayer` lines before the `inv_add`, so the gauge only lands once the dialogue has been continued twice.
// Why: waiting on the item without driving the box never sees it, hence `promptLoc` over a bare op.
const BITTEN = /something in the water bites you/i;

// Why: `bitten` is the only proof the piranhas are alive; a search that never landed looks the same as one that did.
// Why: mistaking a reach refusal for a bite re-poisons the fountain.

/** Search the fountain; `bitten` means the piranhas are still alive. */
async function searchFountain(log: (m: string) => void): Promise<'gauge' | 'bitten' | 'unknown'> {
    for (let attempt = 0; attempt < 3; attempt++) {
        if (!(await Traversal.walkResilient(EC_TILE.FOUNTAIN_STAND, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
            log('could not reach the fountain stand');
            return 'unknown';
        }
        await settleScene();
        const mark = GameMessages.mark();
        const got = await promptLoc({
            name: 'Fountain',
            op: 'Search',
            near: EC_TILE.FOUNTAIN_STAND,
            expect: () => held(EC_ID.PRESSURE_GAUGE) > 0,
            expectMs: 12_000
        }, log);
        if (got) {
            return 'gauge';
        }
        if (GameMessages.sawSince(mark, BITTEN)) {
            return 'bitten';
        }
        log(`fountain search landed nothing — said: [${GameMessages.since(mark).map(m => m.text).join(' | ')}]`);
    }
    return 'unknown';
}

async function poisonFountain(log: (m: string) => void): Promise<boolean> {
    if (held(EC_ID.POISONED_FISH_FOOD) === 0) {
        if (!(await takeSpawn(EC_ID.POISON, EC_NAME.POISON, EC_TILE.POISON_SPAWN, log))) {
            return false;
        }
        await Sustain.run();
        if (!(await takeSpawn(EC_ID.FISH_FOOD, EC_NAME.FISH_FOOD, EC_TILE.FISH_FOOD_SPAWN, log))) {
            return false;
        }
        const poison = Inventory.items().find(i => i.id === EC_ID.POISON);
        const food = Inventory.items().find(i => i.id === EC_ID.FISH_FOOD);
        if (!poison || !food) {
            log('poison or fish food went missing before they could be combined');
            return false;
        }
        if (!(await poison.useOn(food))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => held(EC_ID.POISONED_FISH_FOOD) > 0, 8000))) {
            log('combining the poison and the fish food produced nothing');
            return false;
        }
    }
    await Sustain.run();
    // The pour runs a 5-tick message chain before the varp flips.
    return useOnLoc(
        EC_ID.POISONED_FISH_FOOD,
        { name: 'Fountain', near: EC_TILE.FOUNTAIN_STAND },
        [],
        () => held(EC_ID.POISONED_FISH_FOOD) === 0,
        log
    );
}

// Why: `%haunted_manor_fountain_poisoned` is unreadable, and a fountain poisoned on an earlier run hands the gauge straight over, so the search comes first.
// Why: the wrong guess costs one hitpoint.

/** Fetch the pressure gauge, poisoning the fountain if the search comes back bitten. */
export async function fetchPressureGauge(log: (m: string) => void): Promise<boolean> {
    if (held(EC_ID.PRESSURE_GAUGE) > 0) {
        return true;
    }
    await Sustain.run();
    const first = await searchFountain(log);
    if (first === 'gauge') {
        log('the fountain was already poisoned');
        return true;
    }
    log(first === 'bitten'
        ? 'piranhas are still alive — poisoning the fountain'
        : 'the fountain would not answer — poisoning it anyway');
    if (!(await poisonFountain(log))) {
        return held(EC_ID.PRESSURE_GAUGE) > 0;
    }
    // Why: the pour runs a 5-tick message chain before the varp flips, and a search that races it comes back bitten.
    // Why: the return reads the gauge; a false with the gauge in the pack sends the bot round again.
    await Execution.delayTicks(6);
    for (let attempt = 0; attempt < 3 && held(EC_ID.PRESSURE_GAUGE) === 0; attempt++) {
        await searchFountain(log);
    }
    // The gauge can land a tick after the op returns; without the wait a leg that worked reports failure.
    await Execution.delayUntil(() => held(EC_ID.PRESSURE_GAUGE) > 0, 5000);
    return held(EC_ID.PRESSURE_GAUGE) > 0;
}
