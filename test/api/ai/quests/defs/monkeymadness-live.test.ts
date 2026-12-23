import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { sipOutcome, sipPrayer } from '#/bot/api/ai/quests/defs/monkeymadness/live.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';

afterEach(() => mock.restore());

const FLASKS = [0, 143, 141, 139, 2434];

interface Start { points: number; doses: number; busyUntil?: number; pointsLate?: number }

/** A server at Prayer 52: a click shows a tick later, and one read in the two ticks after a dose is dropped. */
function server({ points, doses, busyUntil = 0, pointsLate = 0 }: Start) {
    const state = { tick: 0, points, doses, clicks: 0, busyUntil };
    const due: { at: number; run: () => void }[] = [];
    const pass = (): void => {
        state.tick++;
        for (const event of due.splice(0)) {
            if (event.at <= state.tick) event.run();
            else due.push(event);
        }
    };
    const drink = async (): Promise<boolean> => {
        state.clicks++;
        if (state.tick < state.busyUntil) return true;
        state.busyUntil = state.tick + 3;
        due.push({ at: state.tick + 1, run: () => { state.doses--; } }, { at: state.tick + 1 + pointsLate, run: () => { state.points += 20; } });
        return true;
    };
    spyOn(Prayer, 'max').mockReturnValue(52);
    spyOn(Prayer, 'points').mockImplementation(() => state.points);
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
        const state = server({ points: 22, doses: 7, pointsLate: 4 });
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
