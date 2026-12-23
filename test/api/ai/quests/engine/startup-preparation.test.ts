import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { cooksassistant } from '#/bot/api/ai/quests/defs/cooksassistant.js';
import { digsite } from '#/bot/api/ai/quests/defs/digsite/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestModule, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { GT_STAGE } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { ikov } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { seaslug } from '#/bot/api/ai/quests/defs/seaslug/index.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_ITEM } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import * as questSteps from '#/bot/api/ai/quests/exec/steps.js';
import { itemName } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { ScriptActivity } from '#/bot/runtime/ScriptActivity.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { VIAL_FOUNTAIN } from '#/bot/scripts/AccountLeveler/vials.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { herbByUnidId } from '#/bot/scripts/HerbCleaner/HerbCleanerLogic.js';
import { essencePack, item, mockStartupBank } from '../startup-bank.fixture.js';

let owned = runemysteries.ownsInventory;
afterEach(() => { mock.restore(); runemysteries.ownsInventory = owned; });

function fixture(pack = essencePack()) {
    owned = runemysteries.ownsInventory;
    runemysteries.ownsInventory = true;
    const state = {
        bank: mockStartupBank(pack), status: 'inProgress' as QuestStatus, attempts: 0,
        tile: new Tile(3093, 3243, 0), food: null as string | null,
        next: null as QuestStep | null
    };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => state.food, pickedIds: () => new Set(['runemysteries']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false,
        noteState: () => {}, finish: () => {}
    };
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => ({ok: true, cost: new Tile(from.x, from.z, from.level).distanceTo(to), waypoints: [], hops: [], expanded: 1}));
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Skills, 'effective').mockReturnValue(60);
    spyOn(Skills, 'xp').mockReturnValue(10000);
    spyOn(Quests, 'status').mockImplementation(name => name === runemysteries.record.name ? state.status : 'complete');
    spyOn(Quests, 'points').mockReturnValue(100);
    spyOn(runemysteries, 'readStage').mockImplementation(async () => 1);
    spyOn(runemysteries, 'decide').mockImplementation(() => state.next ?? ({kind: 'custom', name: 'quest action', run: async () => { state.attempts++; return true; }}));
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    return {state, host, engine: new QuestEngine(host)};
}

test("Cook's Assistant withdraws banked flour despite its ambiguous name", async () => {
    const {engine, host, state} = fixture([]);
    state.tile = new Tile(3092, 3242, 0);
    host.pickedIds = () => new Set(['cook']);
    spyOn(Quests, 'status').mockImplementation(name => name === cooksassistant.record.name ? 'notStarted' : 'complete');
    spyOn(reader, 'varp').mockReturnValue(0);
    const heldFlour = item(1933, 'Pot of flour', 0);
    const flour = { ...heldFlour, slot: 120, comId: 5382, ops: ['Withdraw-1'] };
    spyOn(reader, 'bankItems').mockImplementation(() => state.bank.pack.length ? [] : [flour]);
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        if (id !== flour.id || slot !== flour.slot || com !== flour.comId || op !== 1) return false;
        state.bank.pack.push(heldFlour);
        return true;
    });
    await engine.execute();
    await engine.execute();
    expect(state.bank.pack.map(entry => entry.id)).toEqual([1933]);
});

test('a resumed inventory-owning quest clears a full junk pack at the nearby bank before its first action', async () => {
    const {engine, state} = fixture();
    await engine.execute();
    expect(state.attempts).toBe(0);
    expect(state.bank.pack.map(i => i.id)).toEqual([1438]);
    await engine.execute();
    expect(state.attempts).toBe(1);
    expect(state.bank.openCalls).toHaveLength(1);
});

test('a resumed full food pack is trimmed to its food float before quest actions', async () => {
    const {engine, state} = fixture(Array.from({length: 28}, (_, i) => item(379, 'Lobster', i)));
    state.food = 'Lobster';
    await engine.execute();
    expect(state.attempts).toBe(0);
    expect(state.bank.pack).toHaveLength(8);
    await engine.execute();
    expect(state.attempts).toBe(1);
});

test('a resumed quest can prepare at the bank it already requested', async () => {
    const {engine, state} = fixture();
    state.tile = new Tile(3000, 3300, 0);
    state.next = {kind: 'scanBank', bank: new Tile(3013, 3355, 0)};
    await engine.execute();
    expect(state.bank.pack.map(i => i.id)).toEqual([1438]);
    expect(state.bank.openCalls).toHaveLength(1);
});

test('a session restart on the mainland continues with the carried pack', async () => {
    const {engine, state} = fixture();
    state.tile = new Tile(3222, 3218, 0);
    await engine.execute();
    expect(state.attempts).toBe(1);
    expect(state.bank.pack).toHaveLength(28);
    expect(state.bank.openCalls).toEqual([]);
    expect(Traversal.walkResilient).not.toHaveBeenCalled();
});

test('cold start in the field bypasses supply preparation, spillover and the coin float', async () => {
    const {engine, host, state} = fixture([item(1438, 'Air talisman', 0), item(1436, 'Rune essence', 1)]);
    runemysteries.ownsInventory = false;
    const previousFood = runemysteries.food;
    runemysteries.food = 12;
    const prepare = spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(false);
    try {
        state.food = 'Lobster';
        state.tile = new Tile(2382, 9598, 0);
        host.prepare = async () => 'ready';
        await engine.execute();
        await engine.execute();
        expect(prepare).not.toHaveBeenCalled();
        expect(state.bank.openCalls).toEqual([]);
        expect(state.attempts).toBe(2);
    } finally {
        runemysteries.food = previousFood;
    }
});

