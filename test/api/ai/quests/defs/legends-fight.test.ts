import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { fight } from '#/bot/api/ai/quests/defs/legends/fight.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { DEMON_MELEE, warnLegendsReadiness } from '#/bot/api/ai/quests/defs/legends/supplies.js';
import type { FightStep, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { meleeExchange, foeByNpc } from '#/bot/api/ai/quests/fight/melee.js';
import { fightAccount, leastBites, wearing } from '#/bot/api/ai/quests/fight/plan.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import Tile from '#/bot/geometry/Tile.js';

const HERE = new Tile(2793, 9334, 0);
const quiet = (): void => {};

describe('a fight with the demon or a guardian', () => {
    let steps: FightStep[] = [];
    let results: boolean[] = [];
    let gone = false;
    let event = false;
    let tick = 0;

    beforeEach(() => {
        steps = [];
        results = [];
        gone = false;
        event = false;
        tick = 0;
        spyOn(Game, 'tile').mockReturnValue(HERE);
        spyOn(Game, 'tick').mockImplementation(() => tick);
        spyOn(EventSignal, 'pending').mockImplementation(() => event);
        spyOn(Execution, 'delayTicks').mockImplementation(async () => { tick++; });
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => { gone = true; return check(); });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => { steps.push(step); return results.shift() ?? false; });
    });

    afterEach(() => mock.restore());

    test('is fought by hand on the spot under Protect from Melee, and waits out his last words', async () => {
        results = [true];
        expect(await fight({ npc: 'Nezikchened', done: () => gone }, quiet)).toBe(true);
        expect(steps).toHaveLength(1);
        expect(steps[0]).toMatchObject({ npc: 'Nezikchened', pray: 'melee', anchor: HERE, retreat: HERE });
    });

    test('is taken up again when it was broken off, for as long as the demon can stay', async () => {
        results = [false, false, true];
        expect(await fight({ npc: 'Nezikchened', done: () => gone }, quiet)).toBe(true);
        expect(steps).toHaveLength(3);
        gone = false;
        expect(await fight({ npc: 'Nezikchened', done: () => gone }, quiet)).toBe(false);
        expect(tick).toBeGreaterThan(500);
    });

    test('yields to a random event', async () => {
        event = true;
        expect(await fight({ npc: 'Nezikchened', done: () => gone }, quiet)).toBe(false);
        expect(steps).toHaveLength(0);
    });
});

describe('what the demon takes', () => {
    /** The demon is called for this long. */
    const DEMON_TICKS = 500;
    const DEMON = foeByNpc(934)!;
    const at = (level: number) => fightAccount(wearing({
        journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        attack: level, strength: level, defence: 40, hitpoints: 50, magic: 56, prayer: 43, prayerLevel: 43
    } satisfies QuestSnapshot, ['Rune scimitar', 'Rune chainbody', 'Rune platelegs']), DEMON)!;

    test('under a flicked prayer no food, and the named Attack and Strength end him with a quarter of his time to spare', () => {
        expect(leastBites({ foe: DEMON, flick: true }, at(DEMON_MELEE), 12, 28)).toBe(0);
        expect(meleeExchange(at(DEMON_MELEE).fighter, DEMON).killTicks).toBeLessThan(DEMON_TICKS * 0.75);
        expect(meleeExchange(at(50).fighter, DEMON).killTicks).toBeLessThan(DEMON_TICKS);
        expect(meleeExchange(at(45).fighter, DEMON).killTicks).toBeGreaterThan(DEMON_TICKS);
    });

    test('the module asks for the prayer, and warns under those levels', () => {
        expect(legends.pray).toEqual({ protect: 'melee' });
        const level = spyOn(Skills, 'level').mockReturnValue(99);
        expect(warnLegendsReadiness()).toBeNull();
        level.mockImplementation(skill => skill === 'attack' ? 50 : 60);
        expect(warnLegendsReadiness()).toContain('attack 50/55');
        level.mockRestore();
    });
});
