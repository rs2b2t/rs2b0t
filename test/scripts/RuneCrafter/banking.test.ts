import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { Input } from '#/bot/input/Input.js';
import RuneCrafter, { BankTrip } from '#/bot/scripts/RuneCrafter/RuneCrafter.js';

afterEach(() => mock.restore());

function fixture() {
    const bot = new RuneCrafter();
    const trip = new BankTrip(bot);
    const finishes: string[] = [];
    bot.bindFinish(reason => finishes.push(reason));
    bot.bindLog(() => {});
    spyOn(bot, 'walkTo').mockResolvedValue(undefined);

    const ops = ['Deposit-1', null, null, 'Deposit-All'];
    const pack: InvItemSnapshot[] = [
        { id: 1438, name: 'Air talisman', count: 1, slot: 0, comId: 5064, ops },
        { id: 556, name: 'Air rune', count: 54, slot: 1, comId: 5064, ops }
    ];
    const state = { open: false, ready: false, advance: () => {} };
    spyOn(Bank, 'openBooth').mockImplementation(async () => { state.open = true; return true; });
    spyOn(reader, 'bankComId').mockImplementation(() => state.open ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: 5292, side: state.open ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.open && state.ready ? pack : []);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.open && state.ready);
    spyOn(reader, 'bankItems').mockReturnValue([{ id: 1436, name: 'Rune essence', count: 100, slot: 0, comId: 5382, ops: ['Withdraw-All'] }]);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        if (!condition()) state.advance();
        return condition();
    });
    const click = spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        if (id === 556 && com === 5064 && op === 4) pack.splice(slot, 1);
        if (id === 1436 && com === 5382) {
            for (let i = 1; i <= 27; i++) pack.push({ id, name: 'Rune essence', count: 1, slot: i, comId: 5064, ops });
        }
        return true;
    });
    return { bot, trip, finishes, state, click, pack };
}

test('a bank close while waiting for the side backpack leaves the air runes for the next trip', async () => {
    const { bot, trip, finishes, state, click, pack } = fixture();
    state.advance = () => { state.open = false; };
    await trip.execute();
    expect(finishes).toEqual([]);
    expect(click).not.toHaveBeenCalled();
    expect(bot.tripsTotal()).toBe(0);

    state.advance = () => { state.ready = true; };
    await trip.execute();
    expect(finishes).toEqual([]);
    expect(click.mock.calls.map(call => call[0])).toEqual([556, 1436]);
    expect(pack.map(item => item.id)).toEqual([1438, ...Array(27).fill(1436)]);
    expect(bot.tripsTotal()).toBe(1);
});

test('an unavailable side backpack cannot count as a clean pack', async () => {
    const { bot, trip, finishes, click } = fixture();
    await trip.execute();
    expect(finishes).toEqual([]);
    expect(click).not.toHaveBeenCalled();
    expect(bot.tripsTotal()).toBe(0);
});

test('a bank close during deposit retries up to the bank failure limit', async () => {
    const { bot, trip, finishes, state, click } = fixture();
    state.ready = true;
    click.mockReturnValue(true);
    state.advance = () => { state.open = false; };
    await trip.execute();
    expect(finishes).toEqual([]);
    expect(bot.tripsTotal()).toBe(0);
    for (let i = 1; i < 6; i++) await trip.execute();
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toContain('backpack');
});

test('a ready bank that refuses the air runes still stops before withdrawing essence', async () => {
    const { trip, finishes, state, click } = fixture();
    state.ready = true;
    click.mockReturnValue(false);
    await trip.execute();
    expect(finishes[0]).toContain('would not deposit (Air rune)');
    expect(click).toHaveBeenCalled();
    expect(click.mock.calls.every(call => call[0] === 556)).toBe(true);
});

test('a recipient resuming inside the altar stops before dropping noted essence', async () => {
    const { bot, finishes, pack } = fixture();
    bot.settings = new SettingsBag({ mode: 'Mule Recipient' });
    pack.push({ id: 1437, name: 'Rune essence', noted: true, count: 1000, slot: 2, comId: 3214, ops: [null, null, null, null, 'Drop'] });
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 2845, z: 4834, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(50);
    spyOn(Input, 'heldOp').mockImplementation((_id, slot) => { pack.splice(slot, 1); return true; });
    try {
        await bot.onStart();
        await bot.loop();
        expect(pack.find(item => item.id === 1437)?.count).toBe(1000);
        expect(finishes).toHaveLength(1);
    } finally {
        bot.disposeSubscriptions();
    }
});
