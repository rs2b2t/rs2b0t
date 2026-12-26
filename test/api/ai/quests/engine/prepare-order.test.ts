import { describe, expect, test } from 'bun:test';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { nextToPrepare, trainingShort } from '#/bot/api/ai/quests/engine/queue.js';
import type { PlayerState, QuestRecord } from '#/bot/api/ai/quests/types.js';

const quest = (id: string, skills: Record<string, number> = {}): QuestRecord => ({
    id, name: id, questPoints: 1, items: [],
    requirements: { skills: Object.entries(skills).map(([skill, level]) => ({ skill, level })) }
});
const player = (levels: Record<string, number> = {}): PlayerState => ({
    questPoints: 0, skillLevels: new Map(Object.entries(levels)), completedQuests: new Set()
});
const pick = (records: QuestRecord[], p: PlayerState, can: (id: string) => boolean = () => true): string | null =>
    nextToPrepare(records.map(r => r.id), id => records.find(r => r.id === id), p, can);

describe('trainingShort', () => {
    test('adds up every level the account lacks and nothing for one it has', () => {
        expect(trainingShort(quest('q', { agility: 25 }), player({ agility: 1 }))).toBe(7842);
        expect(trainingShort(quest('q', { agility: 25, magic: 2 }), player({ agility: 30, magic: 1 }))).toBe(83);
        expect(trainingShort(quest('q'), player())).toBe(0);
    });
    test('a level that was not read counts as level 1', () => {
        expect(trainingShort(quest('q', { agility: 2 }), player())).toBe(83);
    });
});

describe('nextToPrepare', () => {
    test('the least training goes first, wherever it stands in the order', () => {
        expect(pick([quest('a', { agility: 25 }), quest('b', { smithing: 20 })], player())).toBe('b');
    });
    test('equals keep the order', () => {
        expect(pick([quest('a'), quest('b')], player())).toBe('a');
        expect(pick([quest('a', { agility: 10 }), quest('b', { magic: 10 })], player())).toBe('a');
    });
    test('a quest that cannot be prepared is passed over', () => {
        const records = [quest('a', { agility: 25 }), quest('b', { smithing: 20 })];
        expect(pick(records, player(), id => id !== 'b')).toBe('a');
        expect(pick(records, player(), () => false)).toBeNull();
    });
    test('the real records: Tourist Trap before The Grand Tree for a new account', () => {
        const ids = ['grandtree', 'desertrescue'];
        const found = ids.filter(id => defById(id));
        expect(found).toEqual(ids);
        const levels = player({ hitpoints: 99, attack: 99, strength: 99, defence: 99, magic: 99, ranged: 99 });
        expect(nextToPrepare(ids, id => defById(id)?.record, levels, () => true)).toBe('desertrescue');
    });
});