function questAtBank(quest: QuestModule, slots: number, stock: InvItemSnapshot[]) {
    const {engine, host, state} = fixture([item(1478, 'Amulet of accuracy', 0), item(1059, 'Leather gloves', 1)]);
    state.tile = new Tile(2448, 3482, 1);
    state.bank.open = true;
    host.pickedIds = () => new Set([quest.record.id]);
    host.prepare = async () => 'ready';
    spyOn(Quests, 'status').mockImplementation(name => name === quest.record.name ? 'notStarted' : 'complete');
    spyOn(quest, 'readProgress').mockImplementation(async () => ({stage: 0, flags: new Set<string>()}));
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bank.open);
    const rows = [{...item(995, 'Coins', 0), count: 817879}, ...stock, {...item(385, 'Shark', stock.length + 1), count: 37}];
    while (rows.length < slots) rows.push(item(5000 + rows.length, 'Other', rows.length));
    spyOn(reader, 'bankItems').mockImplementation(() => rows.map((row, slot) => ({...row, slot, comId: 5382, ops: ['Withdraw-1']})));
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        if (com === 5382) {
            const row = rows[slot];
            if (row?.id !== id || !row.name || op !== 1) return false;
            state.bank.pack.push(item(id, row.name, state.bank.pack.length));
            if (--row.count === 0) rows.splice(slot, 1);
            return true;
        }
        const held = state.bank.pack.find(entry => entry.slot === slot && entry.id === id);
        if (!held) return false;
        const stack = rows.find(row => row.id === id);
        if (stack) stack.count++;
        else if (rows.length === 288) return true;
        else rows.push(held);
        state.bank.pack = state.bank.pack.filter(entry => entry !== held);
        return true;
    });
    return {engine, host, state, rows};
}

function resumeIkovAtSeers(stock: InvItemSnapshot[]) {
    const {engine, host, state, rows} = questAtBank(ikov, 288, stock);
    state.tile = new Tile(2721, 3493, 0);
    state.bank.open = false;
    state.bank.pack = [item(946, 'Knife', 0), item(33, 'Lit candle', 1), item(86, 'Pendant of lucien', 2)];
    const boots = item(89, 'Boots of lightness', 10);
    spyOn(reader, 'equipment').mockReturnValue([boots]);
    spyOn(Equipment, 'items').mockReturnValue([new InvItem(boots)]);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Quests, 'status').mockImplementation(name => name === ikov.record.name ? 'inProgress' : 'complete');
    spyOn(ikov, 'readProgress').mockImplementation(async () => ({stage: 10, flags: new Set<string>()}));
    const report = mock();
    host.reportQuest = report;
    return {engine, report, state, rows};
}

test('Ikov checks a full Seers bank for a bow and food before resetting the bridge kit', async () => {
    const {engine, report, state, rows} = resumeIkovAtSeers([item(857, 'Yew shortbow', 1)]);
    rows[0].count = 1;
    const decide = spyOn(ikov, 'decide').mockReturnValue({kind: 'wait', reason: 'ready'});
    for (let i = 0; i < 3; i++) await engine.execute();
    expect(report.mock.calls).toEqual([]);
    expect(decide).toHaveBeenCalled();
    expect(state.bank.pack.map(entry => entry.id)).toEqual([946, 33, 86, 995]);
});

test.each([
    {ready: true, reason: 'free 4 more bank slots for the loadout'},
    {ready: false, reason: 'the bank backpack still contains items after depositing'}
])('Ikov still blocks without a bow or enough Fletching when the bank is full (snapshot ready: $ready)', async ({ready, reason}) => {
    const {engine, report} = resumeIkovAtSeers([]);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => ready && reader.bankComId() !== -1);
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
        status: 'blocked', step: 'banking before quest preparation',
        reason: `cannot safely prepare Temple of Ikov: ${reason}`,
        evidence: expect.objectContaining({bankKnown: true, bankItemTypes: 288})
    }));
});

function ikovAtBank(slots: number, knives = 1) {
    return questAtBank(ikov, slots, [
        item(857, 'Yew shortbow', 1), item(33, 'Lit candle', 2), {...item(946, 'Knife', 3), count: knives}
    ]);
}

test('Digsite makes room for the amulet and gloves at a full stronghold bank', async () => {
    const {engine, state, rows} = questAtBank(digsite, 288, [
        {...item(590, 'Tinderbox', 1), count: 2}, item(1755, 'Chisel', 2), item(233, 'Pestle and mortar', 3)
    ]);
    for (let i = 0; i < 4 && state.bank.pack.some(entry => entry.id === 1478 || entry.id === 1059); i++) await engine.execute();
    expect(engine['blocked'].get('itexam')).toBeUndefined();
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining([1478, 1059]));
    expect(state.bank.pack.map(entry => entry.id).sort((a, b) => a - b)).toEqual([233, 1755]);
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'withdraw', items: [{id: 995, qty: 5000}]});
});

test.each([
    {slots: 288, tools: [946, 33]},
    {slots: 287, tools: [946]},
    {slots: 286, tools: []}
])('Ikov frees only the bank slots needed for both carried items at $slots occupied slots', async ({slots, tools}) => {
    const {engine, state, rows} = ikovAtBank(slots);
    await engine.execute();
    for (let i = 0; i < 3 && state.bank.pack.some(entry => entry.id === 1478 || entry.id === 1059); i++) await engine.execute();
    expect(engine['blocked'].get('ikov')).toBeUndefined();
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining([1478, 1059]));
    expect(state.bank.pack.map(entry => entry.id)).toEqual(tools);
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'withdraw', items: [{name: 'Coins', qty: 1000}]});
});

test('Ikov keeps a knife already withdrawn when it still needs another bank slot', async () => {
    const {engine, state, rows} = ikovAtBank(288);
    rows.splice(rows.findIndex(row => row.id === 946), 1);
    state.bank.pack.push(item(946, 'Knife', 2));
    await engine.execute();
    await engine.execute();
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining([1478, 1059]));
    expect(state.bank.pack.map(entry => entry.id)).toEqual([946, 33]);
});

test('Ikov stays blocked when a spare knife leaves too few bank slots for the gear', async () => {
    const {engine, state} = ikovAtBank(288, 2);
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(engine['blocked'].get('ikov')?.join(' ')).toContain('inventory');
    expect(state.bank.pack.map(entry => entry.id)).toEqual([1478, 1059]);
});

function grandTreeAtBank(stage: number, pack = [item(1478, 'Amulet of accuracy', 0), item(1059, 'Leather gloves', 1)]) {
    const {engine, host, state} = fixture(pack);
    state.tile = new Tile(2448, 3482, 1);
    host.pickedIds = () => new Set(['grandtree']);
    host.prepare = async () => 'ready';
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Quests, 'status').mockImplementation(name => name === grandtree.record.name ? 'inProgress' : 'complete');
    spyOn(grandtree, 'readStage').mockReturnValue(stage);
    return {engine, host, state};
}

test('Grand Tree resumes at the stronghold bank after the demon without depositing gear for food', async () => {
    const {engine, host, state} = grandTreeAtBank(GT_STAGE.DEFEATED_BLACK_DEMON);
    state.bank.accept = false;
    const failures: string[] = [];
    host.finish = reason => { failures.push(reason); };
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    for (let i = 0; i < 3 && !execute.mock.calls.length; i++) await engine.execute();
    expect(failures).toEqual([]);
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'custom', name: 'drop back into the root caves'});
    expect(state.bank.openCalls).toEqual([]);
    expect(state.bank.deposits).toEqual([]);
});

