import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Input } from '#/bot/input/Input.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import Alcher from '#/bot/scripts/Alcher/Alcher.js';
import Superheater from '#/bot/scripts/Superheater/Superheater.js';

afterEach(() => mock.restore());

test.each([false, true])('a delegated superheater withdraws the last complete steel recipe, fire runes %p', async useFireRunes => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Steel', useFireRunes });
    const finish = mock(() => {});
    bot.bindFinish(finish);
    spyOn(bot, 'resolveBank').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Skills, 'level').mockReturnValue(55);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Equipment, 'contains').mockImplementation(name => !useFireRunes && name === 'Staff of fire');
    const pack: Record<string, number> = { 'Nature rune': 1 };
    const stock: Record<string, number> = { 'Iron ore': 4, Coal: 3, 'Fire rune': 4 };
    spyOn(Inventory, 'count').mockImplementation(name => pack[name] ?? 0);
    spyOn(Inventory, 'used').mockReturnValue(1);
    spyOn(Bank, 'isOpen').mockReturnValue(true);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'count').mockImplementation(name => stock[name] ?? 0);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'withdraw').mockReturnValue(false);
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, desired) => {
        const take = Math.min(desired, stock[name] ?? 0);
        if (!take) return false;
        pack[name] = (pack[name] ?? 0) + take;
        stock[name] -= take;
        return true;
    });
    const close = spyOn(Bank, 'close').mockResolvedValue(true);
    await bot.onStart();
    await bot.loop();
    expect(pack).toEqual({ 'Nature rune': 1, 'Iron ore': 1, Coal: 2, ...(useFireRunes ? { 'Fire rune': 4 } : {}) });
    expect(close).toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
});

test.each([Alcher, Superheater])('%p reports a missing skill to its parent', async Child => {
    const child = new Child();
    const finish = mock(() => {});
    child.bindFinish(finish);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Skills, 'level').mockReturnValue(1);
    await child.onStart();
    expect(finish).toHaveBeenCalled();
});

test('a delegated alcher funds its final carried note with five fires when the bank has no notes left', async () => {
    const bot = new Alcher();
    bot.settings = new SettingsBag({ items: ['yew_longbow'], useFireRunes: true });
    const finish = mock(() => {});
    bot.bindFinish(finish);
    spyOn(bot, 'resolveBank').mockResolvedValue(true);
    spyOn(bot, 'openBank').mockResolvedValue(true);
    spyOn(bot, 'notedId').mockReturnValue(856);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Skills, 'level').mockReturnValue(55);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Equipment, 'contains').mockReturnValue(false);
    const pack: Record<string, number> = { 'Nature rune': 1 };
    spyOn(Inventory, 'count').mockImplementation(name => pack[name] ?? 0);
    spyOn(Inventory, 'countById').mockImplementation(id => id === 856 ? 1 : 0);
    spyOn(Inventory, 'used').mockReturnValue(2);
    spyOn(Bank, 'isOpen').mockReturnValue(true);
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'countById').mockReturnValue(0);
    spyOn(Bank, 'count').mockImplementation(name => name === 'Fire rune' ? 5 : 0);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined);
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => { pack[name] = count; return true; });
    const close = spyOn(Bank, 'close').mockResolvedValue(true);
    await bot.onStart();
    await bot.loop();
    expect(pack['Fire rune']).toBe(5);
    expect(bot.canAlchOne()).toBe(true);
    expect(close).toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
});

test('a rejected superheat cast yields to the leveler on the next loop', async () => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    spyOn(bot, 'resolveBank').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Skills, 'level').mockReturnValue(55);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Inventory, 'count').mockReturnValue(3);
    spyOn(Inventory, 'first').mockReturnValue({ name: 'Iron ore' } as NonNullable<ReturnType<typeof Inventory.first>>);
    spyOn(Bank, 'isOpen').mockReturnValue(false);
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    const cast = spyOn(Game, 'castOnItem').mockResolvedValueOnce(false).mockRejectedValue(new Error('repeated cast'));
    await bot.onStart();
    await bot.loop();
    expect(cast).toHaveBeenCalledTimes(1);
});

async function startStaffTask(bot: Alcher | Superheater) {
    const finish = mock(() => {});
    bot.bindFinish(finish);
    const log = spyOn(bot, 'log').mockImplementation(() => {});
    const open = spyOn(bot, 'openBank').mockResolvedValue(true);
    spyOn(bot, 'resolveBank').mockResolvedValue(true);
    const delay = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Skills, 'level').mockReturnValue(55);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    const pending = spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Equipment, 'contains').mockReturnValue(false);
    spyOn(reader, 'inventory').mockReturnValue([]);
    await bot.onStart();
    return { finish, log, open, delay, pending };
}

