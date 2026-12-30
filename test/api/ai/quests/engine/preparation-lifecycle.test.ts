import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { PreparationError } from '#/bot/api/ai/quests/engine/preparationTypes.js';
import { QuestBankReset, type QuestBankResetPort, type RecoveryItem } from '#/bot/api/ai/quests/engine/recovery.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { shilo } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { trollstronghold } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';

const originals = { food: runemysteries.food, items: runemysteries.record.items };
afterEach(() => { mock.restore(); runemysteries.food = originals.food; runemysteries.record.items = originals.items; });
const inv = (id: number, name: string, count: number) => new InvItem({ id, name, count, slot: 0, comId: 3214, ops: [] });

function fixture() {
    const state = {
        restart: false, skip: false, bank: false, finished: '', questActions: 0, preparations: 0,
        coins: 0, trout: 0, bankCoins: 10000, bankTrout: 8, withdrawals: [] as string[], status: '', active: null as string | null
    };
    const inventory = () => [...(state.coins ? [inv(995, 'Coins', state.coins)] : []), ...(state.trout ? [inv(333, 'Trout', state.trout)] : [])];
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => 'Trout', pickedIds: () => new Set(['runemysteries', 'doric']),
        automaticRecovery: () => true,
        skipPending: () => state.skip,
        consumeSkip: () => { const value = state.skip; state.skip = false; return value; },
        consumeRestart: () => { const value = state.restart; state.restart = false; return value; },
        consumeDeath: () => false,
        prepare: async () => { state.preparations++; return 'ready'; },
        noteState: (_rows, id, status) => { state.active = id; state.status = status; },
        finish: reason => { state.finished = reason; }
    };
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(Game, 'tile').mockReturnValue({ x: 3093, z: 3243, level: 0 });
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Skills, 'level').mockReturnValue(99);
    spyOn(Skills, 'effective').mockReturnValue(99);
    spyOn(Skills, 'xp').mockReturnValue(10000);
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Inventory, 'items').mockImplementation(inventory);
    spyOn(Inventory, 'count').mockImplementation(name => inventory().filter(item => item.name?.toLowerCase() === String(name).toLowerCase()).reduce((sum, item) => sum + item.count, 0));
    spyOn(Inventory, 'used').mockImplementation(() => inventory().length);
    spyOn(Inventory, 'free').mockImplementation(() => 28 - inventory().length);
    spyOn(Bank, 'isOpen').mockImplementation(() => state.bank);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'loaded').mockReturnValue(true);
    spyOn(Bank, 'items').mockImplementation(() => [inv(995, 'Coins', state.bankCoins).snap, inv(333, 'Trout', state.bankTrout).snap]);
    spyOn(Bank, 'close').mockImplementation(async () => { state.bank = false; return true; });
    spyOn(Banking, 'open').mockImplementation(async () => { state.bank = true; return true; });
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
        if (typeof name !== 'string') return false;
        state.withdrawals.push(name);
        if (name === 'Coins') { state.coins += qty; state.bankCoins -= qty; }
        else if (name === 'Trout') { state.trout += qty; state.bankTrout -= qty; }
        else return false;
        return true;
    });
    spyOn(Modals, 'close').mockImplementation(async () => { state.bank = false; return true; });
    spyOn(Modals, 'closeIfOpen').mockImplementation(async () => { state.bank = false; });
    spyOn(Quests, 'status').mockReturnValue('inProgress');
    spyOn(Quests, 'points').mockReturnValue(200);
    spyOn(runemysteries, 'readStage').mockImplementation(async () => 4);
    spyOn(runemysteries, 'decide').mockImplementation(() => ({ kind: 'custom', name: 'continue current quest stage', run: async () => { state.questActions++; return true; } }));
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    const engine = new QuestEngine(host);
    engine['runningId'] = 'runemysteries';
    engine['provisioned'].add('runemysteries');
    engine['coinsDrawn'].add('runemysteries');
    engine['foodDrawn'].add('runemysteries');
    engine['potionsDrawn'].add('runemysteries');
    engine['prepared'].add('runemysteries');
    engine['deposited'].add('runemysteries');
    engine['freshened'].add('runemysteries');
    return { engine, state, host };
}

