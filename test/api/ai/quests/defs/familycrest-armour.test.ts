import { describe, expect, test } from 'bun:test';
import { armourToShed, magicPenalty } from '#/bot/api/ai/quests/defs/familycrest/chronozon.js';

describe('magicPenalty', () => {
    test('matches the content magicattack params of melee armour', () => {
        expect(magicPenalty('Iron platebody')).toBe(30);
        expect(magicPenalty('Bronze platelegs')).toBe(21);
        expect(magicPenalty('Rune plateskirt (g)')).toBe(21);
        expect(magicPenalty('Mithril chainbody')).toBe(15);
        expect(magicPenalty('Adam kiteshield (t)')).toBe(8);
        expect(magicPenalty('Mithril full helm')).toBe(6);
        expect(magicPenalty('Steel sq shield')).toBe(6);
        expect(magicPenalty('Dragonhide body')).toBe(15);
        expect(magicPenalty('Saradomin plate')).toBe(30);
    });

    test('weapons, staves and neutral gear stay on', () => {
        expect(magicPenalty('Rune 2h sword')).toBe(0);
        expect(magicPenalty('Staff of fire')).toBe(0);
        expect(magicPenalty('Amulet of power')).toBe(0);
        expect(magicPenalty('Wizard hat')).toBe(0);
    });
});

describe('armourToShed', () => {
    // A live loadout that splashed 11 of 12 blasts: four melee pieces with a magic penalty under a staff.
    const worn = [
        { id: 1161, name: 'Mithril full helm' },
        { id: 1115, name: 'Iron platebody' },
        { id: 1075, name: 'Bronze platelegs' },
        { id: 1177, name: 'Steel sq shield' },
        { id: 1381, name: 'Staff of air' }
    ];

    test('takes the worst pieces off first', () => {
        expect(armourToShed(worn, 28).map(piece => piece.name)).toEqual(['Iron platebody', 'Bronze platelegs', 'Mithril full helm', 'Steel sq shield']);
    });

    test('stops at the free pack slots', () => {
        expect(armourToShed(worn, 2).map(piece => piece.name)).toEqual(['Iron platebody', 'Bronze platelegs']);
        expect(armourToShed(worn, 0)).toEqual([]);
    });
});
