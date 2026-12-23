import { expect, test } from 'bun:test';
import { itemIds, itemName } from '#/bot/data/itemName.js';

test('a name finds every object that bears it, whatever its case', () => {
    expect(itemIds('Rope')).toEqual(itemIds('rope'));
    expect(itemIds('Bones').length).toBeGreaterThan(1);
    for (const id of itemIds('Bones')) expect(itemName(id)).toBe('Bones');
});

test('a noted object and a name nothing bears are not found', () => {
    expect(itemIds('Rope').some(id => itemName(id).endsWith('(noted)'))).toBe(false);
    expect(itemIds('Rope (noted)')).toEqual([]);
    expect(itemIds('no such thing')).toEqual([]);
});
