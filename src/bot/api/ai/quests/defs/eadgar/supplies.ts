import { customStep, waitStep } from '../../engine/questSteps.js';
import { chopStopped, chopTree, treeStands } from '../../exec/chop.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { foodForms, foodHealAmount } from '../../../../combat/food.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { bankedName, hasName, heldName } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { talkChoosingBy } from '../../exec/primitives.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, QuestFood, questFoodNames } from '../../food.js';
import { COMBAT_FOODS, TENZING_BOOTS, TENZING_DONE_RULES, WALK_FOOD } from '../trollstronghold/areas.js';
import { AXES, hasAxe } from '../treegnome/supplies.js';
import { plannedGear, restBeforeMountainReturn, wearAll } from '../trollstronghold/index.js';
import { guarded } from './travel.js';
import { EADGAR_STAGE } from './journal.js';
import {
    CHICKEN_NPC_ID,
    ER_ITEM,
    ER_TILE,
    LIQUORS,
    UNID_RANARR,
    banked,
    questBank,
    committed,
    eadgarZone,
    held,
    worn,
    type EadgarItem,
    type EadgarZone
} from './areas.js';

export const BOOT_COST = 12;
/** Covers every purchase this quest makes several times over. */
export const COIN_FLOAT = 1000;
// Why: the float is drawn once and spent down; topping up after every 5gp price walks you to a bank between the pineapple, the vodka and the knife.

/** Below this the purse is refilled to {@link COIN_FLOAT}. */
export const COIN_FLOOR = 200;
export const FOOD_TARGET = FOOD_FLOAT;

// Why: the first climb spent eight shrimps before another 38 HP of damage.
const CLIMB_HP = 8 * foodHealAmount('Shrimps') + 38;

// Why: the scarecrow is 16 slots of grain and chicken, so the float shrinks to make room while that load is still being gathered.
// Why: holding it down across stages 60 and 70 means crossing the thrower gauntlet on 4 lobsters, which killed 3 runs.

/** Food carried while the scarecrow load is still being gathered. */
export const SCARECROW_FOOD_TARGET = 6;
const SCARECROW_SLOT_SLACK = 4;
/** Below this the pack is spent and the module walks back down for more. */
export const FOOD_FLOOR = 2;

const PRICE = {
    PINEAPPLE: 5,
    LIQUOR: 20,
    KNIFE: 20,
    PESTLE: 20,
    TINDERBOX: 10,
    AXE: 100,
    VIAL: 10
} as const;

// Why: `Shop.open` requires the stock owner's display name; no NPC is named "Shop keeper".
export const HECKEL = { npc: 'Heckel Funch', anchor: ER_TILE.HECKEL };
export const GULLUCK = { npc: 'Gulluck', anchor: ER_TILE.GULLUCK };
export const AEMAD = { npc: 'Aemad', anchor: ER_TILE.AEMAD };
export const JATIX = { npc: 'Jatix', anchor: ER_TILE.JATIX };
export const WISTAN = { npc: 'Wistan', anchor: ER_TILE.WISTAN };

function foodTarget(scarecrowSlots: number): number {
    return scarecrowSlots > SCARECROW_SLOT_SLACK ? SCARECROW_FOOD_TARGET : FOOD_TARGET;
}

function healingPerSlot(name: string): number {
    return foodForms(name).length * foodHealAmount(name);
}

export function foodNames(stage?: number): string[] {
    const foods = questFoodNames([...COMBAT_FOODS, 'Cake']);
    if (stage !== undefined && (stage <= EADGAR_STAGE.SPOKE_EADGAR
        || stage === EADGAR_STAGE.HID_PARROT || stage === EADGAR_STAGE.NEEDS_ITEMS)) {
        return foods.sort((a, b) => healingPerSlot(b) - healingPerSlot(a));
    }
    return foods.sort((a, b) =>
        foodHealAmount(b) - foodHealAmount(a) || foodForms(b).length - foodForms(a).length);
}

export function foodHeld(snap: QuestSnapshot): number {
    return foodNames().flatMap(foodForms).reduce((total, name) => total + heldName(snap, name), 0);
}