test.each([
    {reason: 'the demon fight', stage: GT_STAGE.UNLOCKED_TRAPDOOR},
    {reason: 'a full pack', stage: GT_STAGE.DEFEATED_BLACK_DEMON, pack: essencePack()},
    {reason: 'low Agility', stage: GT_STAGE.DEFEATED_BLACK_DEMON, agility: 24}
])('Grand Tree still prepares at the stronghold bank for $reason', async ({stage, pack, agility}) => {
    const {engine} = grandTreeAtBank(stage, pack);
    if (agility) spyOn(Skills, 'level').mockImplementation(skill => skill === 'agility' ? agility : 60);
    const prepare = spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(false);
    await engine.execute();
    expect(prepare).toHaveBeenCalledTimes(1);
});

test('food caps deposit the exact item even when names collide', async () => {
    const {engine, state} = fixture([
        ...Array.from({length: 8}, (_, i) => item(333, 'Trout', i)),
        ...Array.from({length: 20}, (_, i) => item(379, 'Trout', i + 8))
    ]);
    await engine.execute();
    expect(state.bank.pack.map(i => i.id)).toEqual(Array(8).fill(333));
});

test('food caps accept the live bank Deposit 1 action label', async () => {
    const {engine, state} = fixture(Array.from({length: 28}, (_, i) => ({
        ...item(379, 'Lobster', i), ops: ['Deposit 1', 'Deposit 5', 'Deposit 10', 'Deposit All', 'Deposit X']
    })));
    await engine.execute();
    expect(state.bank.pack).toHaveLength(8);
});

test('a rum delivery does not take an unsolicited mainland bank trip', async () => {
    const {engine, state} = fixture([item(431, 'Karamjan rum', 0), ...essencePack().slice(1)]);
    state.tile = new Tile(3027, 3217, 0);
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(0);
    expect(state.attempts).toBe(1);
});

for (const tile of [
    new Tile(2821, 2920, 0), new Tile(2853, 3335, 0), new Tile(2800, 9300, 0),
    new Tile(2513, 3460, 0), new Tile(2540, 3300, 0), new Tile(2200, 3200, 0), new Tile(3280, 3020, 0)
]) {
    test(`bankless resume at ${tile.x},${tile.z} leaves the pack to the quest's own recovery step`, async () => {
        const {engine, state} = fixture();
        state.tile = tile;
        await engine.execute();
        expect(state.bank.openCalls).toHaveLength(0);
        expect(state.bank.pack).toHaveLength(28);
        expect(state.attempts).toBe(1);
    });
}

for (const status of ['notStarted', 'inProgress'] as const) {
    test(`a ${status} quest never starts on a pack its bank refused`, async () => {
        const {engine, state} = fixture();
        state.status = status;
        state.bank.accept = false;
        for (let i = 0; i < 8; i++) await engine.execute();
        expect(state.attempts).toBe(0);
        expect(engine['blocked'].get('runemysteries')?.join(' ')).toContain('inventory');
        expect(state.bank.pack).toHaveLength(28);
    });
}

function mockLegendsBank({state, rows, host}: ReturnType<typeof questAtBank>, worn: InvItemSnapshot[] = []) {
    host.makeBankRoom = AIOQuester.prototype.makeBankRoom;
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: ['Identify']})));
    spyOn(Bank, 'close').mockImplementation(async () => { state.bank.open = false; return true; });
    let generation = 1;
    spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation);
    const withdraw = spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        const index = rows.findIndex(row => row.id === id && row.count >= qty);
        if (index < 0) return false;
        rows[index].count -= qty;
        if (!rows[index].count) rows.splice(index, 1);
        for (let i = 0; i < qty; i++) state.bank.pack.push(item(id, itemName(id), state.bank.pack.length));
        generation++;
        return true;
    });
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        const clean = herbByUnidId(id)!;
        state.bank.pack[slot] = item(clean.id, clean.name, slot);
        return true;
    });
    spyOn(Input, 'invButton').mockImplementation((id, _slot, com) => {
        if (com === 1688) {
            worn.pop();
            state.bank.pack.push(item(id, itemName(id), 0));
            return true;
        }
        const count = state.bank.pack.reduce((n, row) => n + (row.id === id ? row.count : 0), 0);
        const stack = rows.find(row => row.id === id);
        if (stack) stack.count += count;
        else if (rows.length === 288) return false;
        else rows.push({...item(id, itemName(id), rows.length), count});
        state.bank.pack = state.bank.pack.filter(row => row.id !== id);
        generation++;
        return true;
    });
    return withdraw;
}

