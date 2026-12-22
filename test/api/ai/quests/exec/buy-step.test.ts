import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Game } from '#/bot/api/game/Game.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const ANCHOR = new Tile(2595, 3087, 0);
const BUY = { kind: 'buy' as const, item: 'Rope', qty: 1, estGp: 20, shop: { npc: 'Ned', anchor: ANCHOR } };

let ropes = 0;
let walks: Tile[] = [];

beforeEach(() => {
    ropes = 0;
    walks = [];
    spyOn(Game, 'tile').mockReturnValue(new Tile(2593, 3087, 0));
    spyOn(Inventory, 'count').mockImplementation((name: string) => name === 'Coins' ? 5_000 : ropes);
    spyOn(Inventory, 'free').mockReturnValue(5);
    spyOn(Traversal, 'walkResilient').mockImplementation(async to => { walks.push(to as Tile); return true; });
    spyOn(Shop, 'stock').mockReturnValue([{ name: 'Rope', count: 10, slot: 0 }]);
    spyOn(Shop, 'buy').mockImplementation(async () => ++ropes);
    spyOn(Shop, 'close').mockResolvedValue(undefined);
});
afterEach(() => mock.restore());

describe('a buy step at the counter', () => {
    test('a keeper who answers Trade costs no second walk', async () => {
        spyOn(Shop, 'open').mockResolvedValue(true);
        const reach = spyOn(Reach, 'entityOp').mockResolvedValue('done');
        expect(await executeStep(BUY, [], () => {})).toBe(true);
        expect(walks).toEqual([]);
        expect(reach).not.toHaveBeenCalled();
    });

    test('a keeper behind his wall or a shut door is walked round to and reached through it', async () => {
        spyOn(Shop, 'open').mockResolvedValue(false);
        const reach = spyOn(Reach, 'entityOp').mockResolvedValue('done');
        expect(await executeStep(BUY, [], () => {})).toBe(true);
        expect(walks).toEqual([ANCHOR]);
        expect(reach.mock.calls[0]?.[0]).toMatchObject({ op: 'Trade', openWhenUnreachable: true });
        expect(ropes).toBe(1);
    });

    test('a keeper nobody can reach fails the step with nothing bought', async () => {
        spyOn(Shop, 'open').mockResolvedValue(false);
        spyOn(Reach, 'entityOp').mockResolvedValue('unreachable');
        const log: string[] = [];
        expect(await executeStep(BUY, [], m => log.push(m))).toBe(false);
        expect(log.at(-1)).toContain("could not open Ned's shop");
        expect(ropes).toBe(0);
    });
});

describe('a slot for what a step fetches', () => {
    const CABBAGE = 1965;
    const SHARK = 385;
    const chosen = QuestFood.name;
    let pack: { id: number; name: string }[] = [];
    let eaten: string[] = [];

    beforeEach(() => {
        QuestFood.name = 'Shark';
        eaten = [];
        pack = Array.from({ length: 28 }, () => ({ id: CABBAGE, name: 'Cabbage' }));
        spyOn(Shop, 'open').mockResolvedValue(true);
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
        spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length);
        spyOn(Inventory, 'items').mockImplementation(() => pack.map((item, slot) => {
            const held = new InvItem({ ...item, count: 1, slot, comId: 0, ops: ['Eat'] });
            spyOn(held, 'interact').mockImplementation(async () => {
                eaten.push(item.name);
                pack.splice(slot, 1);
                return true;
            });
            return held;
        }));
    });
    afterEach(() => { QuestFood.name = chosen; });

    test('is eaten for before the walk to the shop, and only from the food of the quests', async () => {
        pack[20] = { id: SHARK, name: 'Shark' };
        expect(await executeStep(BUY, [], () => {})).toBe(true);
        expect(eaten).toEqual(['Shark']);
        expect(ropes).toBe(1);
    });

    test('with none of that food the trip is not made, and nothing the quest gathered is eaten', async () => {
        const log: string[] = [];
        expect(await executeStep({ ...BUY, shop: { npc: 'Ned', anchor: new Tile(3100, 3258, 0) } }, [], m => log.push(m))).toBe(false);
        expect(eaten).toEqual([]);
        expect(walks).toEqual([]);
        expect(log.join()).toContain('1 free slot needed for Rope from Ned');
    });

    test('a purse drawn for the shop wants a slot of its own', async () => {
        pack[20] = { id: SHARK, name: 'Shark' };
        spyOn(Inventory, 'count').mockReturnValue(0);
        const log: string[] = [];
        expect(await executeStep(BUY, [], m => log.push(m))).toBe(false);
        expect(log.join()).toContain('2 free slots needed for Rope from Ned');
    });

    test('is made before a crop is walked to as well', async () => {
        const query = spyOn(Locs, 'query');
        const PICK = { kind: 'pickLoc' as const, loc: 'Wheat', op: 'Pick', item: 'Grain', anchor: new Tile(2649, 3366, 0) };
        expect(await executeStep(PICK, [], () => {})).toBe(false);
        expect(query).not.toHaveBeenCalled();
        expect(eaten).toEqual([]);
    });
});
