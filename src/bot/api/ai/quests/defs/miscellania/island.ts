import { actions, reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { driveDialog, talkStrict, talkThrough } from '../../exec/primitives.js';
import { clearBoxes, settleScene } from '../../exec/prompts.js';
import {
    APPROVAL_TARGET,
    MISC_ID,
    MISC_NAME,
    MISC_TILE,
    MISC_VARP,
    POSY_PRICE,
    STAIRS,
    inRoyalRoom,
    onIsland,
    royalName,
    royalRoom,
    royalTile
} from './areas.js';
import { approvalOf, courtFlag } from './journal.js';

type Log = (m: string) => void;

/** Close enough to a first-floor npc that the client routes the rest, doors included. */
const TALK_RANGE = 10;
/** The longship cutscene holds the account for 6 ticks before its message box. */
const SAIL_GAP_MS = 6000;
/** Posies are not stackable; past this many the surplus is dropped, 2 kept for a gift. */
const POSY_DROP_AT = 18;
const POSY_KEEP = 2;

const flat = (a: WorldTile, b: WorldTile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// Why: the islands have no edges in the baked graph, so the client's own route is tried first; DirectNavigator clamps each click into the scene.

async function clientWalk(dest: Tile, radius: number, ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    let issued = 0;
    let last = Game.tile();
    while (Date.now() < end) {
        const me = Game.tile();
        if (!me) {
            return false;
        }
        if (me.level === dest.level && dest.distanceTo(me) <= radius) {
            return true;
        }
        const stalled = last !== null && last.x === me.x && last.z === me.z;
        if (Date.now() - issued > 2400 || stalled) {
            await DirectNavigator.walk(dest);
            issued = Date.now();
        }
        last = me;
        await Execution.delayTicks(2);
    }
    return false;
}

async function walkFlat(dest: Tile, radius: number, log: Log): Promise<boolean> {
    return (await clientWalk(dest, radius, 60_000)) || Traversal.walkResilient(dest, { radius, attempts: 2, timeoutMs: 120_000, log });
}

// Why: going up, the staircase nearest the destination lands in the right wing; going down, the nearest one is the one that can be walked to without the throne room doors.

async function changeFloor(dest: Tile, log: Log): Promise<boolean> {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    const up = dest.level > here.level;
    const op = up ? 'Climb-up' : 'Climb-down';
    const stair = [...STAIRS].sort((a, b) => (up ? flat(a, dest) - flat(b, dest) : flat(a, here) - flat(b, here)))[0]!;
    const find = () => Locs.query().name('Staircase').action(op).where(l => flat(l.tile(), stair) <= 3).nearest();
    if (!find()) {
        await walkFlat(new Tile(stair.x, stair.z, here.level), 3, log);
        await settleScene();
    }
    const loc = find();
    if (!loc) {
        log(`no Staircase to ${op} near (${stair.x},${stair.z},${here.level})`);
        return false;
    }
    if (!(await loc.interact(op))) {
        return false;
    }
    return Execution.delayUntil(() => (Game.tile()?.level ?? here.level) !== here.level, 12_000);
}

/** Walk on the islands, climbing the castle stairs when `dest` is on another floor. */
export async function islandWalk(dest: Tile, radius: number, log: Log): Promise<boolean> {
    for (let climb = 0; climb < 4; climb++) {
        const here = Game.tile();
        if (!here) {
            return false;
        }
        if (here.level === dest.level) {
            return dest.distanceTo(here) <= radius || walkFlat(dest, radius, log);
        }
        if (!(await changeFloor(dest, log))) {
            return false;
        }
    }
    return false;
}

async function approach(npc: string, anchor: Tile, log: Log): Promise<void> {
    const here = Game.tile();
    if (here && here.level === anchor.level && anchor.distanceTo(here) <= TALK_RANGE && Npcs.query().name(npc).nearest() !== null) {
        return;
    }
    if (!(await islandWalk(anchor, TALK_RANGE, log))) {
        log(`${npc} at (${anchor.x},${anchor.z},${anchor.level}) was not walked to; trying the talk from here`);
    }
}

/** Talk to an island npc, taking the first preferred option at each menu. */
export async function islandTalk(npc: string, anchor: Tile, prefer: string[], log: Log): Promise<boolean> {
    await approach(npc, anchor, log);
    return talkThrough(npc, prefer, log);
}

/** Talk to a royal with the one answer that counts, abandoning the talk rather than guessing. */
export async function islandTalkStrict(npc: string, anchor: Tile, prefer: string[], log: Log): Promise<boolean> {
    await approach(npc, anchor, log);
    return talkStrict(npc, prefer, log);
}

/** Use a carried item on an island npc, through any door between, and drive what it raises. */
export async function islandUseOn(npc: string, anchor: Tile, itemIds: readonly number[], prefer: string[], log: Log): Promise<boolean> {
    await approach(npc, anchor, log);
    const dialogUp = (): boolean => ChatDialog.isOpen() || ChatDialog.canContinue();
    const find = () => {
        const target = Npcs.query().name(npc).nearest();
        const item = Inventory.items().find(entry => itemIds.includes(entry.id));
        if (!target || !item) {
            return null;
        }
        return { actions: () => ['Use'], interact: () => item.useOn(target), tile: () => target.tile() };
    };
    if (!find()) {
        log(`no ${npc} in the scene, or none of [${itemIds.join(', ')}] in the pack`);
        return false;
    }
    const status = await Reach.entityOp({ find, op: 'Use', expect: dialogUp, openWhenUnreachable: true, expectMs: 8000, what: npc, log });
    if (status !== 'done') {
        log(`${npc} did not answer the item`);
        return false;
    }
    return driveDialog(prefer, log);
}

// Why: `misc_quest_handle_emote` only passes an emote on from inside the royal's two-part room and with the royal within 10, so the account walks in first.

async function enterRoyalRoom(female: boolean, log: Log): Promise<boolean> {
    if (inRoyalRoom(Game.tile(), female)) {
        return true;
    }
    await approach(royalName(female), royalTile(female), log);
    const room = royalRoom(female);
    const status = await Reach.entityOp({
        find: () => ({ actions: () => ['Walk here'], interact: () => DirectNavigator.walk(room), tile: () => room }),
        op: 'Walk here',
        expect: () => inRoyalRoom(Game.tile(), female),
        openWhenUnreachable: true,
        expectMs: 8000,
        what: `${royalName(female)}'s room`,
        log
    });
    return status === 'done' || inRoyalRoom(Game.tile(), female);
}

/** Dance or blow a kiss inside the royal's room; true once the varbit records it. */
export async function royalEmote(female: boolean, button: number, bit: number, log: Log): Promise<boolean> {
    if (!(await enterRoyalRoom(female, log))) {
        log(`could not get into ${royalName(female)}'s room for the emote`);
        return false;
    }
    if (!actions.ifButton(button)) {
        return false;
    }
    const recorded = await Execution.delayUntil(() => courtFlag(reader.varp(MISC_VARP.BITS_3), bit), 8000);
    // The royal answers every emote in a chat box.
    if (await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 3000)) {
        await driveDialog([], log);
    }
    return recorded;
}

// Sailing

// Why: the longship is a dialogue with the sailor on either shore ("Let's go!"), then a 6-tick cutscene and a message box on landing.

export async function sailToIsland(log: Log): Promise<boolean> {
    if (onIsland(Game.tile())) {
        return true;
    }
    if (!(await Traversal.walkResilient(MISC_TILE.RELLEKKA_SAILOR, { radius: 6, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    await talkThrough('Sailor', ["Let's go!"], log, SAIL_GAP_MS);
    const landed = await Execution.delayUntil(() => onIsland(Game.tile()), 15_000);
    await clearBoxes();
    return landed;
}

export async function sailToRellekka(log: Log): Promise<boolean> {
    if (!onIsland(Game.tile())) {
        return true;
    }
    await islandWalk(MISC_TILE.ISLAND_SAILOR, 6, log);
    await talkThrough('Sailor', ["Let's go!"], log, SAIL_GAP_MS);
    const landed = await Execution.delayUntil(() => !onIsland(Game.tile()), 15_000);
    await clearBoxes();
    return landed;
}

// Posies

/** Buy one posy from the flower girl: 15gp, and half the time a point of approval. */
export async function buyPosy(log: Log): Promise<boolean> {
    if (Inventory.count(MISC_NAME.COINS) < POSY_PRICE) {
        log(`need ${POSY_PRICE} coins for a posy`);
        return false;
    }
    await approach('Flower Girl', MISC_TILE.FLOWER_GIRL, log);
    const before = Inventory.countById(MISC_ID.POSY);
    await talkThrough('Flower Girl', ['Yes, please.'], log);
    return Execution.delayUntil(() => Inventory.countById(MISC_ID.POSY) > before, 3000);
}

async function dropPosies(keep: number): Promise<void> {
    for (let i = 0; i < 28 && Inventory.countById(MISC_ID.POSY) > keep; i++) {
        const posy = Inventory.items().find(item => item.id === MISC_ID.POSY);
        if (!posy) {
            return;
        }
        await posy.interact('Drop');
        await Execution.delayTicks(1);
    }
}

// Why: each posy is a coin flip for one point, so the loop reads the varp after every purchase and stops at the target, not after a count.

/** Buy posies until approval reaches the target or the coins run out. */
export async function raiseApproval(log: Log): Promise<boolean> {
    for (let bought = 0; bought < 60; bought++) {
        const approval = approvalOf(reader.varp(MISC_VARP.BITS_1));
        if (approval >= APPROVAL_TARGET) {
            log(`approval ${approval}: enough for the regency`);
            return true;
        }
        if (Inventory.count(MISC_NAME.COINS) < POSY_PRICE) {
            log(`approval ${approval} and no coins left for posies`);
            return false;
        }
        if (Inventory.countById(MISC_ID.POSY) >= POSY_DROP_AT || Inventory.free() === 0) {
            await dropPosies(POSY_KEEP);
        }
        if (!(await buyPosy(log))) {
            return false;
        }
    }
    return true;
}

// The gold ring

// Why: the ring is the last courting gift and the bank may have none, so a banked gold bar and ring mould are made into one at the East Ardougne furnace.

export async function craftGoldRing(log: Log): Promise<boolean> {
    if (Inventory.countById(MISC_ID.GOLD_RING) > 0) {
        return true;
    }
    if (Skills.level('crafting') < 5) {
        log('a gold ring needs Crafting 5');
        return false;
    }
    if (!(await Traversal.walkResilient(MISC_TILE.FURNACE, { radius: 3, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    await settleScene();
    const bar = Inventory.items().find(item => item.id === MISC_ID.GOLD_BAR);
    const furnace = Locs.query().name('Furnace').within(10).nearest();
    if (!bar || !furnace) {
        log('no gold bar in the pack, or no Furnace in reach');
        return false;
    }
    if (!(await bar.useOn(furnace))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isMainMakePanel(), 8000))) {
        log('the gold-crafting panel did not open; is the ring mould in the pack?');
        return false;
    }
    if (!(await ChatDialog.makeFromPanel(MISC_NAME.GOLD_RING, 'Make'))) {
        log(`'${MISC_NAME.GOLD_RING}' is not on the panel: [${ChatDialog.mainMakeProducts().join(', ')}]`);
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(MISC_ID.GOLD_RING) > 0, 12_000);
}