test('parts to fletch on the walk are drawn once, beside a bank, after the quest has its own things', async () => {
    const { engine, state, host } = fixture();
    const asked: string[] = [];
    host.walkKit = id => { asked.push(id); return [{ name: 'Feather', qty: 100 }, { name: 'Arrow shaft', qty: 100 }]; };
    engine['provisioned'].delete('runemysteries');
    engine['bankKnown'] = true;
    engine['lastBankCounts'] = new Map([['feather', 500], ['arrow shaft', 500]]);
    await engine.execute();
    expect(state.withdrawals.filter(name => name === 'Feather').length).toBeGreaterThan(0);
    expect(state.questActions).toBe(0);
    const drawn = state.withdrawals.length;
    await engine.execute();
    expect(state.withdrawals.length).toBe(drawn);
    expect(state.questActions).toBe(1);
    expect(new Set(asked)).toEqual(new Set(['runemysteries']));
});

test('arrows made on the walk are no progress of the quest', () => {
    const { engine } = fixture();
    const snap = (arrows: number, bones: number) => ({
        journal: 'inProgress' as const, inv: new Map([['headless arrow', arrows], ['bones', bones]]),
        invIds: new Map([[53, arrows], [526, bones]]), worn: new Set<string>(), noProgress: 0
    }) as unknown as Parameters<QuestEngine['signature']>[0];
    expect(engine['signature'](snap(15, 1))).not.toBe(engine['signature'](snap(30, 1)));
    engine['walkKitDrawn'].add('runemysteries');
    expect(engine['signature'](snap(15, 1))).toBe(engine['signature'](snap(30, 1)));
    expect(engine['signature'](snap(15, 1))).not.toBe(engine['signature'](snap(15, 2)));
});

function pendingPreparation(engine: QuestEngine): void {
    engine['preparation'] = { id: 'runemysteries', request: { food: { item: 'Trout', count: 8 } },
        reset: new QuestBankReset('Trout'), phase: 'bank', tries: 0 };
}

test('Demon Slayer at combat 37 requests training before the wait watchdog fires', async () => {
    const { engine, host, state } = fixture();
    engine['runningId'] = 'demon';
    engine['prepared'].add('demon');
    engine['freshened'].add('demon');
    engine['deposited'].add('demon');
    engine['provisioned'].add('demon');
    engine['bankKnown'] = true;
    state.coins = 1000;
    host.pickedIds = () => new Set(['demon']);
    spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3242, level: 0 });
    spyOn(Quests, 'status').mockReturnValue('notStarted');
    spyOn(reader, 'combatLevel').mockReturnValue(37);
    spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true);
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;

    for (let tick = 0; tick < 15; tick++) await engine.execute();
    expect(reasons).toEqual([]);
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ minCombat: 42 }));
});

test('a mid-quest food request reaches preparation after the bank refresh', async () => {
    const { engine, host, state } = fixture();
    const food = { item: 'Lobster', count: 8 };
    spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'wait', reason: 'restock Lobster', prepareFood: food });
    spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true);
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    await engine.execute();
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ food }));
    expect(state.questActions).toBe(0);
});

