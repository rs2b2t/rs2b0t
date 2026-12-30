import { describe, expect, test } from 'bun:test';

import { findQuestJunk, type QuestJunkFinding } from '#/bot/api/bank/bankQuestJunk.js';
import { droppableOf, questCategories, reportLine, summaryLine } from '#/bot/scripts/BankSorter/BankSorterLogic.js';

function finding(name: string, droppable: boolean, id = 1): QuestJunkFinding {
    return { id, name, quest: 'A Quest', status: droppable ? 'complete' : 'inProgress', droppable };
}

test('mixed bank junk reports exact IDs and keeps unfinished quest items out of the drop load', () => {
    const found = findQuestJunk([{ id: 2959 }, { id: 2313 }, { id: 423 }, { id: 759 }], q => q === 'Biohazard' ? 'complete' : 'inProgress');
    expect(droppableOf(found, false)).toEqual([]);
    expect(droppableOf(found, true).map(f => f.id).sort((a, b) => a - b)).toEqual([423, 2959]);
    const categories = questCategories(found);
    expect(categories.get(2959)).toBe('junk');
    expect(categories.get(2313)).toBe('questLive');
    expect(categories.get(423)).toBe('questObsolete');
    expect(categories.has(759)).toBe(false);
    expect(reportLine(found)).toContain('Rotten food #2959');
    expect(reportLine(found)).toContain("Pie dish (The Knight's Sword, inProgress) #2313 keep");
    expect(reportLine(found)).toContain('Key (Biohazard, complete) #423 drop');
});

describe('droppableOf', () => {
    test('it keeps only droppable findings when arming is on', () => {
        const found = [finding('a', true), finding('b', false)];
        expect(droppableOf(found, true).map(f => f.name)).toEqual(['a']);
    });

    test('it keeps nothing when arming is off', () => {
        expect(droppableOf([finding('a', true)], false)).toEqual([]);
    });
});

describe('questCategories', () => {
    test('a complete quest sinks its leftover to questObsolete', () => {
        expect(questCategories([finding('a', true, 42)]).get(42)).toBe('questObsolete');
    });

    test('anything else stays questLive', () => {
        expect(questCategories([finding('a', false, 43)]).get(43)).toBe('questLive');
    });
});

describe('reportLine', () => {
    test('it names each finding and its quest on one line', () => {
        const line = reportLine([finding('Stake', true), finding("Rat's tail", false)]);
        expect(line).toContain('Stake');
        expect(line).toContain("Rat's tail");
        expect(line.split('\n')).toHaveLength(1);
    });

    test('nothing found still says so', () => {
        expect(reportLine([])).toContain('none');
    });
});

describe('summaryLine', () => {
    test('it names the moves, the mode and the leftovers on one line', () => {
        const line = summaryLine(
            { sorted: true, moves: 12, mode: 'insert', unmatched: [1, 2], reason: 'sorted' },
            [finding('a', true)],
            1
        );
        expect(line).toContain('12 moves');
        expect(line).toContain('insert');
        expect(line).toContain('2 unfiled');
        expect(line).toContain('1 dropped');
        expect(line.split('\n')).toHaveLength(1);
    });

    test('an unsorted run says why', () => {
        const line = summaryLine(
            { sorted: false, moves: 4, mode: 'swap', unmatched: [], reason: 'bank closed' },
            [],
            0
        );
        expect(line).toContain('bank closed');
    });
});
