import { afterEach, describe, expect, test } from 'bun:test';
import {
    DEFAULT_DOOR_STEP_TICKS,
    DEFAULT_PATH_DEVIATION_CHEBYSHEV,
    DEFAULT_PATH_STALL_TICKS,
    DEFAULT_TRANSPORT_APPROACH_CHEBYSHEV,
    resolvePathFollowConfig,
    setPathFollowDefaults
} from '#/bot/event/webwalk/pathFollowPolicy.js';

describe('resolvePathFollowConfig', () => {
    test('defaults match observed client/baked path slop', () => {
        const c = resolvePathFollowConfig();
        expect(c.stallTicks).toBe(DEFAULT_PATH_STALL_TICKS);
        expect(c.deviationChebyshev).toBe(DEFAULT_PATH_DEVIATION_CHEBYSHEV);
        expect(c.transportApproachChebyshev).toBe(DEFAULT_TRANSPORT_APPROACH_CHEBYSHEV);
        expect(c.stallTicks).toBe(5);
        expect(c.deviationChebyshev).toBe(10);
    });

    test('walk opts override defaults', () => {
        const c = resolvePathFollowConfig({ stallTicks: 15, deviationChebyshev: 12 });
        expect(c.stallTicks).toBe(15);
        expect(c.deviationChebyshev).toBe(12);
    });
});

describe('setPathFollowDefaults', () => {
    afterEach(() => setPathFollowDefaults(null));

    test('holds for every walk that does not name its own option', () => {
        setPathFollowDefaults({ doorStepTicks: 0 });
        expect(resolvePathFollowConfig().doorStepTicks).toBe(0);
        expect(resolvePathFollowConfig({ stallTicks: 15 })).toMatchObject({ stallTicks: 15, doorStepTicks: 0 });
        expect(resolvePathFollowConfig({ doorStepTicks: 1 }).doorStepTicks).toBe(1);
    });

    test('null puts the shipped timing back', () => {
        setPathFollowDefaults({ doorStepTicks: 0 });
        setPathFollowDefaults(null);
        expect(resolvePathFollowConfig().doorStepTicks).toBe(DEFAULT_DOOR_STEP_TICKS);
    });
});

describe('doorStepTicks', () => {
    test('defaults to one tick after the open leaf shows', () => {
        expect(DEFAULT_DOOR_STEP_TICKS).toBe(1);
        expect(resolvePathFollowConfig().doorStepTicks).toBe(1);
    });

    test('a walk can step on the open frame', () => {
        expect(resolvePathFollowConfig({ doorStepTicks: 0 }).doorStepTicks).toBe(0);
    });

    test('never waits a negative or fractional tick', () => {
        expect(resolvePathFollowConfig({ doorStepTicks: -3 }).doorStepTicks).toBe(0);
        expect(resolvePathFollowConfig({ doorStepTicks: 1.9 }).doorStepTicks).toBe(1);
    });
});
