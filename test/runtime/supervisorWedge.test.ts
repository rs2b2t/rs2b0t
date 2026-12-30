import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

mock.module('#/client/3rdparty/audio.js', () => ({ playWave: async (): Promise<void> => {}, setWaveVolume: (): void => {} }));
mock.module('#/client/3rdparty/tinymidipcm.js', () => ({ playMidi: (): void => {}, setMidiVolume: (): void => {}, stopMidi: (): void => {} }));

const { RandomEvents } = await import('#/bot/runtime/randomevents/RandomEvents.js');
const { ScriptContext } = await import('#/bot/runtime/ScriptContext.js');
const { Scheduler } = await import('#/bot/runtime/Scheduler.js');
const { Supervisor } = await import('#/bot/runtime/Supervisor.js');
const { Execution } = await import('#/bot/api/execution/Execution.js');
const { AbstractBot } = await import('#/bot/api/bot/Bot.js');

const { StallGuard } = await import('#/bot/runtime/StallGuard.js');
const { reader } = await import('#/bot/adapter/ClientAdapter.js');

const WEDGE_MS = 10 * 60_000;

class Stall extends AbstractBot {
    loop(): void {}
}

const realNow = performance.now.bind(performance);
const realDetect = RandomEvents.detect;

function at(ms: number): void {
    performance.now = (): number => ms;
}

afterEach(() => {
    mock.restore();
    performance.now = realNow;
    RandomEvents.detect = realDetect;
    Scheduler.active = null;
});

/** A shop trades from one tile and gains no xp, and both are the only progress the wedge check can see. */
describe('Supervisor wedge', () => {
    test('resuming Alcher at Seers excludes paused time and keeps the idle minute before it', async () => {
        const { default: Alcher } = await import('#/bot/scripts/Alcher/Alcher.js');
        const { BANK_LOCATIONS } = await import('#/bot/api/bank/BankLocations.js');
        const bot = new Alcher();
        bot['bank'] = BANK_LOCATIONS.find(bank => bank.name === 'Seers')!;
        RandomEvents.detect = () => null;
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2722, z: 3493, level: 0 });
        const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
        const start = 1_000_000;
        const paused = 50 * 60_000;
        at(start);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        ctx.startupComplete = true;
        Scheduler.active = ctx;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(start + 60_000);
        ctx.pause();
        at(start + 60_000 + paused);
        ctx.resume();
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls).toEqual([]);
        at(start + paused + WEDGE_MS);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(start + paused + WEDGE_MS + 1);
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart).toHaveBeenCalledWith('watchdog: no progress for 10min at (2722,3493,0)');
    });

    test('a pause inside an existing loop hold is excluded only once', () => {
        const bot = new Stall();
        RandomEvents.detect = () => null;
        const start = 1_000_000;
        at(start);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        ctx.startupComplete = true;
        Scheduler.active = ctx;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        ctx.loopHeldAt = start + 60_000;
        at(start + 90_000);
        ctx.pause();
        at(start + 120_000);
        ctx.resume();
        at(start + 150_000);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(start + 90_000 + WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    });

    test('a frame gap preserves idle time since the last progress reported between loops', () => {
        const bot = new Stall();
        const lastPump = Scheduler['lastPumpAt'];
        const shifts = Scheduler.gapShifts;
        RandomEvents.detect = () => null;
        at(1_000_000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        ctx.loopInFlight = true;
        Scheduler.active = ctx;
        try {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            at(1_120_000);
            Execution.noteProgress();
            Scheduler['lastPumpAt'] = 1_180_000;
            at(1_180_000 + WEDGE_MS + 20);
            Scheduler['pump']();
            at(1_120_000 + 2 * WEDGE_MS);
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            at(1_120_000 + 2 * WEDGE_MS + 1);
            expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
        } finally {
            Scheduler['lastPumpAt'] = lastPump;
            Scheduler.gapShifts = shifts;
        }
    });

    test('a long random event excludes only the time the runtime held the loop', () => {
        const bot = new Stall();
        at(1000000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        RandomEvents.detect = () => null;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(1060000);
        RandomEvents.detect = () => ({ kind: 'dialog', name: 'mysterious old man' });
        expect(Supervisor.intercept(ctx, bot)?.label).toContain('mysterious old man');
        at(1060000 + WEDGE_MS);
        RandomEvents.detect = () => null;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(1000000 + 2 * WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    });

    test('a bot that never moves and never gains xp is restarted', () => {
        RandomEvents.detect = (): null => null;
        at(1_000_000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();

        expect(Supervisor.intercept(ctx, new Stall())).toBeNull();

        at(1_000_000 + WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, new Stall())?.label).toBe('watchdog recovery');
    });

    test('the restart reason carries the idle duration, tile and script state', async () => {
        RandomEvents.detect = (): null => null;
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2699, z: 9770, level: 0 });
        const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
        const bot = Object.assign(new Stall(), { stallDetails: () => 'waiting for Shadow warrior' });
        const ctx = new ScriptContext();
        at(1_000_000);
        Supervisor.resetProgress();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        at(1_000_000 + 12 * 60_000);
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart).toHaveBeenCalledWith('watchdog: no progress for 12min at (2699,9770,0), waiting for Shadow warrior');
    });

    test('Supervisor.noteProgress holds the wedge off for a bot doing work it cannot see', () => {
        RandomEvents.detect = (): null => null;
        at(2_000_000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();

        for (let t = 2_000_000; t <= 2_000_000 + WEDGE_MS * 3; t += WEDGE_MS / 2) {
            at(t);
            Supervisor.noteProgress();
            expect(Supervisor.intercept(ctx, new Stall())).toBeNull();
        }

        at(2_000_000 + WEDGE_MS * 3 + WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, new Stall())?.label).toBe('watchdog recovery');
    });

    test('Execution.noteProgress holds the wedge off and feeds the stall guard', () => {
        RandomEvents.detect = (): null => null;
        at(3_000_000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        Scheduler.active = ctx;

        for (let t = 3_000_000; t <= 3_000_000 + WEDGE_MS * 3; t += WEDGE_MS / 2) {
            at(t);
            Execution.noteProgress();
            expect(ctx.lastProgressAt).toBe(t);
            expect(Supervisor.intercept(ctx, new Stall())).toBeNull();
        }

        at(3_000_000 + WEDGE_MS * 3 + WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, new Stall())?.label).toBe('watchdog recovery');
    });

    test('a heartbeat from the previous run does not hold the wedge off for the next', () => {
        RandomEvents.detect = (): null => null;
        at(1_500_000);
        Supervisor.resetProgress();
        const ctx = new ScriptContext();
        Scheduler.active = ctx;

        expect(Supervisor.intercept(ctx, new Stall())).toBeNull();

        at(1_500_000 + WEDGE_MS + 1);
        expect(Supervisor.intercept(ctx, new Stall())?.label).toBe('watchdog recovery');
    });

    test('Execution.noteProgress with no script running is a no-op', () => {
        Scheduler.active = null;
        expect(() => Execution.noteProgress()).not.toThrow();
    });
});
