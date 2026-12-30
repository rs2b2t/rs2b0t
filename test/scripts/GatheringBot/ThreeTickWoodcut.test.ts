import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { BankCatch, Gather } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import { THREE_TICK_WOODCUT } from '#/bot/scripts/GatheringBot/TickManipLogic.js';
import { WoodcutCycle } from '#/bot/scripts/GatheringBot/WoodcutCycle.js';
import Woodcutter from '#/bot/scripts/GatheringBot/Woodcutter.js';

afterEach(() => mock.restore());

const snapshot: LevelerSnapshot = { levels: { woodcutting: 65, fletching: 1 }, bankReady: true, quests: {},
    target: 70, wilderness: false, now: 1000, stock: { coins: 5000, 'rune axe': 1, logs: 1, 'yew logs': 40 } };

test('the leveler budgets a knife and packs a usable carrier for training and log orders', () => {
    const train = methodFor(snapshot, 'woodcutting', emptyMemory(), () => 0)!;
    const order = producer(snapshot, 'firemaking', { item: 'Yew logs', count: 1500 }, emptyMemory(), () => 0)!;
    for (const plan of [train, order]) {
        expect(plan.settings).toMatchObject({ tickManip: THREE_TICK_WOODCUT, bank: true });
        expect(plan.needs).toEqual(expect.arrayContaining(['Rune axe', 'Knife', 'Logs'].map(item => ({ item, count: 1, carry: 1 }))));
        expect(plan.needs.some(need => need.item === 'Yew logs')).toBe(false);
    }
    expect(order.output).toEqual({ item: 'Yew logs', count: 1500 });
    const starter = { ...snapshot, stock: { 'bronze axe': 1 } };
    expect(methodFor(starter, 'woodcutting', emptyMemory(), () => 0)?.settings.tickManip).toBe('Off');
});

test('a noted log does not prevent Woodcutter from sourcing a usable carrier', () => {
    const bot = new Woodcutter();
    spyOn(bot, 'targetName').mockReturnValue('Yew');
    spyOn(Skills, 'level').mockReturnValue(1);
    spyOn(BotHost, 'addTickListener').mockReturnValue(() => {});
    const pack = [{ name: 'Logs', id: 1512, noted: true, count: 1, slot: 0, comId: 3214, ops: ['Drop'] }];
    spyOn(reader, 'inventory').mockReturnValue(pack);
    const cycle = new WoodcutCycle(bot);
    try {
        expect(cycle.carrier()).toBeNull();
        pack.push({ ...pack[0], id: 1511, noted: false, slot: 1 });
        expect(cycle.carrier()?.id).toBe(1511);
    } finally {
        cycle.stop();
        bot.disposeSubscriptions();
    }
});

test('Woodcutter returns from Falador West bank before targeting a visible oak inside the camp', async () => {
    const bot = new Woodcutter();
    const camp = new Tile(2976, 3290);
    let here = new Tile(2945, 3368);
    let oak = new Tile(2926, 3344);
    let tick = 4509;
    let onTick = () => {};
    spyOn(BotHost, 'addTickListener').mockImplementation(callback => { onTick = callback; return () => {}; });
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
    spyOn(performance, 'now').mockImplementation(() => tick * 600);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'attack' ? 1 : 60);
    spyOn(reader, 'selfAnim').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(['Rune axe', 'Knife', 'Oak logs'].map((name, slot) => ({
        id: [1359, 946, 1521][slot], name, count: 1, slot, comId: 3214, ops: ['Drop']
    })));
    spyOn(reader, 'locs').mockImplementation(() => [{ id: 1281, typecode: 0, width: 3, name: 'Oak', ops: ['Chop down'],
        tile: oak, distance: here.distanceTo(oak) }]);
    const chop = spyOn(Loc.prototype, 'interact').mockReturnValue(true);
    spyOn(reader, 'locReachable').mockReturnValue(true);
    spyOn(actions, 'flushOut').mockReturnValue(true);
    const batch = spyOn(actions, 'woodcutBatchRaw').mockReturnValue(true);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    bot.settings = new SettingsBag({ location: 'S Falador Oaks', treeName: 'Oak', bank: true, purgePackOnStart: false,
        toolAcquire: 'Off', bankTeleport: 'Off', withdrawCoins: 0, tickManip: THREE_TICK_WOODCUT });
    try {
        await bot.onStart();
        for (; tick <= 4812 && !walk.mock.calls.length; tick++) {
            onTick();
            await bot.loop();
        }
        expect(chop, bot.stallDetails()).not.toHaveBeenCalled();
        expect(walk).toHaveBeenCalledWith(camp, expect.objectContaining({ radius: 8 }));
        here = camp;
        oak = camp.translate(-3, -1);
        for (let i = 0; i < 2; i++, tick++) {
            onTick();
            await bot.loop();
        }
        expect(batch).toHaveBeenCalledTimes(1);
    } finally {
        bot.onStop();
        bot.disposeSubscriptions();
    }
});