test.each([Alcher, Superheater])('%p retries a stalled staff withdrawal until the bank confirms all fire staves are gone', async Child => {
    const bot = new Child();
    const { finish, log, open } = await startStaffTask(bot);
    spyOn(Bank, 'count').mockImplementationOnce(() => 1).mockReturnValue(0);
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(false);
    const ready = spyOn(Bank, 'waitReady').mockResolvedValueOnce(false).mockResolvedValue(true);
    await bot.loop();
    expect(withdraw).toHaveBeenCalledWith('Staff of fire', 1);
    expect(ready).toHaveBeenCalledWith(3500);
    expect(log).toHaveBeenCalledWith('withdraw of Staff of fire stalled but the bank list is still settling — retrying');
    expect(finish).not.toHaveBeenCalled();
    await bot.loop();
    expect(finish).toHaveBeenCalledWith('no fire staff in the bank');
    expect(open).toHaveBeenCalledTimes(2);
    expect(withdraw).toHaveBeenCalledTimes(1);
});

test.each([Alcher, Superheater])('%p handles an event arriving while waiting for Wield', async Child => {
    const bot = new Child();
    const { delay, open, pending } = await startStaffTask(bot);
    spyOn(Bank, 'count').mockImplementation(name => Number(name === 'Fire battlestaff'));
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    const close = spyOn(Bank, 'close').mockResolvedValue(true);
    delay.mockImplementation(async (_predicate, timeout) => {
        expect(timeout).toBe(3000);
        pending.mockReturnValue(true);
        return false;
    });
    const equip = spyOn(Equipment, 'equip').mockResolvedValue(true);
    await bot.loop();
    expect(withdraw).toHaveBeenCalledWith('Fire battlestaff', 1);
    expect(close).toHaveBeenCalledTimes(1);
    if (Child === Superheater) {
        expect(equip).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(1);
    } else {
        expect(equip).toHaveBeenCalledWith('Fire battlestaff');
        expect(open).toHaveBeenCalledTimes(2);
    }
});

test.each([true, false])('unconfirmed Iron casts refresh the bank once and bound retries (recovered %p)', async recovered => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    const { open, finish } = await startStaffTask(bot);
    let ore = 27;
    let bank = false;
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Iron ore' ? ore : 50);
    spyOn(Inventory, 'first').mockReturnValue({ name: 'Iron ore' } as NonNullable<ReturnType<typeof Inventory.first>>);
    spyOn(Bank, 'isOpen').mockImplementation(() => bank);
    open.mockImplementation(async () => { bank = true; return true; });
    let refreshed = false;
    spyOn(Bank, 'close').mockImplementation(async () => { bank = false; refreshed = true; return true; });
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    spyOn(Game, 'castOnItem').mockImplementation(async () => {
        if (refreshed && recovered) ore--;
        return true;
    });
    for (let i = 0; i < 10 && !finish.mock.calls.length; i++) await bot.loop();
    expect(refreshed).toBe(true);
    if (recovered) {
        expect(ore).toBeLessThan(27);
        expect(finish).not.toHaveBeenCalled();
    } else {
        expect(finish).toHaveBeenCalledWith(expect.stringContaining('Iron ore'));
    }
});

test.each([8000, Infinity])('Iron retries wait for the bank refresh close acknowledgement at %p ms', async ackAt => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    const { open, finish, delay } = await startStaffTask(bot);
    const session = Symbol();
    const item = { count: 1, comId: 3214, ops: [] };
    const bar = { ...item, id: 2351, name: 'Iron bar' };
    const ore = { ...item, id: 440, name: 'Iron ore' };
    const pack = [
        { ...item, slot: 0, id: 561, name: 'Nature rune', count: 45 },
        ...Array.from({ length: 27 }, (_, i) => ({ ...(i < 5 ? bar : ore), slot: i + 1 }))
    ];
    let bank = false, now = 0, closedAt = Infinity;
    const acknowledged = () => now - closedAt >= ackAt;
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(Equipment, 'contains').mockImplementation(name => name === 'Staff of fire');
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'bankSideItems').mockReturnValue(pack);
    spyOn(reader, 'bankComId').mockImplementation(() => bank ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: bank ? 5292 : -1, side: bank ? 5063 : -1, chat: -1 }));
    const observation = spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged()) }));
    open.mockImplementation(async () => { bank = true; return true; });
    const close = spyOn(actions, 'closeModal').mockImplementation(() => { bank = false; closedAt = now; return true; });
    spyOn(Execution, 'delayTicks').mockImplementation(async () => { now += 200; });
    delay.mockImplementation(async (check, timeout = 6000) => {
        if (!check()) now += timeout;
        return check();
    });
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    const cast = spyOn(Game, 'castOnItem').mockImplementation(async (_spell, { slot }) => {
        if (acknowledged()) {
            pack[0].count--;
            pack[slot] = { ...bar, slot };
        }
        return true;
    });
    try {
        for (let i = 0; i < 10 && !finish.mock.calls.length && pack[0].count === 45; i++) {
            await bot.loop();
            now += bot.loopDelay;
        }
        expect(close).toHaveBeenCalledTimes(1);
        if (ackAt === Infinity) {
            expect(finish).toHaveBeenCalledWith('Bank close unconfirmed before Superheat');
            expect(cast).toHaveBeenCalledTimes(3);
        } else {
            expect(finish.mock.calls).toEqual([]);
            expect(cast).toHaveBeenCalledTimes(4);
            expect(Inventory.count('Iron ore')).toBe(21);
            expect(Inventory.count('Nature rune')).toBe(44);
        }
    } finally {
        observation.mockReturnValue({ session, generation: 1 });
        if (Bank.closePending()) await Bank.close();
    }
});

