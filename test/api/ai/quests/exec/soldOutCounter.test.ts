import { afterEach, beforeEach, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ANCHOR = new Tile(3014, 3204, 0);
const restores: (() => void)[] = [];

/** A counter whose shelf is a function of the ticks stood at it. */
let shelf: (tick: number) => Record<string, number>;
let tick: number;
let interrupted: number;
let bought: string[];

beforeEach(() => {
    tick = 0;
    interrupted = Infinity;
    bought = [];
    restores.push(
        stubProps(Game, { tile: () => ANCHOR }),
        stubProps(EventSignal, { pending: () => tick >= interrupted }),
        stubProps(Inventory, { count: (name: string) => name === 'Coins' ? 5000 : bought.filter(item => item === name).length }),
        stubProps(Execution, {
            delayUntilTicks: async (ready: () => boolean, limit: number) => {
                for (let waited = 0; waited < limit && !ready(); waited++) tick++;
                return ready();
            }
        }),
        stubProps(Shop, {
            open: async () => true,
            close: async () => {},
            stock: () => Object.entries(shelf(tick)).map(([name, count], slot) => ({ name, count, slot })),
            buy: async (name: string) => {
                if (!shelf(tick)[name]) return 0;
                bought.push(name);
                return 1;
            }
        })
    );
});

afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

function buy(more: Partial<Extract<QuestStep, { kind: 'buy' }>> = {}): Promise<boolean> {
    return executeStep({ kind: 'buy', item: 'Redberries', qty: 1, shop: { npc: 'Wydin', anchor: ANCHOR }, estGp: 20, ...more }, [], () => {});
}

test('a sold-out shelf is waited for at the counter and bought from as it fills', async () => {
    shelf = now => ({ Redberries: now >= 60 ? 1 : 0 });
    expect(await buy()).toBe(true);
    expect(bought).toEqual(['Redberries']);
    expect(tick).toBe(60);
});

test('a full shelf is bought from at once', async () => {
    shelf = () => ({ Redberries: 3 });
    expect(await buy()).toBe(true);
    expect(tick).toBe(0);
});

test('an item the shop does not sell is not waited for', async () => {
    shelf = () => ({ 'Pot of flour': 3 });
    expect(await buy()).toBe(false);
    expect(tick).toBe(0);
});

test('the wait ends after a little over a minute', async () => {
    shelf = () => ({ Redberries: 0 });
    expect(await buy()).toBe(false);
    expect(tick).toBe(105);
});

test('a random event or a skip ends the wait', async () => {
    shelf = () => ({ Redberries: 0 });
    interrupted = 7;
    expect(await buy()).toBe(false);
    expect(tick).toBe(7);
});

test('an alternative on the shelf is bought without a wait, and either ends one', async () => {
    shelf = () => ({ Redberries: 0, 'Pot of flour': 2 });
    expect(await buy({ alternative: 'Pot of flour' })).toBe(true);
    expect(tick).toBe(0);
    shelf = now => ({ Redberries: 0, 'Pot of flour': now >= 30 ? 1 : 0 });
    expect(await buy({ alternative: 'Pot of flour' })).toBe(true);
    expect(tick).toBe(30);
    expect(bought).toEqual(['Pot of flour', 'Pot of flour']);
});
