// docs/reference/quest-sourcing.md
import { SHOP_DB } from '../../../../data/shopdb.js';
import Tile from '../../../../geometry/Tile.js';
import { buyoutCost } from '../../../shop/shopPrice.js';

/** A counter an ordinary account can walk to: its `SHOP_DB` key, its keeper and where to stand. */
export interface ShopStand {
    shop: string;
    keeper: string;
    at: Tile;
}

const stand = (shop: string, keeper: string, x: number, z: number, level = 0): ShopStand => ({ shop, keeper, at: new Tile(x, z, level) });

// Why: shops behind a quest, a guild or the Wilderness are left out, as a second source that most accounts cannot reach is no source.

/** Shops the engine may turn to when a quest's own shop fails, in no order; the nearest that stocks the item is asked first. */
export const SHOP_STANDS: readonly ShopStand[] = [
    stand('generalshop1', 'Shop keeper', 3212, 3247),
    stand('generalshop2', 'Shop keeper', 3218, 3414),
    stand('generalshop4', 'Shop keeper', 2955, 3389),
    stand('generalshop6', 'Shop keeper', 2947, 3216),
    stand('khazardshop', 'Shop keeper', 2641, 3171),
    stand('adventurershop', 'Aemad', 2613, 3294),
    stand('arheinstore', 'Arhein', 2803, 3430),
    stand('junglestore', 'Jiminua', 2767, 3122),
    stand('shantayshop', 'Shantay', 3304, 3123),
    stand('wydinstore', 'Wydin', 3014, 3204),
    stand('bakery', 'Baker', 2669, 3310),
    stand('boozeshop', 'Zambo', 2925, 3143),
    stand('candleshop', 'Candle maker', 2800, 3439),
    stand('clotheshop', 'Thessalia', 3204, 3417),
    stand('craftingshop2', 'Dommik', 3316, 3192),
    stand('fishingshop', 'Gerrant', 3013, 3224),
    stand('fishingshop2', 'Harry', 2833, 3443),
    stand('herbloreshop', 'Jatix', 2899, 3427),
    stand('magicshop', 'Betty', 3012, 3258),
    stand('runeshop', 'Aubury', 3253, 3401),
    stand('staffshop', 'Zaff', 3203, 3433),
    stand('archeryshop', 'Lowe', 3231, 3421),
    stand('archeryshop2', 'Hickton', 2821, 3442),
    stand('axeshop', 'Bob', 3231, 3203),
    stand('pickaxeshop', 'Nurmof', 2997, 9844),
    stand('swordshop', 'Shop keeper', 3203, 3397),
    stand('scimitarshop', 'Zeke', 3288, 3190),
    stand('maceshop', 'Flynn', 2951, 3386),
    stand('helmetshop', 'Peksa', 3076, 3429),
    stand('armourshop', 'Horvik', 3229, 3438),
    stand('chainmailshop', 'Wayne', 2973, 3312),
    stand('legsshop', 'Louie legs', 3316, 3175),
    stand('skirtshop', 'Ranael', 3316, 3164),
    stand('shieldshop', 'Cassie', 2979, 3383)
];

/** What `qty` of an item costs there with a little over, as each one others bought raises the price, or null when the shop does not stock it. */
export function shelfPrice(stand: ShopStand, item: string, qty: number): number | null {
    const shop = SHOP_DB[stand.shop];
    const row = shop?.items.find(line => line.name.toLowerCase() === item.toLowerCase() && line.baseline > 0);
    return row ? Math.ceil(buyoutCost(row.cost, Math.min(qty, row.baseline), shop.sell, shop.delta) * 1.1) + 1 : null;
}

const at = (x: number, z: number): Tile => new Tile(x, z, 0);

/** Ground spawns of tools and plain ingredients on open ground, keyed by lower-case item name. */
export const ITEM_SPAWNS: Readonly<Record<string, readonly Tile[]>> = {
    bucket: [at(3225, 3294), at(3307, 3195), at(2616, 3255), at(2766, 3441)],
    pot: [at(3210, 3212), at(3232, 3399)],
    jug: [at(3212, 3212)],
    knife: [at(3224, 3202), at(2700, 3407), at(2820, 3450)],
    spade: [at(2981, 3369), at(2574, 3331), at(3120, 3359)],
    shears: [at(3152, 3306)],
    hammer: [at(2684, 3318)],
    chisel: [at(2683, 3318)],
    'bronze pickaxe': [at(2963, 3216), at(3009, 3342), at(3081, 3429)],
    'leather gloves': [at(3097, 3486), at(3234, 3151)],
    'pie dish': [at(3222, 3494), at(2820, 3455)],
    bowl: [at(2667, 3387)],
    egg: [at(3229, 3299), at(3016, 3295)],
    cheese: [at(3084, 3261)],
    tomato: [at(3087, 3261)],
    redberries: [at(3271, 3366)],
    'cadava berries': [at(3266, 3361)],
    rope: [at(2904, 3152)]
};
