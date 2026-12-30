import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureMeleeWeapon } from '#/bot/api/ai/quests/defs/elementalworkshop/workshop.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

interface FakeItem { id: number; name: string }

let worn: FakeItem[];
let pack: FakeItem[];
let refuse: number;
let clicks: string[];

const asItem = (item: FakeItem): never => ({ ...item, count: 1, actions: () => ['Wield', 'Drop'] }) as never;
const take = (from: FakeItem[], to: FakeItem[], name: string): boolean => {
    clicks.push(name);
    if (refuse-- > 0) return false;
    const i = from.findIndex(item => item.name === name);
    if (i < 0) return false;
    to.push(...from.splice(i, 1));
    return true;
};

const restores = [
    stubProps(Equipment, {
        items: () => worn.map(asItem),
        equip: async name => take(pack, worn, name),
        unequip: async name => typeof name === 'string' && take(worn, pack, name)
    }),
    stubProps(Inventory, { items: () => pack.map(asItem) }),
    stubProps(Skills, { level: () => 40 })
];
afterAll(() => restores.forEach(restore => restore()));

const BOW = { id: 841, name: 'Shortbow' };
const MACE = { id: 1420, name: 'Iron mace' };
const ARROWS = { id: 882, name: 'Bronze arrow' };
const quiet = (): void => {};

beforeEach(() => {
    worn = [];
    pack = [];
    refuse = 0;
    clicks = [];
});

describe('arming before the elemental rock', () => {
    test('wields a mace from the pack, again after a dropped click', async () => {
        worn = [BOW];
        pack = [MACE];
        refuse = 1;
        expect(await ensureMeleeWeapon(quiet)).toBe(true);
        expect(clicks).toEqual(['Iron mace', 'Iron mace']);
    });

    test('takes off a bow with no arrows', async () => {
        worn = [BOW];
        expect(await ensureMeleeWeapon(quiet)).toBe(true);
        expect(worn).toEqual([]);
    });

    test('keeps a bow that has arrows', async () => {
        worn = [BOW, ARROWS];
        expect(await ensureMeleeWeapon(quiet)).toBe(true);
        expect(clicks).toEqual([]);
    });

    test('does not go to the rock with an empty bow that stays on', async () => {
        worn = [BOW];
        refuse = 9;
        expect(await ensureMeleeWeapon(quiet)).toBe(false);
    });
});