test.each([
    { stage: 10, flags: ['boots'], tile: { x: 2896, z: 3618, level: 0 }, food: 'Trout', shrimps: 18, count: 28 },
    { stage: 10, flags: ['boots'], tile: { x: 2896, z: 3618, level: 0 }, food: 'Shrimps', shrimps: 0, count: 28 },
    { stage: 20, flags: ['boots', 'entered-stronghold'], tile: { x: 2907, z: 10035, level: 0 }, food: 'Shrimps', shrimps: 0, count: 24 }
])('the bank refresh keeps the Troll stage $stage restock above eight Shrimps after the last $food', async ({ stage, flags, tile, food, shrimps, count }) => {
    const { engine, host, state } = fixture();
    engine['runningId'] = 'troll';
    engine['prepared'].add('troll');
    engine['freshened'].add('troll');
    engine['bankKnown'] = true;
    state.coins = 488;
    host.pickedIds = () => new Set(['troll']);
    host.foodItem = () => food;
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(trollstronghold, 'readProgress').mockReturnValue({ stage, flags: new Set(flags) });
    spyOn(Equipment, 'items').mockReturnValue([inv(3105, 'Climbing boots', 1), inv(1323, 'Iron scimitar', 1)]);
    const bank = shrimps ? [inv(383, 'Raw shark', 147), inv(315, 'Shrimps', shrimps)] : [inv(335, 'Raw trout', 323), inv(1895, 'Slice of cake', 7)];
    engine['lastBankCounts'] = new Map(bank.map(item => [item.name!.toLowerCase(), item.count]));
    spyOn(Bank, 'items').mockReturnValue(bank.map(item => item.snap));
    spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async () => { state.bank = true; return true; });
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    const original = QuestFood.name;
    try {
        QuestFood.name = food;
        const reasons: string[] = [];
        host.reportQuest = event => { reasons.push(event.reason); };
        for (let tick = 0; tick < 15 && !prepare.mock.calls.length; tick++) await engine.execute();
        expect(reasons).toEqual([]);
        expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ food: { item: 'Shrimps', count } }));
    } finally {
        QuestFood.name = original;
    }
});

test('Shilo starts preparation after the second guardian when the bank has only raw and burnt fish', async () => {
    const { engine, host, state } = fixture();
    const id = 'zombiequeen';
    engine['runningId'] = id;
    engine['prepared'].add(id);
    engine['freshened'].add(id);
    engine['bankKnown'] = true;
    state.coins = 5071;
    host.pickedIds = () => new Set([id]);
    host.foodItem = () => 'Swordfish';
    spyOn(Game, 'tile').mockReturnValue({ x: 2615, z: 3332, level: 0 });
    spyOn(shilo, 'readProgress').mockReturnValue({ stage: 12, flags: new Set(['found-door', 'bones-placed:3', 'naza:2']) });
    spyOn(Equipment, 'items').mockReturnValue([inv(616, 'Beads of the dead', 1)]);
    const bank = [inv(335, 'Raw trout', 323), inv(359, 'Raw tuna', 54), inv(375, 'Burnt swordfish', 13), inv(381, 'Burnt lobster', 207)];
    engine['lastBankCounts'] = new Map(bank.map(item => [item.name!.toLowerCase(), item.count]));
    spyOn(Bank, 'items').mockReturnValue(bank.map(item => item.snap));
    spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async () => { state.bank = true; return true; });
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    const original = QuestFood.name;
    try {
        QuestFood.name = 'Swordfish';
        await engine.execute();
        expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ food: { item: 'Swordfish', count: 8 } }));
    } finally {
        QuestFood.name = original;
    }
});

test('a missing stage ingredient survives the preparation bank refresh', async () => {
    const { engine, host } = fixture();
    const items = [{ item: 'Bat bones', count: 1 }];
    spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'wait', reason: 'gather Bat bones', prepareItems: items });
    spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true);
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    await engine.execute();
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ items }));
});

test('Watch Tower stage 9 waits out combat after picking jangerberries before banking for Bat bones', async () => {
    const { engine, host, state } = fixture();
    engine['runningId'] = 'itwatchtower';
    engine['bankKnown'] = true;
    host.pickedIds = () => new Set(['itwatchtower']);
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    spyOn(watchtower, 'readProgress').mockReturnValue({ stage: 9, flags: new Set<string>() });
    spyOn(Game, 'tile').mockReturnValue({ x: 2511, z: 3096, level: 0 });
    const combat = spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
    const pack = [
        inv(2372, 'Ogre relic', 1), inv(2376, 'Skavid map', 1), inv(995, 'Coins', 1977), inv(385, 'Shark', 8),
        inv(2380, 'Crystal', 1), inv(33, 'Lit candle', 1), inv(2381, 'Crystal', 1), inv(405, 'Casket', 1),
        inv(249, 'Guam leaf', 1), inv(227, 'Vial of water', 1), inv(247, 'Jangerberries', 2)
    ];
    spyOn(Inventory, 'items').mockImplementation(() => pack);
    spyOn(Inventory, 'free').mockImplementation(() => pack.length ? 9 : 28);
    spyOn(Inventory, 'used').mockImplementation(() => pack.length ? 19 : 0);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { pack.length = 0; });

    for (let tick = 0; tick < 3; tick++) await engine.execute();
    expect(state.finished).toBe('');
    expect(state.bank).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    combat.mockReturnValue(false);
    await engine.execute();
    expect(state.bank).toBe(true);
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
        items: expect.arrayContaining([{ item: 'Bat bones', count: 1 }])
    }));
});

