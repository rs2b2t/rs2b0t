import { afterEach, expect, test } from 'bun:test';
import { WalkAside } from '#/bot/api/sustain/WalkAside.js';

afterEach(() => WalkAside.set(null));

const runs = async (moved: boolean, remaining: number, toCrossing: number | null): Promise<boolean> => {
    let ran = false;
    WalkAside.set(async () => { ran = true; });
    await WalkAside.run({ moved, remaining, toCrossing });
    return ran;
};

test('runs on open road only', async () => {
    expect(await runs(true, 30, null)).toBe(true);
    expect(await runs(true, 30, 12)).toBe(true);
    expect(await runs(false, 30, null)).toBe(false);
    expect(await runs(true, 3, null)).toBe(false);
    expect(await runs(true, 30, 2)).toBe(false);
});

test('without a hook nothing happens', async () => {
    WalkAside.set(null);
    await WalkAside.run({ moved: true, remaining: 30, toCrossing: null });
    expect(WalkAside.hook).toBeNull();
});
