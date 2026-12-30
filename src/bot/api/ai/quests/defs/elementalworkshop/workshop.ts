import { QUEST_FOOD_ITEMS } from '../../food.js';
import { itemName } from '#/bot/data/itemName.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { reader } from '../../../../../adapter/ClientAdapter.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import type { GroundItem } from '../../../../model/GroundItem.js';
import type { Npc } from '../../../../model/Npc.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { findSceneTarget, heldId, settleScene, useOnLoc } from '../../exec/prompts.js';
import {
    BELLOWS_STAND,
    BOOKCASE,
    CRATE_HUB,
    EW_ITEM,
    FURNACE_STAND,
    ROCK_STAND,
    SMITHY,
    STAIRS_TOP,
    TROUGH_STAND,
    WATER_STAND,
    WORKBENCH_STAND,
    WORKSHOP_ARRIVAL,
    ewArea
} from './areas.js';
import { COAL_NEED, isSlashName, isCombatWeaponName } from './supplies.js';
import { liveBestWeapon } from '../../weapons.js';
import { dropProtected } from '../../engine/dropGuard.js';

const EARTH_ELEMENTAL = 'Earth elemental';
const BOOK_MODAL_MS = 8_000;

function dist2(a: { x: number; z: number }, b: { x: number; z: number }): number {
    const dx = a.x - b.x;
    const dz = a.z - b.z;
    return dx * dx + dz * dz;
}

async function walkNear(tile: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && tile.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(tile, { radius, attempts: 4, timeoutMs: 180_000, log });
}

async function closeBookModal(): Promise<void> {
    // Reading the battered book opens a book interface as the main modal.
    const deadline = performance.now() + BOOK_MODAL_MS;
    while (performance.now() < deadline) {
        if (reader.modals().main === -1) {
            return;
        }
        if (!(await Modals.close())) {
            await Execution.delayTicks(1);
        }
    }
}

export async function searchBookcase(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.BATTERED_BOOK.id) > 0) {
        return true;
    }
    if (!(await walkNear(BOOKCASE, 2, log))) {
        return false;
    }
    const bookcase = await findSceneTarget(() => Locs.query().name('Bookcase').action('Search').within(6).nearest());
    if (!bookcase) {
        log('no Bookcase to Search near Seers house');
        return false;
    }
    if (!(await bookcase.interact('Search'))) {
        return false;
    }
    return Execution.delayUntil(() => heldId(EW_ITEM.BATTERED_BOOK.id) > 0, 8_000);
}

export async function readBatteredBook(log: (m: string) => void): Promise<boolean> {
    const book = Inventory.items().find(i => i.id === EW_ITEM.BATTERED_BOOK.id);
    if (!book) {
        log('no Battered book to Read');
        return false;
    }
    log('reading the Battered book to start the quest');
    if (!(await book.interact('Read'))) {
        return false;
    }
    await Execution.delayUntilTicks(() => reader.modals().main !== -1, 2);
    await closeBookModal();
    return true;
}

function isSlashToolName(name: string | null | undefined): boolean {
    return isSlashName(name ?? '');
}

function findHeldSlashTool(): ReturnType<typeof Inventory.items>[number] | undefined {
    return Inventory.items().find(i => i.id === EW_ITEM.KNIFE.id)
        ?? Inventory.items().find(i => isSlashToolName(i.name));
}

export async function slashBookForKey(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.BATTERED_KEY.id) > 0) {
        return true;
    }
    const book = Inventory.items().find(i => i.id === EW_ITEM.BATTERED_BOOK.id);
    if (!book) {
        log('need the Battered book to cut the spine');
        return false;
    }

    let knife = findHeldSlashTool();
    // useOn needs a pack item, so a worn-only blade comes off first.
    if (!knife) {
        const wornBlade = Equipment.items().find(i => isSlashToolName(i.name));
        if (wornBlade?.name) {
            log(`removing ${wornBlade.name} so it can cut the book spine`);
            await Equipment.unequip(wornBlade.name);
            knife = findHeldSlashTool();
        }
    }
    if (!knife) {
        log('need a Knife (or slash weapon) in the pack to cut the book spine');
        return false;
    }
    log('cutting the spine of the Battered book for the key');
    const before = heldId(EW_ITEM.BATTERED_KEY.id);
    if (!(await knife.useOn(book))) {
        return false;
    }
    return Execution.delayUntil(() => heldId(EW_ITEM.BATTERED_KEY.id) > before, 8_000);
}

