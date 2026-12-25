import { customStep as custom, talkTo, waitStep } from '../../engine/questSteps.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type Tile from '../../../../../geometry/Tile.js';
import {
    bankedItem,
    bankedName,
    hasName,
    heldItem,
    heldName,
    wornItem
} from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { talkChoosingBy } from '../../exec/primitives.js';
import { questFoodNames } from '../../food.js';
import { ESCAPE_JEWELLERY, bestEscapeJewellery } from '../../fight/escape.js';
import { getWax } from '../merlinscrystal.js';
import {
    BOOT_COST,
    COMBAT_FOODS,
    FALADOR_WEST_BANK,
    PRAYER_POTIONS,
    TENZING_BOOTS,
    TENZING_DONE_RULES,
    committed,
    trollZone
} from '../trollstronghold/areas.js';
import { plannedGear, wearAll } from '../trollstronghold/index.js';
import { guarded } from '../eadgar/travel.js';
import { DUNSTAN_TALK, SLED_LOGS, TR_ITEM, TR_TILE, type TrItem } from './areas.js';

type Log = (m: string) => void;

export interface FoodPlan {
    target: number;
    /** Below this the trip is not started, and a spent pack goes back to the bank. */
    floor: number;
}

// Why: the stronghold talks only cross the throwers, the plateau has seven melee hunters on the way, and Arrg is a level-113 troll that also throws rocks.
export const FOOD = {
    STRONGHOLD: { target: 6, floor: 2 },
    WAY: { target: 10, floor: 6 },
    ARRG: { target: 20, floor: 12 }
} as const satisfies Record<string, FoodPlan>;

/** Prayer potions drawn for the way and for Arrg; optional, a bank without them only means more food is eaten. */
export const WAY_POTIONS = 1;
export const ARRG_POTIONS = 4;

/** Coins for the climbing boots, the cake tin, a bucket and a rope. */
const COIN_FLOOR = 60;
const COIN_FLOAT = 200;

const PRICE = { CAKE_TIN: 15, BUCKET: 5, ROPE: 30 } as const;

export function foodNames(): string[] {
    return questFoodNames(COMBAT_FOODS);
}

export function foodHeld(snap: QuestSnapshot): number {
    return foodNames().reduce((total, name) => total + heldName(snap, name), 0);
}

function potionsHeld(snap: QuestSnapshot): number {
    return PRAYER_POTIONS.reduce((total, name) => total + heldName(snap, name), 0);
}

export const held = (snap: QuestSnapshot, item: TrItem): number => heldItem(snap, item);
export const banked = (snap: QuestSnapshot, item: TrItem): number => (snap.bankKnown ? bankedItem(snap, item) : 0);
const worn = (snap: QuestSnapshot, item: TrItem): boolean => wornItem(snap, item);

export function waxedSledReady(snap: QuestSnapshot): boolean {
    return held(snap, TR_ITEM.WAXED_SLED) > 0 || worn(snap, TR_ITEM.WAXED_SLED);
}

// Why: `nearest` ranks banks by straight line, and above the stile that picks banks the mountain has no way down to.
export function questBank(snap: QuestSnapshot): Tile | undefined {
    return committed(trollZone(snap.tile)) ? FALADOR_WEST_BANK : undefined;
}

export const scanBank = (snap: QuestSnapshot): QuestStep => ({ kind: 'scanBank', bank: questBank(snap) });

type Draw = { name: string; qty: number; id?: number };

const withdraw = (snap: QuestSnapshot, items: Draw[]): QuestStep => ({ kind: 'withdraw', items, bank: questBank(snap) });

function draw(item: TrItem, qty: number): Draw {
    return { name: item.name, id: item.id, qty };
}

export const withdrawOne = (snap: QuestSnapshot, item: TrItem): QuestStep => withdraw(snap, [draw(item, 1)]);

const QUEST_IDS: readonly number[] = Object.values(TR_ITEM).map(item => item.id);

