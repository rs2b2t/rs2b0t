import { waitStep } from '../../engine/questSteps.js';
import Tile from '../../../../../geometry/Tile.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { PC_ITEM, PC_TILE, banked, held, type PlagueItem } from './areas.js';
import { ropeShop } from '../upass/supplies.js';
import { takeFromHouse } from './east.js';

// Why: Shop.open matches the owning NPC's display name, and nobody here is called 'Shop keeper'.
export const AEMAD = { npc: 'Aemad', anchor: PC_TILE.AEMAD };
export const JATIX = { npc: 'Jatix', anchor: PC_TILE.JATIX };
export const WYDIN = { npc: 'Wydin', anchor: PC_TILE.WYDIN };
export const HECKEL = { npc: 'Heckel Funch', anchor: PC_TILE.HECKEL };

const ROPE_PRICE = 60;
const PESTLE_PRICE = 40;
const CHOCOLATE_PRICE = 60;
const CHOCOLATE_RESTOCK_TICKS = 100;
/** Headroom over the 2 to 6 coins the grocer asks for each of his three. */
const GROCERY_PRICE = 10;
/** Tries in a row without a sale after which the groceries are found elsewhere. */
const GROCER_GIVE_UP = 2;
/** Tiles round the dwellberries' spawn in which an account waits for them instead of going to the grocer. */
const AT_SPAWN = 12;

/** One float for all 3 shops, with headroom over their asking prices. */
const PURSE = 2000;

export function withdrawFrom(items: { name: string; id: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: PC_TILE.BANK };
}

// Why: one bank inventory serves every booth, and the shopping float is asked for beside the snape grass spawns, 500 tiles from the Ardougne booth this quest banks at.
function withdrawAnywhere(items: { name: string; id: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items };
}

export function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: PC_TILE.BANK };
}

function fromBank(snap: QuestSnapshot, item: PlagueItem, qty: number): QuestStep | null {
    if (!snap.bankKnown) {
        return scanBank();
    }
    const stock = banked(snap, item);
    if (stock <= 0) {
        return null;
    }
    return withdrawFrom([{ name: item.name, id: item.id, qty: Math.min(qty - held(snap, item), stock) }]);
}

// Why: Jethick reissues the book and Bravek the warrant only while neither the pack nor the bank holds one, so a banked copy has to come out first.

/** Withdraw a quest-issued item the bank is holding, or null when it is not banked. */
export function reclaim(snap: QuestSnapshot, item: PlagueItem): QuestStep | null {
    return held(snap, item) > 0 ? null : fromBank(snap, item, 1);
}

/** What the rope, pestle and chocolate bar cost between them. */
const SHOPPING_NEED = ROPE_PRICE + PESTLE_PRICE + CHOCOLATE_PRICE;

// Why: the float is drawn once and spent down, so the trigger is the shopping still to do; a purse topped back to 2000 after every price walks to a bank between shops.
function sourcePurse(snap: QuestSnapshot, floor: number, blocking: boolean): QuestStep | null {
    if (held(snap, PC_ITEM.COINS) >= floor) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const available = banked(snap, PC_ITEM.COINS);
    if (available <= 0) {
        return blocking ? waitStep('no coins banked for the rope, pestle and chocolate bar') : null;
    }
    return withdrawAnywhere([{ name: PC_ITEM.COINS.name, id: PC_ITEM.COINS.id, qty: Math.min(PURSE, available) }]);
}

/** Draw the float for all 3 shops, or null once the pack carries the shopping money. */
export const sourceShoppingFloat = (snap: QuestSnapshot): QuestStep | null => sourcePurse(snap, SHOPPING_NEED, false);

/** Bank first, then the shop with a purse withdrawn ahead of the trip. */
export function buyItem(
    snap: QuestSnapshot,
    item: PlagueItem,
    qty: number,
    shop: { npc: string; anchor: Tile },
    unitGp: number,
    restockTicks?: number
): QuestStep | null {
    if (held(snap, item) >= qty) {
        return null;
    }
    const stocked = fromBank(snap, item, qty);
    if (stocked) {
        return stocked;
    }
    const missing = qty - held(snap, item);
    const gp = missing * unitGp;
    // Why: the shops are a rope in Ardougne, a pestle in Taverley and a chocolate bar in Port Sarim, so the float is drawn once.
    const purse = sourcePurse(snap, gp, true);
    return purse ?? { kind: 'buy', item: item.name, qty: missing, shop, estGp: gp, restockTicks };
}

// Why: a respawning spawn is worth waiting on, as walking away and back costs more than the respawn timer.

/** Bank first, then the ground spawn. Null once the pack already holds enough. */
export function takeSpawn(snap: QuestSnapshot, item: PlagueItem, qty: number, anchor: Tile): QuestStep | null {
    if (held(snap, item) >= qty) {
        return null;
    }
    return fromBank(snap, item, qty) ?? { kind: 'grabGround', item: item.name, anchor, waitIfMissing: true };
}

