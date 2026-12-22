import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { cooksassistant } from '#/bot/api/ai/quests/defs/cooksassistant.js';
import { digsite } from '#/bot/api/ai/quests/defs/digsite/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestModule, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { GT_STAGE } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { ikov } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { seaslug } from '#/bot/api/ai/quests/defs/seaslug/index.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_ITEM } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import * as questSteps from '#/bot/api/ai/quests/exec/steps.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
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
