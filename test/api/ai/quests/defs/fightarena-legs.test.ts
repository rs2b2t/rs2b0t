import { describe, expect, test } from 'bun:test';

import { combatSwap } from '#/bot/api/ai/quests/defs/fightarena/legs.js';
import { PC_ITEM } from '#/bot/api/ai/quests/defs/plaguecity/areas.js';
import { FA_OBJ } from '#/bot/api/ai/quests/defs/fightarena/areas.js';

const RUNE_FULL_HELM = 1163;
const RUNE_CHAINBODY = 1113;
const LOBSTER = 379;

describe('combatSwap', () => {
    test('picks the pack hat and torso, hat first', () => {
        expect(combatSwap([LOBSTER, RUNE_CHAINBODY, RUNE_FULL_HELM])).toEqual([RUNE_FULL_HELM, RUNE_CHAINBODY]);
    });

    test('never picks the Khazard pieces back up', () => {
        expect(combatSwap([FA_OBJ.HELMET, FA_OBJ.ARMOUR])).toEqual([]);
    });

    test('an empty pack swaps nothing', () => {
        expect(combatSwap([])).toEqual([]);
    });

    test('a pack with only a body still swaps the body', () => {
        expect(combatSwap([FA_OBJ.HELMET, RUNE_CHAINBODY])).toEqual([RUNE_CHAINBODY]);
    });

    test('passes over the gas mask of Plague City', () => {
        expect(combatSwap([PC_ITEM.GAS_MASK.id, RUNE_FULL_HELM])).toEqual([RUNE_FULL_HELM]);
        expect(combatSwap([PC_ITEM.GAS_MASK.id])).toEqual([]);
    });
});
