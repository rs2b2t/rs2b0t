import { describe, expect, test } from 'bun:test';
import { ESCAPE_DANGER_PERCENT, ESCAPE_JEWELLERY, bestEscapeJewellery, escapeTeleports, walkOutRisk, type EscapePack } from '#/bot/api/ai/quests/fight/escape.js';
import { ITEM_DB } from '#/bot/data/itemdb.js';

const pack = (items: Record<string, number>, over: Partial<EscapePack> = {}): EscapePack => ({
    items: new Map(Object.entries(items)), magic: 99, questDone: () => true, from: { x: 3222, z: 3218, level: 0 }, ...over
});

describe('escape jewellery', () => {
    test('every id names the charged piece the item table names', () => {
        for (const jewel of ESCAPE_JEWELLERY) {
            expect(ITEM_DB.find(row => row.id === jewel.id)?.name).toBe(jewel.name);
        }
    });

    test('a ring of dueling beats a glory, and the most charges come first', () => {
        expect(bestEscapeJewellery(new Map([[1712, 1], [2560, 1], [2554, 1]]))?.name).toBe('Ring of dueling(7)');
        expect(bestEscapeJewellery(new Map([[3853, 1], [1706, 1]]))?.name).toBe('Amulet of glory(1)');
    });

    test('an uncharged glory is no way out', () => {
        expect(bestEscapeJewellery(new Map([[1704, 1]]))).toBeNull();
    });
});

describe('walkOutRisk', () => {
    const safe = { hp: 30, maxHp: 60, food: 4, peakHit: 8 };

    test('a healthy account with food walks out', () => {
        expect(walkOutRisk(safe, 'unsafe')).toBeNull();
    });

    test('an always plan teleports whatever the hitpoints', () => {
        expect(walkOutRisk(safe, 'always')).toContain('walk out is the danger');
    });

    test('a hit as big as the hitpoints left can kill on the walk', () => {
        expect(walkOutRisk({ ...safe, hp: 8 }, 'unsafe')).toContain('next hit');
    });

    test('no food and two hits from death teleports', () => {
        expect(walkOutRisk({ ...safe, maxHp: 99, hp: 16, food: 0 }, 'unsafe')).toContain('two can kill');
        expect(walkOutRisk({ ...safe, maxHp: 99, hp: 31, food: 0 }, 'unsafe')).toBeNull();
    });

    test('under the danger line with two bites or fewer teleports when the foe is unknown', () => {
        const hp = Math.floor(60 * ESCAPE_DANGER_PERCENT / 100);
        expect(walkOutRisk({ hp, maxHp: 60, food: 2, peakHit: 0 }, 'unsafe')).toContain('under 30%');
        expect(walkOutRisk({ hp, maxHp: 60, food: 3, peakHit: 0 }, 'unsafe')).toBeNull();
    });
});

describe('escapeTeleports', () => {
    const ids = (p: EscapePack): string[] => escapeTeleports(p).map(way => way.teleportId);

    test('a spell the pack pays for goes before the jewellery', () => {
        expect(ids(pack({ 'law rune': 1, 'air rune': 3, 'fire rune': 1, 'ring of dueling(3)': 1 }))).toEqual(['varrock', 'dueling_arena']);
    });

    test('a worn staff of air pays the air, so a law and a fire rune cast Varrock Teleport', () => {
        expect(ids(pack({ 'law rune': 1, 'fire rune': 1 }, { worn: ['Staff of air'] }))).toEqual(['varrock', 'camelot']);
        expect(ids(pack({ 'law rune': 1, 'fire rune': 1 }))).toEqual([]);
        expect(ids(pack({ 'law rune': 1, 'fire rune': 1 }, { worn: ['Staff of water'] }))).toEqual([]);
    });

    test('a glory is one way out, not one per destination', () => {
        expect(ids(pack({ 'amulet of glory(2)': 1 }))).toEqual(['glory_edgeville']);
    });

    test('a spell past the magic level or behind an unfinished quest is not paid for', () => {
        expect(ids(pack({ 'law rune': 1, 'air rune': 3, 'fire rune': 1 }, { magic: 24 }))).toEqual([]);
        expect(ids(pack({ 'law rune': 2, 'fire rune': 2 }, { questDone: () => false }))).not.toContain('trollheim');
        expect(ids(pack({ 'law rune': 2, 'fire rune': 2 }))).toContain('trollheim');
    });

    test('at level 25 Wilderness only the glory leaves', () => {
        const deep = { x: 3100, z: 3712, level: 0 };
        expect(ids(pack({ 'ring of dueling(8)': 1, 'amulet of glory(4)': 1 }, { from: deep }))).toEqual(['glory_edgeville']);
    });
});