test('Legends replaces the spent orb after the dagger trade when the loadout exceeds the bank by four slots', async () => {
    const stock = [[1755, 1], [1127, 1], [1197, 2], [1785, 1], [401, 2], [1925, 5], [564, 61], [555, 867], [954, 1]];
    const f = questAtBank(legends, 276, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    Object.assign(rows.find(row => row.id === 385)!, item(373, 'Swordfish', stock.length + 1));
    state.tile = new Tile(2852, 2954, 0);
    const pack = [995, ...Array(7).fill(373), 722, 736, 736, 736, 715, 975, 1359, 716, 730, 2434, 385, 385, 1755, 1275, 727, 748, 1523];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    state.bank.pack[0].count = 1346;
    const worn = [2613, 1305, 1127, 1197, 1093].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockReturnValue(worn);
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'status').mockImplementation(name => name === legends.record.name ? 'inProgress' : 'complete');
    spyOn(legends, 'readProgress').mockImplementation(async () => ({stage: 20, flags: new Set(['told-ungadulu', 'crystals-placed:0'])}));
    engine['freshened'].add('legends');
    mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    const replace = (from: number, to: number) => {
        const slot = state.bank.pack.findIndex(row => row.id === from);
        expect(slot).toBeGreaterThanOrEqual(0);
        state.bank.pack[slot] = item(to, itemName(to), slot);
    };
    spyOn(reader, 'locs').mockImplementation(() => ['Range', 'Furnace'].map((name, id) =>
        ({id, name, typecode: id, tile: state.tile, distance: 1, ops: []})));
    let menu = false;
    spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, target) {
        if (this.id === 401 && target.name === 'Range') replace(401, 1781);
        else if (this.id === 1783 && target.name === 'Furnace') {
            replace(1783, 1925);
            replace(1781, 1775);
        } else if (this.id === 1785 && target.id === 1775) menu = true;
        else return false;
        return true;
    });
    spyOn(ChatDialog, 'isMakeMenu').mockImplementation(() => menu);
    spyOn(ChatDialog, 'makeOne').mockImplementation(async product => {
        if (!menu || product !== 'Orb') return false;
        menu = false;
        replace(1775, 567);
        return true;
    });
    const execute = questSteps.executeStep;
    const run = spyOn(questSteps, 'executeStep').mockImplementation(async (step, hops, log) => {
        if (step.kind === 'grabGround' && step.item === 'Bucket of sand') {
            expect(state.bank.pack.length).toBeLessThan(28);
            state.bank.pack.push(item(1783, step.item, state.bank.pack.length));
            return true;
        }
        if (step.kind === 'withdraw' && step.items[0].id === 564) return true;
        return execute(step, hops, log);
    });
    for (let i = 0; i < 12; i++) {
        await engine.execute();
        const step = run.mock.calls.at(-1)?.[0];
        if (report.mock.calls.length || (step?.kind === 'withdraw' && step.items[0].id === 564)) break;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(run.mock.calls.at(-1)?.[0]).toMatchObject({kind: 'withdraw', items: [{id: 564, qty: 3}]});
    expect(state.bank.pack.map(row => row.id)).toEqual([...pack.filter(id => id !== 1755), 567]);
    expect(rows.find(row => row.id === 1785)?.count).toBe(1);
    expect(rows.find(row => row.id === 1925)?.count).toBe(6);
    expect(worn.map(row => row.id)).toEqual([2613, 1305, 1127, 1197, 1093]);
});

test.each(['startup', 'provision', 'oversized stack'])('Legends banks the glassblowing pipe at Seers with Rogues purse: %s', async phase => {
    const stock = [[1359, 1], [1523, 1], [564, 64], [373, 12], [213, 1], [217, 44], [1533, phase === 'oversized stack' ? 28 : 8], [1534, 38]];
    const {engine, host, state, rows} = questAtBank(legends, 288, stock.map(([id, count], slot) =>
        ({...item(id, itemName(id), slot + 1), count})));
    state.tile = new Tile(2721, 3493, 0);
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'all').mockReturnValue([]);
    const withdraw = mockLegendsBank({engine, host, state, rows});
    const report = mock();
    host.reportQuest = report;
    if (phase === 'provision') {
        state.bank.pack = [];
        host.prepare = async () => 'working';
        for (let i = 0; i < 4 && engine['preparation']?.phase !== 'work'; i++) await engine.execute();
        expect(engine['preparation']?.phase).toBe('work');
    }
    state.bank.open = false;
    state.bank.pack = [item(1785, itemName(1785), 0)];
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => runtime.tick(request);
    try {
        for (let i = 0; i < 4 && !start.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
        if (phase === 'oversized stack') {
            expect(report).toHaveBeenCalledWith(expect.objectContaining({
                status: 'blocked', reason: 'cannot safely prepare Legends Quest: free 1 more bank slot for the loadout'
            }));
            expect(withdraw).not.toHaveBeenCalled();
            expect(state.bank.pack.map(row => row.id)).toEqual([1785]);
            return;
        }
        expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
        expect(withdraw.mock.calls).toEqual([[1533, 8], [385, 6]]);
        expect(state.bank.pack.map(row => row.id)).toEqual(Array(6).fill(385));
        expect(rows).toHaveLength(288);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[1534, 46], [1785, 1]]));
        expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'QuestGroundSupply'}), {item: 'Bucket of sand'});
    } finally {
        runtime.stop();
    }
});

test.each(['startup', 'provision', 'leftover food', 'no merge', 'unconfirmed'])('Legends banks sand at Ardougne and keeps the soda ash for smelting: %s', async phase => {
    const stock = [[1359, 1], [1523, 1], [564, 64], [1785, 1], [401, 3], [373, 12], [213, 1], [217, 44],
        [1534, 46], [1929, 1], [1925, 3], [1825, 2], [phase === 'no merge' ? 1827 : 1823, 4]];
    const fixture = questAtBank(legends, 288, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = fixture;
    rows.find(row => row.id === 385)!.count = 6;
    state.tile = new Tile(2615, 3332, 0);
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'all').mockReturnValue([]);
    const withdraw = mockLegendsBank(fixture);
    const transfer = spyOn(Input, 'useItemOnItem').mockImplementation((skin, from, _, water, to) => {
        if (state.bank.open || skin !== 1825 || water !== 1929 || state.bank.pack[from]?.id !== skin || state.bank.pack[to]?.id !== water) return false;
        if (phase === 'unconfirmed') return true;
        state.bank.pack[from] = item(1823, itemName(1823), from);
        state.bank.pack[to] = item(1925, itemName(1925), to);
        return true;
    });
    const report = mock();
    host.reportQuest = report;
    if (phase === 'provision' || phase === 'leftover food') {
        state.bank.pack = [];
        host.prepare = async () => 'working';
        for (let i = 0; i < 4 && engine['preparation']?.phase !== 'work'; i++) await engine.execute();
        expect(engine['preparation']?.phase).toBe('work');
    }
    state.bank.open = false;
    state.bank.pack = [item(1783, itemName(1783), 0)];
    if (phase === 'leftover food') {
        rows.find(row => row.id === 385)!.count -= 2;
        state.bank.pack.push(item(385, 'Shark', 1), item(385, 'Shark', 2));
    }
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => runtime.tick(request);
    try {
        for (let i = 0; i < 4 && !start.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
        if (phase === 'unconfirmed') {
            expect(transfer).toHaveBeenCalledTimes(1);
            expect(start).not.toHaveBeenCalled();
            expect(Input.invButton).not.toHaveBeenCalled();
            expect(state.bank.pack.map(row => row.id)).toEqual([1783, 1929, 1825]);
            return;
        }
        if (phase === 'no merge') {
            expect(report).toHaveBeenCalledWith(expect.objectContaining({
                status: 'blocked', step: 'banking before quest preparation',
                reason: 'cannot safely prepare Legends Quest: free 1 more bank slot for the loadout'
            }));
            expect(withdraw).not.toHaveBeenCalled();
            expect(state.bank.pack.map(row => row.id)).toEqual([1783]);
            return;
        }
        expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
        expect(transfer).toHaveBeenCalledTimes(1);
        expect(rows).toHaveLength(288);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
            [1783, 1], [1925, 4], [1823, 5], [1825, 1], [401, 2], [213, 1], [217, 44], [385, 6]
        ]));
        expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'QuestGlassSupply'}), {item: 'Soda ash'});
        expect(state.bank.pack.map(row => row.id)).toEqual([401]);
        state.bank.pack = [item(1781, itemName(1781), 0)];
        await engine.execute();
        await engine.execute();
        expect(start).toHaveBeenLastCalledWith(expect.objectContaining({name: 'QuestGlassSupply'}), {item: 'Molten glass'});
        expect(state.bank.pack.map(row => row.id)).toEqual([1781, 1783]);
        expect(rows).toHaveLength(287);
        state.bank.pack = [item(1775, itemName(1775), 0), item(1925, itemName(1925), 1)];
        await engine.execute();
        await engine.execute();
        expect(start).toHaveBeenLastCalledWith(expect.objectContaining({name: 'QuestGlassSupply'}), {item: 'Unpowered orb'});
        expect(state.bank.pack.map(row => row.id)).toEqual([1785, 1775]);
        expect(rows.find(row => row.id === 1925)?.count).toBe(5);
        expect(report).not.toHaveBeenCalled();
    } finally {
        runtime.stop();
    }
});

