import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_LOC, MM_OBJ, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { searchCrate } from '#/bot/api/ai/quests/defs/monkeymadness/live.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

const TICK = 600;
const FRAME = 20;
const BOX = 101;
const MENU = 102;
const DENTURES: InvItemSnapshot = { slot: 0, id: MM_OBJ.DENTURES, name: 'Monkey dentures', count: 1, ops: [], comId: 1 };
const CRATE: LocSnapshot = { id: MM_LOC.DENTURE_CRATE, typecode: 1, name: 'Crate', ops: ['Search'], tile: MM_TILE.dentureCrate, distance: 1 };

interface Fire { shots: readonly number[]; lag: number }

/**
 * The denture crate under fire, as the server runs a tick: the clicks, the archers, the scripts.
 * Its box comes three ticks after the search, and the arrows on the ticks of `shots`, of every four, close what is up.
 */
function range({ shots, lag }: Fire) {
    const state = { now: 0, tick: 0, seenTicks: 0, open: -1, boxAt: 0, held: false, searches: 0 };
    const seen = { open: -1, held: false, pressed: false };
    const clicks: { at: number; what: string }[] = [];
    const packets: { at: number; open: number; held: boolean }[] = [];
    const send = (what: string): boolean => {
        clicks.push({ at: state.now + lag, what });
        return true;
    };
    const tick = (): void => {
        state.tick++;
        while (clicks.length > 0 && clicks[0].at <= state.now) {
            const what = clicks.shift()?.what;
            if (what === 'search' && state.open === -1 && state.boxAt === 0) state.boxAt = state.tick + 3;
            if (what === 'continue' && state.open === BOX) state.open = MENU;
            if (what === 'yes' && state.open === MENU) Object.assign(state, { open: -1, held: true });
        }
        if (shots.includes(state.tick % 4)) state.open = -1;
        if (state.boxAt === state.tick) Object.assign(state, { open: BOX, boxAt: 0 });
        packets.push({ at: state.now + lag, open: state.open, held: state.held });
    };
    const frame = (): void => {
        state.now += FRAME;
        if (state.now % TICK === 0) tick();
        while (packets.length > 0 && packets[0].at <= state.now) {
            const { open, held } = packets.shift() ?? seen;
            state.seenTicks++;
            Object.assign(seen, { open, held, pressed: seen.pressed && open === seen.open });
        }
    };
    const run = (done: () => boolean, ms = Infinity): boolean => {
        for (const until = state.now + ms; state.now < until && !done();) frame();
        return done();
    };
    spyOn(performance, 'now').mockImplementation(() => state.now);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => {
        const until = state.seenTicks + ticks;
        run(() => state.seenTicks >= until);
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => run(done, ms));
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(reader, 'worldTile').mockReturnValue(MM_TILE.dentureEastStand);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockImplementation(() => (seen.held ? [DENTURES] : []));
    spyOn(reader, 'locs').mockReturnValue([CRATE]);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat: seen.open }));
    spyOn(reader, 'chatContinueComId').mockImplementation(() => (seen.open === BOX && !seen.pressed ? 1 : -1));
    spyOn(reader, 'chatOptions').mockImplementation(() => (seen.open === MENU ? [{ comId: 2, text: 'Yes' }, { comId: 3, text: 'No' }] : []));
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        state.searches++;
        return send('search');
    });
    spyOn(Input, 'continueDialog').mockImplementation(() => {
        seen.pressed = true;
        return send('continue');
    });
    spyOn(actions, 'ifButton').mockImplementation(comId => send(comId === 2 ? 'yes' : 'no'));
    run(() => state.now >= 2 * TICK + 300);
    return state;
}

const search = (): Promise<boolean> => searchCrate(MM_LOC.DENTURE_CRATE, MM_TILE.dentureCrate, 4, MM_OBJ.DENTURES, () => {});

describe('the denture crate under fire', () => {
    test.each([20, 250, 400])('gives its item whichever tick an archer shoots on, %d ms from the server', async lag => {
        for (const shot of [0, 1, 2, 3]) {
            range({ shots: [shot], lag });
            expect(await search()).toBe(true);
            mock.restore();
        }
    });

    test.each([20, 250])('gives its item under two archers, %d ms from the server', async lag => {
        for (const shot of [0, 1, 2, 3]) {
            for (const apart of [1, 2]) {
                range({ shots: [shot, (shot + apart) % 4], lag });
                expect(await search()).toBe(true);
                mock.restore();
            }
        }
    });

    test('is searched again at once when an arrow closed its question', async () => {
        const state = range({ shots: [3], lag: 20 });
        const from = state.tick;
        expect(await search()).toBe(true);
        expect(state.searches).toBe(2);
        expect(state.tick - from).toBeLessThanOrEqual(13);
    });
});
