import { describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { ITEM_SPAWNS, SHOP_STANDS, shelfPrice } from '#/bot/api/ai/quests/data/sources.js';
import { itemIds } from '#/bot/data/itemName.js';
import { SHOP_DB } from '#/bot/data/shopdb.js';
import { UNTRADEABLE_IDS } from '#/bot/data/untradeable.js';

describe('SHOP_STANDS', () => {
    test.each(SHOP_STANDS.map(stand => [stand.shop, stand] as const))('%s stocks something that is for sale to all', (_shop, stand) => {
        const stocked = SHOP_DB[stand.shop]?.items.filter(item => item.baseline > 0) ?? [];
        expect(stocked.length).toBeGreaterThan(0);
        for (const item of stocked) expect(shelfPrice(stand, item.name, 1)).toBeGreaterThan(0);
    });

    test('are different shops in different places', () => {
        expect(new Set(SHOP_STANDS.map(stand => stand.shop)).size).toBe(SHOP_STANDS.length);
        expect(new Set(SHOP_STANDS.map(stand => `${stand.keeper}@${stand.at.x},${stand.at.z}`)).size).toBe(SHOP_STANDS.length);
    });
});

describe('ITEM_SPAWNS', () => {
    test.each(Object.entries(ITEM_SPAWNS))('%s is an item any account may take', (name, spawns) => {
        expect(name).toBe(name.toLowerCase());
        expect(itemIds(name).some(id => !UNTRADEABLE_IDS.includes(id))).toBe(true);
        expect(spawns.length).toBeGreaterThan(0);
    });
});

describe('shelfPrice', () => {
    const stand = { shop: 'junglestore', keeper: 'Jiminua', at: new Tile(2767, 3122, 0) };

    test('asks more for each one bought, and no more than the shelf holds', () => {
        const one = shelfPrice(stand, 'Rope', 1)!;
        const five = shelfPrice(stand, 'Rope', 5)!;
        expect(one).toBeGreaterThanOrEqual(27);
        expect(five).toBeGreaterThan(5 * (one - 3));
        expect(shelfPrice(stand, 'Rope', 500)).toBe(shelfPrice(stand, 'Rope', 10));
    });

    test('is null for an item the shop does not stock by itself', () => {
        expect(shelfPrice(stand, 'Dragon longsword', 1)).toBeNull();
        expect(shelfPrice({ ...stand, shop: 'miningstore' }, 'Iron bar', 1)).toBeNull();
        expect(shelfPrice({ ...stand, shop: 'no such shop' }, 'Rope', 1)).toBeNull();
    });
});