test('Legends resumes banking when the first waterskin transfer after each fountain refill has no effect', async () => {
    const f = questAtBank(legends, 285, [item(1925, itemName(1925), 1), item(1823, itemName(1823), 2)]);
    const {engine, host, state, rows} = f;
    const withdraw = mockLegendsBank(f);
    state.tile = new Tile(2945, 3368, 0);
    state.bank.open = false;
    state.bank.pack = [231, 231, 231, 231, 1829, 1829, 1827, 1827, 1823, 1929].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(reader, 'locs').mockReturnValue([{id: 512, name: 'Fountain', typecode: 2, ops: [], tile: VIAL_FOUNTAIN, distance: 1}]);
    spyOn(reader, 'toLocal').mockReturnValue({lx: 50, lz: 50});
    let fresh = false;
    let missedPack: number[] | undefined;
    spyOn(Input, 'useItemOnLoc').mockImplementation((id, slot) => {
        if (state.bank.open || id !== 1925 || state.bank.pack[slot]?.id !== id) return false;
        state.tile = new Tile(2949, 3380, 0);
        state.bank.pack[slot] = item(1929, itemName(1929), slot);
        fresh = true;
        return true;
    });
    spyOn(Input, 'useItemOnItem').mockImplementation((skin, from, _, water, to) => {
        if (state.bank.open || ![1825, 1827, 1829].includes(skin) || water !== 1929
            || state.bank.pack[from]?.id !== skin || state.bank.pack[to]?.id !== water) return false;
        if (fresh) {
            missedPack ??= state.bank.pack.map(row => row.id);
            fresh = false;
            return true;
        }
        state.bank.pack[from] = item(skin - 2, itemName(skin - 2), from);
        state.bank.pack[to] = item(1925, itemName(1925), to);
        return true;
    });
    const report = mock();
    host.reportQuest = report;
    host.prepare = async () => 'working';
    for (let i = 0; i < 4 && engine['preparation']?.phase !== 'work'; i++) await engine.execute();
    expect(missedPack).toEqual([231, 231, 231, 231, 1829, 1829, 1825, 1827, 1823, 1929]);
    expect(report.mock.calls).toEqual([]);
    expect(engine['preparation']?.phase).toBe('work');
    expect(withdraw).not.toHaveBeenCalled();
    expect(state.bank.pack).toEqual([]);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[231, 4], [1823, 6], [1925, 2]]));
});