function keepNames(snap: QuestSnapshot): string[] {
    return [
        ...Object.values(TR_ITEM).map(item => item.name),
        ...PRAYER_POTIONS,
        ...ESCAPE_JEWELLERY.map(jewel => jewel.name),
        ...foodNames(),
        ...plannedGear(snap)
    ].map(name => name.toLowerCase());
}

function keepIds(): number[] {
    return [...QUEST_IDS, ...ESCAPE_JEWELLERY.map(jewel => jewel.id)];
}

/** Bank whatever this quest does not carry; null when the pack holds nothing else. */
export function tidy(snap: QuestSnapshot): QuestStep | null {
    const keep = keepNames(snap);
    if (![...snap.inv.keys()].some(name => !keep.includes(name))) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank(snap);
    }
    return { kind: 'deposit', keep, keepIds: keepIds(), exactKeep: true, bank: questBank(snap) };
}

async function buyBoots(log: Log): Promise<boolean> {
    if (Inventory.contains(TR_ITEM.CLIMBING_BOOTS.name)) {
        return true;
    }
    if (Inventory.count(TR_ITEM.COINS.name) < BOOT_COST) {
        log(`need ${BOOT_COST} coins for Climbing boots`);
        return false;
    }
    // Radius 1: Tenzing is inside his hut and a wider radius is satisfied on the doorstep.
    if (!(await Traversal.walkResilient(TR_TILE.TENZING, { radius: 1, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const before = Inventory.count(TR_ITEM.CLIMBING_BOOTS.name);
    await talkChoosingBy(TENZING_BOOTS.npc, TENZING_DONE_RULES, TENZING_BOOTS.prefer, log);
    return Execution.delayUntil(() => Inventory.count(TR_ITEM.CLIMBING_BOOTS.name) > before, 8000);
}

export interface TripPlan {
    food: FoodPlan;
    potions: number;
    /** Teleport jewellery for the way out when the bank has one. */
    jewel: boolean;
    /** Quest items the trip must carry. */
    carry: readonly { item: TrItem; qty: number }[];
}

// Why: this runs on every decide() pass off the mountain, so each branch is idempotent; a step that leaves the snapshot unchanged would spin here.

/** Boots, food, potions and the quest items for one trip up the mountain, in one pure pass; null once the pack is ready. */
export function prepare(snap: QuestSnapshot, plan: TripPlan): QuestStep | null {
    const boots = TR_ITEM.CLIMBING_BOOTS;
    const bootsReady = held(snap, boots) > 0 || worn(snap, boots);
    const carried = plan.carry.every(c => held(snap, c.item) + (worn(snap, c.item) ? 1 : 0) >= c.qty);
    // Past the stile a bank trip means climbing back down the secret way; only a spent pack is worth that.
    if (committed(trollZone(snap.tile)) && bootsReady && carried && foodHeld(snap) >= plan.food.floor) {
        if (!worn(snap, boots)) {
            return wearAll([boots.name]);
        }
        const gear = plannedGear(snap).filter(name => hasName(snap, name));
        return gear.length > 0 ? wearAll(gear) : null;
    }
    const junk = tidy(snap);
    if (junk) {
        return junk;
    }
    if (!snap.bankKnown) {
        return scanBank(snap);
    }

    const items: Draw[] = [];
    if (held(snap, TR_ITEM.COINS) < COIN_FLOOR && banked(snap, TR_ITEM.COINS) > 0) {
        items.push(draw(TR_ITEM.COINS, Math.min(COIN_FLOAT - held(snap, TR_ITEM.COINS), banked(snap, TR_ITEM.COINS))));
    }
    if (!bootsReady && banked(snap, boots) > 0) {
        items.push(draw(boots, 1));
    }
    for (const c of plan.carry) {
        const short = c.qty - held(snap, c.item) - (worn(snap, c.item) ? 1 : 0);
        if (short > 0 && banked(snap, c.item) > 0) {
            items.push(draw(c.item, Math.min(short, banked(snap, c.item))));
        }
    }
    for (const name of plannedGear(snap)) {
        if (!hasName(snap, name) && bankedName(snap, name) > 0) {
            items.push({ name, qty: 1 });
        }
    }
    let wantPotions = plan.potions - potionsHeld(snap);
    for (const name of PRAYER_POTIONS) {
        if (wantPotions <= 0) {
            break;
        }
        const stock = bankedName(snap, name);
        if (stock > 0) {
            const take = Math.min(wantPotions, stock);
            items.push({ name, qty: take });
            wantPotions -= take;
        }
    }
    if (plan.jewel && !bestEscapeJewellery(snap.invIds ?? new Map()) && snap.bankIds) {
        const jewel = bestEscapeJewellery(snap.bankIds);
        if (jewel) {
            items.push({ name: jewel.name, id: jewel.id, qty: 1 });
        }
    }
    const have = foodHeld(snap);
    if (have < plan.food.target) {
        for (const name of foodNames()) {
            const stock = bankedName(snap, name);
            if (stock > 0) {
                items.push({ name, qty: Math.min(plan.food.target - have, stock) });
                break;
            }
        }
    }
    if (items.length > 0) {
        const bank = questBank(snap);
        if (bank) {
            return guarded('return to Falador for supplies', log => Traversal.walkResilient(bank, { radius: 2, timeoutMs: 120_000, log }));
        }
        return withdraw(snap, items);
    }

    const gear = plannedGear(snap).filter(name => hasName(snap, name));
    if (gear.length > 0) {
        return wearAll(gear);
    }
    if (!bootsReady) {
        if (held(snap, TR_ITEM.COINS) < BOOT_COST) {
            return waitStep(`need ${BOOT_COST} gp for Climbing boots, and the bank has none`);
        }
        return custom('buy Climbing boots from Tenzing (12gp)', buyBoots);
    }
    if (!worn(snap, boots)) {
        return wearAll([boots.name]);
    }
    if (foodHeld(snap) < plan.food.floor) {
        return waitStep(`${foodHeld(snap)} food in the pack and none left in the bank; the trip wants ${plan.food.floor} (tried ${foodNames().join(', ')})`);
    }
    return null;
}

// Sled materials

/** The yew or maple logs, iron bar and rope Dunstan makes a sled from; null once the pack holds all three. */
export function sledMaterials(snap: QuestSnapshot): QuestStep | null {
    const logHeld = SLED_LOGS.some(item => held(snap, item) > 0);
    const barHeld = held(snap, TR_ITEM.IRON_BAR) > 0;
    const ropeHeld = held(snap, TR_ITEM.ROPE) > 0;
    if (logHeld && barHeld && ropeHeld) {
        return null;
    }
    const junk = tidy(snap);
    if (junk) {
        return junk;
    }
    if (!snap.bankKnown) {
        return scanBank(snap);
    }
    const items: Draw[] = [];
    const bankedLog = SLED_LOGS.find(item => banked(snap, item) > 0);
    if (!logHeld && bankedLog) {
        items.push(draw(bankedLog, 1));
    }
    if (!barHeld && banked(snap, TR_ITEM.IRON_BAR) > 0) {
        items.push(draw(TR_ITEM.IRON_BAR, 1));
    }
    if (!ropeHeld && banked(snap, TR_ITEM.ROPE) > 0) {
        items.push(draw(TR_ITEM.ROPE, 1));
    }
    if (items.length > 0) {
        return withdraw(snap, items);
    }
    // TODO: chop maple (Woodcutting 45) or yew (60) logs and smelt an iron bar when the bank has none; both come from the bank for now.
    if (!logHeld) {
        return waitStep('Dunstan needs yew or maple logs for the sled, and the bank has neither');
    }
    if (!barHeld) {
        return waitStep('Dunstan needs an iron bar for the sled, and the bank has none');
    }
    return { kind: 'buy', item: TR_ITEM.ROPE.name, qty: 1, shop: { npc: 'Arhein', anchor: TR_TILE.ARHEIN }, estGp: PRICE.ROPE };
}

// Sled wax

async function combine(use: TrItem, on: TrItem, product: TrItem, log: Log): Promise<boolean> {
    const a = Inventory.items().find(i => i.id === use.id);
    const b = Inventory.items().find(i => i.id === on.id);
    if (!a || !b) {
        log(`no ${use.name} and ${on.name} in the pack to combine`);
        return false;
    }
    const before = Inventory.countById(product.id);
    if (!(await a.useOn(b))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(product.id) > before, 6000);
}

// Why: `make_sled_wax` runs on swamp tar used on the bucket of wax and needs the cake tin; `make_waxed_sled` runs on the sled used on the wax, gives the tin back and moves 22 to 25.

/** Wax the sled; null once a waxed sled is held, worn or banked. Before it, the sled itself, from Dunstan if lost. */
export function waxTheSled(snap: QuestSnapshot): QuestStep | null {
    if (waxedSledReady(snap) || banked(snap, TR_ITEM.WAXED_SLED) > 0) {
        return null;
    }
    const sled = held(snap, TR_ITEM.SLED) > 0;
    if (!sled && banked(snap, TR_ITEM.SLED) === 0) {
        if (!snap.bankKnown) {
            return scanBank(snap);
        }
        return sledMaterials(snap) ?? talkTo(DUNSTAN_TALK);
    }
    const junk = tidy(snap);
    if (junk) {
        return junk;
    }
    const has = (item: TrItem): boolean => held(snap, item) > 0;
    const wax = has(TR_ITEM.WAX);
    const parts = has(TR_ITEM.BUCKET_OF_WAX) && has(TR_ITEM.SWAMP_TAR) && has(TR_ITEM.CAKE_TIN);
    const needs: TrItem[] = [TR_ITEM.SLED];
    if (!wax) {
        needs.push(TR_ITEM.WAX, TR_ITEM.BUCKET_OF_WAX, TR_ITEM.SWAMP_TAR, TR_ITEM.CAKE_TIN);
        if (!has(TR_ITEM.BUCKET_OF_WAX)) {
            needs.push(TR_ITEM.BUCKET, TR_ITEM.INSECT_REPELLENT);
        }
    }
    if (!snap.bankKnown) {
        return scanBank(snap);
    }
    const items = needs.filter(item => !has(item) && banked(snap, item) > 0).map(item => draw(item, 1));
    if (items.length > 0) {
        return withdraw(snap, items);
    }
    if (wax) {
        return custom('wax the sled', log => combine(TR_ITEM.SLED, TR_ITEM.WAX, TR_ITEM.WAXED_SLED, log));
    }
    if (parts) {
        return custom('mix the swamp tar into the wax', log => combine(TR_ITEM.SWAMP_TAR, TR_ITEM.BUCKET_OF_WAX, TR_ITEM.WAX, log));
    }
    // Catherby first: the tin, the bucket, the repellent and the hive are all there, the tar is south of Lumbridge.
    if (!has(TR_ITEM.CAKE_TIN)) {
        return { kind: 'buy', item: TR_ITEM.CAKE_TIN.name, qty: 1, shop: { npc: 'Arhein', anchor: TR_TILE.ARHEIN }, estGp: PRICE.CAKE_TIN };
    }
    if (!has(TR_ITEM.BUCKET_OF_WAX)) {
        if (!has(TR_ITEM.BUCKET)) {
            return { kind: 'buy', item: TR_ITEM.BUCKET.name, qty: 1, shop: { npc: 'Arhein', anchor: TR_TILE.ARHEIN }, estGp: PRICE.BUCKET };
        }
        // Why: the hive gives wax only to a bucket used on it after the repellent, and the repellent has a ground spawn by the hives.
        return custom('fill a bucket at the Catherby beehive', getWax);
    }
    return { kind: 'grabGround', item: TR_ITEM.SWAMP_TAR.name, anchor: TR_TILE.SWAMP_TAR, waitIfMissing: true };
}
