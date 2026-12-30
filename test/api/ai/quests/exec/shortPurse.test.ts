import { afterEach, beforeEach, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ANCHOR = new Tile(3203, 3398, 0);
const BANK = new Tile(3185, 3440, 0);
const restores: (() => void)[] = [];

let coins: number;
let banked: number;
let stock: number;
let price: number;
let free: number;
let owned: number;
let trips: number;

beforeEach(() => {
    coins = 260;
    banked = 5000;
    stock = 3;
    price = 300;
    free = 10;
    owned = 0;
    trips = 0;
    restores.push(
        stubProps(Game, { tile: () => ANCHOR }),
        stubProps(Inventory, { count: (name: string) => name === 'Coins' ? coins : owned, free: () => free }),
        stubProps(Banking, { open: async () => { trips++; return true; } }),
        stubProps(Bank, {
            withdrawX: async (_name: string, qty: number) => {
                const got = Math.min(qty, banked);
                banked -= got;
                coins += got;
                return got > 0;
            }
        }),
        stubProps(Modals, { close: async () => true }),
        stubProps(Shop, {
            open: async () => true,
            close: async () => {},
            stock: () => [{ name: 'Longsword', count: stock, slot: 0 }],
            buy: async () => {
                if (stock === 0 || free === 0 || coins < price) return 0;
                stock--;
                coins -= price;
                owned++;
                return 1;
            }
        })
    );
});

afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const buy = (): Promise<boolean> => executeStep(
    { kind: 'buy', item: 'Longsword', qty: 1, shop: { npc: 'Shop keeper', anchor: ANCHOR }, estGp: 320, bank: BANK }, [], () => {}
);

test('a purse over a quarter of the float but under the price goes to the bank once refused', async () => {
    expect(await buy()).toBe(false);
    expect(trips).toBe(1);
    expect(coins).toBe(1000);
    expect(await buy()).toBe(true);
    expect(trips).toBe(1);
});

test('a purse that pays makes no trip', async () => {
    price = 250;
    expect(await buy()).toBe(true);
    expect(trips).toBe(0);
});

test('an empty bank is walked to once for the same purse', async () => {
    coins = 270;
    banked = 0;
    for (let attempt = 0; attempt < 4; attempt++) expect(await buy()).toBe(false);
    expect(trips).toBe(1);
});

test('a sold-out shelf, a full pack and a purse at the estimate are not a matter of coins', async () => {
    stock = 0;
    await buy();
    stock = 3;
    free = 0;
    await buy();
    free = 10;
    coins = 320;
    price = 400;
    await buy();
    expect(trips).toBe(0);
});
