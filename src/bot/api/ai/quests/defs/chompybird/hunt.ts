import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { findSceneTarget, settleScene } from '../../exec/prompts.js';
import {
    ANY_BELLOWS,
    BELLOWS_IDS,
    CB_ID,
    CB_LOC,
    CB_LOC_ID,
    CB_NAME,
    CB_NPC,
    CB_TILE,
    inBaitZone
} from './areas.js';
import { walkTo } from './arrows.js';
import { clearBox } from './dialogue.js';
import { ownToadPresent, pickBaitTile, pickOwnBird, pickOwnCarcass, type ChompyView } from './own.js';
import Tile from '../../../../../geometry/Tile.js';

const held = (id: number): number => Inventory.countById(id);
const heldBellows = (): number | null => ANY_BELLOWS.find(id => held(id) > 0) ?? null;
const heldFilledBellows = (): number | null => BELLOWS_IDS.find(id => held(id) > 0) ?? null;

/** Rantz misses every shot he takes, and the miss is what moves the quest on. */
const RANTZ_MISSED = /rantz keeps missing|de'ese arrows are rubbish/i;

// Why: The chest refuses replacements while bellows are banked, so that message triggers a bank trip.

/** Set once the chest has said the account already owns a pair. */
export const ChestState = { refused: false };

const CHEST_EMPTY = /find nothing in the ogre chest/i;

// Why: the chest's `Unlock` is a strength roll that drains a level when it fails, so one attempt proves nothing about the rock.

/** Lift the rock and search the ogre chest for the bellows. */
export async function openChest(log: (m: string) => void): Promise<boolean> {
    if (heldBellows() !== null) {
        return true;
    }
    if (!(await walkTo(CB_TILE.CHEST, 3, log))) {
        return false;
    }
    const mark = GameMessages.mark();
    for (let attempt = 0; attempt < 6 && heldBellows() === null; attempt++) {
        await settleScene();
        await clearBox();
        if (GameMessages.sawSince(mark, CHEST_EMPTY)) {
            ChestState.refused = true;
            log('the chest is empty — the account already owns a pair of bellows');
            return false;
        }
        const open = Locs.query().where(l => l.id === CB_LOC_ID.CHEST_OPEN).within(8).nearest();
        if (open) {
            if (!(await open.interact('Search'))) {
                return false;
            }
            await Execution.delayUntil(
                () => heldBellows() !== null || GameMessages.sawSince(mark, CHEST_EMPTY),
                8000
            );
            continue;
        }
        const locked = Locs.query().where(l => l.id === CB_LOC_ID.CHEST).within(8).nearest();
        if (!locked) {
            log(`no ogre chest at (${CB_TILE.CHEST.x},${CB_TILE.CHEST.z})`);
            return false;
        }
        if (!(await locked.interact('Unlock'))) {
            return false;
        }
        await Execution.delayUntil(
            () => Locs.query().where(l => l.id === CB_LOC_ID.CHEST_OPEN).within(8).exists(),
            8000
        );
    }
    await clearBox();
    if (heldBellows() === null) {
        log('the ogre chest gave up no bellows — the account may already own a pair');
        return false;
    }
    return true;
}

// Why: the pool is a block of unwalkable floor, and `nearest()` picks a bubble in the middle with no cardinally adjacent tile, so the op is sent, accepted and never lands.

/** Suck a full charge of swamp gas into the bellows. */
async function fillBellows(log: (m: string) => void): Promise<boolean> {
    if (held(CB_ID.BELLOWS3) > 0) {
        return true;
    }
    const id = heldBellows();
    if (id === null) {
        log('no ogre bellows to fill');
        return false;
    }
    if (!(await walkTo(CB_TILE.SWAMP, 2, log))) {
        return false;
    }
    const bubbles = await findSceneTarget(() => Locs.query()
        .name(CB_LOC.BUBBLES)
        .where(l => l.tile().distanceTo(CB_TILE.BUBBLE) <= 1)
        .within(6)
        .nearest());
    const bellows = Inventory.items().find(i => i.id === id);
    if (!bubbles || !bellows) {
        log(`no usable Swamp bubbles beside (${CB_TILE.SWAMP.x},${CB_TILE.SWAMP.z})`);
        return false;
    }
    if (!(await bellows.useOn(bubbles))) {
        return false;
    }
    return Execution.delayUntil(() => held(CB_ID.BELLOWS3) > 0, 10_000);
}

