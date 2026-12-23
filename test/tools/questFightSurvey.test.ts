import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { fightTable } from '../../tools/combat/quest-fight-survey.js';

test('the survey page holds the table that `bun tools/combat/quest-fight-survey.ts` prints', () => {
    const table = fightTable();
    const page = readFileSync('docs/reference/quest-fight-survey.md', 'utf8').split(/\r?\n/);
    const top = page.indexOf(table[0]!);
    expect(page.slice(top, top + table.length)).toEqual(table);
});
