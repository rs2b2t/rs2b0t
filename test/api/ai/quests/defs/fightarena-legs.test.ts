import { describe, expect, test } from 'bun:test';

import { combatSwap, fleeArena } from '#/bot/api/ai/quests/defs/fightarena/legs.js';
import { FA_OBJ } from '#/bot/api/ai/quests/defs/fightarena/areas.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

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
});

test('an account of 16 hitpoints eats before it runs out of the arena', async () => {
    const order: string[] = [];
    const undo = [
        stubProps(Game, { tile: () => new Tile(2601, 3165, 0), autoRetaliateOn: () => false, setAutoRetaliate: () => true }),
        stubProps(Skills, { level: skill => skill === 'hitpoints' ? 16 : 1, effective: () => 5 }),
        stubProps(Prayer, { active: () => false }),
        stubProps(Sustain, { run: async () => { order.push('eat'); } }),
        stubProps(Traversal, { walkResilient: async () => { order.push('walk'); return false; } })
    ];
    try {
        expect(await fleeArena(() => {})).toBe(false);
        expect(order).toEqual(['eat', 'walk']);
    } finally {
        for (const restore of undo.reverse()) restore();
    }
});