function stairsReachable(): boolean {
    return Reachability.canReach(STAIRS_TOP, { maxSteps: 32 });
}

async function crossSmithyWall(log: (m: string) => void): Promise<boolean> {
    if (!(await walkNear(SMITHY, 0, log))) {
        return false;
    }

    const key = Inventory.items().find(i => i.id === EW_ITEM.BATTERED_KEY.id);
    if (!key) return false;
    const wall = await findSceneTarget(() => Locs.query().name('Odd looking wall').withinOf(SMITHY, 1).nearest());
    if (!wall) {
        log('no Odd looking wall near the Seers smithy');
        return false;
    }
    log('using the Battered key on the Odd looking wall');
    return await key.useOn(wall) && Execution.delayUntil(stairsReachable, 8_000);
}

export async function enterWorkshop(log: (m: string) => void): Promise<boolean> {
    if (ewArea(Game.tile()) === 'workshop') {
        return true;
    }
    if (!stairsReachable() && !(await crossSmithyWall(log))) {
        return false;
    }

    const stairs = await findSceneTarget(() => Locs.query().name('Staircase').action('Climb-down').within(8).nearest());
    if (!stairs) {
        log('no Staircase to Climb-down in the Seers smithy');
        return false;
    }
    log('climbing down into the Elemental Workshop');
    if (!(await stairs.interact('Climb-down'))) {
        return false;
    }
    return Execution.delayUntil(() => ewArea(Game.tile()) === 'workshop', 12_000);
}

export async function leaveWorkshop(log: (m: string) => void): Promise<boolean> {
    if (ewArea(Game.tile()) !== 'workshop') {
        return true;
    }
    if (!(await walkNear(WORKSHOP_ARRIVAL, 3, log))) {
        return false;
    }
    const stairs = await findSceneTarget(() => Locs.query().name('Staircase').action('Climb-up').within(8).nearest());
    if (!stairs) {
        log('no Staircase to Climb-up out of the workshop');
        return false;
    }
    if (!(await stairs.interact('Climb-up'))) {
        return false;
    }
    return Execution.delayUntil(() => ewArea(Game.tile()) !== 'workshop', 12_000);
}

const WATER_STARTED = /water wheel starting up/i;
const WATER_STOPPED = /water wheel coming to a standstill/i;
const WATER_RESET = /flow gates resetting/i;
const VALVE_LOCKED = /valve seems locked off/i;
const VALVE_TURNED = /you turn the handle/i;

