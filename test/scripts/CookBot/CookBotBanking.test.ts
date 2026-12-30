import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import CookBot from '#/bot/scripts/CookBot/CookBot.js';

const salmon = { id: 331, name: 'Raw salmon', count: 3, slot: 0, comId: 5382, ops: ['Withdraw-All'] };

afterEach(() => {
    mock.restore();
    Supervisor.resetProgress();
});

async function atCatherby(surface = 'Range') {
    spyOn(reader, 'ingame').mockReturnValue(true);
    spyOn(reader, 'sceneState').mockReturnValue(2);
    spyOn(reader, 'worldTile').mockReturnValue({ x: 2809, z: 3441, level: 0 });
    spyOn(reader, 'bankComId').mockReturnValue(5382);
    const snapshot = spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    const stock = spyOn(reader, 'bankItems').mockReturnValue([]);
    const packReady = spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    const pack = spyOn(reader, 'bankSideItems').mockReturnValue([]);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    const delay = spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    const bot = new CookBot();
    bot.settings = new SettingsBag({ surface });
    const finish = mock((_reason: string) => {});
    bot.bindFinish(finish);
    bot.bindLog(() => {});
    await bot.onStart();
    return { bot, finish, snapshot, stock, delay, packReady, pack };
}

test('exhausting the raw fish at Catherby finishes before watchdog recovery', async () => {
    const { bot, finish, delay, stock } = await atCatherby();
    stock.mockReturnValue([{ ...salmon, name: 'Salmon', id: 329 }]);
    let now = 1_000_000;
    spyOn(performance, 'now').mockImplementation(() => now);
    delay.mockImplementation(async ticks => { now += ticks * 600; });
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    Supervisor.resetProgress();
    const ctx = new ScriptContext();
    while (!finish.mock.calls.length && now - ctx.startedAt < 11 * 60_000) {
        const takeover = Supervisor.intercept(ctx, bot);
        if (takeover) {
            await takeover.run();
            break;
        }
        await bot.loop();
        now += 600;
    }
    expect(restart.mock.calls).toEqual([]);
    expect(finish).toHaveBeenCalledWith(expect.stringContaining('Raw salmon'));
});

test('a zero-count row confirms depletion only once the backpack has loaded', async () => {
    const { bot, finish, stock, packReady } = await atCatherby();
    stock.mockReturnValue([{ ...salmon, count: 0 }]);
    packReady.mockReturnValue(false);
    await bot.loop();
    expect(finish).not.toHaveBeenCalled();
    packReady.mockReturnValue(true);
    await bot.loop();
    expect(finish).toHaveBeenCalledWith(expect.stringContaining('Raw salmon'));
});

test('an incomplete bank snapshot and a failed withdrawal both allow another attempt', async () => {
    const { bot, finish, snapshot, stock } = await atCatherby();
    snapshot.mockReturnValue(false);
    const withdraw = spyOn(Bank, 'withdrawLoad').mockResolvedValue(false);
    await bot.loop();
    expect(finish).not.toHaveBeenCalled();
    snapshot.mockReturnValue(true);
    stock.mockReturnValue([salmon]);
    await bot.loop();
    await bot.loop();
    expect(withdraw).toHaveBeenCalledTimes(2);
    expect(finish).not.toHaveBeenCalled();
});

test('a fire going out mid-load can deposit raw fish before the bank list catches up', async () => {
    spyOn(Skills, 'level').mockReturnValue(10);
    const { bot, finish, stock, pack } = await atCatherby('Fire');
    const tinderbox = { ...salmon, name: 'Tinderbox', id: 590, count: 1, slot: 1 };
    const logs = { ...salmon, name: 'Logs', id: 1511, count: 1, slot: 2 };
    let items = [tinderbox, { ...salmon, count: 1 }];
    pack.mockImplementation(() => items);
    stock.mockReturnValue([logs]);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
        items = items.filter(item => !match(item.name, item.id));
    });
    spyOn(Bank, 'withdrawX').mockImplementation(async () => {
        items.push(logs);
        stock.mockReturnValue([]);
        return true;
    });
    const withdraw = spyOn(Bank, 'withdrawLoad').mockResolvedValue(false);
    await bot.loop();
    expect(finish).not.toHaveBeenCalled();
    stock.mockReturnValue([{ ...salmon, count: 1 }]);
    await bot.loop();
    expect(withdraw).toHaveBeenCalledWith(331);
});
