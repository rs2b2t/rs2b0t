import { expect, test } from 'bun:test';
import { bindArmourTrip, dragonArmourTrip, waitForWorldSwitch } from '#/bot/runtime/WorldSwitch.js';

test('logout refusal times out without reporting a completed switch', async () => {
    expect(await waitForWorldSwitch(() => false, new AbortController().signal, 0)).toBe(false);
});

test('cancellation stops polling even if the session becomes ready later', async () => {
    const abort = new AbortController();
    let polls = 0;
    const switching = waitForWorldSwitch(() => ++polls > 1, abort.signal);
    abort.abort();
    expect(await switching).toBe(false);
    expect(polls).toBe(1);
});

test('an already cancelled switch never starts logout', async () => {
    const abort = new AbortController();
    abort.abort();
    let polls = 0;
    expect(await waitForWorldSwitch(() => { polls++; return true; }, abort.signal)).toBe(false);
    expect(polls).toBe(0);
});

test('a standalone script sees the connected world and cannot request a WALL hop', () => {
    const previousTarget = process.env.RS2B0T_TARGET;
    try {
        process.env.RS2B0T_TARGET = 'proxy';
        bindArmourTrip(() => 1);
        expect(dragonArmourTrip.world()).toBe(1);
        expect(dragonArmourTrip.visit()).toBe(false);
        process.env.RS2B0T_TARGET = 'local';
        expect(dragonArmourTrip.world()).toBeNull();
    } finally {
        if (previousTarget === undefined) delete process.env.RS2B0T_TARGET;
        else process.env.RS2B0T_TARGET = previousTarget;
        bindArmourTrip(() => null);
    }
});