test.each([
    'provision', 'restore', 'one charge', 'oversized', 'unconfirmed', 'skin only', 'interrupted first skin', 'interrupted restore',
    'interrupted after full skin', 'interrupted restore after full skin', 'missing merge'
])('Legends handles snape grass at a full bank during prayer preparation: %s', async phase => {
    const stock = [[1359, 1], [1523, 1], [564, 64], [1785, 1], [1783, 1], [401, 3], [373, 12], [213, 1], [217, 44],
        [1534, 46], [257, 179], [229, 194], [1925, 4], [1823, 5], [1825, 1], [1827, 2], [1829, 2], [1831, 2]];
    const f = questAtBank(legends, 288, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.bank.pack = [];
    state.tile = new Tile(2615, 3332, 0);
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'all').mockReturnValue([]);
    const withdraw = mockLegendsBank(f);
    host.prepare = async () => 'working';
    for (let i = 0; i < 4 && engine['preparation']?.phase !== 'work'; i++) await engine.execute();
    expect(engine['preparation']?.phase).toBe('work');
    if (phase !== 'restore') {
        Object.assign(rows.find(row => row.id === 1783)!, {id: 567, name: itemName(567)});
        rows.find(row => row.id === 401)!.count--;
        rows.find(row => row.id === 1925)!.count++;
    }
    if (phase === 'oversized') rows.find(row => row.id === 1829)!.count = 21;
    state.tile = new Tile(3012, 3359, 0);
    state.bank.open = false;
    state.bank.pack = Array.from({length: 4}, (_, slot) => item(231, itemName(231), slot));
    spyOn(reader, 'locs').mockReturnValue([{id: 512, name: 'Fountain', typecode: 2, ops: [], tile: VIAL_FOUNTAIN, distance: 1}]);
    spyOn(reader, 'toLocal').mockReturnValue({lx: 50, lz: 50});
    spyOn(Input, 'useItemOnLoc').mockImplementation((id, slot) => {
        if (state.bank.open || (id !== 1925 && id !== 229)) return false;
        const filled = id === 1925 ? 1929 : 227;
        state.bank.pack[slot] = item(filled, itemName(filled), slot);
        return true;
    });
    const interrupted = phase.startsWith('interrupted') || phase === 'missing merge';
    const afterFullSkin = phase.endsWith('after full skin');
    let interruptAgain = afterFullSkin;
    const interruptTransfer = () => {
        spyOn(EventSignal, 'pending').mockReturnValueOnce(true);
        return true;
    };
    const transfer = spyOn(Input, 'useItemOnItem').mockImplementation((skin, from, _, water, to) => {
        if (state.bank.open || ![1825, 1827, 1829].includes(skin) || water !== 1929
            || state.bank.pack[from]?.id !== skin || state.bank.pack[to]?.id !== water) return false;
        if (phase === 'unconfirmed' && skin === 1827) return true;
        if (interruptAgain && skin === 1829) {
            interruptAgain = false;
            return interruptTransfer();
        }
        const filled = phase === 'one charge' ? skin - 2 : 1823;
        state.bank.pack[from] = item(filled, itemName(filled), from);
        if (phase === 'skin only') return true;
        state.bank.pack[to] = item(1925, itemName(1925), to);
        return true;
    });
    if (interrupted) transfer.mockImplementationOnce(interruptTransfer);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({name, description: '', create: () => { throw new Error('Unexpected script start'); }}));
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const finish = mock();
    const runtime = new QuestPreparation(() => {});
    host.finish = finish;
    host.prepare = async request => {
        if (phase === 'restore') throw new Error('Interrupted after gathering snape grass');
        return runtime.tick(request);
    };
    host.preparationActivity = () => runtime.queue[0];
    try {
        for (let i = 0; i < 7 && !start.mock.calls.length && !finish.mock.calls.length && engine['preparation']; i++) {
            await engine.execute();
            if (interrupted && i === 0) {
                expect(state.bank.pack.map(row => row.id)).toEqual([231, 231, 231, 231, 1829, 1829, 1827, 1827, 1825, 1929]);
                expect(rows).toHaveLength(285);
                if (phase === 'interrupted restore') host.consumeSkip = () => true;
                if (phase === 'missing merge') Object.assign(rows.find(row => row.id === 1823)!, {id: 5001, name: 'Other'});
            }
            if (afterFullSkin && i === 1) {
                expect(state.bank.pack.map(row => row.id)).toEqual([231, 231, 231, 231, 1829, 1829, 1827, 1827, 1823, 1929]);
                expect(rows).toHaveLength(285);
                if (phase === 'interrupted restore after full skin') host.consumeSkip = () => true;
            }
            if (phase === 'unconfirmed' || phase === 'skin only') break;
        }
        if (phase === 'missing merge') {
            expect(finish).toHaveBeenCalledWith('cannot restore Legends Quest: free 2 more bank slots for the loadout');
            expect(transfer).toHaveBeenCalledTimes(1);
            expect(state.bank.pack.map(row => row.id)).toEqual([231, 231, 231, 231, 1829, 1829, 1827, 1827, 1825, 1929]);
            return;
        }
        if (phase === 'oversized') {
            expect(finish).toHaveBeenCalledWith('cannot restore Legends Quest: free 1 more bank slot for the loadout');
            expect(withdraw).not.toHaveBeenCalled();
            expect(state.bank.pack.map(row => row.id)).toEqual([231, 231, 231, 231]);
            return;
        }
        expect(finish.mock.calls).toEqual([]);
        if (phase === 'unconfirmed' || phase === 'skin only') {
            expect(transfer.mock.calls.map(([skin]) => skin)).toEqual(phase === 'skin only' ? [1829] : [1829, 1829, 1827, 1827]);
            expect(Input.invButton).not.toHaveBeenCalled();
            expect(start).not.toHaveBeenCalled();
            return;
        }
        const interruptions = afterFullSkin ? 2 : interrupted ? 1 : 0;
        expect(transfer).toHaveBeenCalledTimes(phase === 'one charge' ? 11 : 5 + interruptions);
        expect(state.bank.pack).toEqual([]);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
            [231, 4], [257, 179], [1925, phase === 'restore' ? 4 : 5], [1823, 10], [1831, 2]
        ]));
        if (phase === 'restore' || phase.startsWith('interrupted restore')) {
            if (phase === 'restore') expect(engine['blocked'].get('legends')).toEqual(['Interrupted after gathering snape grass']);
            expect(start).not.toHaveBeenCalled();
            expect(engine['preparation']).toBeNull();
            expect(rows).toHaveLength(286);
            return;
        }
        expect(runtime.queue[0]).toBe('Brew Prayer potion(3): 4 Prayer potion(3)');
        expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'PotionMaker'}), expect.objectContaining({outputId: 139, outputCount: 4}));
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[227, 4], [229, 190]]));
        expect(rows).toHaveLength(287);
    } finally {
        runtime.stop();
    }
});

function sandTrip({hp, slots, sharks, damage}: {hp: number; slots: number; sharks: number; damage: number[]}) {
    const openBank = Banking.open;
    const walk = Traversal.walkResilient;
    const stock = [[1359, 1], [1523, 1], [564, 64], [1785, 1], [373, 12], [379, 4], [401, 1]];
    const fixture = questAtBank(legends, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = fixture;
    rows.find(row => row.id === 385)!.count = sharks;
    state.tile = new Tile(2721, 3493, 0);
    state.bank.pack = [];
    mockLegendsBank(fixture);
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : 60);
    spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: ['Eat']})));
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        if (state.bank.open || id !== 385 || state.bank.pack[slot]?.id !== id) return false;
        state.bank.pack.splice(slot, 1);
        hp += 20;
        return true;
    });
    const walks: {x: number; z: number; hp: number; food: number}[] = [];
    const incidents: string[] = [];
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => runtime.tick(request);
    host.reportQuest = event => incidents.push(`${event.reason} at ${event.step}`);
    let death: ReturnType<QuestHost['consumeDeath']> = false;
    host.consumeDeath = () => death;
    spyOn(EventSignal, 'pending').mockImplementation(() => hp === 0);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(Traversal, 'walkResilient').mockImplementation(walk);
    spyOn(Traversal, 'walkTo').mockImplementation(async ({x, z, level}) => {
        walks.push({x, z, hp, food: state.bank.pack.filter(row => row.id === 385).length});
        hp -= damage[walks.length - 1] ?? 0;
        state.tile = hp === 0 ? new Tile(2490, 3217, 0) : new Tile(x, z, level);
        if (hp === 0) {
            death = {preparationStep: runtime.status};
            runtime.interrupt('player died');
        }
        return hp > 0;
    });
    spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    return {engine, state, runtime, rows, walks, incidents, openBank, hurt: (amount: number) => { hp -= amount; }};
}

test('Legends eats on the first walk to collect sand when starting at 2 HP in Seers', async () => {
    const {engine, runtime, walks, incidents} = sandTrip({hp: 2, slots: 288, sharks: 6, damage: [2]});
    try {
        for (let i = 0; i < 4 && !walks.length; i++) await engine.execute();
        expect(incidents).toEqual([]);
        expect(runtime.queue[0]).toBe('Collect Bucket of sand: 1 Bucket of sand');
        expect(walks).toEqual([{x: 2461, z: 3178, hp: 22, food: 5}]);
    } finally {
        runtime.stop();
    }
});

