import { describe, expect, test } from 'bun:test';
import { FlickTimer, type FlickLook, type FlickPress } from '#/bot/api/prayer/flickTimer.js';

const DRAIN_TICKS = 5;

interface Duel {
    ticks: number;
    rate: number;
    /** Ticks the nth swing comes later than the rate allows. */
    late?: (swing: number) => number;
    /** Ticks a press takes beyond the next one. */
    lag?: number;
    points?: number;
    /** The tick from which a second npc swings too, on its own beat. */
    joins?: number;
    /** Arrows or spells, whose beat the timer is not to look for. */
    shots?: boolean;
}

/** Plays the server's tick order against the timer: packets, npc swings, the drain timer, then the look that is sent out. */
function duel(d: Duel): { hurtAt: number[]; drained: number; presses: FlickPress[]; upTicks: number } {
    const timer = new FlickTimer(!d.shots);
    const arrivals: number[] = [];
    const hurtAt: number[] = [];
    const presses: FlickPress[] = [];
    let up = false;
    let drainAt = -1;
    let points = d.points ?? 40;
    let upTicks = 0;
    let swings = 0;
    let next = 3;
    let nextOther = d.joins ?? Number.POSITIVE_INFINITY;
    for (let tick = 1; tick <= d.ticks; tick++) {
        while (arrivals.length > 0 && arrivals[0] <= tick) {
            arrivals.shift();
            up = !up;
            drainAt = tick + DRAIN_TICKS;
        }
        let blows = 0;
        if (tick >= next) {
            blows++;
            next = tick + d.rate + (d.late?.(swings++) ?? 0);
        }
        if (tick >= nextOther) {
            blows++;
            nextOther = tick + d.rate;
        }
        if (blows > 0 && !up) hurtAt.push(tick);
        if (up) upTicks++;
        if (up && tick >= drainAt) {
            points--;
            drainAt = tick + DRAIN_TICKS;
        }
        const press = timer.next({ tick, blows, hurt: blows > 0 && !up, foe: 7, rate: d.rate, attackers: tick >= (d.joins ?? Infinity) ? 2 : 1, engaged: true, up, points });
        if (press !== 'none') {
            presses.push(press);
            arrivals.push(...Array<number>(press === 'renew' ? 2 : 1).fill(tick + 1 + (d.lag ?? 0)));
        }
    }
    return { hurtAt, drained: (d.points ?? 40) - points, presses, upTicks };
}

describe('FlickTimer', () => {
    test.each([3, 4, 5, 6, 7, 8])('stops every blow of a rate-%d foe and pays only for the ticks before it is in step', rate => {
        const out = duel({ ticks: 400, rate });
        expect(out.hurtAt).toEqual([]);
        expect(out.drained).toBeLessThanOrEqual(2);
        expect(out.upTicks).toBeLessThanOrEqual(Math.ceil(400 / rate) * 2 + 2 * rate + 2);
    });

    test('a foe that swings up to three ticks late is still never charged for', () => {
        const out = duel({ ticks: 400, rate: 4, late: swing => swing % 4 });
        expect(out.hurtAt).toEqual([]);
        expect(out.drained).toBeLessThanOrEqual(2);
    });

    test('a foe that pauses is waited for with the protection up, pressed afresh before it is charged', () => {
        const out = duel({ ticks: 200, rate: 4, late: swing => (swing === 5 ? 30 : 0) });
        expect(out.hurtAt).toEqual([]);
        expect(out.presses.filter(press => press === 'renew').length).toBeGreaterThan(8);
        expect(out.drained).toBeLessThanOrEqual(2);
    });

    test('a press that arrives a tick late still covers the swing', () => {
        const out = duel({ ticks: 400, rate: 4, lag: 1 });
        expect(out.hurtAt).toEqual([]);
        expect(out.drained).toBeLessThanOrEqual(2);
    });

    test.each([
        { what: 'a foe faster than two presses', rate: 2 },
        { what: 'a second npc from the tick it is on the account', rate: 4, joins: 42 },
        { what: 'arrows and spells', rate: 4, shots: true },
        { what: 'arrows and spells with presses that arrive a tick late', rate: 4, shots: true, lag: 1 }
    ])('stays up against $what, and is not charged for it', ({ what: _what, ...foe }) => {
        const out = duel({ ticks: 200, ...foe });
        expect(out.hurtAt.length).toBeLessThanOrEqual(1);
        expect(out.presses.at(-1)).toBe('renew');
        expect(out.drained).toBeLessThanOrEqual(1);
    });

    test('one point is enough to start on, and none is not', () => {
        expect(duel({ ticks: 6, rate: 4, points: 1 }).presses).toEqual(['on', 'renew']);
        expect(duel({ ticks: 40, rate: 4, points: 0 }).presses).toEqual([]);
    });
});

