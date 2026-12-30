import { expect, test } from 'bun:test';

import { QUEST_ROCK_TYPES, ROCK_OPTIONS } from '#/bot/data/miningRocks.js';
import { QUESTS } from '#/bot/api/ai/quests/data/quests.js';

test('records have unique ids', () => {
    const ids = QUESTS.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
});

test('records have unique names (name is the live journal-lookup key)', () => {
    const names = QUESTS.map(r => r.name);
    expect(new Set(names).size).toBe(names.length);
});

test('every prerequisite quest id resolves to a real record', () => {
    const records = QUESTS;
    const ids = new Set(records.map(r => r.id));
    for (const r of records) {
        for (const pre of r.requirements.quests ?? []) {
            expect(ids.has(pre)).toBe(true);
        }
    }
});

test('every record has a non-empty name and a numeric questPoints', () => {
    for (const r of QUESTS) {
        expect(r.name.length).toBeGreaterThan(0);
        expect(Number.isFinite(r.questPoints)).toBe(true);
    }
});

test('item kinds are valid and quantities positive', () => {
    for (const r of QUESTS) {
        for (const it of r.items) {
            expect(['mustHave', 'acquirable']).toContain(it.kind);
            expect(it.qty).toBeGreaterThan(0);
        }
    }
});

test('the dataset covers all 63 journal quests', () => {
    expect(QUESTS.length).toBe(63);
});

test('blurite is a quest rock, and never a GatheringBot option', () => {
    expect(QUEST_ROCK_TYPES.Blurite).toEqual([2110]);
    expect(ROCK_OPTIONS).not.toContain('Blurite');
});

test("the knight's sword requires Mining and Cooking 10 and acquires its items", () => {
    const squire = QUESTS.find(q => q.id === 'squire')!;
    expect(squire.items.every(i => i.kind === 'acquirable')).toBe(true);
    expect(squire.requirements.skills).toEqual([
        { skill: 'mining', level: 10 },
        { skill: 'cooking', level: 10 }
    ]);
});

test('a gate the quest itself crosses is a requirement', () => {
    const skills = (id: string) => QUESTS.find(r => r.id === id)?.requirements.skills;
    expect(skills('grail')).toContainEqual({ skill: 'attack', level: 20 });
    expect(skills('upass')).toContainEqual({ skill: 'thieving', level: 50 });
});

test('levels that only a journal lists train nobody', () => {
    const skills = (id: string) => (QUESTS.find(q => q.id === id)!.requirements.skills ?? []).map(s => s.skill);
    // Observatory Quest: no script reads Crafting. Tai Bwo Wannai Trio: no script reads the player's Agility.
    expect(skills('itgronigen')).toEqual([]);
    expect(skills('tbwt')).toEqual(['cooking', 'fishing']);
});