test('persistent combat still stops preparation without opening the bank', async () => {
    const { engine, state } = fixture();
    pendingPreparation(engine);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
    const now = spyOn(Date, 'now').mockReturnValue(100_000);
    await engine.execute();
    now.mockReturnValue(105_000);
    for (let tick = 0; tick < 3; tick++) await engine.execute();
    expect(state.finished).toBe('');
    now.mockReturnValue(161_000);
    for (let tick = 0; tick < 3; tick++) await engine.execute();
    expect(state.finished).toContain('leave combat before resetting the loadout');
    expect(state.bank).toBe(false);
    expect(state.preparations).toBe(0);
});

async function failedPursePreparation() {
    const { engine, host, state } = fixture();
    const reset = new QuestBankReset('Trout');
    engine['runningId'] = 'tbwt';
    engine['preparation'] = { id: 'tbwt', request: { items: [{ item: 'Agility potion(3)', count: 2 }] }, reset, phase: 'bank', tries: 0 };
    host.pickedIds = () => new Set(['tbwt']);
    spyOn(Quests, 'status').mockReturnValue('notStarted');
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { state.coins = state.trout = 0; });
    const now = spyOn(Date, 'now').mockReturnValue(100_000);
    const combat = spyOn(Game, 'inCombat').mockReturnValue(true);
    const tile = spyOn(Game, 'tile').mockReturnValue({ x: 3093, z: 3243, level: 0 });
    host.preparationActivity = () => 'rogues purse: herblore 34';
    host.prepare = async () => {
        state.bank = false;
        state.coins = 70;
        state.trout = 5;
        tile.mockReturnValue({ x: 2850, z: 9477, level: 0 });
        now.mockReturnValue(200_000);
        combat.mockReturnValue(true);
        throw new Error('Rogues purse preparation failed');
    };
    host.exitPreparation = async () => { tile.mockReturnValue({ x: 2823, z: 3120, level: 0 }); };
    await engine.execute();
    combat.mockReturnValue(false);
    await engine.execute();
    expect(reset.pending).toBe(true);
    expect(engine['preparation']).toMatchObject({ phase: 'restore', tries: 1 });
    return { engine, state, reset, combat, now };
}

test('TBWT leaves the Pothole and waits out combat before restoring after a failed Rogues purse activity', async () => {
    const { engine, state, reset, combat, now } = await failedPursePreparation();
    await engine.execute();
    now.mockReturnValue(205_000);
    await engine.execute();
    expect(state.finished).toBe('');
    expect(Game.tile()).toMatchObject({ x: 2823, z: 3120 });
    expect(state.bank).toBe(false);
    expect(reset.pending).toBe(true);
    expect(engine['preparation']?.tries).toBe(1);
    combat.mockReturnValue(false);
    await engine.execute();
    expect(reset.pending).toBe(false);
    expect(engine['blocked'].get('tbwt')).toEqual(['Rogues purse preparation failed']);
    expect(state.finished).toBe('');
});

test('persistent combat still stops TBWT restoration with the loadout saved', async () => {
    const { engine, state, reset, now } = await failedPursePreparation();
    await engine.execute();
    now.mockReturnValue(261_000);
    await engine.execute();
    await engine.execute();
    expect(state.finished).toBe('cannot restore Tai Bwo Wannai Trio: leave combat before restoring the quest loadout');
    expect(state.bank).toBe(false);
    expect(reset.pending).toBe(true);
});