// Why: a toad standing in the pool can't be reached, so a failed inflate tries the next one out.

async function inflateOne(pick: number, log: (m: string) => void): Promise<boolean> {
    if (heldFilledBellows() === null && !(await fillBellows(log))) {
        return false;
    }
    const id = heldFilledBellows();
    if (id === null) {
        log('the bellows took no swamp gas');
        return false;
    }
    if (!(await walkTo(CB_TILE.SWAMP, 2, log))) {
        return false;
    }
    await settleScene();
    const toads = Npcs.query().name(CB_NPC.TOAD).within(12).results();
    const toad = toads[pick % Math.max(1, toads.length)];
    const bellows = Inventory.items().find(i => i.id === id);
    if (!toad || !bellows) {
        log('no Swamp toad in reach of the pool');
        return false;
    }
    const before = held(CB_ID.TOAD);
    if (!(await bellows.useOn(toad))) {
        return false;
    }
    return Execution.delayUntil(() => held(CB_ID.TOAD) > before, 12_000);
}

// Why: a placed toad lasts about 100 ticks and only 1 roll in 6 brings a chompy, so one toad per pool trip spends the run walking.
// Why: 3 is the ceiling; inflating a fourth lets one of the others hop away.

/** Fill the pack with bait, up to the 3 the quest lets you carry. */
export async function catchToad(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 5 && held(CB_ID.TOAD) < 3; attempt++) {
        await inflateOne(attempt, log);
    }
    return held(CB_ID.TOAD) > 0;
}

/** The tile this player last dropped a toad on; the bird and the shot belong to whoever placed the toad. */
export const BaitState = { tile: null as { x: number; z: number; level: number } | null };

const placedToads = () => Npcs.query().name(CB_NAME.TOAD).within(16).results().map(n => n.tile());
const baitPlaced = (): boolean => ownToadPresent(placedToads(), BaitState.tile);

/** Put a bloated toad down in the clearing Rantz pointed at. */
async function dropBait(log: (m: string) => void): Promise<boolean> {
    if (held(CB_ID.TOAD) === 0) {
        log('no Bloated toad to place');
        return false;
    }
    if (!inBaitZone(Game.tile()) && !(await walkTo(CB_TILE.BAIT, 1, log))) {
        return false;
    }
    await settleScene();
    const here = Game.tile();
    if (!here || !inBaitZone(here)) {
        log('not standing inside the bait clearing — the toad would be refused');
        return false;
    }
    const spot = pickBaitTile(here, placedToads(), inBaitZone);
    if (!spot) {
        log('every tile of the clearing near here already has a toad on it');
        return false;
    }
    if ((spot.x !== here.x || spot.z !== here.z) && !(await walkTo(new Tile(spot.x, spot.z, spot.level), 0, log))) {
        return false;
    }
    const at = Game.tile();
    const toad = Inventory.items().find(i => i.id === CB_ID.TOAD);
    if (!toad || !at) {
        return false;
    }
    const before = held(CB_ID.TOAD);
    // Why: `iop1` on a bloated toad is the quest's placement op, so Drop here puts it down in the clearing.
    if (!(await toad.interact('Drop'))) {
        return false;
    }
    const placed = await Execution.delayUntil(() => held(CB_ID.TOAD) < before, 8000);
    if (placed) {
        BaitState.tile = { x: at.x, z: at.z, level: at.level };
    }
    await clearBox();
    return placed;
}

