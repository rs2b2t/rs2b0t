import { describe, expect, test } from 'bun:test';
import {
    FEATHERS_KEPT, FLETCH_RECIPES, KIT_LEAVES, KIT_MAX, KIT_SLOTS, walkFletchKit, walkFletchUse
} from '#/bot/api/ai/quests/walkFletch.js';

const SHAFT = 52, HEADLESS = 53, FEATHER = 314, IRON_TIPS = 40, RUNE_TIPS = 44, IRON_ARROW = 884;
const pack = (stacks: Record<number, number>) => (id: number): number => stacks[id] ?? 0;
const bank = (stacks: Record<string, number>): Map<string, number> => new Map(Object.entries(stacks));
const ROOM = KIT_SLOTS + KIT_LEAVES;

describe('walkFletchUse', () => {
    test('the set that pays most at the level', () => {
        const have = pack({ [SHAFT]: 100, [FEATHER]: 100, [HEADLESS]: 100, [IRON_TIPS]: 100, [RUNE_TIPS]: 100 });
        expect(walkFletchUse(have, 75, 5)?.product.name).toBe('Rune arrow');
        expect(walkFletchUse(have, 74, 5)?.product.name).toBe('Iron arrow');
        expect(walkFletchUse(have, 14, 5)?.product.name).toBe('Headless arrow');
    });
    test('nothing without a full set of both parts', () => {
        expect(walkFletchUse(pack({ [SHAFT]: 14, [FEATHER]: 100 }), 99, 5)).toBeNull();
        expect(walkFletchUse(pack({}), 99, 5)).toBeNull();
    });
    test('a full pack takes the set only onto a stack or into a slot the use empties', () => {
        expect(walkFletchUse(pack({ [HEADLESS]: 100, [IRON_TIPS]: 100 }), 20, 0)).toBeNull();
        expect(walkFletchUse(pack({ [HEADLESS]: 100, [IRON_TIPS]: 100, [IRON_ARROW]: 15 }), 20, 0)?.product.id).toBe(IRON_ARROW);
        expect(walkFletchUse(pack({ [HEADLESS]: 100, [IRON_TIPS]: 15 }), 20, 0)?.product.id).toBe(IRON_ARROW);
    });
});

describe('walkFletchKit', () => {
    const stock = bank({ 'headless arrow': 1000, 'iron arrowtips': 90, 'arrow shaft': 400, feather: 5000 });
    test('the two parts worth most, as many of one as of the other', () => {
        expect(walkFletchKit('cook', stock, 1, ROOM)).toEqual([{ name: 'Feather', qty: 400 }, { name: 'Arrow shaft', qty: 400 }]);
        expect(walkFletchKit('cook', bank({ 'headless arrow': 5000, 'iron arrowtips': 5000 }), 15, ROOM))
            .toEqual([{ name: 'Iron arrowtips', qty: KIT_MAX }, { name: 'Headless arrow', qty: KIT_MAX }]);
    });
    test('feathers other work needs stay in the bank', () => {
        expect(walkFletchKit('cook', bank({ 'arrow shaft': 500, feather: FEATHERS_KEPT + 14 }), 99, ROOM)).toEqual([]);
        expect(walkFletchKit('cook', bank({ 'arrow shaft': 500, feather: FEATHERS_KEPT + 15 }), 99, ROOM)[0]?.qty).toBe(15);
    });
    test('none for a tight pack or for a quest whose guards refuse arrows', () => {
        expect(walkFletchKit('cook', stock, 50, ROOM - 1)).toEqual([]);
        for (const quest of ['grail', 'hero', 'viking', 'waterfall', 'zanaris']) {
            expect(walkFletchKit(quest, stock, 50, 28)).toEqual([]);
        }
    });
});

test('every recipe has two different parts, a product of its own and a level a player can have', () => {
    expect(new Set(FLETCH_RECIPES.map(r => r.product.id)).size).toBe(FLETCH_RECIPES.length);
    for (const r of FLETCH_RECIPES) {
        expect(r.parts[0].id).not.toBe(r.parts[1].id);
        expect(r.level >= 1 && r.level <= 99).toBe(true);
    }
});