test('another Restart during partial recovery preserves and restores the original loadout', async () => {
    const { engine, state } = fixture();
    let pack: RecoveryItem[] = [{ id: 1438, name: 'Air talisman', count: 1 }];
    let worn: RecoveryItem[] = [{ id: 1333, name: 'Rune scimitar', count: 1 }];
    const bank: RecoveryItem[] = [];
    let refuse = true;
    const port: QuestBankResetPort = {
        inventory: () => pack, equipment: () => worn, tile: () => ({ x: 3093, z: 3243, level: 0 }), inCombat: () => false,
        openBank: async () => true, closeBank: async () => true, bankInventory: async () => pack,
        depositAll: async () => { bank.push(...pack); pack = []; },
        unequip: async id => { pack.push(...worn.filter(item => item.id === id)); worn = worn.filter(item => item.id !== id); return true; },
        withdraw: async id => {
            if (refuse) return false;
            const index = bank.findIndex(item => item.id === id);
            if (index < 0) return false;
            pack.push(...bank.splice(index, 1));
            return true;
        },
        equip: async id => { worn.push(...pack.filter(item => item.id === id)); pack = pack.filter(item => item.id !== id); return true; },
        runStep: async () => true
    };
    const reset = new QuestBankReset(null, port);
    engine['recovery'] = { id: 'runemysteries', mode: 'bank', reset, tries: 0 };
    await engine.execute();
    expect(worn).toEqual([]);
    expect(reset.pending).toBe(true);
    refuse = false;
    state.restart = true;
    await engine.execute();
    expect(worn).toEqual([{ id: 1333, name: 'Rune scimitar', count: 1 }]);
    expect(pack).toEqual([{ id: 1438, name: 'Air talisman', count: 1 }]);
    expect(reset.pending).toBe(false);
    expect(state.finished).toBe('');
});

test('Skip before the preparation bank succeeds stops safely instead of changing quests', async () => {
    const { engine, state } = fixture();
    pendingPreparation(engine);
    spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
    spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async function (this: QuestBankReset) { this.reason = 'deliver the Karamja rum before a bank reset'; return false; });
    await engine.execute();
    state.skip = true;
    await engine.execute();
    await engine.execute();
    expect(state.finished).toContain('cannot safely prepare');
    expect(state.active).toBe('runemysteries');
    expect(state.questActions).toBe(0);
    expect(state.preparations).toBe(0);
});

test('an exit error before the preparation snapshot cannot advance to another quest', async () => {
    const { engine, state } = fixture();
    pendingPreparation(engine);
    spyOn(QuestBankReset.prototype, 'prepare').mockRejectedValue(new Error('quest exit failed'));
    for (let tick = 0; tick < 3; tick++) await engine.execute();
    expect(state.finished).toContain('cannot safely finish preparation');
    expect(state.active).toBe('runemysteries');
    expect(state.questActions).toBe(0);
    expect(state.preparations).toBe(0);
});

for (const mode of ['preparation', 'recovery'] as const) {
    test(`${mode} re-enables food and coin withdrawals without gathering consumed start items again`, async () => {
        const { engine, state } = fixture();
        runemysteries.food = 8;
        runemysteries.record.items = [{ name: 'Already consumed quest ingredient', qty: 1, kind: 'mustHave' }];
        spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async () => { state.bank = true; return true; });
        spyOn(QuestBankReset.prototype, 'tick').mockResolvedValue(true);
        if (mode === 'preparation') pendingPreparation(engine);
        else state.restart = true;
        for (let tick = 0; tick < 12 && !state.questActions && !state.finished; tick++) await engine.execute();
        expect(state.finished).toBe('');
        expect(state.trout).toBe(8);
        expect(state.coins).toBe(1000);
        expect(state.withdrawals).toEqual(['Coins', 'Trout']);
        expect(state.questActions).toBe(1);
        expect(state.active).toBe('runemysteries');
    });
}

