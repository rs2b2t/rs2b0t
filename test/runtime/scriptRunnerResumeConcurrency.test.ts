import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { LoopingBot } from '#/bot/api/bot/Bot.js';
import { bus, type EventMap } from '#/bot/api/events/EventBus.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';

/** Counts how many loop bodies are inside the parked await at once. */
class ParkedLoopBot extends LoopingBot {
    inFlight = 0;
    maxInFlight = 0;
    entries = 0;
    released = false;

    override async loop(): Promise<void> {
        this.entries++;
        this.inFlight++;
        this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
        await Execution.delayUntil(() => this.released, 60_000);
        this.inFlight--;
    }
}

const original = {
    attached: reader.attached,
    ingame: reader.ingame,
    sceneState: reader.sceneState,
    worldTile: reader.worldTile,
    statsReady: reader.statsReady
};

function stubIngame(): void {
    reader.attached = () => true;
    reader.ingame = () => true;
    reader.sceneState = () => 2;
    reader.worldTile = () => ({ x: 3200, z: 3200, level: 0 });
    reader.statsReady = () => true;
}

async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

async function frame(): Promise<void> {
    BotHost.onFrame();
    await settle();
}

afterEach(async () => {
    ScriptRunner.stop('test teardown');
    wedged?.pending.resolve();
    wedged = null;
    for (let i = 0; i < 10 && ScriptRunner.state === 'stopping'; i++) {
        await settle();
    }
    reader.attached = original.attached;
    reader.ingame = original.ingame;
    reader.sceneState = original.sceneState;
    reader.worldTile = original.worldTile;
    reader.statsReady = original.statsReady;
});

// Why: AutoRelogin pauses on a disconnect and resumes on reconnect, so this is the
// path a run takes without anyone touching the Pause button.
test('a resume does not start a second loop on top of the one still parked', async () => {
    stubIngame();
    const bot = new ParkedLoopBot();
    ScriptRunner.start({
        name: 'Parked loop probe',
        description: 'resume concurrency regression fixture',
        create: () => bot
    });
    await settle();
    await frame();

    expect(bot.entries).toBe(1);
    expect(bot.inFlight).toBe(1);

    ScriptRunner.pause();
    ScriptRunner.resume();
    await frame();
    await frame();

    expect(bot.maxInFlight).toBe(1);
    expect(bot.entries).toBe(1);
});

test('the stall guard excludes the initial wait for a tile but still catches a hung onStart', async () => {
    stubIngame();
    reader.worldTile = () => null;
    const clock = performance.now;
    let now = 1_000_000;
    performance.now = () => now;
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const pending = Promise.withResolvers<void>();
    let starts = 0;
    class Probe extends LoopingBot {
        override onStart() { starts++; return pending.promise; }
        override loop() {}
    }
    function advancePastStallLimit() {
        for (let i = 0; i < 901; i++) {
            now += 1000;
            BotHost.onFrame();
            StallGuard['onFrame']();
        }
    }

    try {
        BotHost.onFrame();
        ScriptRunner.start({ name: 'Startup probe', description: '', create: () => new Probe() });
        advancePastStallLimit();
        expect(ScriptRunner.ctx?.loopCount).toBe(0);
        expect(starts).toBe(0);
        expect(restart.mock.calls).toEqual([]);

        stubIngame();
        await frame();
        expect(starts).toBe(1);
        advancePastStallLimit();
        expect(restart).toHaveBeenCalledWith(expect.stringContaining('no loop progress'));
    } finally {
        pending.resolve();
        await settle();
        restart.mockRestore();
        performance.now = clock;
    }
});

test('a scene load followed by a random event resumes the loop once for the combined duration', async () => {
    stubIngame();
    const bot = new ParkedLoopBot();
    const resumed: EventMap['script.loopResumed'][] = [];
    const off = bus.on('script.loopResumed', event => resumed.push(event));
    const detect = RandomEvents.detect;
    const clock = performance.now;
    let now = 1000000;
    performance.now = () => now;
    try {
        ScriptRunner.start({ name: 'Altar scene load', description: '', create: () => bot });
        await settle();
        const ctx = ScriptRunner.ctx!;
        reader.sceneState = () => 1;
        Scheduler.launchLoop!(ctx);
        now += 58000;
        reader.sceneState = () => 2;
        RandomEvents.detect = () => ({ kind: 'dialog', name: 'mysterious old man' });
        expect(Supervisor.intercept(ctx, bot)).not.toBeNull();
        expect(resumed).toEqual([]);
        now += 186000;
        RandomEvents.detect = () => null;
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        expect(resumed).toEqual([{ event: 'dialog: mysterious old man', heldMs: 244000 }]);
    } finally {
        off();
        RandomEvents.detect = detect;
        performance.now = clock;
        Supervisor.resetProgress();
    }
});

