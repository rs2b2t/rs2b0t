import { afterAll, beforeEach, expect, test } from 'bun:test';

import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { roomForOre } from '#/bot/api/ai/quests/exec/mineRoom.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const SLOTS = 28;
/** What eating leaves in the slot; nothing for the rest. */
const LEFT: Record<string, string> = { Cake: '2/3 cake', '2/3 cake': 'Slice of cake', 'Meat pie': 'Half a meat pie', 'Half a meat pie': 'Pie dish' };

let pack: string[];
let used: string[];

const item = (name: string, slot: number) => ({
    name,
    actions: () => (/cake|pie$|lobster/i.test(name) ? ['Eat', 'Drop'] : ['Drop']),
    interact: async (op: string): Promise<boolean> => {
        used.push(`${op} ${name}`);
        const left = op === 'Eat' ? LEFT[name] : undefined;
        pack.splice(slot, 1, ...(left ? [left] : []));
        return true;
    }
});

const restoreExec = stubProps(Execution, { delayUntil: async (condition: () => boolean): Promise<boolean> => condition() });
const restoreInv = stubProps(Inventory, {
    isFull: () => pack.length >= SLOTS,
    items: () => pack.map(item) as never
});

afterAll(() => {
    restoreExec();
    restoreInv();
});

beforeEach(() => {
    used = [];
});

const full = (...names: string[]): string[] => [...names, ...Array<string>(SLOTS - names.length).fill('Coal')];

test('a pack with a free slot is left alone', async () => {
    pack = ['Lobster'];
    expect(await roomForOre('Limestone', () => {})).toBe(true);
    expect(used).toEqual([]);
});

test('one food is eaten for the slot', async () => {
    pack = full('Lobster', 'Lobster');
    expect(await roomForOre('Limestone', () => {})).toBe(true);
    expect(used).toEqual(['Eat Lobster']);
});

test('a begun cake goes before a whole one', async () => {
    pack = full('Cake', 'Slice of cake');
    expect(await roomForOre('Limestone', () => {})).toBe(true);
    expect(used).toEqual(['Eat Slice of cake']);
});

test('the dish of a pie is dropped', async () => {
    pack = full('Meat pie');
    expect(await roomForOre('Limestone', () => {})).toBe(true);
    expect(used).toEqual(['Eat Meat pie', 'Eat Half a meat pie', 'Drop Pie dish']);
});

test('a full pack without food says so', async () => {
    pack = full();
    const said: string[] = [];
    expect(await roomForOre('Limestone', m => said.push(m))).toBe(false);
    expect(said).toEqual(['the pack is full, with no slot for the Limestone']);
});