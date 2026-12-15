import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { promptPastUndead } from '#/bot/api/ai/quests/defs/shilo/undead.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fight from '#/bot/api/ai/quests/exec/fight.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Npcs, type Npc } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import Tile from '#/bot/geometry/Tile.js';

const GALLOWS = { name: 'Gallows', op: 'Search', near: new Tile(2935, 9326, 0), expect: () => false };

const state = { undead: null as number | null, asked: 0, prayer: true, wins: true, waited: 0 };
let fights: FightStep[] = [];

beforeEach(() => {
    Object.assign(state, { undead: null, asked: 0, prayer: true, wins: true, waited: 0 });
    fights = [];
    // Why: a swing closes the chat, so the prompt lands only while nothing is on the player.
    spyOn(prompts, 'promptLoc').mockImplementation(async () => { state.asked++; return state.undead === null; });
    spyOn(fight, 'runFightStep').mockImplementation(async step => {
        fights.push(step);
        if (state.wins) state.undead = null;
        return state.wins;
    });
    spyOn(Npcs, 'all').mockImplementation(() => state.undead === null ? [] : [{
        id: state.undead, name: 'Undead One', targetsMe: () => true, distance: () => 1, tile: () => GALLOWS.near
    } as unknown as Npc]);
    spyOn(Prayer, 'available').mockImplementation(() => state.prayer);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.waited += ticks; });
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
});
afterEach(() => mock.restore());

describe('a chat in Ah Za Rhoon with an Undead One on the player', () => {
    test('is asked once when nothing swings', async () => {
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(true);
        expect(state.asked).toBe(1);
        expect(fights).toEqual([]);
    });

    test('is asked again once the one that closed it is dead', async () => {
        state.undead = 502;
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(true);
        expect(state.asked).toBe(2);
        expect(fights).toEqual([expect.objectContaining({ npcId: 502, pray: 'melee' })]);
        expect(state.waited).toBe(0);
    });

    test("waits a zombie's mist out before asking again", async () => {
        state.undead = 505;
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(true);
        expect(state.waited).toBe(18);
    });

    test('is never fought for without Protect from Melee', async () => {
        state.undead = 502;
        state.prayer = false;
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(false);
        expect(fights).toEqual([]);
    });

    test('ends at a fight that was not won', async () => {
        state.undead = 502;
        state.wins = false;
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(false);
        expect(state.asked).toBe(1);
    });

    test('gives up after three kills when another keeps taking its place', async () => {
        state.undead = 502;
        spyOn(fight, 'runFightStep').mockImplementation(async step => { fights.push(step); return true; });
        expect(await promptPastUndead(GALLOWS, () => {})).toBe(false);
        expect(fights).toHaveLength(3);
        expect(state.asked).toBe(4);
    });
});