/** Parks on a promise the scheduler does not own, so no waiter is registered (#580). */
class WedgedLoopBot extends LoopingBot {
    entries = 0;
    stops = 0;
    readonly pending = Promise.withResolvers<void>();

    override loop(): Promise<void> {
        this.entries++;
        return this.pending.promise;
    }

    override onStop(): void {
        this.stops++;
    }
}

let wedged: WedgedLoopBot | null = null;

// Why: #580, nothing wakes a loop the scheduler has no waiter for, so a resume has to
// abandon it or the pump never launches another iteration again.
test('a resume still frees a loop wedged on a promise the scheduler does not own', async () => {
    stubIngame();
    const bot = new WedgedLoopBot();
    wedged = bot;
    ScriptRunner.start({
        name: 'Wedged loop probe',
        description: 'resume deadlock regression fixture',
        create: () => bot
    });
    await settle();
    await frame();

    expect(bot.entries).toBe(1);

    ScriptRunner.pause();
    ScriptRunner.resume();
    await frame();

    expect(bot.entries).toBe(2);
});

test('a late rejection from an abandoned loop leaves the next run resumable', async () => {
    const previous = new WedgedLoopBot();
    wedged = previous;
    ScriptRunner.start({ name: 'Previous run', description: '', create: () => previous });
    await settle();
    await frame();
    expect(previous.entries).toBe(1);

    ScriptRunner.pause();
    ScriptRunner.resume();
    ScriptRunner.stop('replace run');
    expect(ScriptRunner.state).toBe('stopped');

    const current = new WedgedLoopBot();
    wedged = current;
    ScriptRunner.start({ name: 'Current run', description: '', create: () => current });
    await settle();
    await frame();
    expect(current.entries).toBe(1);

    previous.pending.reject(new Error('previous loop failed'));
    await settle();
    ScriptRunner.pause();
    ScriptRunner.resume();
    await frame();

    expect(current.entries).toBe(2);
    expect(current.stops).toBe(0);
});

test('a reloaded paused script waits for Resume before its first action', async () => {
    stubIngame();
    const calls: string[] = [];
    class Probe extends LoopingBot {
        override onStart() { calls.push('start'); }
        override onResume() { calls.push('resume'); }
        override async loop() { calls.push('loop'); }
    }
    ScriptRunner.start({ name: 'Pause probe', description: '', create: () => new Probe() }, true);
    await frame();
    expect(ScriptRunner.state).toBe('paused');
    expect(calls).toEqual([]);
    ScriptRunner.resume();
    await frame();
    expect(calls).toEqual(['start']);
});

test('startup crashes reach the failure inbox and a normal stop produces no incident', async () => {
    const { listQuestReports } = await import('#/bot/runtime/QuestReports.js');
    const name = 'Startup failure probe';
    const reports = () => listQuestReports().filter(r => r.kind === 'script' && r.script === name);
    const bot = new ParkedLoopBot();
    const meta = { name, description: '', create: () => bot };
    stubIngame();
    try {
        ScriptRunner.start(meta);
        await settle();
        ScriptRunner.stop('manual stop');
        await Bun.sleep(0);
        expect(reports()).toHaveLength(0);
        Object.assign(bot, { onStart() { throw new Error('could not open bank'); } });
        ScriptRunner.start(meta);
        await Bun.sleep(0);
        expect(reports()).toHaveLength(1);
        expect(reports()[0]).toMatchObject({ status: 'blocked', step: 'script startup', reason: 'could not open bank',
            evidence: { tile: { x: 3200, z: 3200, level: 0 } } });
    } finally {
        for (const row of reports()) localStorage.removeItem('rs2b0t:quest-report:' + row.occurrence);
    }
});