function distinctWaterValves(): Loc[] {
    const seen = new Set<string>();
    const out: Loc[] = [];
    for (const v of Locs.query().name('Water Valve').action('Turn').within(20).results()) {
        const t = v.tile();
        const key = `${t.x},${t.z},${t.level}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        out.push(v);
    }
    // Higher x first (guide "east"), then reverse if the lever resets.
    return out.sort((a, b) => b.tile().x - a.tile().x || b.tile().z - a.tile().z);
}

function waterLever(): Loc | null {
    return Locs.query().name('Lever').action('Pull').within(14).results()
        .sort((a, b) => dist2(a.tile(), WATER_STAND) - dist2(b.tile(), WATER_STAND))[0] ?? null;
}

async function clearNearbyWaterThreat(log: (m: string) => void): Promise<void> {
    await ensureMeleeWeapon(log);
    if (!Game.inCombat()) {
        const pest = Npcs.query().name('Water elemental').within(8).nearest();
        if (pest && !pest.targetsAnotherPlayer()) {
            log('clearing a Water elemental before the valves');
            await pest.interact('Attack');
            await Execution.delayUntil(() => Game.inCombat() || !pest.valid(), 4_000);
        }
    }
    if (Game.inCombat()) {
        // Low-combat accounts can take a long time; still bound so death/respawn can resume.
        await Execution.delayUntil(() => !Game.inCombat(), 120_000);
    }
}

async function turnValve(valve: Loc, label: string, log: (m: string) => void): Promise<'ok' | 'locked' | 'fail'> {
    const mark = GameMessages.mark();
    log(`turning the ${label} Water Valve at (${valve.tile().x},${valve.tile().z})`);
    // Stand next to this valve so the op is not dropped mid-path.
    if (!(await walkNear(new Tile(valve.tile().x, valve.tile().z, valve.tile().level), 2, log))) {
        return 'fail';
    }
    await settleScene();
    // Re-query; the scene may have resettled after the walk.
    const live = Locs.query().name('Water Valve').action('Turn').within(6).nearest()
        ?? valve;
    if (!(await live.interact('Turn'))) {
        return 'fail';
    }
    await Execution.delayUntil(
        () => GameMessages.sawSince(mark, VALVE_TURNED) || GameMessages.sawSince(mark, VALVE_LOCKED),
        4_000
    );
    if (GameMessages.sawSince(mark, VALVE_LOCKED)) {
        return 'locked';
    }
    if (!GameMessages.sawSince(mark, VALVE_TURNED)) {
        log(`no turn confirmation from the ${label} valve`);
        return 'fail';
    }
    await Execution.delayTicks(2);
    return 'ok';
}

// Why: right (valve_1) may only toggle while left is off, and left (valve_2) always toggles.
// Why: the lever needs both bits set, and the wrong order answers "flow gates resetting".
// Why: pulling the lever on a running wheel stops it, so success means a verified start or locked valves.

/** Try one valve order and report whether the flow started. */
async function tryValveOrder(
    first: Loc,
    second: Loc,
    orderLabel: string,
    log: (m: string) => void
): Promise<'started' | 'reset' | 'stopped' | 'locked' | 'fail'> {
    log(`valve order: ${orderLabel}`);
    const a = await turnValve(first, 'first', log);
    if (a === 'locked') {
        return 'locked';
    }
    if (a !== 'ok') {
        return 'fail';
    }
    const b = await turnValve(second, 'second', log);
    if (b === 'locked') {
        return 'locked';
    }
    if (b !== 'ok') {
        return 'fail';
    }

    const lever = waterLever();
    if (!lever) {
        log('no water-chamber Lever to Pull');
        return 'fail';
    }
    const leverMark = GameMessages.mark();
    log('pulling the water-chamber Lever');
    if (!(await lever.interact('Pull'))) {
        return 'fail';
    }
    await Execution.delayUntil(
        () => GameMessages.sawSince(leverMark, WATER_STARTED)
            || GameMessages.sawSince(leverMark, WATER_STOPPED)
            || GameMessages.sawSince(leverMark, WATER_RESET),
        6_000
    );
    if (GameMessages.sawSince(leverMark, WATER_STARTED)) {
        return 'started';
    }
    if (GameMessages.sawSince(leverMark, WATER_STOPPED)) {
        return 'stopped';
    }
    if (GameMessages.sawSince(leverMark, WATER_RESET)) {
        return 'reset';
    }
    return 'fail';
}

export async function startWaterWheel(log: (m: string) => void): Promise<boolean> {
    if (!(await walkNear(WATER_STAND, 3, log))) {
        return false;
    }
    await settleScene();
    await clearNearbyWaterThreat(log);

    const valves = distinctWaterValves();
    if (valves.length < 2) {
        log(`need two Water Valves in the northern chamber (found ${valves.length})`);
        return false;
    }
    const hi = valves[0]!;
    const lo = valves[valves.length - 1]!;
    log(`valves at (${hi.tile().x},${hi.tile().z}) and (${lo.tile().x},${lo.tile().z})`);

    // Guide says east then west. Server needs right-bit first (only toggles while left is off).
    // If the compass mapping is inverted, retry in reverse order after a reset.
    let result = await tryValveOrder(hi, lo, 'higher-x then lower-x', log);
    if (result === 'reset') {
        log('flow gates reset — retrying reverse valve order (valves are off again)');
        result = await tryValveOrder(lo, hi, 'lower-x then higher-x', log);
    }

    if (result === 'started') {
        log('water wheel started');
        return true;
    }
    if (result === 'locked') {
        log('valves are locked — water wheel already running');
        return true;
    }
    if (result === 'stopped') {
        log('water wheel stopped (lever toggled off) — will re-open valves next pass');
        return false;
    }
    if (result === 'reset') {
        log('flow gates reset on both valve orders');
        return false;
    }
    log('water controls did not confirm a start');
    return false;
}

const CRATE_JUNK = new Set([685, 686, 687, 689]);
const SUPPLY_CRATE = { bowl: 3394, needle: 3395, leather: 3397 } as const;

async function makeRoomForCrate(log: (m: string) => void): Promise<boolean> {
    if (Inventory.free() > 0) return true;
    if (!Inventory.isFull()) return false;

    const junk = Inventory.items().find(item =>
        CRATE_JUNK.has(item.id) && dropProtected(item.id, 'elemental_workshop') === null && item.actions().includes('Drop')
    );
    if (!junk) {
        log('no disposable crate loot to make room for workshop supplies');
        return false;
    }
    log(`dropping ${itemName(junk.id, junk.name)} to make room for workshop supplies`);
    return await junk.interact('Drop') && Execution.delayUntil(() => Inventory.free() > 0, 3_000);
}

export async function searchCratesFor(
    want: { bowl: boolean; leather: boolean; needle: boolean },
    log: (m: string) => void
): Promise<boolean> {
    if (!(await walkNear(CRATE_HUB, 4, log))) {
        return false;
    }
    await settleScene();

    const needBowl = () => want.bowl && heldId(EW_ITEM.STONE_BOWL.id) === 0 && heldId(EW_ITEM.STONE_BOWL_FULL.id) === 0;
    const needLeather = () => want.leather && heldId(EW_ITEM.LEATHER.id) === 0;
    const needNeedle = () => want.needle && heldId(EW_ITEM.NEEDLE.id) === 0;

    if (!needBowl() && !needLeather() && !needNeedle()) {
        return true;
    }

    const crates = Locs.query().name('Crate', 'Boxes').action('Search').withinOf(CRATE_HUB, 18).results();
    if (crates.length === 0) {
        log('no Crates/Boxes to Search in the workshop');
        return false;
    }

    const targets = crates.filter(crate =>
        (crate.id === SUPPLY_CRATE.bowl && needBowl())
        || (crate.id === SUPPLY_CRATE.needle && needNeedle())
        || (crate.id === SUPPLY_CRATE.leather && needLeather())
    );
    for (const crate of targets.length ? targets : crates) {
        if (!needBowl() && !needLeather() && !needNeedle()) {
            return true;
        }
        if (!(await walkNear(crate.tile(), 1, log))) return false;
        if (!(await makeRoomForCrate(log))) return false;
        const beforeBowl = heldId(EW_ITEM.STONE_BOWL.id);
        const beforeLeather = heldId(EW_ITEM.LEATHER.id);
        const beforeNeedle = heldId(EW_ITEM.NEEDLE.id);
        log(`searching ${crate.name ?? 'crate'} for workshop supplies`);
        if (!(await crate.interact('Search'))) {
            continue;
        }
        await Execution.delayUntil(
            () => heldId(EW_ITEM.STONE_BOWL.id) > beforeBowl
                || heldId(EW_ITEM.LEATHER.id) > beforeLeather
                || heldId(EW_ITEM.NEEDLE.id) > beforeNeedle,
            3_000
        );
    }

    if (needBowl() || needLeather() || needNeedle()) {
        log(`crate search incomplete (bowl=${needBowl()} leather=${needLeather()} needle=${needNeedle()})`);
        return false;
    }
    return true;
}

export async function fixBellows(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.LEATHER.id) === 0 || heldId(EW_ITEM.NEEDLE.id) === 0 || heldId(EW_ITEM.THREAD.id) === 0) {
        log('need Leather, Needle, and Thread to Fix the Bellows');
        return false;
    }
    if (!(await walkNear(BELLOWS_STAND, 3, log))) {
        return false;
    }
    const bellows = await findSceneTarget(() => Locs.query().name('Bellows').action('Fix').within(10).nearest());
    if (!bellows) {
        log('no Bellows to Fix');
        return false;
    }
    log('stitching leather over the hole in the Bellows');
    if (!(await bellows.interact('Fix'))) {
        return false;
    }
    return Execution.delayUntilTicks(() => heldId(EW_ITEM.LEATHER.id) === 0 || heldId(EW_ITEM.THREAD.id) === 0, 3);
}

export async function lightFurnace(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.STONE_BOWL_FULL.id) === 0) {
        if (heldId(EW_ITEM.STONE_BOWL.id) === 0) {
            log('need a stone bowl to scoop lava');
            return false;
        }
        if (!(await walkNear(TROUGH_STAND, 3, log))) {
            return false;
        }
        log('filling the stone bowl from the Lava trough');
        if (!(await useOnLoc(
            EW_ITEM.STONE_BOWL.id,
            { name: 'Lava trough', near: TROUGH_STAND, within: 10 },
            [],
            () => heldId(EW_ITEM.STONE_BOWL_FULL.id) > 0,
            log
        ))) {
            return false;
        }
    }

    if (!(await walkNear(FURNACE_STAND, 3, log))) {
        return false;
    }
    log('emptying lava into the Furnace');
    return useOnLoc(
        EW_ITEM.STONE_BOWL_FULL.id,
        { name: 'Furnace', near: FURNACE_STAND, within: 10 },
        [],
        () => heldId(EW_ITEM.STONE_BOWL_FULL.id) === 0,
        log
    );
}

const FURNACE_COLD = /furnace is cold/i;
const FURNACE_NEEDS_HEAT = /needs to be hotter/i;
const FURNACE_NEED_COAL = /need four heaps of coal/i;
const AIR_PUMPING = /bellows pump air/i;
const AIR_STOPPED = /bellows stop pumping/i;
const AIR_NOTHING = /nothing happens; the lever resets/i;

async function pullAirLever(log: (m: string) => void): Promise<'on' | 'off' | 'nothing' | 'fail'> {
    if (!(await walkNear(BELLOWS_STAND, 3, log))) {
        return 'fail';
    }
    await settleScene();
    const lever = Locs.query().name('Lever').action('Pull').within(12).results()
        .sort((a, b) => dist2(a.tile(), BELLOWS_STAND) - dist2(b.tile(), BELLOWS_STAND))[0];
    if (!lever) {
        log('no air-chamber Lever to Pull');
        return 'fail';
    }
    const mark = GameMessages.mark();
    log('pulling the air-chamber Lever to pump the bellows');
    if (!(await lever.interact('Pull'))) {
        return 'fail';
    }
    await Execution.delayUntil(
        () => GameMessages.sawSince(mark, AIR_PUMPING)
            || GameMessages.sawSince(mark, AIR_STOPPED)
            || GameMessages.sawSince(mark, AIR_NOTHING),
        5_000
    );
    if (GameMessages.sawSince(mark, AIR_PUMPING)) {
        return 'on';
    }
    if (GameMessages.sawSince(mark, AIR_STOPPED)) {
        return 'off';
    }
    if (GameMessages.sawSince(mark, AIR_NOTHING)) {
        return 'nothing';
    }
    return 'fail';
}

async function _waitOutCombat(ms: number): Promise<void> {
    await Execution.delayUntil(() => !Game.inCombat(), ms);
}

/** Sends of a wield or a removal before the rock is left alone. */
const ARM_TRIES = 3;

// Why: the rock sets its elemental on the account in the same tick and holds the account while it does, so a wield clicked then is dropped, and a bow with no arrows never swings. The hand is settled before the rock is mined.

/** Put a melee weapon in the hand, or take an empty bow out of it; false when the hand still cannot swing. */
export async function ensureMeleeWeapon(log: (m: string) => void): Promise<boolean> {
    const worn = Equipment.items();
    if (worn.some(i => isCombatWeaponName(i.name ?? ''))) {
        return true;
    }
    const weapon = liveBestWeapon()?.name ?? Inventory.items().find(i =>
        isCombatWeaponName(i.name ?? '') && i.actions().some(a => /wield|wear|equip/i.test(a)))?.name;
    if (weapon) {
        log(`wielding ${weapon}`);
        for (let i = 0; i < ARM_TRIES; i++) {
            if (await Equipment.equip(weapon)) {
                return true;
            }
        }
        log(`the ${weapon} did not go on`);
    } else {
        log('no melee weapon in pack — fighting unarmed');
    }
    const bow = worn.find(i => /bow$/i.test(i.name ?? ''))?.name;
    if (!bow || worn.some(i => /(arrow|bolts)(\(p\+*\))?$/i.test(i.name ?? ''))) {
        return true;
    }
    log(`taking off the ${bow}, which has no arrows`);
    for (let i = 0; i < ARM_TRIES; i++) {
        if (await Equipment.unequip(bow)) {
            return true;
        }
    }
    log(`the ${bow} did not come off`);
    return false;
}

/** Only the rock-spawn Earth elemental drops quest ore; the ones in the water/air wings don't. */
function nearRockPocket(tile: { x: number; z: number } | null | undefined): boolean {
    if (!tile) {
        return false;
    }
    // West mining wing (live runs drift to x 2690-2712, z 9880-9905).
    return tile.x >= 2688 && tile.x <= 2714 && tile.z >= 9875 && tile.z <= 9910;
}

function earthAtRock(): Npc | null {
    return Npcs.query()
        .name(EARTH_ELEMENTAL)
        .where(n => !n.targetsAnotherPlayer() && nearRockPocket(n.tile()))
        .within(20)
        .nearest();
}

/** Prefer the object id; a name match alone can miss depending on scene load order. */
function findOreOnGround(): GroundItem | null {
    return GroundItems.query()
        .where(g => g.id === EW_ITEM.ELEMENTAL_ORE.id)
        .within(24)
        .nearest()
        ?? GroundItems.query().name(EW_ITEM.ELEMENTAL_ORE.name).within(24).nearest();
}

/** Loot Elemental ore after the rock-spawn death. The drop can land a few tiles off and shows up a tick or two after the NPC is gone, so wait, walk and retry Take. */
async function takeElementalOre(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0) {
        return true;
    }
    // Wait for the server loot add after death (stack with swamprocks on same tile).
    await Execution.delayUntil(() => findOreOnGround() !== null || heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0, 10_000);
    if (heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0) {
        return true;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
        const ground = await findSceneTarget(findOreOnGround, 2);
        if (!ground) {
            continue;
        }
        const t = ground.tile();
        log(`taking Elemental ore at (${t.x},${t.z}) attempt ${attempt + 1}`);
        // Stand next to the pile so Take is not dropped mid-path.
        if (Game.tile() && ground.distance() > 2) {
            await walkNear(new Tile(t.x, t.z, t.level), 1, log);
            await settleScene();
        }
        const live = findOreOnGround();
        if (!live) {
            continue;
        }
        const before = heldId(EW_ITEM.ELEMENTAL_ORE.id);
        if (!(await live.interact('Take'))) {
            await Execution.delayTicks(1);
            continue;
        }
        if (await Execution.delayUntil(() => heldId(EW_ITEM.ELEMENTAL_ORE.id) > before, 6_000)) {
            return true;
        }
        // Another pile (e.g. swamprocks) may have been clicked first, try again.
        await Execution.delayTicks(1);
    }
    return heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0;
}

/** Free one pack slot so Take is not silently refused on a full inventory. */
async function freeSlotForOre(log: (m: string) => void): Promise<void> {
    if (!Inventory.isFull()) {
        return;
    }
    // Prefer dropping a spare food; never drop quest tools/ore/key/book.
    const keep = new Set([
        EW_ITEM.BATTERED_BOOK.id, EW_ITEM.BATTERED_KEY.id, EW_ITEM.ELEMENTAL_ORE.id,
        EW_ITEM.ELEMENTAL_METAL.id, EW_ITEM.STONE_BOWL.id, EW_ITEM.STONE_BOWL_FULL.id,
        EW_ITEM.KNIFE.id, EW_ITEM.HAMMER.id, EW_ITEM.NEEDLE.id, EW_ITEM.THREAD.id,
        EW_ITEM.LEATHER.id, EW_ITEM.COAL.id, EW_ITEM.COINS.id,
        1265, 1267, 1269, 1271, 1273, 1275 // pickaxes
    ]);
    const pack = Inventory.items();
    const droppable = pack.filter(item => item.actions().some(action => action.toLowerCase() === 'drop'));
    const food = [...QUEST_FOOD_ITEMS].reverse().find(food => droppable.some(item => item.id === food.id));
    const junk = droppable.find(item => item.id === food?.id) ?? droppable.find(i =>
        i.id !== undefined && !keep.has(i.id) && dropProtected(i.id, 'elemental_workshop') === null
    );
    if (!junk) {
        log('inventory full and nothing safe to drop for Elemental ore');
        return;
    }
    log(`dropping ${itemName(junk.id, junk.name)} to free a slot for ore`);
    await junk.interact('Drop');
    await Execution.delayUntil(() => !Inventory.isFull(), 3_000);
}

// Why: standing "Earth elemental" NPCs drop no quest ore; only `earth_elemental_rock_version` after Mine does, and only for the hero.
// Why: mine first, never attack a pre-existing earth elemental.

/** Mine the west-chamber rock, which spawns the rock Earth elemental, and take the ore. */
export async function mineElementalOre(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0) {
        return true;
    }

    // Why: a bow that comes off takes the slot the ore needs, so a slot is freed before and after.
    await freeSlotForOre(log);
    if (!(await ensureMeleeWeapon(log))) {
        return false;
    }
    await freeSlotForOre(log);

    if (!(await walkNear(ROCK_STAND, 5, log))) {
        return false;
    }
    await settleScene();

    if (findOreOnGround()) {
        if (await takeElementalOre(log)) {
            return true;
        }
    }

    // Snapshot scene NPCs so we only attack the one that spawns from this Mine.
    const beforeIdx = new Set(
        Npcs.query().name(EARTH_ELEMENTAL).within(20).results().map(n => n.index)
    );

    const rock = Locs.query().name('Pile of Rock').action('Mine').within(12).nearest();
    if (!rock) {
        log('no Pile of Rock to Mine in the west chamber');
        return false;
    }
    log('mining the elemental rock (Earth elemental will spawn)');
    if (!(await rock.interact('Mine'))) {
        return false;
    }

    let elemental: Npc | null = null;
    await Execution.delayUntil(() => {
        if (heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0 || findOreOnGround()) {
            return true;
        }
        elemental = Npcs.query()
            .name(EARTH_ELEMENTAL)
            .where(n => !beforeIdx.has(n.index) && !n.targetsAnotherPlayer())
            .within(16)
            .nearest()
            ?? earthAtRock();
        return elemental !== null;
    }, 12_000);

    if (heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0) {
        return true;
    }
    if (await takeElementalOre(log)) {
        return true;
    }
    if (!elemental) {
        // Rock may have already been "mined" into an aggressive NPC mid-click.
        elemental = earthAtRock();
    }
    if (!elemental) {
        log('Earth elemental did not appear at the rock');
        return false;
    }

    log('killing the rock Earth elemental for Elemental ore');
    if (!(await elemental.interact('Attack'))) {
        return false;
    }
    await Execution.delayUntil(
        () => Game.inCombat() || !elemental!.valid() || findOreOnGround() !== null,
        6_000
    );

    // Stay until the NPC is gone or ore is visible, hero loot only drops on our kill.
    const deathTile = elemental.tile();
    const finished = await Execution.delayUntil(
        () => heldId(EW_ITEM.ELEMENTAL_ORE.id) > 0
            || findOreOnGround() !== null
            || !elemental!.valid(),
        60_000
    );
    if (!finished && Game.inCombat()) {
        log('Earth elemental combat did not finish in time');
        return false;
    }

    // Loot often lands on the death tile a tick after the NPC disappears.
    if (deathTile) {
        await walkNear(new Tile(deathTile.x, deathTile.z, deathTile.level), 1, log);
        await settleScene();
    }
    if (await takeElementalOre(log)) {
        return true;
    }
    log('Earth elemental died but Elemental ore was not on the ground');
    return false;
}

/** Smelt ore + 4 coal. Air isn't journal-visible and the air lever toggles, so try the furnace first and only pull air when the server asks for more heat. */
export async function smeltElementalBar(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.ELEMENTAL_METAL.id) > 0) {
        return true;
    }
    if (heldId(EW_ITEM.ELEMENTAL_ORE.id) === 0) {
        log('no Elemental ore to smelt');
        return false;
    }
    if (Inventory.countById(EW_ITEM.COAL.id) < COAL_NEED && Inventory.count(EW_ITEM.COAL.name) < COAL_NEED) {
        log(`need ${COAL_NEED} Coal to smelt Elemental ore`);
        return false;
    }

    const trySmelt = async (): Promise<'ok' | 'cold' | 'hotter' | 'coal' | 'fail'> => {
        if (!(await walkNear(FURNACE_STAND, 3, log))) {
            return 'fail';
        }
        await settleScene();
        const before = heldId(EW_ITEM.ELEMENTAL_METAL.id);
        const mark = GameMessages.mark();
        log('placing Elemental ore and Coal into the Furnace');
        const ore = Inventory.items().find(i => i.id === EW_ITEM.ELEMENTAL_ORE.id);
        const furnace = Locs.query().name('Furnace').within(10).nearest();
        if (!ore || !furnace) {
            return 'fail';
        }
        if (!(await ore.useOn(furnace))) {
            return 'fail';
        }
        await Execution.delayUntil(
            () => heldId(EW_ITEM.ELEMENTAL_METAL.id) > before
                || GameMessages.sawSince(mark, FURNACE_COLD)
                || GameMessages.sawSince(mark, FURNACE_NEEDS_HEAT)
                || GameMessages.sawSince(mark, FURNACE_NEED_COAL),
            10_000
        );
        if (heldId(EW_ITEM.ELEMENTAL_METAL.id) > before) {
            return 'ok';
        }
        if (GameMessages.sawSince(mark, FURNACE_NEED_COAL)) {
            return 'coal';
        }
        if (GameMessages.sawSince(mark, FURNACE_COLD)) {
            return 'cold';
        }
        if (GameMessages.sawSince(mark, FURNACE_NEEDS_HEAT)) {
            return 'hotter';
        }
        return 'fail';
    };

    let result = await trySmelt();
    if (result === 'ok') {
        return true;
    }
    if (result === 'coal') {
        log('furnace refused — need 4 Coal in the pack');
        return false;
    }
    if (result === 'cold') {
        log('furnace is cold — light it with lava first');
        return false;
    }
    if (result === 'hotter' || result === 'fail') {
        // Heat off or unknown: try air once (toggle risk handled by message).
        const air = await pullAirLever(log);
        if (air === 'off') {
            // Toggled off a running blast, pull again to restore.
            log('air was on; re-pulling to restore blast');
            await pullAirLever(log);
        } else if (air === 'nothing') {
            log('air lever did nothing — water wheel / bellows may not be ready');
            return false;
        }
        result = await trySmelt();
        return result === 'ok';
    }
    return false;
}

export async function smithElementalShield(log: (m: string) => void): Promise<boolean> {
    if (heldId(EW_ITEM.ELEMENTAL_SHIELD.id) > 0) {
        return true;
    }
    if (heldId(EW_ITEM.ELEMENTAL_METAL.id) === 0) {
        log('no Elemental metal to smith');
        return false;
    }
    if (heldId(EW_ITEM.BATTERED_BOOK.id) === 0) {
        log('need the Battered book as instructions on the workbench');
        return false;
    }
    if (heldId(EW_ITEM.HAMMER.id) === 0) {
        log('need a Hammer to work the metal');
        return false;
    }

    if (!(await walkNear(WORKBENCH_STAND, 3, log))) {
        return false;
    }
    await settleScene();
    const before = heldId(EW_ITEM.ELEMENTAL_SHIELD.id);
    log('smithing an Elemental shield on the Workbench');
    return useOnLoc(
        EW_ITEM.ELEMENTAL_METAL.id,
        { name: 'Workbench', near: WORKBENCH_STAND, within: 10 },
        [],
        () => heldId(EW_ITEM.ELEMENTAL_SHIELD.id) > before,
        log
    );
}
