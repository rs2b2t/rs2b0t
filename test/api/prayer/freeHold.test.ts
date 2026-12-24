import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { FreeHold, renewDue, type HoldLook } from '#/bot/api/prayer/freeHold.js';
import { Prayer, PROTECT_FROM_MAGIC } from '#/bot/api/prayer/Prayer.js';
import { BotHost } from '#/bot/runtime/BotHost.js';

const TICK_MS = 600;
/** `prayer_drain`'s timer, and the user events the server reads from one player in a tick. */
const DRAIN_TICKS = 5;
const EVENTS_A_TICK = 5;

/** The server's side of a prayer: clicks are read before the npcs' turn, and the drain timer runs after it. */
class Server {
    points = 43;
    up = true;
    tick = 0;
    now = 0;
    /** Ticks an npc found the prayer down on its turn. */
    exposed = 0;
    presses = 0;
    /** What the client sent, in order. */
    sent: string[] = [];
    box = false;
    private drainAt = DRAIN_TICKS;
    private waiting: string[] = [];
    listener: (() => void) | null = null;

    send(click: string): void {
        this.sent.push(click);
        this.waiting.push(click);
        if (click === 'prayer') this.presses++;
    }

    /** One server tick; the client sees its end unless it is `asleep`. */
    step(asleep = false): void {
        this.tick++;
        this.now += TICK_MS;
        for (const click of this.waiting.splice(0, EVENTS_A_TICK)) {
            if (click !== 'prayer') continue;
            this.up = !this.up && this.points > 0;
            if (this.up) this.drainAt = this.tick + DRAIN_TICKS;
        }
        if (!this.up) this.exposed++;
        if (this.up && this.tick >= this.drainAt) {
            this.points--;
            this.drainAt = this.tick + DRAIN_TICKS;
        }
        if (!asleep) this.wake();
    }

    wake(): void {
        BotHost.tickCount++;
        this.listener?.();
    }
}

let server: Server;
const tickCount = BotHost.tickCount;

beforeEach(() => {
    server = new Server();

    spyOn(BotHost, 'addTickListener').mockImplementation(listener => {
        server.listener = listener;
        return () => { server.listener = null; };
    });
    spyOn(performance, 'now').mockImplementation(() => server.now);
    spyOn(Prayer, 'active').mockImplementation(() => server.up);
    spyOn(Prayer, 'points').mockImplementation(() => server.points);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: server.box ? 1 : -1, chat: -1, side: -1 }) as ReturnType<typeof reader.modals>);
    spyOn(actions, 'ifButton').mockImplementation(() => { server.send('prayer'); return true; });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { for (let i = 0; i < ticks; i++) server.step(); });
});

afterEach(async () => {
    await FreeHold.end();
    mock.restore();
    BotHost.tickCount = tickCount;
});

const run = (ticks: number, asleep = false): void => { for (let i = 0; i < ticks; i++) server.step(asleep); };

describe('a renewed prayer', () => {
    test('costs nothing and is up on every turn of the npcs', () => {
        FreeHold.start(PROTECT_FROM_MAGIC);
        run(300);
        expect(server).toMatchObject({ points: 43, exposed: 0, up: true });
        expect(server.presses).toBe(200);
    });

    test('held plainly the same prayer costs a point every five ticks', () => {
        run(100);
        expect(server.points).toBe(23);
    });

    // Why: a tab in the background is given its ticks late, and all at once when it wakes.
    test('falls back to a plain hold while the ticks are missed, and wakes with one renewal', () => {
        FreeHold.start(PROTECT_FROM_MAGIC);
        run(30);
        const before = server.presses;
        run(50, true);
        for (let missed = 0; missed < 50; missed++) server.wake();
        expect(server.presses).toBe(before + 2);
        run(30);
        expect(server).toMatchObject({ exposed: 0, up: true });
        expect(server.points).toBeGreaterThanOrEqual(43 - 50 / DRAIN_TICKS);
    });

    test('is left alone behind an open box, while the leg asks for quiet, and with no points', () => {
        let quiet = true;
        FreeHold.start(PROTECT_FROM_MAGIC, { quiet: () => quiet });
        run(10);
        quiet = false;
        server.box = true;
        run(10);
        server.box = false;
        server.points = 0;
        run(10);
        expect(server.presses).toBe(0);
    });

    test('is never raised by the hold itself', () => {
        server.up = false;
        FreeHold.start(PROTECT_FROM_MAGIC);
        run(10);
        expect(server.presses).toBe(0);
    });

    test('the attack goes out behind the presses that dropped it', () => {
        FreeHold.start(PROTECT_FROM_MAGIC, { after: () => server.send('attack') });
        run(9);
        expect(server.sent.slice(0, 6)).toEqual(['prayer', 'prayer', 'attack', 'prayer', 'prayer', 'attack']);
    });

    test("a cast's own renewal goes out in front of it, once a tick", () => {
        FreeHold.start(PROTECT_FROM_MAGIC);
        expect(FreeHold.renew()).toBe(true);
        expect(FreeHold.renew()).toBe(false);
        expect(server.presses).toBe(2);
    });
});

test('a look between the two answers still reads the prayer as up, and a later one as down', () => {
    FreeHold.start(PROTECT_FROM_MAGIC);
    run(1);
    server.up = false;
    expect(FreeHold.up(PROTECT_FROM_MAGIC)).toBe(true);
    server.up = true;
    run(2);
    server.up = false;
    expect(FreeHold.up(PROTECT_FROM_MAGIC)).toBe(false);
});

test('ending it waits for the last answer and presses nothing more', async () => {
    FreeHold.start(PROTECT_FROM_MAGIC);
    run(1);
    await FreeHold.end();
    const { presses } = server;
    run(20);
    expect(server.presses).toBe(presses);
    expect(server.up).toBe(true);
});

describe('renewDue', () => {
    const FINE: HoldLook = { tick: 10, now: 6000, up: true, points: 1, busy: false };
    test.each([
        ['three ticks after the last', FINE, { tick: 7, at: 4200 }, true],
        ['two ticks after the last', FINE, { tick: 8, at: 4800 }, false],
        ['ticks that came in one go', FINE, { tick: 1, at: 5900 }, false],
        ['a prayer that is down', { ...FINE, up: false }, { tick: 1, at: 0 }, false],
        ['an empty bar', { ...FINE, points: 0 }, { tick: 1, at: 0 }, false],
        ['a click that a press would drop', { ...FINE, busy: true }, { tick: 1, at: 0 }, false]
    ])('%s', (_, look, last, due) => {
        expect(renewDue(look, last)).toBe(due);
    });
});