function foodChoices(stage?: number) {
    const foods = foodNames(stage);
    const whole = foods.map(name => ({ name, hp: healingPerSlot(name) }));
    const partials = foods.flatMap(food => {
        const parts = foodForms(food).slice(1);
        return parts.map((name, i) => ({ name, hp: (parts.length - i) * foodHealAmount(name) }));
    });
    return [...whole, ...partials];
}

export const scanBank = (snap: QuestSnapshot): QuestStep => returnForSupplies(snap) ?? { kind: 'scanBank' };

export const withdraw = (snap: QuestSnapshot, items: { name: string; qty: number; id: number }[]): QuestStep =>
    ({ kind: 'withdraw', items, bank: questBank(snap) });

export function returnForSupplies(snap: QuestSnapshot): QuestStep | null {
    const bank = questBank(snap);
    if (!bank) return null;
    const step = guarded('return to Falador for supplies', async log => {
        if (eadgarZone(Game.tile()) === 'cave' && foodHeld(snap) === 0 && !(await restBeforeMountainReturn(step, log))) {
            return false;
        }
        return Traversal.walkResilient(bank, { radius: 2, timeoutMs: 120_000, log });
    });
    return step;
}

function withdrawSupplies(snap: QuestSnapshot, items: { name: string; qty: number; id?: number }[]): QuestStep {
    return returnForSupplies(snap) ?? { kind: 'withdraw', items };
}

export const take = (snap: QuestSnapshot, item: EadgarItem, qty = 1): QuestStep =>
    withdrawSupplies(snap, [{ name: item.name, id: item.id, qty }]);

/** Bank first; null when the bank cannot help either. */
function fromBank(snap: QuestSnapshot, item: EadgarItem, qty: number): QuestStep | null {
    if (!snap.bankKnown) {
        return scanBank(snap);
    }
    const stock = banked(snap, item);
    return stock > 0 ? take(snap, item, Math.min(qty - held(snap, item), stock)) : null;
}

function buy(item: EadgarItem, qty: number, shop: { npc: string; anchor: Tile }, unitGp: number): QuestStep {
    return { kind: 'buy', item: item.name, qty, shop, estGp: qty * unitGp };
}

/** Bank, then the shop counter. Null once the pack holds enough. */
function source(
    snap: QuestSnapshot,
    item: EadgarItem,
    qty: number,
    shop: { npc: string; anchor: Tile },
    unitGp: number
): QuestStep | null {
    if (held(snap, item) >= qty) {
        return null;
    }
    return fromBank(snap, item, qty) ?? buy(item, qty - held(snap, item), shop, unitGp);
}

export const sourcePestle = (snap: QuestSnapshot): QuestStep | null =>
    source(snap, ER_ITEM.PESTLE, 1, JATIX, PRICE.PESTLE);

// Why: the tinderbox is only wanted on the mountain and Burthorpe Supplies is on the route; Aemad's is 400 tiles the wrong way.
export const sourceTinderbox = (snap: QuestSnapshot): QuestStep | null =>
    source(snap, ER_ITEM.TINDERBOX, 1, WISTAN, PRICE.TINDERBOX);

export const sourceKnife = (snap: QuestSnapshot): QuestStep | null =>
    source(snap, ER_ITEM.KNIFE, 1, HECKEL, PRICE.KNIFE);

function sourceAxe(snap: QuestSnapshot): QuestStep | null {
    if (hasAxe(snap)) return null;
    if (!snap.bankKnown) return scanBank(snap);
    const stocked = AXES.find(axe => banked(snap, axe) > 0);
    return stocked ? take(snap, stocked) : buy(ER_ITEM.AXE, 1, GULLUCK, PRICE.AXE);
}

/** Any of the 4 liquors the aviary accepts, bank first. */
export function sourceLiquor(snap: QuestSnapshot): QuestStep | null {
    if (LIQUORS.some(liquor => held(snap, liquor) > 0)) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank(snap);
    }
    const stocked = LIQUORS.find(liquor => banked(snap, liquor) > 0);
    return stocked ? take(snap, stocked) : buy(ER_ITEM.VODKA, 1, HECKEL, PRICE.LIQUOR);
}