test('Legends eats on both sand walks when HP first drops after leaving the bank', async () => {
    const {engine, state, runtime, rows, walks, incidents, openBank, hurt} = sandTrip({hp: 40, slots: 235, sharks: 607, damage: [29, 2]});
    try {
        for (let i = 0; i < 4 && !walks.length; i++) await engine.execute();
        expect(state.tile).toEqual(new Tile(2461, 3178, 0));
        hurt(9);
        state.bank.pack.push(item(1783, 'Bucket of sand', state.bank.pack.length));
        await engine.execute();
        spyOn(Banking, 'open').mockImplementation(openBank);
        spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { state.bank.open = true; return true; });
        await engine.execute();
        expect(incidents).toEqual([]);
        expect(walks).toMatchObject([{hp: 40, food: 6}, {hp: 42, food: 4}]);
        expect(rows.find(row => row.id === 1783)?.count).toBe(1);
    } finally {
        runtime.stop();
    }
});

test('sand preparation stays at the bank at 2 HP without food', async () => {
    const fixture = questAtBank(legends, 2, []);
    fixture.rows.pop();
    fixture.state.bank.pack = [];
    mockLegendsBank(fixture);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? 2 : 60);
    spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    try {
        await expect(runtime.tick({items: [{item: 'Bucket of sand', count: 1}]})).rejects.toThrow('Need food');
        expect(Traversal.walkResilient).not.toHaveBeenCalled();
    } finally {
        runtime.stop();
    }
});

test.each(['provision', 'restore'])('Legends frees a slot for the Yanille lockpick during %s', async phase => {
    const {engine, host, state, rows} = questAtBank(legends, 287, [
        item(1359, 'Rune axe', 1), item(946, 'Knife', 2), {...item(199, 'Herb', 3), count: 3},
        {...item(249, 'Guam leaf', 4), count: 76}
    ]);
    rows.find(row => row.id === 385)!.count = 7;
    state.tile = new Tile(2946, 3369, 0);
    state.bank.pack = [item(1590, itemName(1590), 0)];
    spyOn(Quests, 'points').mockReturnValue(107);
    spyOn(Quests, 'all').mockReturnValue([]);
    const withdraw = mockLegendsBank({engine, state, rows, host});
    host.prepare = async () => 'working';
    for (let i = 0; i < 4 && engine['preparation']?.phase !== 'work'; i++) await engine.execute();
    expect(rows).toHaveLength(288);
    expect(engine['preparation']?.phase).toBe('work');

    state.tile = new Tile(2611, 3091, 0);
    state.bank.open = false;
    state.bank.pack = [946, 1523, ...Array(5).fill(385)].map((id, slot) => item(id, itemName(id), slot));
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    const finish = mock();
    host.finish = finish;
    host.prepare = async request => {
        if (phase === 'restore') throw new Error('Interrupted after collecting the lockpick');
        return runtime.tick(request);
    };
    try {
        for (let i = 0; i < 6 && !start.mock.calls.length && !finish.mock.calls.length; i++) {
            await engine.execute();
            if (engine['blocked'].has('legends')) break;
        }
        expect(finish.mock.calls).toEqual([]);
        if (phase === 'provision') {
            expect(runtime.queue[0]).toBe('Collect Glassblowing pipe: 1 Glassblowing pipe');
            expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'QuestGroundSupply'}), {item: 'Glassblowing pipe'});
            expect(withdraw.mock.calls).toEqual([[199, 3]]);
            expect(rows).toHaveLength(288);
            expect(state.bank.pack).toEqual([]);
        } else {
            expect(engine['blocked'].get('legends')).toEqual(['Interrupted after collecting the lockpick']);
            expect(engine['preparation']).toBeNull();
            expect(withdraw.mock.calls).toEqual([[199, 3], [1590, 1]]);
            expect(rows).toHaveLength(287);
            expect(state.bank.pack.map(row => row.id)).toEqual([1590]);
        }
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[946, 2], [1523, 1], [385, 12], [249, 79]]));
    } finally {
        runtime.stop();
    }
});

test.each([45, 24])('Legends makes three bank slots only with enough identifiable herbs at Herblore %i', async level => {
    const stock = [[1359, 1], [564, 64], [199, 3], [249, 76], [205, 1], [255, 245],
        [207, 1], [257, 178], [209, 2], [259, 2], [213, 1], [217, 44], [1533, 8], [1534, 38]];
    const {engine, host, state, rows} = questAtBank(legends, 287, stock.map(([id, count], slot) =>
        ({...item(id, itemName(id), slot + 1), count})));
    Object.assign(rows.find(row => row.id === 385)!, {id: 373, name: 'Swordfish', count: 11});
    rows[0].count = 816952;
    state.tile = new Tile(2946, 3369, 0);
    spyOn(Quests, 'points').mockReturnValue(107);
    state.bank.open = false;
    const pack = [995, 1590, 1591, ...Array(7).fill(385), 373];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    state.bank.pack[0].count = 8290;
    const worn = [{...item(1580, 'Ice gloves', 9), comId: 1688, ops: ['Remove']}];
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'herblore' ? level : 60);
    const withdraw = mockLegendsBank({engine, state, rows, host}, worn);
    const report = mock();
    host.reportQuest = report;
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    for (let i = 0; i < 4 && !prepare.mock.calls.length; i++) await engine.execute();
    if (level === 24) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', reason: 'cannot safely prepare Legends Quest: free 3 more bank slots for the loadout'
        }));
        expect(withdraw).not.toHaveBeenCalled();
        expect(Input.invButton).not.toHaveBeenCalled();
        return;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
        items: expect.arrayContaining([expect.objectContaining({id: 1580, count: 1}), expect.objectContaining({id: 385, count: 7})])
    }));
    expect(withdraw.mock.calls).toEqual([[205, 1], [207, 1], [209, 2]]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [995, 825242], [1590, 1], [1591, 1], [385, 7], [373, 12], [1580, 1], [255, 246], [257, 179], [259, 4]
    ]));
});