// Why: Rantz only fires while you're inside 20 tiles of him and the pool is 35 tiles the other way, so the bait check is made from the clearing.

async function keepBaitDown(log: (m: string) => void): Promise<boolean> {
    if (!inBaitZone(Game.tile())) {
        if (held(CB_ID.TOAD) === 0 && !(await catchToad(log))) {
            return false;
        }
        if (!(await walkTo(CB_TILE.BAIT, 1, log))) {
            return false;
        }
        await settleScene();
    }
    if (baitPlaced()) {
        return true;
    }
    if (held(CB_ID.TOAD) === 0 && !(await catchToad(log))) {
        return false;
    }
    return dropBait(log);
}

const NOT_YOURS = /not your chompy bird to shoot/i;

/** Birds the game has called another player's this hunt, by npc index. */
const refusedBirds = new Set<number>();

const chompies = (op: 'Attack' | 'Pluck'): (ChompyView & { npc: Npc })[] =>
    Npcs.query().name(CB_NPC.CHOMPY).action(op).within(16).results()
        .map(npc => ({ npc, index: npc.index, tile: npc.tile(), distance: npc.distance() }));

const ownBird = (): Npc | null => pickOwnBird(chompies('Attack'), BaitState.tile, refusedBirds)?.npc ?? null;
const chompyAlive = (): boolean => ownBird() !== null;

// Why: Rantz only fires while you're inside 20 tiles of him, so the wait happens beside the clearing.

/** Bait the clearing and stand by until Rantz has fired and missed. */
export async function watchRantzShoot(log: (m: string) => void): Promise<boolean> {
    const mark = GameMessages.mark();
    for (let round = 0; round < 4; round++) {
        if (!(await keepBaitDown(log))) {
            return false;
        }
        const fired = await Execution.delayUntil(
            () => GameMessages.sawSince(mark, RANTZ_MISSED) || !baitPlaced(),
            60_000
        );
        if (GameMessages.sawSince(mark, RANTZ_MISSED)) {
            log('Rantz shot at the chompy and missed');
            return true;
        }
        if (!fired) {
            log('nothing came to the bait in a minute — re-baiting');
        }
    }
    return GameMessages.sawSince(mark, RANTZ_MISSED);
}

// Why: every shot drops its arrow at the bird's feet, so the 6 the quest leaves you are re-usable and a dry quiver is a short walk.

/** Pick the spent arrows up off the floor. */
async function recoverArrows(): Promise<boolean> {
    let taken = false;
    for (let stack = 0; stack < 4; stack++) {
        const spent = GroundItems.query().name(CB_NAME.ARROW).within(16).nearest();
        if (!spent) {
            break;
        }
        const before = held(CB_ID.ARROW);
        if (!(await spent.interact('Take'))) {
            break;
        }
        if (!(await Execution.delayUntil(() => held(CB_ID.ARROW) > before, 8000))) {
            break;
        }
        taken = true;
    }
    return taken;
}

/** Bow in hand and ogre arrows in the quiver. */
async function armForChompy(log: (m: string) => void): Promise<boolean> {
    if (!Equipment.contains(CB_NAME.BOW)) {
        if (held(CB_ID.BOW) === 0) {
            log('no Ogre bow to wield');
            return false;
        }
        if (!(await Equipment.equip(CB_NAME.BOW))) {
            return false;
        }
    }
    if (!Equipment.contains(CB_NAME.ARROW)) {
        if (held(CB_ID.ARROW) === 0) {
            log('no Ogre arrow to quiver');
            return false;
        }
        if (!(await Equipment.equip(CB_NAME.ARROW))) {
            return false;
        }
    }
    return true;
}

type Pluck = 'taken' | 'lost' | 'failed';

