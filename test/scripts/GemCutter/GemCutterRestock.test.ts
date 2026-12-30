import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Input } from '#/bot/input/Input.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import GemCutter from '#/bot/scripts/GemCutter/GemCutter.js';

let bot: GemCutter;
afterEach(() => {
    bot.disposeSubscriptions();
    mock.restore();
});

function item(id: number, slot: number, count = 1, bank = false): InvItemSnapshot {
    return { id, slot, count, name: String(id), comId: bank ? 5382 : 5064,
        ops: bank ? ['Withdraw 1', 'Withdraw 5', 'Withdraw 10', 'Withdraw All', 'Withdraw X'] : ['Deposit 1', null, null, 'Deposit-All'] };
}

async function fixture() {
    const state = {
        open: false, tick: 0, miss: false, closeMiss: false, delay: 0,
        pack: Array.from({ length: 28 }, (_, slot) => item(slot ? 1607 : 1755, slot)),
        stock: [item(1623, 2, 90, true)],
        actions: [] as string[]
    };
    const pending: (() => void)[] = [];
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { state.open = true; return true; });
    spyOn(reader, 'bankComId').mockImplementation(() => state.open ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: 5292, side: state.open ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankItems').mockImplementation(() => state.stock);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.pack);
    spyOn(reader, 'inventory').mockImplementation(() => state.pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => {
        for (let i = 0; !check() && i < 5; i++) {
            state.tick++;
            if (pending.length && state.delay-- <= 0) pending.splice(0).forEach(action => action());
        }
        return check();
    });
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        state.actions.push([state.tick, id, op].join('/'));
        if (op !== 4) return false;
        pending.push(() => {
            if (com === 5064) {
                state.pack = state.pack.filter(row => row.id !== id);
                return;
            }
            const row = state.stock.find(r => r.id === id && r.slot === slot);
            if (!row || state.miss) return;
            while (row.count && state.pack.length < 28) {
                state.pack.push(item(id, state.pack.length));
                row.count--;
            }
        });
        return true;
    });
    spyOn(Bank, 'close').mockImplementation(async () => {
        state.actions.push(state.tick + '/close');
        if (state.closeMiss) return false;
        state.open = false;
        return true;
    });
    bot = new GemCutter();
    bot.settings = new SettingsBag({ gems: ['Sapphire', 'Emerald'] });
    bot.bindLog(() => {});
    await bot.onStart();
    return state;
}

test('a full gem exchange sends both All actions and closes before waiting for the inventory', async () => {
    const state = await fixture();
    state.delay = 2;
    await bot.loop();
    expect(state.actions).toEqual(['0/1607/4', '0/1623/4', '0/close']);
    expect(Inventory.countById(1623)).toBe(27);
    expect(Inventory.countById(1755)).toBe(1);
    expect(state.tick).toBe(3);
});

test('mixed leftovers and a short first stack still fill the pack in gem order', async () => {
    const state = await fixture();
    state.pack[3] = item(1633, 3);
    state.stock = [item(1621, 0, 100, true), item(1623, 1, 3, true)];
    await bot.loop();
    expect(state.pack.map(row => row.id)).toEqual([1755, ...Array(3).fill(1623), ...Array(24).fill(1621)]);
    expect(state.stock[0].count).toBe(76);
});

test('a missed withdrawal retries from the next bank snapshot without skipping sapphires', async () => {
    const state = await fixture();
    state.miss = true;
    await bot.loop();
    expect(state.open).toBe(false);
    expect(bot.targets()[0].name).toBe('Sapphire');
    state.miss = false;
    await bot.loop();
    expect(Inventory.countById(1623)).toBe(27);
    expect(state.stock[0].count).toBe(63);
});

test('a failed close retries the close without redepositing the new gems', async () => {
    const state = await fixture();
    state.closeMiss = true;
    await bot.loop();
    await Execution.delayUntil(() => Inventory.countById(1623) === 27, 2000);
    state.closeMiss = false;
    await bot.loop();
    expect(state.open).toBe(false);
    expect(Inventory.countById(1623)).toBe(27);
    expect(state.actions.filter(action => action.includes('/1623/'))).toHaveLength(1);
});

test('the last gem can go straight to banking once its replacement is visible', async () => {
    const state = await fixture();
    state.pack[27] = item(1623, 27);
    spyOn(Input, 'useItemOnItem').mockImplementation(() => { state.pack[27] = item(1607, 27); return true; });
    const wait = spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    await bot.loop();
    expect(Inventory.countById(1623)).toBe(0);
    expect(state.tick).toBe(0);
    expect(wait).not.toHaveBeenCalled();
});