describe('FlickTimer out of step', () => {
    const base: FlickLook = { tick: 0, blows: 0, hurt: false, foe: 7, rate: 4, attackers: 1, engaged: true, up: true, points: 40 };

    function inStep(): FlickTimer {
        const timer = new FlickTimer();
        timer.next({ ...base, tick: 1, blows: 1 });
        timer.next({ ...base, tick: 5, blows: 1 });
        expect(timer.timing()).toBe(true);
        return timer;
    }

    test('a blow sooner than the foe can swing puts it back to holding', () => {
        const timer = inStep();
        expect(timer.next({ ...base, tick: 6, up: false, blows: 1 })).toBe('on');
        expect(timer.timing()).toBe(false);
        expect(timer.next({ ...base, tick: 7 })).toBe('none');
        expect(timer.next({ ...base, tick: 9 })).toBe('renew');
    });

    test('a blow that hurts through the timing holds for the rest of that foe', () => {
        const timer = inStep();
        timer.next({ ...base, tick: 9, blows: 1, hurt: true });
        for (let tick = 13; tick < 60; tick += 4) {
            expect(timer.next({ ...base, tick, blows: 1 })).toBe('renew');
        }
    });

    test('another foe is held against until its own beat is known', () => {
        const timer = inStep();
        expect(timer.next({ ...base, tick: 6, up: false, foe: 8 })).toBe('on');
        timer.next({ ...base, tick: 8, foe: 8, blows: 1 });
        expect(timer.timing()).toBe(false);
        expect(timer.next({ ...base, tick: 12, foe: 8, blows: 1 })).toBe('off');
    });

    test('goes down once nothing is on the account, and stays up before anything has been', () => {
        expect(inStep().next({ ...base, tick: 9, foe: -1, attackers: 0 })).toBe('off');
        expect(new FlickTimer().next({ ...base, tick: 1, up: false, foe: -1, attackers: 0 })).toBe('on');
    });

    test('against arrows it stays up between one shooter and the next', () => {
        const timer = new FlickTimer(false);
        expect(timer.next({ ...base, tick: 1, engaged: false })).toBe('none');
        expect(timer.next({ ...base, tick: 9, foe: -1, attackers: 0, engaged: false })).toBe('none');
        expect(timer.next({ ...base, tick: 10, up: false, foe: -1, attackers: 0, engaged: false })).toBe('on');
    });

    test('stays up while the account is walking or eating rather than attacking', () => {
        const timer = new FlickTimer();
        timer.next({ ...base, tick: 1, blows: 1 });
        expect(timer.next({ ...base, tick: 5, blows: 1, engaged: false })).toBe('none');
        expect(timer.next({ ...base, tick: 6, engaged: true })).toBe('off');
        expect(new FlickTimer(false).next({ ...base, tick: 20, engaged: false })).toBe('none');
    });

    test('once released it only puts the protection down', () => {
        const timer = inStep();
        timer.release();
        expect(timer.next({ ...base, tick: 8 })).toBe('off');
        expect(timer.next({ ...base, tick: 9, up: false, blows: 1 })).toBe('none');
    });

    test('a press still on its way is not sent again on the next tick', () => {
        const timer = new FlickTimer();
        expect(timer.next({ ...base, tick: 1, up: false })).toBe('on');
        expect(timer.next({ ...base, tick: 2, up: false })).toBe('none');
        expect(timer.next({ ...base, tick: 3, up: false })).toBe('on');
    });

    test('a renewal that still reads as down is not taken for a prayer that dropped', () => {
        const timer = new FlickTimer(false);
        expect(timer.next({ ...base, tick: 1 })).toBe('renew');
        expect(timer.next({ ...base, tick: 2, up: false })).toBe('none');
    });
});
