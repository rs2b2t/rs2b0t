import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';

const CONTENT = process.env.CONTENT_DIR ?? join(homedir(), 'code', 'rs2b2t-content');

describe('NPC_COMBAT_DB', () => {
    test('carries the quest foes with their configs\' stats and bonuses', () => {
        const cases: [number, string, number[]][] = [
            [270, 'Khazard Ogre', [54, 53, 53, 60, 6, 22, 20]],
            [271, 'Khazard Scorpion', [40, 39, 34, 40, 4, 0, 0]],
            [269, 'Bouncer', [120, 120, 120, 116, 4, 0, 0]],
            [258, 'General Khazard', [75, 78, 80, 170, 4, 0, 0]],
            [247, 'Sir Mordred', [33, 33, 33, 38, 4, 20, 16]],
            [237, 'Renegade Knight', [28, 28, 28, 48, 4, 20, 16]],
            [478, 'Khazard commander', [50, 45, 50, 22, 4, 0, 0]],
            [830, 'Mercenary Captain', [32, 29, 32, 80, 4, 9, 14]],
            [1125, 'Dad', [60, 120, 50, 120, 8, 40, 70]],
            [1115, 'Troll General', [70, 140, 40, 140, 4, 60, 100]],
            [856, 'Gorad', [54, 54, 54, 80, 4, 8, 6]],
            [655, 'Tree spirit', [90, 95, 80, 85, 4, 0, 0]],
            [83, 'Greater demon', [76, 78, 81, 87, 4, 0, 0]]
        ];
        for (const [id, name, stats] of cases) {
            const row = NPC_COMBAT_DB[id]!;
            expect([id, row.name, row.attack, row.strength, row.defence, row.hitpoints, row.attackRate, row.attackBonus, row.strengthBonus]).toEqual([id, name, ...stats]);
        }
    });

    test('keeps the three melee defences, whose lowest the swing meets', () => {
        const mordred = NPC_COMBAT_DB[247]!;
        expect([mordred.stabDefence, mordred.slashDefence, mordred.crushDefence]).toEqual([99, 82, 45]);
        expect(NPC_COMBAT_DB[270]!.damageType).toBe('crush');
        expect(NPC_COMBAT_DB[1046]!.magic).toBe(40);
    });

    test('keys every row by a whole npc id', () => {
        const ids = Object.keys(NPC_COMBAT_DB).map(Number);
        expect(ids.every(Number.isInteger)).toBe(true);
        expect(ids.length).toBeGreaterThan(600);
    });
});

describe.skipIf(!existsSync(join(CONTENT, 'scripts')))('npccombatdb drift (content-gated)', () => {
    test('src/bot/data/npccombatdb.ts matches the content pack', () => {
        const run = Bun.spawnSync(['bun', 'tools/combat/gen-npccombatdb.ts', '--check']);
        expect(run.exitCode, new TextDecoder().decode(run.stderr)).toBe(0);
    });
});
