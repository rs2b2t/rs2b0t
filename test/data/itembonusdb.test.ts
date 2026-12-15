import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ITEM_BONUS_DB } from '#/bot/data/itembonusdb.js';

const CONTENT = process.env.CONTENT_DIR ?? join(homedir(), 'code', 'rs2b2t-content');

describe('ITEM_BONUS_DB', () => {
    test('carries the defence of worn armour by item id', () => {
        const cases: [number, string, number[]][] = [
            [1079, 'Rune platelegs', [51, 49, 47, -4, 49]],
            [1067, 'Iron platelegs', [11, 10, 10, -4, 10]],
            [1077, 'Black platelegs', [21, 20, 19, -4, 20]],
            [1052, 'Cape of legends', [7, 7, 7, 7, 7]],
            [589, 'Gnome amulet', [13, 13, 13, 0, 0]],
            [1061, 'Leather boots', [0, 1, 1, 0, 0]]
        ];
        for (const [id, name, defence] of cases) {
            const row = ITEM_BONUS_DB[id]!;
            expect([id, row.name, row.stabDefence, row.slashDefence, row.crushDefence, row.magicDefence, row.rangeDefence]).toEqual([id, name, ...defence]);
        }
    });

    test('carries a weapon\'s attack, strength and speed', () => {
        expect(ITEM_BONUS_DB[1333]).toMatchObject({ name: 'Rune scimitar', stabAttack: 7, slashAttack: 45, crushAttack: -2, strength: 44 });
        expect(ITEM_BONUS_DB[1381]!.attackRate).toBe(5);
    });

    test('leaves out items that add nothing', () => {
        expect(Object.values(ITEM_BONUS_DB).every(row => row.attackRate !== undefined || Object.entries(row).some(([k, v]) => k !== 'obj' && k !== 'name' && v !== 0))).toBe(true);
    });
});

describe.skipIf(!existsSync(join(CONTENT, 'scripts')))('itembonusdb drift (content-gated)', () => {
    test('src/bot/data/itembonusdb.ts matches the content pack', () => {
        const run = Bun.spawnSync(['bun', 'tools/items/gen-itembonusdb.ts', '--check']);
        expect(run.exitCode, new TextDecoder().decode(run.stderr)).toBe(0);
    });
});
