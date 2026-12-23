import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_ITEM, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { takeSummons } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import { AbstractBot } from '#/bot/api/bot/Bot.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import { item } from './startup-bank.fixture.js';

afterEach(() => mock.restore());

function silentDelivery(delivered: () => boolean) {
    const scroll = item(RG_ITEM.SUMMONS.id, RG_ITEM.SUMMONS.name, 0);
    spyOn(reader, 'inventory').mockImplementation(() => delivered() ? [scroll] : []);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
}

test('Regicide accepts a late summons after six minutes idle at Ardougne bank without a watchdog restart', async () => {
    let now = 1_000_000;
    const due = now + 720_000;
    silentDelivery(() => now >= due);
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockReturnValue(RG_TILE.ARDOUGNE_BANK);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
        now = Math.min(due, now + timeout);
        return ready();
    });
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const bot = new class extends AbstractBot { loop(): void {} }();
    const previous = Scheduler.active;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    Supervisor.resetProgress();
    try {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        now += 360_000;
        let received = false;
        for (let attempt = 0; attempt < 2 && !received; attempt++) {
            received = await takeSummons(() => {});
            await Supervisor.intercept(ctx, bot)?.run();
        }
        expect(restart.mock.calls).toEqual([]);
        expect(received).toBe(true);
        expect(now).toBe(due);
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each([
    { event: 'delivery', tick: 1200 },
    { event: 'interrupt', tick: 601 }
])('Regicide keeps waiting for the messenger until $event at tick $tick', async ({ event, tick }) => {
    let elapsed = 0;
    spyOn(performance, 'now').mockImplementation(() => elapsed * 600);
    silentDelivery(() => elapsed === tick && event === 'delivery');
    spyOn(EventSignal, 'pending').mockImplementation(() => elapsed === tick && event === 'interrupt');

    const previous = Scheduler.active;
    const lastPumpAt = Scheduler['lastPumpAt'];
    const ctx = new ScriptContext();
    ctx.loopInFlight = true;
    Scheduler.active = ctx;
    try {
        const result = takeSummons(() => {});
        while (elapsed < tick && ctx.waiters.length) {
            elapsed++;
            Scheduler['pump']();
        }
        expect(elapsed).toBe(tick);
        expect(ctx.waiters).toHaveLength(0);
        expect(await result).toBe(event === 'delivery');
        expect(ctx.lastReportedProgressAt).toBe(event === 'delivery' ? tick * 600 : 0);
    } finally {
        Scheduler.active = previous;
        Scheduler['lastPumpAt'] = lastPumpAt;
    }
});
