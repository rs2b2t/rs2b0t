import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { Input } from '#/bot/input/Input.js';
import GemCutter from '#/bot/scripts/GemCutter/GemCutter.js';
import { CHISEL_ID } from '#/bot/scripts/GemCutter/GemCutterLogic.js';

let bot: GemCutter;
afterEach(() => {
    bot.disposeSubscriptions();
    mock.restore();
});

async function run(sapphires: number, loops = 1) {
    let open = false;
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(20);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Inventory, 'countById').mockImplementation(id => id === CHISEL_ID ? 1 : 0);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Inventory, 'free').mockReturnValue(27);
    spyOn(Bank, 'isOpen').mockImplementation(() => open);
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'snapshotReady').mockReturnValue(true);
    spyOn(Bank, 'loaded').mockReturnValue(false);
    spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
    spyOn(Bank, 'countById').mockImplementation(id => id === 1623 ? sapphires : 0);
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const close = spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    const stop = spyOn(ScriptRunner, 'stop').mockImplementation(() => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    const pause = spyOn(Execution, 'delayTicks').mockRejectedValue(new Error('unexpected fixed wait during bank trip'));
    bot = new GemCutter();
    bot.settings = new SettingsBag({ gems: ['Sapphire'] });
    bot.bindLog(() => {});
    await bot.onStart();
    for (let i = 0; i < loops; i++) {
        await bot.loop();
    }
    return { withdraw, close, stop, pause };
}

test('an empty bank closes on the same trip and stops only after three settled trips', async () => {
    const { withdraw, close, stop, pause } = await run(0, 3);
    expect(withdraw).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(3);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
});

test('a failed withdrawal from a stocked bank leaves the gem eligible for retry', async () => {
    const { withdraw, stop, close } = await run(100);
    expect(withdraw).toHaveBeenCalledWith(1623, 27);
    expect(close).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(bot.targets().map(gem => gem.name)).toEqual(['Sapphire']);
});

test('the instant bank leg deposits the pack and withdraws a full load in one send-order pass', async () => {
    let open = false;
    const pack: Array<{ id: number; name: string; count: number; slot: number; comId: number; ops: string[] }> = [
        { id: 1607, name: 'Sapphire', count: 5, slot: 0, comId: 3214, ops: [] }
    ];
    const sends: string[] = [];
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(20);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Inventory, 'countById').mockImplementation(id => id === CHISEL_ID ? 1 : pack.filter(i => i.id === id).length);
    spyOn(Inventory, 'items').mockImplementation(() => pack as never);
    spyOn(Inventory, 'used').mockImplementation(() => pack.length);
    spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length);
    spyOn(Bank, 'isOpen').mockImplementation(() => open);
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'items').mockImplementation(() => [
        { id: 1623, name: 'Uncut sapphire', count: 100, slot: 0, comId: 5382, ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'] }
    ] as never);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack.map((item, slot) => ({ ...item, slot, comId: 5064, ops: ['Deposit-All'] })) as never);
    spyOn(Input, 'invButton').mockImplementation((id, _slot, comId) => {
        sends.push(comId === 5064 ? `deposit:${id}` : `withdraw:${id}`);
        if (comId === 5064) {
            pack.length = 0;
        } else {
            for (let i = 0; i < 27; i++) {
                pack.push({ id, name: 'Uncut sapphire', count: 1, slot: i, comId: 3214, ops: [] });
            }
        }
        return true;
    });
    spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; });
    const slow = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Execution, 'delayTicks').mockRejectedValue(new Error('unexpected fixed wait during bank trip'));
    const stop = spyOn(ScriptRunner, 'stop').mockImplementation(() => {});
    bot = new GemCutter();
    bot.settings = new SettingsBag({ gems: ['Sapphire'] });
    bot.bindLog(() => {});
    await bot.onStart();
    await bot.loop();

    expect(sends).toEqual(['deposit:1607', 'withdraw:1623']);
    expect(slow).not.toHaveBeenCalled();
    expect(pack.filter(i => i.id === 1623)).toHaveLength(27);
    expect(open).toBe(false);
    expect(stop).not.toHaveBeenCalled();
});