/** The liquor this pass will dip the chunks in. */
export function heldLiquor(snap: QuestSnapshot): EadgarItem | null {
    return LIQUORS.find(liquor => held(snap, liquor) > 0) ?? null;
}

// Loadout

function keepIds(): number[] {
    return [...Object.values(ER_ITEM), UNID_RANARR].map(item => item.id);
}

function keepNames(snap: QuestSnapshot): string[] {
    return [
        ...Object.values(ER_ITEM).map(item => item.name),
        ...LIQUORS.map(liquor => liquor.name),
        ...AXES.map(axe => axe.name),
        ...foodNames().flatMap(foodForms),
        ...plannedGear(snap)
    ].map(name => name.toLowerCase());
}

async function buyBoots(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(ER_ITEM.CLIMBING_BOOTS.name)) {
        return true;
    }
    if (Inventory.count(ER_ITEM.COINS.name) < BOOT_COST) {
        log(`need ${BOOT_COST} coins for Climbing boots`);
        return false;
    }
    // Radius 1: Tenzing is inside his hut and a wider radius is satisfied on the doorstep.
    if (!(await Traversal.walkResilient(ER_TILE.TENZING, { radius: 1, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const before = Inventory.count(ER_ITEM.CLIMBING_BOOTS.name);
    await talkChoosingBy(TENZING_BOOTS.npc, TENZING_DONE_RULES, TENZING_BOOTS.prefer, log);
    return Execution.delayUntil(() => Inventory.count(ER_ITEM.CLIMBING_BOOTS.name) > before, 8000);
}

// Why: this runs on every decide() tick while you're still off the mountain, so each branch has to be idempotent; a step that leaves the snapshot unchanged spins here forever.

/** The loadout in one pure pass; null once the pack is ready to travel. */
export function prepare(snap: QuestSnapshot, zone: EadgarZone, scarecrowSlots = 0): QuestStep | null {
    const bootsReady = held(snap, ER_ITEM.CLIMBING_BOOTS) > 0 || worn(snap, ER_ITEM.CLIMBING_BOOTS);
    // Past the stile a bank trip means climbing back down the secret way, so only a spent pack or missing boots is worth it.
    if (committed(zone) && bootsReady && foodHeld(snap) >= FOOD_FLOOR) {
        if (!worn(snap, ER_ITEM.CLIMBING_BOOTS)) {
            return wearAll([ER_ITEM.CLIMBING_BOOTS.name]);
        }
        const carried = plannedGear(snap).filter(name => hasName(snap, name));
        return carried.length > 0 ? wearAll(carried) : null;
    }

    if (!snap.bankKnown) {
        return scanBank(snap);
    }

    const keep = keepNames(snap);
    if ([...snap.inv].some(([name, count]) => name === UNID_RANARR.name.toLowerCase()
        ? count > held(snap, UNID_RANARR)
        : !keep.includes(name))) {
        return returnForSupplies(snap) ?? { kind: 'deposit', keep, keepIds: keepIds(), exactKeep: true };
    }

    const fromVault: { name: string; qty: number; id: number }[] = [];
    if (held(snap, ER_ITEM.COINS) < COIN_FLOOR && banked(snap, ER_ITEM.COINS) > 0) {
        fromVault.push({
            name: ER_ITEM.COINS.name,
            id: ER_ITEM.COINS.id,
            qty: Math.min(COIN_FLOAT - held(snap, ER_ITEM.COINS), banked(snap, ER_ITEM.COINS))
        });
    }
    if (!bootsReady && banked(snap, ER_ITEM.CLIMBING_BOOTS) > 0) {
        fromVault.push({ name: ER_ITEM.CLIMBING_BOOTS.name, id: ER_ITEM.CLIMBING_BOOTS.id, qty: 1 });
    }
    // A loadout names what you want; anything the bank lacks is skipped, as this quest fights nothing it can't walk away from.
    for (const name of plannedGear(snap)) {
        const inPack = heldName(snap, name);
        if (inPack === 0 && bankedName(snap, name) > 0) {
            fromVault.push({ name, qty: 1, id: -1 });
        }
    }
    const stage = snap.progress?.stage ?? snap.stage;
    const foodWant = foodTarget(scarecrowSlots);
    const climbing = stage === EADGAR_STAGE.NOT_STARTED || stage === EADGAR_STAGE.STARTED
        || stage === EADGAR_STAGE.NEEDS_PARROT
        || (stage === EADGAR_STAGE.NEEDS_ITEMS && scarecrowSlots === 0 && held(snap, ER_ITEM.DIRTY_ROBE) > 0);
    const have = foodHeld(snap);
    const foods = foodChoices(stage);
    const missingHp = climbing ? CLIMB_HP - foods.reduce((sum, { name, hp }) => sum + heldName(snap, name) * hp, 0) : 0;
    const food = foods.find(({ name }) => bankedName(snap, name) > 0);
    if (food && (have < foodWant || missingHp > 0)) {
        const extra = Math.ceil(missingHp / food.hp);
        const room = (snap.freeSlots ?? 28) - fromVault.length;
        const qty = Math.min(Math.max(foodWant - have, extra), bankedName(snap, food.name), room);
        if (qty > 0) fromVault.push({ name: food.name, qty, id: -1 });
    }
    if (fromVault.length > 0) {
        // Why: only the ranarr vial needs an exact id; food is matched by display name.
        return withdrawSupplies(snap, fromVault.map(item => (item.id < 0 ? { name: item.name, qty: item.qty } : item)));
    }

    const toWear = plannedGear(snap).filter(name => hasName(snap, name));
    if (toWear.length > 0) {
        return wearAll(toWear);
    }
    if (!bootsReady) {
        if (held(snap, ER_ITEM.COINS) < BOOT_COST) {
            return waitStep(`need ${BOOT_COST} gp for Climbing boots, the bank has none`);
        }
        return customStep('buy Climbing boots from Tenzing (12gp)', buyBoots);
    }
    if (!worn(snap, ER_ITEM.CLIMBING_BOOTS)) {
        return wearAll([ER_ITEM.CLIMBING_BOOTS.name]);
    }
    if (have === 0 || (!food && missingHp > 0)) {
        const item = QuestFood.name || 'Trout';
        const count = climbing ? Math.max(foodWant, Math.ceil(CLIMB_HP / healingPerSlot(item))) : foodWant;
        return returnForSupplies(snap) ?? {
            kind: 'wait', reason: 'restock food for Trollheim', prepareFood: { item, count }
        };
    }
    // Why: every leg onto Trollheim crosses the Thrower Trolls, who open on sight, so a pack the bank could not fill does not set out.
    const walkFood = Math.min(foodWant, WALK_FOOD);
    if (foodHeld(snap) < walkFood) {
        return waitStep(`not walking under the Thrower Trolls on ${foodHeld(snap)} food: ${walkFood} wanted and the bank has no more`);
    }
    return null;
}

// Gathering

async function takeGround(name: string, log: (m: string) => void): Promise<boolean> {
    const drop = GroundItems.query().name(name).within(12).nearest();
    if (!drop) {
        return false;
    }
    log(`taking ${name}`);
    return (await drop.interact('Take')) && Execution.delayUntil(() => Inventory.contains(name), 8000);
}

// Why: logs are wanted twice, with the chickens and grain in Ardougne and again beside the Falador bank for the drying fire; one anchor makes the other trip 500 tiles longer.
function nearestTrees(): Tile {
    const here = Game.tile();
    if (!here) {
        return ER_TILE.TREES;
    }
    return ER_TILE.TREES.distanceTo(here) <= ER_TILE.TREES_FALADOR.distanceTo(here)
        ? ER_TILE.TREES
        : ER_TILE.TREES_FALADOR;
}

/** Chop until the pack holds `qty` logs. */
async function chopLogs(qty: number, log: (m: string) => void): Promise<boolean> {
    const trees = nearestTrees();
    for (let attempt = 0; attempt < 40; attempt++) {
        if (Inventory.count(ER_ITEM.LOGS.name) >= qty) {
            return true;
        }
        if (chopStopped(log)) {
            return false;
        }
        const here = Game.tile();
        if (!here || trees.distanceTo(here) > 12) {
            if (!(await Traversal.walkResilient(trees, { radius: 6, attempts: 3, timeoutMs: 180_000, log }))) {
                return false;
            }
        }
        const tree = await findSceneTarget(() => Locs.query().name('Tree').action('Chop down').where(treeStands).within(10).nearest(), 2);
        if (!tree) {
            continue;
        }
        const before = Inventory.count(ER_ITEM.LOGS.name);
        await chopTree(tree, () => Inventory.count(ER_ITEM.LOGS.name) > before, 30_000);
    }
    log(`could not cut ${qty} logs`);
    return false;
}

// Why: arming a protection prayer for a level-1 chicken burns a bar the stronghold walk still needs, so this is a plain attack-and-loot loop.

/** Kill chickens at the Ardougne farm until the pack holds `qty` raw chicken. */
async function huntChickens(qty: number, log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < 60; attempt++) {
        if (Inventory.count(ER_ITEM.RAW_CHICKEN.name) >= qty) {
            return true;
        }
        if (await takeGround(ER_ITEM.RAW_CHICKEN.name, log)) {
            continue;
        }
        const here = Game.tile();
        if (!here || ER_TILE.CHICKENS.distanceTo(here) > 10) {
            if (!(await Traversal.walkResilient(ER_TILE.CHICKENS, { radius: 5, attempts: 3, timeoutMs: 180_000, log }))) {
                return false;
            }
            continue;
        }
        if (Game.inCombat()) {
            await Execution.delayUntil(() => !Game.inCombat(), 60_000);
            continue;
        }
        const target = await findSceneTarget(() => Npcs.query()
            .where(n => n.id === CHICKEN_NPC_ID && !n.inCombat && !n.targetsAnotherPlayer())
            .action('Attack')
            .within(12)
            .nearest(), 3);
        if (!target) {
            continue;
        }
        Game.setCombatStyle('strength');
        if (!(await target.interact('Attack'))) {
            continue;
        }
        await Execution.delayUntil(
            () => GroundItems.query().name(ER_ITEM.RAW_CHICKEN.name).within(12).nearest() !== null || !target.valid(),
            60_000
        );
    }
    log(`could not gather ${qty} raw chicken`);
    return false;
}

/** Bank, then the trees north of the Ardougne bank. Null once the pack holds enough. */
export function sourceLogs(snap: QuestSnapshot, qty: number): QuestStep | null {
    if (held(snap, ER_ITEM.LOGS) >= qty) {
        return null;
    }
    return fromBank(snap, ER_ITEM.LOGS, qty)
        ?? sourceAxe(snap)
        ?? { kind: 'custom', name: `chop ${qty} logs`, run: log => chopLogs(qty, log) };
}

/** Bank, then the Ardougne farm. Null once the pack holds enough. */
export function sourceChickens(snap: QuestSnapshot, qty: number): QuestStep | null {
    if (held(snap, ER_ITEM.RAW_CHICKEN) >= qty) {
        return null;
    }
    return fromBank(snap, ER_ITEM.RAW_CHICKEN, qty)
        ?? { kind: 'custom', name: `kill chickens for ${qty} raw chicken`, run: log => huntChickens(qty, log) };
}

// Why: the field behind the stile is the closest wheat to the zoo, the trees and the chicken farm, where the rest of the scarecrow comes from.

/** Bank, then the Ardougne wheat field, one sheaf per pass. */
export function sourceGrain(snap: QuestSnapshot, qty: number): QuestStep | null {
    const room = qty - held(snap, ER_ITEM.GRAIN);
    if (room <= 0) {
        return null;
    }
    const foodFloor = foodTarget(qty);
    if ((snap.freeSlots ?? 28) < room && foodHeld(snap) > foodFloor) {
        return returnForSupplies(snap) ?? {
            kind: 'deposit', keep: keepNames(snap), keepIds: keepIds(), exactKeep: true,
            room, roomKeep: { foods: QUEST_FOOD_ITEMS.map(item => item.id), foodFloor }
        };
    }
    return fromBank(snap, ER_ITEM.GRAIN, qty)
        ?? { kind: 'pickLoc', loc: 'Wheat', op: 'Pick', item: ER_ITEM.GRAIN.name, anchor: ER_TILE.WHEAT };
}
