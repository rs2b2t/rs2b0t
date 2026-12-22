import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import BankFletcher from '#/bot/scripts/BankFletcher/BankFletcher.js';
import { BOW_STRING_ID } from '#/bot/scripts/BankFletcher/BankFletcherLogic.js';

const unstrung = 50;
const shortbow = 841;

afterEach(() => mock.restore());

function mockBank() {
    let open = false;
    const trips = spyOn(Banking, 'open').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'isOpen').mockImplementation(() => open);
    const close = spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'ready').mockImplementation(() => open);
    const deposit = spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    return { trips, close, deposit };
}

async function start(mode: string, strings: number) {
    const { trips } = mockBank();
    const pack: number[] = Array(strings).fill(BOW_STRING_ID);
    let bankedBows = 14;
    spyOn(Bank, 'items').mockImplementation(() => bankedBows ? [
        { id: unstrung, name: 'Shortbow', count: bankedBows, slot: 0, comId: 1, ops: ['Withdraw-All'] }
    ] : []);
    spyOn(Bank, 'withdrawById').mockImplementation((id, op) => {
        if (!Bank.isOpen() || id !== unstrung || op !== 'Withdraw-All') return false;
        const count = Math.min(bankedBows, 28 - pack.length);
        pack.push(...Array(count).fill(id));
        bankedBows -= count;
        return count > 0;
    });
    spyOn(Inventory, 'items').mockImplementation(() => pack.map((id, slot) => new InvItem({
        id, slot, name: id === BOW_STRING_ID ? 'Bow string' : 'Shortbow', count: 1, comId: 2, ops: []
    })));
    spyOn(Inventory, 'used').mockImplementation(() => pack.length);
    spyOn(Inventory, 'isFull').mockImplementation(() => pack.length === 28);
    spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, target) {
        if (Bank.isOpen() || pack[this.slot] !== BOW_STRING_ID || !(target instanceof InvItem) || pack[target.slot] !== unstrung) return false;
        pack[target.slot] = shortbow;
        pack.splice(this.slot, 1);
        return true;
    });
    const { bot, finish } = await startFletcher(mode, 'Short bow', 'Logs', 5);
    return { bot, finish, trips };
}

async function startFletcher(mode: string, product: string, material: string, level: number) {
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    const makeMenu = spyOn(ChatDialog, 'isMakeMenu').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(Skills, 'level').mockReturnValue(level);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    const bot = new BankFletcher();
    bot.settings = new SettingsBag({ mode, product, material });
    bot.bindLog(() => {});
    const finish = mock((_reason: string) => {});
    bot.bindFinish(finish);
    await bot.onStart();
    return { bot, finish, makeMenu };
}

test('retries a failed bank close and opens the make menu with the same maple logs', async () => {
    const { trips, close, deposit } = mockBank();
    close.mockResolvedValueOnce(false);
    const logs = { id: 1517, name: 'Maple logs', count: 100, slot: 0, comId: 1, ops: ['Withdraw-All'] };
    const pack = [new InvItem({ id: 946, name: 'Knife', slot: 0, count: 1, comId: 2, ops: [] })];
    spyOn(Inventory, 'items').mockImplementation(() => pack);
    spyOn(Bank, 'items').mockReturnValue([logs]);
    const withdraw = spyOn(Bank, 'withdrawLoad').mockImplementation(async name => {
        if (!Bank.isOpen() || name !== logs.name) return false;
        while (pack.length < 28) pack.push(new InvItem({ ...logs, slot: pack.length, count: 1, comId: 2, ops: [] }));
        return true;
    });
    const { bot, makeMenu } = await startFletcher('cut', 'Long bow', 'Maple logs', 60);
    const use = spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, target) {
        if (Bank.isOpen() || this.id !== 946 || !(target instanceof InvItem) || target.id !== 1517) return false;
        makeMenu.mockReturnValue(true);
        return true;
    });

    await bot.loop();
    expect(bot.logCount()).toBe(27);
    expect(Bank.isOpen()).toBe(true);
    await bot.loop();
    await bot.loop();
    expect(Bank.isOpen()).toBe(false);
    expect(ChatDialog.isMakeMenu()).toBe(true);
    expect(use).toHaveBeenCalledTimes(1);
    expect(trips).toHaveBeenCalledTimes(1);
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(withdraw).toHaveBeenCalledTimes(1);
});

for (const mode of ['string', 'cut+string']) {
    describe(mode, () => {
        test.each([1, 3, 13, 14])('finishes bows with %i carried strings in one trip', async strings => {
            const { bot, finish, trips } = await start(mode, strings);
            await bot.loop();
            expect(finish).not.toHaveBeenCalled();
            expect(bot.packCountById(unstrung)).toBeGreaterThanOrEqual(strings);
            await bot.loop();
            expect(trips).toHaveBeenCalledTimes(1);
            expect(bot.packCountById(shortbow)).toBe(strings);
            expect(bot.packCountById(BOW_STRING_ID)).toBe(0);
        });

        test('stops on the third confirmed empty string read with no carried strings', async () => {
            const { bot, finish } = await start(mode, 0);
            await bot.loop();
            await bot.loop();
            expect(finish).not.toHaveBeenCalled();
            await bot.loop();
            expect(finish.mock.calls).toEqual([["BankFletcher: bank is out of 'Bow string'"]]);
            expect(bot.packCountById(unstrung)).toBe(0);
        });
    });
}