function fromHouseFloor(snap: QuestSnapshot, item: PlagueItem): QuestStep | null {
    if (held(snap, item) > 0) {
        return null;
    }
    return fromBank(snap, item, 1) ?? {
        kind: 'custom',
        name: `take the ${item.name.toLowerCase()} from Edmond's house`,
        run: log => takeFromHouse(item, log)
    };
}

export const sourceSpade = (snap: QuestSnapshot): QuestStep | null => fromHouseFloor(snap, PC_ITEM.SPADE);

export const sourcePicture = (snap: QuestSnapshot): QuestStep | null => fromHouseFloor(snap, PC_ITEM.PICTURE);

// Why: the garden takes 4 pours and hands the bucket back empty each time, so 1 bucket is 4 fountain round trips and 4 buckets is 1.

/** How many buckets the garden leg carries. */
export const BUCKET_TARGET = 4;

export function sourceBucket(snap: QuestSnapshot, qty = BUCKET_TARGET): QuestStep | null {
    if (held(snap, PC_ITEM.BUCKET) >= qty) {
        return null;
    }
    return fromBank(snap, PC_ITEM.BUCKET, qty)
        ?? { kind: 'grabGround', item: PC_ITEM.BUCKET.name, anchor: PC_TILE.BUCKET_SPAWN, waitIfMissing: true };
}

export const sourceDwellberries = (snap: QuestSnapshot): QuestStep | null =>
    takeSpawn(snap, PC_ITEM.DWELLBERRIES, 1, PC_TILE.DWELLBERRIES);

// Why: Heckel Funch in the Grand Tree is as far from Edmond as the dwellberry spawn and sells chocolate dust and milk besides, which saves the cows, Taverley and Port Sarim.
// Why: the dwellberries are bought last, so holding them says the visit is over, whatever he had left on the shelf.
// Why: a walk that ends elsewhere clears `noProgress`, so an account he sold nothing, at a spawn somebody else just emptied, would be sent back to him for every try there.

/** Chocolate dust, milk and dwellberries in one stop at the gnomes' grocer; null once that is over, or with no coins for it. */
export function sourceGroceries(snap: QuestSnapshot): QuestStep | null {
    const over = [PC_ITEM.DWELLBERRIES, PC_ITEM.CHOCOLATY_MILK, PC_ITEM.HANGOVER_CURE].some(item => held(snap, item) > 0);
    const list = [PC_ITEM.CHOCOLATE_DUST, PC_ITEM.BUCKET_MILK, PC_ITEM.DWELLBERRIES];
    const coins = held(snap, PC_ITEM.COINS) + banked(snap, PC_ITEM.COINS);
    const atSpawn = !!snap.tile && PC_TILE.DWELLBERRIES.distanceTo(snap.tile) <= AT_SPAWN;
    if (over || atSpawn || snap.noProgress >= GROCER_GIVE_UP || coins < list.length * GROCERY_PRICE) {
        return null;
    }
    for (const item of list) {
        const step = buyItem(snap, item, 1, HECKEL, GROCERY_PRICE);
        if (step) {
            return step;
        }
    }
    return null;
}

export const sourceSnapeGrass = (snap: QuestSnapshot): QuestStep | null =>
    takeSpawn(snap, PC_ITEM.SNAPE_GRASS, 1, PC_TILE.SNAPE_GRASS);

export function sourceRope(snap: QuestSnapshot): QuestStep | null {
    const shop = ropeShop(snap, AEMAD);
    return buyItem(snap, PC_ITEM.ROPE, 1, shop, ROPE_PRICE, shop === AEMAD ? 100 : 20);
}

export const sourcePestle = (snap: QuestSnapshot): QuestStep | null =>
    buyItem(snap, PC_ITEM.PESTLE, 1, JATIX, PESTLE_PRICE);

export const sourceChocolateBar = (snap: QuestSnapshot): QuestStep | null =>
    buyItem(snap, PC_ITEM.CHOCOLATE_BAR, 1, WYDIN, CHOCOLATE_PRICE, CHOCOLATE_RESTOCK_TICKS);

/** Milk a cow in the field north-east of Ardougne; the empty bucket comes first. */
export function sourceMilk(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, PC_ITEM.BUCKET_MILK) > 0) {
        return null;
    }
    return fromBank(snap, PC_ITEM.BUCKET_MILK, 1)
        ?? sourceBucket(snap, 1)
        ?? {
            kind: 'useOn',
            item: PC_ITEM.BUCKET.name,
            targetKind: 'npc',
            target: 'Cow',
            anchor: PC_TILE.COW_FIELD,
            product: PC_ITEM.BUCKET_MILK.name
        };
}
