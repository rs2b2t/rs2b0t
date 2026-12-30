import { expect, spyOn, test } from 'bun:test';
import { questQueue, questReached } from '../../e2e/lib/questWatch.js';
import { printQuestLogs } from '../../e2e/lib/questHarness.js';

test('prints every new line in ring order and keeps the newest timestamp across polls', () => {
    const output = spyOn(console, 'log').mockImplementation(() => {});
    try {
        const lines = [12, 10, 11, 12].map((time, i) => ({ time, level: 'info', msg: String(i) }));
        const latest = printQuestLogs(lines, 10);
        expect(latest).toBe(12);
        expect(printQuestLogs(lines, latest)).toBe(12);
        expect(printQuestLogs([], latest)).toBe(12);
        expect(output.mock.calls).toEqual([['      · [info] 0'], ['      · [info] 2'], ['      · [info] 3']]);
        printQuestLogs([{ time: 2500, level: 'warn', msg: 'late' }], latest, 1000);
        expect(output.mock.calls.at(-1)).toEqual(['      ·   1.5s [warn] late']);
    } finally {
        output.mockRestore();
    }
});

test('quest runs require journal completion unless targeting a partial stage', () => {
    expect(questReached(6, 6, 6, 'started')).toBe(false);
    expect(questReached(7, 6, -1, 'complete')).toBe(true);
    expect(questReached(5, 6, 4, 'complete')).toBe(false);
    expect(questReached(5, 6, 5, 'started')).toBe(true);
});

test('queue verification waits for the first queue announcement and checks it once', () => {
    const check = questQueue('Dragon Slayer', line => { throw new Error(line); });
    const queue = 'AIOQuester — queue: Dragon Slayer';
    const wrong = 'AIOQuester — queue: Prince Ali Rescue';
    expect(check([{ msg: 'loading' }])).toBeNull();
    expect(() => check([{ msg: wrong }, { msg: queue }])).toThrow(wrong);
    expect(check([{ msg: queue }])).toBe(queue);
    expect(check([{ msg: wrong }])).toBeNull();
});
