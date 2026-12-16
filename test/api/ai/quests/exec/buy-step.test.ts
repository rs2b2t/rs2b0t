import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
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
