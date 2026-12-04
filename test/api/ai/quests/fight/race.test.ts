import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FightRace, raceLost, scriptedLoss, type RaceReading } from '#/bot/api/ai/quests/fight/race.js';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';

const CONTENT = process.env.CONTENT_DIR ?? join(homedir(), 'code', 'rs2b2t-content');
const S = 1000;

describe('raceLost', () => {
    test('calls a fight with an unmoved bar lost at 90 seconds, not at 30', () => {
        const race = new FightRace();
        let hp = 53;
        race.observe(0, hp);
        for (let s = 1; s <= 30; s++) {
            hp = Math.max(hp - 1, 12);
            race.observe(s * S, hp);
        }
        const at30: RaceReading = { elapsedMs: race.elapsedMs(30 * S), taken: race.taken(), foeHealth: 38, foeTotal: 38, hp, foodHeal: 110, peakHit: 5 };
        expect(raceLost(at30).lost).toBe(false);
        for (let s = 31; s <= 90; s++) {
            hp = Math.max(Math.min(s % 2 === 0 ? hp + 4 : hp - 3, 53), 4);
            race.observe(s * S, hp);
        }
        const at90 = raceLost({ elapsedMs: race.elapsedMs(90 * S), taken: race.taken(), foeHealth: 38, foeTotal: 38, hp, foodHeal: 110, peakHit: 5 });
        expect(at90.lost).toBe(true);
        expect(at90.why).toContain('has not moved');
    });

    test('lets a winning, a cheap and a young fight go on', () => {
        expect(raceLost({ elapsedMs: 30 * S, taken: 12, foeHealth: 20, foeTotal: 38, hp: 41, foodHeal: 100, peakHit: 5 }).lost).toBe(false);
        expect(raceLost({ elapsedMs: 300 * S, taken: 2, foeHealth: 38, foeTotal: 38, hp: 53, foodHeal: 100, peakHit: 5 }).lost).toBe(false);
        expect(raceLost({ elapsedMs: 10 * S, taken: 30, foeHealth: 38, foeTotal: 38, hp: 5, foodHeal: 0, peakHit: 5 }).lost).toBe(false);
    });

    test('calls a slow fight the pack cannot pay lost on its pace', () => {
        const reading: RaceReading = { elapsedMs: 40 * S, taken: 25, foeHealth: 32, foeTotal: 38, hp: 28, foodHeal: 40, peakHit: 5 };
        const verdict = raceLost(reading);
        expect(verdict.lost).toBe(true);
        expect(verdict.why).toContain('at this pace');
        expect(raceLost({ ...reading, foodHeal: 400 }).lost).toBe(false);
    });

    test('fires on the Sir Mordred trace by the first look of the melee, with food left', () => {
        const looks: [number, number, number, number][] = [
            [68, 9, 13, 4], [71, 8, 12, 4], [72, 12, 13, 4], [78, 11, 15, 4], [90, 11, 15, 4], [104, 9, 13, 4], [109, 8, 12, 4], [111, 12, 9, 4],
            [112, 9, 13, 4], [114, 8, 13, 5], [116, 12, 17, 5], [142, 12, 17, 5], [147, 10, 15, 5], [150, 12, 17, 5], [154, 12, 17, 5],
            [157, 12, 17, 5], [164, 12, 17, 5]
        ];
        const deathSec = 207;
        for (const progress of [0, 14]) {
            const race = new FightRace();
            race.observe(0, 53);
            let pool = looks.reduce((sum, [, , , heal]) => sum + heal, 0);
            let firedAt = -1;
            let foodThen = 0;
            for (const [sec, before, after, heal] of looks) {
                race.observe((sec - 1) * S, before);
                race.observe(sec * S, after);
                pool -= heal;
                const reading: RaceReading = { elapsedMs: race.elapsedMs(sec * S), taken: race.taken(), foeHealth: 0, foeTotal: 0, hp: after, foodHeal: pool, peakHit: 5 };
                if (progress > 0) Object.assign(reading, { foeHealth: 38 - progress, foeTotal: 38 });
                if (raceLost(reading).lost && firedAt < 0) {
                    firedAt = sec;
                    foodThen = pool;
                }
            }
            expect(firedAt).toBeGreaterThan(0);
            expect(firedAt).toBeLessThanOrEqual(70);
            expect(deathSec - firedAt).toBeGreaterThanOrEqual(90);
            expect(foodThen).toBeGreaterThanOrEqual(60);
        }
    });

    test('never calls the won Khazard Ogre fight lost', () => {
        const race = new FightRace();
        const hpAt = (sec: number): number => Math.max(53 - Math.floor(sec * 39 / 38), 14);
        race.observe(0, 53);
        for (let sec = 1; sec <= 38; sec++) {
            race.observe(sec * S, hpAt(sec));
            const taken = Math.min(60, Math.floor(sec * 60 / 62));
            const bar = taken === 0 ? { foeHealth: 0, foeTotal: 0 } : { foeHealth: 60 - taken, foeTotal: 60 };
            expect([sec, raceLost({ elapsedMs: race.elapsedMs(sec * S), taken: race.taken(), ...bar, hp: hpAt(sec), foodHeal: 22 * 12, peakHit: 8 }).lost]).toEqual([sec, false]);
        }
    });

    test('waits for a sample against a big foe unless half the pool is gone', () => {
        const wolf: RaceReading = { elapsedMs: 28 * S, taken: 11, foeHealth: 66, foeTotal: 69, hp: 47, foodHeal: 140, peakHit: 6 };
        expect(raceLost(wolf).lost).toBe(false);
        expect(raceLost({ ...wolf, elapsedMs: 60 * S, taken: 40, foeHealth: 63 }).lost).toBe(true);
        expect(raceLost({ elapsedMs: 22 * S, taken: 40, foeHealth: 67, foeTotal: 69, hp: 20, foodHeal: 40, peakHit: 6 }).lost).toBe(true);
    });
});

describe('scriptedLoss', () => {
    test('is Koschei\'s fourth form alone', () => {
        for (let id = 1280; id <= 1303; id++) expect([id, scriptedLoss(id)]).toEqual([id, id === 1293]);
    });

    test('the fourth form is the 255 hitpoint, one tick form', () => {
        const forms = [1290, 1291, 1292, 1293].map(id => NPC_COMBAT_DB[id]!);
        expect(forms.map(f => f.npc)).toEqual(['viking_enemy1', 'viking_enemy2', 'viking_enemy3', 'viking_enemy4']);
        expect(forms.every(f => f.name === 'Koschei the deathless')).toBe(true);
        expect(forms[3]).toMatchObject({ hitpoints: 255, defence: 255, attackRate: 1 });
    });

    const THORVALD = join(CONTENT, 'scripts', 'quests', 'quest_viking', 'scripts', 'viking_thorvald.rs2');
    test.skipIf(!existsSync(THORVALD))('the content still scripts the honour death the pass rests on (content-gated)', () => {
        expect(readFileSync(THORVALD, 'utf8')).toContain('@viking_honour_death(npc_uid)');
    });
});
