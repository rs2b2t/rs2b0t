import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import TickWoodcutter from '#/bot/scripts/TickWoodcutter/TickWoodcutter.js';

afterEach(() => mock.restore());

const camp = new Tile(3087, 3470, 0);
const bank = new Tile(3094, 3493, 0);

function setup(bankMode: boolean, carrier: string, yews: number) {
    const bot = new TickWoodcutter();
    bot['bankMode'] = bankMode;
    bot['treeName'] = 'Yew';
    bot['anchor'] = camp;
    bot['bankStand'] = bank;
    bot['activeCarrier'] = carrier;
    const names = ['Rune axe', 'Knife', ...(carrier === 'Logs' ? ['Logs'] : []), ...Array<string>(yews).fill('Yew logs')];
    const ids: Record<string, number> = { 'Rune axe': 1359, Knife: 946, Logs: 1511, 'Yew logs': 1515 };
    const pack = names.map((name, slot) => ({ name, id: ids[name], slot, count: 1, comId: 3214, ops: ['Drop'] }));
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(camp);
    const interact = spyOn(InvItem.prototype, 'interact').mockReturnValue(true);
    return { bot, pack, interact };
}

test.each([true, false])('a three-tick yew batch respects bank=%s', async bankMode => {
    const { bot, interact } = setup(bankMode, 'Logs', 2);
    const tree = { id: 1309, snap: { ops: ['Chop down'] }, tile: () => camp, distance: () => 1, interact: () => true };
    spyOn(bot, 'findTree').mockReturnValue(tree);
    spyOn(bot, 'inReach').mockReturnValue(true);
    const send = spyOn(bot, 'sendBatch').mockReturnValue(true);
    for (const tick of [1, 2]) {
        bot['obs'] = { tick, at: performance.now(), anim: -1, gapMs: 600 };
        await bot.loop();
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(interact.mock.calls).toEqual(bankMode ? [] : [['Drop']]);
});

test.each(['Logs', 'Yew logs'])('a full yew haul banks every surplus log and keeps one %s carrier', async carrier => {
    const { bot, pack, interact } = setup(true, carrier, carrier === 'Logs' ? 25 : 26);
    let open = false;
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Banking, 'open').mockImplementation(async () => open = true);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5292 : -1);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Bank, 'waitReady').mockResolvedValue(true);
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
        for (let i = pack.length - 1; i >= 0; i--) if (matches(pack[i].name, pack[i].id)) pack.splice(i, 1);
    });
    spyOn(Bank, 'depositXById').mockImplementation(async (id, count) => {
        for (let i = pack.length - 1; i >= 0 && count > 0; i--) {
            if (pack[i].id === id) { pack.splice(i, 1); count--; }
        }
        return count === 0;
    });
    await bot.loop();
    expect(walk.mock.calls[0]?.[0]).toEqual(bank);
    expect(interact).not.toHaveBeenCalled();
    expect(pack.map(item => item.name)).toEqual(['Rune axe', 'Knife', carrier]);
});

test('a failed bank walk retains the full haul and retries the bank', async () => {
    const { bot, pack, interact } = setup(true, 'Yew logs', 26);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    spyOn(Game, 'tile').mockReturnValue(bank.translate(0, 4));
    await bot.loop();
    await bot.loop();
    expect(walk.mock.calls.map(([destination]) => destination)).toEqual([bank, bank]);
    expect(pack).toHaveLength(28);
    expect(interact).not.toHaveBeenCalled();
});