test.each([
    {slots: 288, short: 15, open: true},
    {slots: 274, short: 1, open: true},
    {slots: 288, short: 15, open: false}
])('Underground Pass keeps the loadout intact and reports $slots occupied bank slots (initially open: $open)', async ({slots, short, open}) => {
    const {engine, host, state} = questAtBank(upass, slots, [
        item(1755, 'Chisel', 1), item(590, 'Tinderbox', 2), item(857, 'Yew shortbow', 3),
        {...item(882, 'Bronze arrow', 4), count: 4}, {...item(952, 'Spade', 5), count: 2}, item(1925, 'Bucket', 6)
    ]);
    state.tile = new Tile(3252, 3420, 0);
    state.bank.open = open;
    const pack = [233, 677, 670, 2357, 2357, 693, 676, 691, 692, 1755, 669, 590];
    state.bank.pack = pack.map((id, slot) => item(id, 'Carried', slot));
    const worn = [87, 857, 1135, 1099, 1065, 89, 78].map((id, slot) =>
        new InvItem({...item(id, 'Worn', slot), count: id === 78 ? 11 : 1}));
    spyOn(Equipment, 'items').mockReturnValue(worn);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(Input.invButton).not.toHaveBeenCalled();
    expect(state.bank.pack.map(entry => entry.id)).toEqual(pack);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
        status: 'blocked', step: 'banking before quest preparation',
        reason: `cannot safely prepare Underground Pass: free ${short} more bank slot${short === 1 ? '' : 's'} for the loadout`,
        evidence: expect.objectContaining({bankKnown: true, bankItemTypes: slots, bank: expect.arrayContaining([[882, 4]])})
    }));
});

test('Underground Pass uses the last bank slot for both gold bars and merges the tinderbox', async () => {
    const {host, state, rows} = questAtBank(upass, 287, [item(590, 'Tinderbox', 1)]);
    state.tile = new Tile(3252, 3420, 0);
    state.bank.pack = [item(2357, 'Gold bar', 0), item(2357, 'Gold bar', 1), item(590, 'Tinderbox', 2)];
    const reset = new QuestBankReset();
    expect(await reset.prepare(upass, {
        journal: 'notStarted', stage: 0, inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0, tile: state.tile
    }, host.log)).toBe(true);
    expect(state.bank.pack).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(rows.find(row => row.id === 2357)?.count).toBe(2);
    expect(rows.find(row => row.id === 590)?.count).toBe(2);
});

test('Underground Pass preparation leaves the unbankable toad and deposits the ingredients behind it', async () => {
    const {state, host} = fixture([item(2875, 'Bloated toad', 0), item(1942, 'Potato', 1), item(1965, 'Cabbage', 2)]);
    state.tile = new Tile(2655, 3283, 0);
    state.bank.open = true;
    const reset = new QuestBankReset();
    expect(await reset.prepare(upass, {
        journal: 'inProgress', stage: 0, inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0, tile: state.tile
    }, host.log)).toBe(true);
    expect(state.bank.deposits).toEqual([1942, 1965]);
    expect(state.bank.pack.map(entry => entry.id)).toEqual([2875]);
    expect(reset.supplies).toEqual([]);
});

test.each(['ikov', 'grandtree', 'seaslug'] as const)('%s banks the ingredients behind an unbankable toad at Yanille', async questId => {
    const quest = {ikov, grandtree, seaslug}[questId];
    const status = questId === 'seaslug' ? 'notStarted' : 'inProgress';
    const {engine, host, state} = fixture([
        item(2875, 'Bloated toad', 0), item(1942, 'Potato', 1), item(1965, 'Cabbage', 2),
        item(2128, 'Equa leaves', 3), item(1573, 'Doogle leaves', 4)
    ]);
    state.tile = new Tile(2613, 3091, 0);
    host.pickedIds = () => new Set([questId]);
    spyOn(Quests, 'status').mockImplementation(name => name === quest.record.name ? status : 'complete');
    if (questId === 'ikov') spyOn(ikov, 'readProgress').mockImplementation(async () => ({stage: 10, flags: new Set<string>()}));
    else if (questId === 'seaslug') spyOn(seaslug, 'readProgress').mockImplementation(async () => ({stage: 0, flags: new Set<string>()}));
    else spyOn(grandtree, 'readStage').mockReturnValue(GT_STAGE.DEFEATED_BLACK_DEMON);
    spyOn(Input, 'invButton').mockImplementation(id => {
        state.bank.deposits.push(id);
        if (id !== 2875) state.bank.pack = state.bank.pack.filter(entry => entry.id !== id);
        return true;
    });
    const decide = spyOn(quest, 'decide').mockReturnValue({kind: 'wait', reason: 'ready'});
    for (let i = 0; i < 3 && !decide.mock.calls.length; i++) await engine.execute();
    expect(engine['blocked'].get(questId)).toBeUndefined();
    expect(state.bank.deposits).toEqual([1942, 1965, 2128, 1573]);
    expect(state.bank.pack.map(entry => entry.id)).toEqual([2875]);
    expect(decide).toHaveBeenCalled();
});

test('refused generic spillover deposits have a bounded retry count', async () => {
    const {engine, state} = fixture([item(1436, 'Rune essence', 0)]);
    runemysteries.ownsInventory = false;
    state.bank.accept = false;
    for (let i = 0; i < 8; i++) await engine.execute();
    expect(state.attempts).toBe(0);
    expect(engine['blocked'].get('runemysteries')?.join(' ')).toContain('inventory');
    expect(state.bank.openCalls).toHaveLength(3);
});

test('a restart on the Underground Pass tunnel shelf selects the horn recovery step with a depleted pack', async () => {
    const {engine, host, state} = fixture([item(UP_ITEM.RAILING.id, 'Piece of railing', 0)]);
    state.tile = new Tile(2371, 9666, 0);
    host.pickedIds = () => new Set(['runemysteries', 'upass']);
    host.prepare = async () => 'ready';
    const bank = spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(false);
    spyOn(Quests, 'status').mockImplementation(name =>
        name === upass.record.name || name === runemysteries.record.name ? 'inProgress' : 'complete');
    spyOn(upass, 'readProgress').mockImplementation(async () => ({stage: 3, flags: new Set<string>()}));
    const decide = upass.decide;
    const steps: string[] = [];
    spyOn(upass, 'decide').mockImplementation(snap => {
        const step = decide(snap);
        if (step.kind === 'custom') steps.push(step.name);
        return {kind: 'custom', name: 'resume', run: async () => true};
    });
    await engine.execute();
    expect(steps).toEqual(['return through the unicorn tunnel']);
    expect(bank).not.toHaveBeenCalled();
    expect(state.bank.openCalls).toEqual([]);
});
