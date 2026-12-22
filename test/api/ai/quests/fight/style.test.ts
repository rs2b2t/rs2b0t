import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { foeByNpc } from '#/bot/api/ai/quests/fight/melee.js';
import { fightStyle, fightSupplies, type OpenFight } from '#/bot/api/ai/quests/fight/style.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

const WARLORD: OpenFight = { melee: { foe: foeByNpc(477)!, flick: true }, cast: [{ npc: 477 }] };
const RUNE_SCIMITAR = 1333;
const DAD: OpenFight = { melee: { foe: foeByNpc(1125)!, flick: true }, cast: [{ npc: 1125, hitpoints: 105, healTicks: 10 }] };

function account(level: number, magic: number, prayer = level): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 1, inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0,
        bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 100_000, freeSlots: 28, tile: null,
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level), prayerLevel: prayer, prayer, magic
    } as unknown as QuestSnapshot;
}

describe('fight style', () => {
    let food: string | null;
    beforeEach(() => { food = QuestFood.name; QuestFood.name = 'Lobster'; });
    afterEach(() => { QuestFood.name = food; });

    test('an account that wins on the food every quest carries fights by hand', () => {
        expect(fightStyle(account(60, 60), WARLORD)).toBe('melee');
        expect(fightStyle({ ...account(40, 1, 43), wornIds: new Set([RUNE_SCIMITAR]) }, WARLORD)).toBe('melee');
    });

    test('one that would lose by hand shoots', () => {
        expect(fightStyle(account(40, 1, 1), WARLORD)).toBe('cast');
        expect(fightStyle(account(1, 1), WARLORD)).toBe('cast');
        expect(fightSupplies(account(1, 1), WARLORD)).toMatchObject({ kind: 'buy' });
    });

    test('an unread level changes nothing', () => {
        expect(fightStyle({ ...account(1, 1), attack: undefined }, WARLORD)).toBe('melee');
    });

    test('a foe that heals faster than the spell hurts it names the Magic level that beats it', () => {
        const step = fightSupplies(account(1, 1), DAD);
        expect(step).toMatchObject({ kind: 'wait', reason: expect.stringContaining('from Magic 9') });
        expect(fightStyle(account(1, 9), DAD)).toBe('cast');
    });
});
