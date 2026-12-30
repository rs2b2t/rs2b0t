import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { enterGuild, guardRefusal, insideGuildWall } from '#/bot/api/ai/quests/defs/legends/guild.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

describe('the area behind the Legends Guild gate', () => {
    const inside = (x: number, z: number) => insideGuildWall({ x, z, level: 0 });

    test('is the drive and the compound', () => {
        expect(inside(2728, 3350)).toBe(true);
        expect(inside(2726, 3361)).toBe(true);
        expect(inside(2725, 3366)).toBe(true);
        expect(inside(2719, 3364)).toBe(true);
    });

    test('is not the gate line, the ground beside the drive, the bank to the north or a floor above', () => {
        expect(inside(2728, 3349)).toBe(false);
        expect(inside(2725, 3361)).toBe(false);
        expect(inside(2719, 3355)).toBe(false);
        expect(inside(2724, 3493)).toBe(false);
        expect(insideGuildWall({ x: 2728, z: 3366, level: 1 })).toBe(false);
    });
});

type Page = string | string[];

/** The guard's talk as `legends_guard.rs2` scripts it; a list is a menu, and the pages follow the option each menu should take. */
const ELIGIBLE: Page[] = [
    'Yes Sir, how can I help you?',
    ['What is this place?', 'How do I get in here?', 'Can I speak to someone in charge?', "It's ok thanks."],
    'This is the Legends Guild, sir!',
    ['Can I go on the quest?', 'What kind of quest is it?'],
    'Well, it looks as if you are eligible for the quest.',
    ['Who is Grand Vizier Erkle?', "Yes, I'd like to talk to Grand Vizier Erkle.", 'Some other time perhaps.'],
    'Good Luck!'
];
const SHORT: Page[] = [
    ...ELIGIBLE.slice(0, 4),
    "I'm very sorry but you need to complete more quests before you can go on this quest.",
    ['Which quests do I need to complete?', 'Ok thanks.'],
    'Just one: Family Crest.',
    'You already have enough quest points.'
];

const state = { tile: new Tile(2728, 3348, 0), talk: [] as Page[], opens: 0, chosen: [] as string[], onTalkEnd: () => {} };
let log: string[] = [];

function advance(): void {
    state.talk = state.talk.slice(1);
    if (state.talk.length === 0) {
        state.onTalkEnd();
    }
}

beforeEach(() => {
    Object.assign(state, { tile: new Tile(2728, 3348, 0), talk: [], opens: 0, chosen: [], onTalkEnd: () => {} });
    log = [];
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
    spyOn(reader, 'mainModalTexts').mockReturnValue([]);
    spyOn(Modals, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => state.talk.length > 0);
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => typeof state.talk[0] === 'string');
    spyOn(ChatDialog, 'texts').mockImplementation(() => [state.talk[0] ?? []].flat());
    spyOn(ChatDialog, 'options').mockImplementation(() => Array.isArray(state.talk[0]) ? state.talk[0] : []);
    spyOn(ChatDialog, 'continue').mockImplementation(async () => { advance(); return true; });
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => { state.chosen.push(String(option)); advance(); return true; });
});
afterEach(() => mock.restore());

/** An Open on the gate that brings this talk, or lets the account through with none. */
function gate(talk: Page[]): void {
    spyOn(Reach, 'npcDialog').mockImplementation(async () => { throw new Error('the guard patrols both sides of the gate and is not walked after'); });
    spyOn(Reach, 'locOp').mockImplementation(async opts => {
        state.opens++;
        state.talk = [...talk];
        if (talk.length === 0) {
            state.tile = new Tile(2728, 3350, 0);
        }
        return opts.expect() ? 'done' : 'retry';
    });
}

describe('the Legends Guild gate', () => {
    test('is not opened from inside', async () => {
        gate([]);
        state.tile = new Tile(2728, 3366, 0);
        expect(await enterGuild(m => log.push(m))).toBe(true);
        expect(state.opens).toBe(0);
    });

    test('lets an account that has begun the quest straight through', async () => {
        gate([]);
        expect(await enterGuild(m => log.push(m))).toBe(true);
        expect(state.opens).toBe(1);
    });

    test("is opened from the Seers' Village bank as well", async () => {
        gate([]);
        state.tile = new Tile(2724, 3493, 0);
        expect(await enterGuild(m => log.push(m))).toBe(true);
        expect(state.opens).toBe(1);
    });

    test('brings the guard, whose talk lets an eligible account through', async () => {
        gate(ELIGIBLE);
        state.onTalkEnd = () => { state.tile = new Tile(2728, 3350, 0); };
        expect(await enterGuild(m => log.push(m))).toBe(true);
        expect(state.opens).toBe(1);
        expect(state.chosen.at(-1)).toContain('Grand Vizier Erkle');
    });

    test('stays shut for an account he refuses, and the log names the quests', async () => {
        gate(SHORT);
        expect(await enterGuild(m => log.push(m))).toBe(false);
        expect(state.opens).toBe(1);
        expect(log.join('\n')).toMatch(/refused entry: .*complete more quests.*just one: family crest/i);
    });

    test('is asked again after a talk that ended with nothing', async () => {
        gate(ELIGIBLE);
        expect(await enterGuild(m => log.push(m))).toBe(false);
        expect(state.opens).toBe(4);
    });

    test('a mention of quest points alone is no refusal', () => {
        expect(guardRefusal(['You already have enough quest points.'])).toBeNull();
        expect(guardRefusal(['However, you also need to have 107 Quest points.'])).toContain('107');
    });
});
