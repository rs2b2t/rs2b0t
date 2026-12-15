import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { ER_ITEM, THISTLE_SPOTS } from '#/bot/api/ai/quests/defs/eadgar/areas.js';
import { pickThistle } from '#/bot/api/ai/quests/defs/eadgar/trollheim.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';

let free = 0;
let food = 0;
let thistles = 0;
let ops: string[] = [];

beforeEach(() => {
    free = 0;
    food = 2;
    thistles = 0;
    ops = [];
    spyOn(Game, 'tile').mockImplementation(() => THISTLE_SPOTS[2]!);
    spyOn(Inventory, 'free').mockImplementation(() => free);
    spyOn(Inventory, 'countById').mockImplementation(id => id === ER_ITEM.THISTLE.id ? thistles : 0);
    spyOn(Inventory, 'items').mockImplementation(() => Array.from({ length: food }, () => ({
        name: 'Lobster',
        actions: () => ['Eat', 'Drop'],
        interact: async (op: string) => { ops.push(op); food--; free++; return true; }
    })) as unknown as ReturnType<typeof Inventory.items>);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const thistle = { interact: async (op: string) => { ops.push(op); if (free > 0) { free--; thistles++; } return true; } };
    const query = { name: () => query, action: () => query, nearest: () => thistle };
    spyOn(Npcs, 'query').mockReturnValue(query as unknown as ReturnType<typeof Npcs.query>);
});
afterEach(() => mock.restore());

test('a full pack eats one food before the pick', async () => {
    expect(await pickThistle(() => {})).toBe(true);
    expect(ops).toEqual(['Eat', 'Pick']);
});

test('a free slot costs no food', async () => {
    free = 1;
    expect(await pickThistle(() => {})).toBe(true);
    expect(ops).toEqual(['Pick']);
});

test('a full pack with no food leaves the thistle and says why', async () => {
    food = 0;
    const lines: string[] = [];
    expect(await pickThistle(line => lines.push(line))).toBe(false);
    expect(ops).toEqual([]);
    expect(lines.at(-1)).toContain('no free slot');
});