for (const reason of ['skip', 'restart', 'failure'] as const) {
    test(`${reason} during preparation leaves the activity area before restoring the quest pack`, async () => {
        const { engine, state, host } = fixture();
        pendingPreparation(engine);
        const task = engine['preparation']!;
        task.phase = 'work';
        Object.defineProperty(task.reset, 'pending', { get: () => true });
        const order: string[] = [];
        host.stopPreparation = () => { order.push('stop'); };
        host.exitPreparation = async () => { order.push('exit'); };
        spyOn(task.reset, 'restore').mockImplementation(async () => { order.push('restore'); return true; });
        if (reason === 'failure') host.prepare = async () => { throw new Error('Arena activity failed'); };
        else state[reason] = true;
        await engine.execute();
        if (reason === 'failure') await engine.execute();
        expect(order).toEqual(['stop', 'exit', 'restore']);
        expect(state.finished).toBe('');
    });
}

test('a failed activity exit retains the quest pack snapshot and stops after bounded retries', async () => {
    const { engine, state, host } = fixture();
    pendingPreparation(engine);
    const task = engine['preparation']!;
    task.phase = 'restore';
    Object.defineProperty(task.reset, 'pending', { get: () => true });
    const restore = spyOn(task.reset, 'restore').mockResolvedValue(true);
    host.exitPreparation = async () => { throw new Error('Arena exit failed'); };
    for (let tick = 0; tick < 3; tick++) await engine.execute();
    expect(restore).not.toHaveBeenCalled();
    expect(engine['preparation']).toBe(task);
    expect(state.finished).toContain('Arena exit failed');
});

test('bank recovery uses the stock it just saw instead of triggering a second preparation reset', async () => {
    const {engine, state} = fixture();
    runemysteries.food = 8;
    state.restart = true;
    spyOn(QuestBankReset.prototype, 'tick').mockImplementation(async (_module, _snap, _log, readBank) => {
        state.bank = true;
        readBank?.();
        state.bank = false;
        return true;
    });
    const bankingAgain = spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(false);
    for (let i = 0; i < 8 && !state.questActions; i++) await engine.execute();
    expect(bankingAgain).not.toHaveBeenCalled();
    expect(state.questActions).toBe(1);
    expect(state.withdrawals).toEqual(['Coins', 'Trout']);
});

test('a death during preparation retains the activity in the inbox and retries the loadout', async () => {
    const { engine, host } = fixture();
    pendingPreparation(engine);
    engine['preparation']!.phase = 'work';
    const report = mock();
    host.reportQuest = report;
    host.prepare = async () => {
        host.consumeDeath = () => ({ preparationStep: 'Collect lockpicks' });
        return 'working';
    };
    host.preparationStatus = () => 'Quest preparation attempt 1/3: player died';
    await engine.execute();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ reason: 'died during quest preparation', step: 'Collect lockpicks' }));
    expect(engine['preparation']).toMatchObject({ phase: 'restore', retry: true });
});

test('a failed supply order reports the preparation activity instead of the earlier bank step', async () => {
    const { engine, host } = fixture();
    pendingPreparation(engine);
    spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true);
    host.prepare = async () => { throw new Error('private error'); };
    host.preparationActivity = () => 'Buy a Rune axe at Seers Market';
    const report = mock();
    host.reportQuest = report;
    await engine.execute();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ step: 'Buy a Rune axe at Seers Market' }));
    expect(JSON.stringify(report.mock.calls)).not.toContain('private error');
});

test('reports the preparation failure category without copying the raw exception', async () => {
    const { engine, host } = fixture();
    pendingPreparation(engine);
    spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true);
    host.prepare = async () => { throw new PreparationError('private details', 'market unavailable'); };
    host.preparationActivity = () => 'Buy a Rune axe at Seers Market';
    const report = mock();
    host.reportQuest = report;
    await engine.execute();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
        step: 'Buy a Rune axe at Seers Market', evidence: expect.objectContaining({ preparationFailure: 'market unavailable' })
    }));
    expect(JSON.stringify(report.mock.calls)).not.toContain('private details');
});
