import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { promptPastUndead } from '#/bot/api/ai/quests/defs/shilo/undead.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fight from '#/bot/api/ai/quests/exec/fight.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Npcs, type Npc } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const GALLOWS = { name: 'Gallows', op: 'Search', near: new Tile(2935, 9326, 0), expect: () => false };
const RETRY = { aim: 0 };
const MIST = 18;

const state = { undead: null as number | null, asked: 0, prayer: true, wins: true, waited: 0, tick: 0 };
let fights: FightStep[] = [];
let clicks: number[] = [];

beforeEach(() => {
    Object.assign(state, { undead: null, asked: 0, prayer: true, wins: true, waited: 0, tick: 0 });
    fights = [];
    clicks = [];
    // Why: a swing closes the chat, so the prompt lands only while nothing is on the player.
    spyOn(prompts, 'promptLoc').mockImplementation(async () => { state.asked++; clicks.push(state.tick % 4); return state.undead === null; });
    spyOn(fight, 'runFightStep').mockImplementation(async step => {
        fights.push(step);
        if (state.wins) state.undead = null;
        return state.wins;
    });
    spyOn(Npcs, 'all').mockImplementation(() => state.undead === null ? [] : [{
        id: state.undead, name: 'Undead One', targetsMe: () => true, distance: () => 1, tile: () => GALLOWS.near,
        snap: { anim: state.tick % 4 < 2 ? (state.undead < 504 ? 260 : 299) : -1 }
    } as unknown as Npc]);
    spyOn(Prayer, 'available').mockImplementation(() => state.prayer);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.tick += ticks; if (ticks === MIST) state.waited += ticks; });
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
});
afterEach(() => mock.restore());

describe('a chat in Ah Za Rhoon with an Undead One on the player', () => {
    test('is asked once when nothing swings', async () => {
        expect(await promptPastUndead(GALLOWS, () => {}, RETRY)).toBe(true);
        expect(state.asked).toBe(1);
        expect(fights).toEqual([]);
    });

    test('is asked on the aimed tick after the swing, and a tick earlier after each lost try', async () => {
        state.undead = 502;
        state.prayer = false;
        expect(await promptPastUndead(GALLOWS, () => {}, { aim: 3, tries: 5 })).toBe(false);
        expect(clicks).toEqual([3, 2, 1, 0, 3]);
    });

    test('is not held back past two swings for one that never swings', async () => {
        state.undead = 502;
        spyOn(Npcs, 'all').mockReturnValue([{
            id: 502, name: 'Undead One', targetsMe: () => true, distance: () => 1, tile: () => GALLOWS.near, snap: { anim: -1 }
        } as unknown as Npc]);
        state.prayer = false;
        await promptPastUndead(GALLOWS, () => {}, { aim: 0, tries: 1 });
        expect(state.tick).toBe(11);
        expect(state.asked).toBe(1);
    });

    test('is asked again with none about only where the spot says so', async () => {
        spyOn(prompts, 'promptLoc').mockImplementation(async () => { state.asked++; return false; });
        expect(await promptPastUndead(GALLOWS, () => {}, RETRY)).toBe(false);
        expect(state.asked).toBe(1);
        expect(await promptPastUndead(GALLOWS, () => {}, { aim: 0, tries: 12, alone: true })).toBe(false);
        expect(state.asked).toBe(13);
    });

    test('is asked again once the one that closed it twice is dead', async () => {
        state.undead = 502;
        expect(await promptPastUndead(GALLOWS, () => {}, RETRY)).toBe(true);
        expect(state.asked).toBe(3);
        expect(fights).toEqual([expect.objectContaining({ npcId: 502, pray: 'melee', budgetMs: 300_000 })]);
        expect(state.waited).toBe(0);
    });

    test("waits a zombie's mist out before asking again", async () => {
        state.undead = 505;
        expect(await promptPastUndead(GALLOWS, () => {}, RETRY)).toBe(true);
        expect(state.waited).toBe(18);
    });

    test('is never fought for without Protect from Melee', async () => {
        state.undead = 502;
        state.prayer = false;
        expect(await promptPastUndead(GALLOWS, () => {}, RETRY)).toBe(false);
        expect(fights).toEqual([]);
    });

    test('a fight that was not won is not tried again', async () => {
        state.undead = 502;
        state.wins = false;
        expect(await promptPastUndead(GALLOWS, () => {}, { aim: 0, tries: 8 })).toBe(false);
        expect(state.asked).toBe(8);
        expect(fights).toHaveLength(1);
    });

    test('stops killing after three when another keeps taking its place', async () => {
        state.undead = 502;
        spyOn(fight, 'runFightStep').mockImplementation(async step => { fights.push(step); return true; });
        expect(await promptPastUndead(GALLOWS, () => {}, { aim: 0, tries: 12 })).toBe(false);
        expect(fights).toHaveLength(3);
        expect(state.asked).toBe(12);
    });
});