test('six Iron bars arriving between casts keep the batch running without a bank refresh', async () => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    const { open, finish, log } = await startStaffTask(bot);
    let ore = 27;
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Bank, 'isOpen').mockReturnValue(false);
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Iron ore' ? ore : name === 'Nature rune' ? ore + 23 : 0);
    spyOn(Inventory, 'first').mockReturnValue({ name: 'Iron ore' } as NonNullable<ReturnType<typeof Inventory.first>>);
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    const cast = spyOn(Game, 'castOnItem').mockResolvedValue(true);

    for (; ore > 21; ore--) await bot.loop();
    await bot.loop();
    expect(finish).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(cast).toHaveBeenCalledTimes(7);
    expect(log).toHaveBeenCalledWith('Superheat on Iron ore unconfirmed (1/6), ore=21, nature runes=44');
});

test('an Iron bar confirmed during the bank refresh breaks the run of missed casts', async () => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    const { open, finish, log } = await startStaffTask(bot);
    const slot = { count: 1, comId: 3214, ops: [] };
    const bar = { ...slot, id: 2351, name: 'Iron bar' };
    const ore = { ...slot, id: 440, name: 'Iron ore' };
    const pack = [
        { ...slot, id: 561, name: 'Nature rune', count: 34, slot: 0 },
        ...Array.from({ length: 27 }, (_, i) => ({ ...(i < 16 ? bar : ore), slot: i + 1 }))
    ];
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'bankSideItems').mockReturnValue(pack);
    spyOn(Equipment, 'contains').mockImplementation(name => name === 'Staff of fire');
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    const cast = spyOn(Game, 'castOnItem').mockResolvedValue(true);
    let bank = false;
    spyOn(reader, 'bankComId').mockImplementation(() => bank ? 5382 : -1);
    open.mockImplementation(async () => { bank = true; return true; });
    spyOn(Bank, 'close').mockImplementation(async () => { bank = false; return true; });

    for (let i = 0; i < 3; i++) await bot.loop();
    expect(bank).toBe(true);
    pack[0].count--;
    pack[17] = { ...bar, slot: 17 };
    await bot.loop();
    for (let i = 0; i < 3; i++) await bot.loop();
    expect(cast).toHaveBeenCalledTimes(6);
    expect(finish.mock.calls).toEqual([]);
    expect(log).toHaveBeenCalledWith('Superheat on Iron ore unconfirmed (3/6), ore=11, nature runes=34');
    expect(log).toHaveBeenCalledWith('Superheat on Iron ore unconfirmed (1/6), ore=10, nature runes=33');

    await bot.loop();
    for (let i = 0; i < 2; i++) await bot.loop();
    expect(finish).not.toHaveBeenCalled();
    await bot.loop();
    expect(cast).toHaveBeenCalledTimes(9);
    expect(finish).toHaveBeenCalledWith('Superheat did not consume Iron ore after six attempts');
});

test.each([true, false])('an instant restock only counts the ore in a released pack (closed %p)', async closed => {
    const bot = new Superheater();
    bot.settings = new SettingsBag({ bar: 'Iron' });
    const { log } = await startStaffTask(bot);
    const bar = { id: 2351, name: 'Iron bar', count: 1, slot: 0, comId: 5064, ops: ['Deposit-All'] };
    let bank = true, ore = 0;
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Bank, 'isOpen').mockImplementation(() => bank);
    spyOn(Bank, 'close').mockResolvedValue(false);
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Nature rune' ? 50 : name === 'Iron ore' ? ore : 0);
    spyOn(reader, 'bankSideItems').mockReturnValue([bar]);
    spyOn(Bank, 'items').mockReturnValue([{ ...bar, id: 440, name: 'Iron ore', count: 4, comId: 5382, ops: ['Withdraw-All'] }]);
    spyOn(Input, 'invButton').mockReturnValue(true);
    spyOn(actions, 'closeModal').mockImplementation(() => { bank = !closed; ore = 4; return true; });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    await bot.loop();
    expect(bot['trips']).toBe(closed ? 1 : 0);
    expect(log.mock.calls.filter(([message]) => message.startsWith('instant bank:'))).toHaveLength(closed ? 1 : 0);
    if (closed) {
        expect(log.mock.calls.at(-1)?.[0]).toContain('4 Iron ore');
    }
});