/** Pluck the carcass lying where this player's own bird fell, and take its raw chompy. */
async function pluckChompy(lastSeen: { x: number; z: number; level: number }, log: (m: string) => void): Promise<Pluck> {
    const dead = pickOwnCarcass(chompies('Pluck'), lastSeen)?.npc ?? null;
    if (!dead) {
        log('the own chompy fell but its carcass was gone before the pluck');
        return 'lost';
    }
    if (!(await dead.interact('Pluck'))) {
        return 'failed';
    }
    const near = () => GroundItems.query().name(CB_NAME.RAW_CHOMPY).within(12).results()
        .filter(item => item.tile().distanceTo(new Tile(lastSeen.x, lastSeen.z, lastSeen.level)) <= 2);
    if (!(await Execution.delayUntil(() => near().length > 0, 12_000))) {
        log('the pluck left no raw chompy beside the own bird');
        return 'lost';
    }
    const before = held(CB_ID.RAW_CHOMPY);
    const carcass = near()[0];
    if (!carcass || !(await carcass.interact('Take'))) {
        return 'failed';
    }
    return (await Execution.delayUntil(() => held(CB_ID.RAW_CHOMPY) > before, 8000)) ? 'taken' : 'lost';
}

// Why: the chompy flees anything within 2 tiles of it, and its spawn only lasts 100 ticks, so the shot is taken from range as soon as one lands.
// Why: before the first kill the stage moves only when a bird of this player's own dies, so `needKill` ignores a raw chompy already held.

/** Bait, shoot and pluck one chompy bird of this player's own. */
export async function huntChompy(log: (m: string) => void, needKill = false): Promise<boolean> {
    if (!needKill && held(CB_ID.RAW_CHOMPY) > 0) {
        return true;
    }
    refusedBirds.clear();
    let lost = 0;
    for (let round = 0; round < 4; round++) {
        if (!Equipment.contains(CB_NAME.ARROW) && held(CB_ID.ARROW) === 0) {
            await recoverArrows();
        }
        if (!(await armForChompy(log))) {
            return false;
        }
        if (!chompyAlive()) {
            if (!(await keepBaitDown(log))) {
                return false;
            }
            if (!(await Execution.delayUntil(() => chompyAlive() || !baitPlaced(), 60_000))) {
                log('nothing came to the bait in a minute — re-baiting');
                continue;
            }
            if (!chompyAlive()) {
                continue;
            }
        }
        const bird = ownBird();
        if (!bird) {
            continue;
        }
        const index = bird.index;
        let lastSeen = bird.tile();
        const mark = GameMessages.mark();
        if (!(await bird.interact('Attack'))) {
            return false;
        }
        const live = () => Npcs.query().name(CB_NPC.CHOMPY).action('Attack').within(16).results().find(n => n.index === index) ?? null;
        // Why: every shot spends an arrow and the quiver holds what the fletching leg could make, so a dry quiver mid-fight is answered by picking the spent arrows back up.
        const deadline = performance.now() + 60_000;
        let refused = false;
        while (performance.now() < deadline) {
            const now = live();
            if (!now) {
                break;
            }
            lastSeen = now.tile();
            if (GameMessages.sawSince(mark, NOT_YOURS)) {
                refused = true;
                break;
            }
            if (!Equipment.contains(CB_NAME.ARROW)) {
                await recoverArrows();
                if (!(await armForChompy(log))) {
                    break;
                }
                await live()?.interact('Attack');
            }
            await Execution.delayTicks(2);
        }
        if (refused) {
            log(`chompy ${index} is another player's bird — leaving it`);
            refusedBirds.add(index);
            continue;
        }
        if (live()) {
            log('the chompy outlasted its shot window');
            continue;
        }
        const fell = lastSeen;
        if (!(await Execution.delayUntil(() => pickOwnCarcass(chompies('Pluck'), fell) !== null, 3000))) {
            log('the own chompy is gone with no carcass where it was last seen');
            continue;
        }
        const pluck = await pluckChompy(lastSeen, log);
        if (pluck === 'taken') {
            return true;
        }
        if (pluck === 'failed' || ++lost > 1) {
            return false;
        }
    }
    return !needKill && held(CB_ID.RAW_CHOMPY) > 0;
}
