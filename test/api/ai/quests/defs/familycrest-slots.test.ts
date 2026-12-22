import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { FC_ID } from '#/bot/api/ai/quests/defs/familycrest/areas.js';
import { roomForCrestPart } from '#/bot/api/ai/quests/defs/familycrest/chronozon.js';
import { leaveGoldMine } from '#/bot/api/ai/quests/defs/familycrest/mine.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

let pack: number[] = [];
let ops: string[] = [];

const LOBSTER = 379;
const PLATEBODY = 1115;

beforeEach(() => {
    ops = [];
    spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length);
    spyOn(Inventory, 'items').mockImplementation(() => pack.map((id, slot) => ({
        id,
        actions: () => id === LOBSTER ? ['Eat', 'Drop'] : ['Drop'],
        interact: async (op: string) => { ops.push(`${op} ${id}`); pack.splice(slot, 1); return true; }
    })) as unknown as ReturnType<typeof Inventory.items>);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
});
afterEach(() => mock.restore());

const filled = (...extra: number[]): number[] => [...extra, ...Array.from({ length: 28 - extra.length }, () => PLATEBODY)];

test('a pack the armour filled eats a food for the crest part', async () => {
    pack = filled(FC_ID.ANTIPOISON_1, LOBSTER);
    expect(await roomForCrestPart(() => {})).toBe(true);
    expect(ops).toEqual([`Eat ${LOBSTER}`]);
});

test('with the food eaten it drops an antipoison instead', async () => {
    pack = filled(FC_ID.ANTIPOISON_1);
    expect(await roomForCrestPart(() => {})).toBe(true);
    expect(ops).toEqual([`Drop ${FC_ID.ANTIPOISON_1}`]);
});

test('a free slot costs nothing', async () => {
    pack = [LOBSTER, FC_ID.ANTIPOISON_1];
    expect(await roomForCrestPart(() => {})).toBe(true);
    expect(ops).toEqual([]);
});

test('a mine door that still stands open is waited for', async () => {
    let tick = 0;
    let here = new Tile(2737, 9689, 0);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Reach, 'locOp').mockResolvedValue('done');
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { tick += ticks; });
    const door = { interact: async () => { here = new Tile(2700, 9689, 0); return true; } };
    const query = { name: () => query, action: () => query, within: () => query, nearest: () => tick >= 3 ? door : null };
    spyOn(Locs, 'query').mockReturnValue(query as unknown as ReturnType<typeof Locs.query>);
    const lines: string[] = [];
    await leaveGoldMine(line => lines.push(line));
    expect(tick).toBe(3);
    expect(lines.some(line => line.startsWith('crossed the'))).toBe(true);
});
