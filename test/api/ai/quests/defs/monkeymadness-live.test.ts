import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { inCorridor, keeper, protect, sipOutcome, sipPrayer } from '#/bot/api/ai/quests/defs/monkeymadness/live.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { BotHost } from '#/bot/runtime/BotHost.js';

afterEach(() => mock.restore());

const FLASKS = [0, 143, 141, 139, 2434];

interface Start { points: number; doses: number; busyUntil?: number; late?: number }

/** A server at Prayer 52: a click shows a tick later, and one read in the two ticks after a dose is dropped. */
function server({ points, doses, busyUntil = 0, late = 0 }: Start) {
    const state = { tick: 0, points, doses, clicks: 0, busyUntil, praying: false };
    const due: { at: number; run: () => void }[] = [];
    const pass = (): void => {
        state.tick++;
        for (const event of due.splice(0)) {
            if (event.at <= state.tick) event.run();
            else due.push(event);
        }
    };
    /** Counts a click; false when the server drops it. */
    const click = (): boolean => {
        state.clicks++;
        return state.tick >= state.busyUntil;
    };
    const drink = async (): Promise<boolean> => {
        if (!click()) return true;
        state.busyUntil = state.tick + 3;
        due.push({ at: state.tick + 1, run: () => { state.doses--; } }, { at: state.tick + 1 + late, run: () => { state.points += 20; } });
        return true;
    };
    spyOn(Prayer, 'max').mockReturnValue(52);
    spyOn(Prayer, 'points').mockImplementation(() => state.points);
    spyOn(reader, 'varp').mockImplementation(() => state.praying ? 1 : 0);
    spyOn(actions, 'ifButton').mockImplementation(() => {
        if (click()) due.push({ at: state.tick + 1 + late, run: () => { state.praying = !state.praying; } });
        return true;
    });
    spyOn(Modals, 'closeIfOpen').mockResolvedValue(undefined);
    spyOn(Inventory, 'items').mockImplementation(() => {
        const flasks = [...Array<number>(Math.floor(state.doses / 4)).fill(4), ...(state.doses % 4 ? [state.doses % 4] : [])];
        return flasks.map(left => ({ id: FLASKS[left], count: 1, name: 'Prayer potion', interact: drink }) as unknown as InvItem);
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { for (let i = 0; i < ticks; i++) pass(); });
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) pass();
        return done();
    });
    return state;
}

describe('a prayer dose', () => {
    test('is drunk, on its way to the bar, or was dropped', () => {
        expect(sipOutcome(22, 42, 7, 6)).toBe('drank');
        expect(sipOutcome(22, 21, 7, 6)).toBe('taken');
        expect(sipOutcome(22, 21, 7, 7)).toBe('dropped');
    });

    test('follows another without a dropped click until the bar is full', async () => {
        const state = server({ points: 2, doses: 7 });
        for (let sip = 0; sip < 8 && (await sipPrayer(true)); sip++);
        expect(state).toMatchObject({ points: 42, doses: 5, clicks: 2 });
    });

    test('is clicked again when the click was dropped', async () => {
        const state = server({ points: 22, doses: 7, busyUntil: 2 });
        expect(await sipPrayer(true)).toBe(true);
        expect(state).toMatchObject({ points: 42, doses: 6, clicks: 2 });
    });

    test('is not wasted when the points come after the flask', async () => {
        const state = server({ points: 22, doses: 7, late: 4 });
        expect(await sipPrayer(true)).toBe(true);
        expect(state).toMatchObject({ points: 42, doses: 6, clicks: 1 });
    });

    test('goes in at the points the caller names', async () => {
        const state = server({ points: 15, doses: 7 });
        expect(await sipPrayer(false)).toBe(false);
        expect(await sipPrayer(false, 20)).toBe(true);
        expect(state).toMatchObject({ points: 35, doses: 6, clicks: 1 });
    });
});

describe('a protection prayer', () => {
    test('is clicked again within three seconds of a dropped click', async () => {
        const state = server({ points: 40, doses: 0, busyUntil: 2 });
        expect(await protect('missiles', () => {})).toBe(true);
        expect(state.clicks).toBe(2);
        expect(state.tick).toBeLessThanOrEqual(6);
    });

    test('that shows late is not clicked off again', async () => {
        const state = server({ points: 40, doses: 0, late: 3 });
        expect(await protect('missiles', () => {})).toBe(true);
        expect(state).toMatchObject({ clicks: 1, praying: true });
    });
});

// Why: a press drops the click on the ladder or on Zooknock, so the renewals stay off both ends of the walk.
describe('the trap dungeon is walked under a renewed prayer', () => {
    test.each([
        ['at the foot of the ladder', MM_TILE.ladderUp, false],
        ['ten tiles along', MM_TILE.ladderUp.translate(-10, 0), false],
        ['past them', MM_TILE.ladderUp.translate(-11, 0), true],
        ['beside Zooknock', MM_TILE.zooknock.translate(3, 0), false],
        ['in the village above', MM_TILE.ladderDown, false]
    ])('%s: %s', (_, tile, renewed) => {
        expect(inCorridor(tile)).toBe(renewed);
    });

    test('for the length of the leg and no longer', async () => {
        const listen = spyOn(BotHost, 'addTickListener');
        spyOn(Prayer, 'active').mockReturnValue(true);
        spyOn(Prayer, 'points').mockReturnValue(40);
        spyOn(Prayer, 'set').mockResolvedValue(true);
        spyOn(reader, 'modals').mockReturnValue({ main: -1, chat: -1, side: -1 } as ReturnType<typeof reader.modals>);
        const press = spyOn(actions, 'ifButton').mockReturnValue(true);
        let at = MM_TILE.ladderUp;
        spyOn(Game, 'tile').mockImplementation(() => at);
        const stop = keeper(() => {});
        const tick = listen.mock.calls[0][0];
        tick();
        expect(press).not.toHaveBeenCalled();
        at = at.translate(-20, 0);
        tick();
        expect(press).toHaveBeenCalledTimes(2);
        spyOn(Execution, 'delayTicks').mockResolvedValue();
        await stop();
        tick();
        expect(press).toHaveBeenCalledTimes(2);
    });
});