test.each([true, false])('Woodcutter sends one acknowledged knife/log chop every three ticks with bank=%s', async bank => {
    const bot = new Woodcutter();
    const tree = new Tile(3090, 3470);
    const here = tree.translate(3, 1);
    const pack = ['Rune axe', 'Knife', 'Yew logs', 'Logs'].map((name, slot) => ({
        id: [1359, 946, 1515, 1511][slot], name, count: 1, slot, comId: 3214, ops: ['Drop']
    }));
    const ops = ['Chop down'];
    let tick = 0;
    let at = 1000;
    let onTick = () => {};
    const unsubscribe = mock(() => {});
    const batch = spyOn(actions, 'woodcutBatchRaw').mockReturnValue(true);
    spyOn(actions, 'flushOut').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
    spyOn(performance, 'now').mockImplementation(() => at);
    spyOn(BotHost, 'addTickListener').mockImplementation(callback => { onTick = callback; return unsubscribe; });
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Skills, 'level').mockReturnValue(1);
    spyOn(reader, 'selfAnim').mockReturnValue(1248);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'locs').mockReturnValue([{ id: 1309, typecode: 0, width: 3, name: 'Yew', ops, tile: tree, distance: 3 }]);
    spyOn(reader, 'locReachable').mockReturnValue(true);
    bot.settings = new SettingsBag({ location: 'Use Start Position', treeName: 'Yew', bank, purgePackOnStart: false,
        toolAcquire: 'Off', bankTeleport: 'Off', withdrawCoins: 0, tickManip: THREE_TICK_WOODCUT });
    try {
        await bot.onStart();
        const gather = new Gather(bot);
        const cycle = async () => { tick++; at += 600; onTick(); await gather.execute(); };
        for (let i = 0; i < 5; i++) await cycle();
        expect(batch).toHaveBeenCalledTimes(2);
        expect(bot.stallDetails()).toContain('"anim":1248');
        expect(bot.stallDetails()).toContain('"batches":2');
        expect(bot.stallDetails()).toContain('"treeKey":"1309:3090:3470"');
        expect(batch).toHaveBeenCalledWith({ id: 946, slot: 1, comId: 3214 }, { id: 1511, slot: 3, comId: 3214 },
            { id: 1309, x: tree.x, z: tree.z, ops }, 'Chop down', 8889);
        await gather.execute();
        expect(batch).toHaveBeenCalledTimes(2);
        spyOn(Bank, 'isOpen').mockReturnValue(true);
        spyOn(Bank, 'close').mockResolvedValue(true);
        for (let i = 0; i < 4; i++) await cycle();
        expect(batch).toHaveBeenCalledTimes(2);
    } finally {
        bot.onStop();
        bot.disposeSubscriptions();
    }
    expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test.each([1, 70])('Woodcutter banks a full yew haul and takes one usable log at Fletching %s', async level => {
    const bot = new Woodcutter();
    const carrier = level === 1 ? 'Logs' : 'Yew logs';
    const item = (name: string, slot: number) => ({
        name, slot, id: ({ 'Rune axe': 1359, Knife: 946, Logs: 1511, 'Yew logs': 1515 })[name]!,
        count: 1, comId: 3214, ops: ['Drop']
    });
    let open = false;
    let pack = ['Rune axe', 'Knife', carrier, ...Array<string>(25).fill('Yew logs')].map(item);
    const banked = new Map<string, number>();
    spyOn(Game, 'tile').mockReturnValue(new Tile(3090, 3470));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Skills, 'level').mockReturnValue(level);
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async cond => cond());
    spyOn(BotHost, 'addTickListener').mockReturnValue(() => {});
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5292 : -1);
    spyOn(Bank, 'isOpen').mockImplementation(() => open);
    spyOn(Bank, 'count').mockImplementation(name => banked.get(name) ?? 0);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
        pack = pack.filter(row => {
            if (!match(row.name, row.id)) return true;
            banked.set(row.name, (banked.get(row.name) ?? 0) + 1);
            return false;
        });
    });
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        if (typeof name !== 'string') return false;
        expect(open).toBe(true);
        expect(count).toBe(1);
        banked.set(name, banked.get(name)! - count);
        pack.push(item(name, pack.length));
        return true;
    });
    spyOn(bot, 'openScriptBank').mockImplementation(async () => open = true);
    spyOn(bot, 'withdrawTripProvisionsAtBank').mockResolvedValue(undefined);
    spyOn(bot, 'tryUpgradeGatherToolAtBank').mockResolvedValue(false);
    spyOn(bot, 'closeScriptBank').mockImplementation(async () => { open = false; return true; });
    spyOn(bot, 'walkHomeIfNeeded').mockResolvedValue(true);
    bot.settings = new SettingsBag({ location: 'Use Start Position', treeName: 'Yew', bank: true, purgePackOnStart: false,
        toolAcquire: 'Off', bankTeleport: 'Off', withdrawCoins: 0, tickManip: THREE_TICK_WOODCUT });
    try {
        await bot.onStart();
        const task = new BankCatch(bot);
        expect(task.validate()).toBe(true);
        await task.execute();
        expect(open).toBe(false);
        expect(banked.get('Yew logs')).toBe(25);
        expect(pack.map(row => row.name)).toEqual(['Rune axe', 'Knife', carrier]);
    } finally {
        bot.onStop();
        bot.disposeSubscriptions();
    }
});
