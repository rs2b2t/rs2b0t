import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { chompybird } from '#/bot/api/ai/quests/defs/chompybird/index.js';
import { cooksassistant } from '#/bot/api/ai/quests/defs/cooksassistant.js';
import { deathplateau } from '#/bot/api/ai/quests/defs/deathplateau/index.js';
import { isSpoil } from '#/bot/api/ai/quests/defs/digsite/common.js';
import { digsite } from '#/bot/api/ai/quests/defs/digsite/index.js';
import { familycrest } from '#/bot/api/ai/quests/defs/familycrest/index.js';
import { fightarena } from '#/bot/api/ai/quests/defs/fightarena/index.js';
import { fremenniktrials, FT_STAGE } from '#/bot/api/ai/quests/defs/fremenniktrials/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestModule, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { CB_STAGE } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { GT_STAGE } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { hazeelcult } from '#/bot/api/ai/quests/defs/hazeelcult.js';
import { heroquest } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { ikov } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { scorpcatcher } from '#/bot/api/ai/quests/defs/scorpcatcher/index.js';
import { seaslug } from '#/bot/api/ai/quests/defs/seaslug/index.js';
import { sheepherder } from '#/bot/api/ai/quests/defs/sheepherder/index.js';
import { tbwt } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { resetGangCache, shieldofarrav, SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { tribaltotem } from '#/bot/api/ai/quests/defs/tribaltotem.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_ITEM } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { vampireslayer } from '#/bot/api/ai/quests/defs/vampireslayer.js';
import { watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import * as gutanoth from '#/bot/api/ai/quests/defs/watchtower/gutanoth.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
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
import BrimhavenAgility from '#/bot/scripts/BrimhavenAgility/BrimhavenAgility.js';
import { ARENA_ENTRANCE, PILLARS } from '#/bot/scripts/BrimhavenAgility/BrimhavenAgilityLogic.js';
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

test('Ikov leaves the Brimhaven pit before routing its first bank scan on resume', async () => {
    const {host, state} = fixture([item(2996, itemName(2996), 0), {...item(995, 'Coins', 1), count: 30}]);
    state.tile = new Tile(2786, 9545, 0);
    const report = mock();
    host.reportQuest = report;
    host.pickedIds = () => new Set(['ikov']);
    const engine = new QuestEngine(Object.assign(new AIOQuester(), host));
    spyOn(Quests, 'status').mockImplementation(name => name === ikov.record.name ? 'inProgress' : 'complete');
    spyOn(ikov, 'readProgress').mockImplementation(async () => ({stage: 30, flags: new Set<string>()}));
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    const surface = Tile.from(ARENA_ENTRANCE);
    const leave = spyOn(BrimhavenAgility.prototype, 'leaveArena').mockImplementation(async () => {
        state.tile = state.tile.level === 0 ? Tile.from({...PILLARS[24], level: 3}) : surface;
    });
    const paths = spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => surface.equals(from)
        ? {ok: true, cost: surface.distanceTo(to), waypoints: [], hops: [], expanded: 1}
        : {ok: false, reason: 'unreachable', expanded: 48});
    spyOn(Banking, 'open').mockImplementation(async () => {
        state.bank.open = state.tile.equals(surface);
        return state.bank.open;
    });
    spyOn(reader, 'bankItems').mockReturnValue([item(857, itemName(857), 0)]);
    await engine.execute();
    expect(leave).toHaveBeenCalledTimes(2);
    expect(paths).not.toHaveBeenCalled();
    await engine.execute();
    expect(paths.mock.calls[0]?.[0]).toEqual(surface);
    expect(engine.bankedCount(857)).toBe(1);
    expect(report).not.toHaveBeenCalled();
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
    if (quest.readProgress) spyOn(quest, 'readProgress').mockImplementation(async () => ({stage: 0, flags: new Set<string>()}));
    else if (quest.readStage) spyOn(quest, 'readStage').mockImplementation(async () => 0);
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

test.each(['Shantay', 'Draynor', 'neither', 'interrupted'])('Vampire Slayer startup banking at Shantay (%s)', async outcome => {
    const openBank = Banking.open;
    const {engine, host, state, rows} = questAtBank(vampireslayer, 157, [item(1917, 'Beer', 1)]);
    const shantay = new Tile(3308, 3120);
    const draynor = new Tile(3093, 3243);
    state.tile = shantay;
    const pack = [995, 1848, 1839, 1845, 806, 1841, 1844, 1846, 1843, ...Array<number>(6).fill(1971), 2347];
    state.bank.pack = pack.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 995 ? 785 : id === 806 ? 6 : 1}));
    const report = mock();
    host.reportQuest = report;
    let dialogue = false;
    let sent = false;
    spyOn(Banking, 'open').mockImplementation(openBank);
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        if (draynor.equals(tile) && outcome === 'neither') return false;
        state.tile = Tile.from(tile);
        dialogue = false;
        return true;
    });
    spyOn(reader, 'locs').mockImplementation(() => state.tile.equals(shantay)
        ? [{id: 2693, name: 'Shantay chest', typecode: 0, ops: ['Open'], tile: shantay.translate(1, 0), distance: 1}]
        : [{id: 2213, name: 'Bank booth', typecode: 0, ops: ['Use-quickly'], tile: draynor.translate(-1, 0), distance: 1}]);
    spyOn(reader, 'toLocal').mockReturnValue({lx: 50, lz: 50});
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        dialogue = state.tile.equals(shantay);
        sent = false;
        state.bank.open = state.tile.equals(draynor);
        return true;
    });
    spyOn(reader, 'modals').mockImplementation(() => ({
        main: state.bank.open ? 5292 : -1, side: state.bank.open ? 5063 : -1, chat: dialogue ? 1 : -1
    }));
    spyOn(reader, 'chatContinueComId').mockImplementation(() => dialogue && !sent ? 2 : -1);
    spyOn(reader, 'chatModalTexts').mockImplementation(() => dialogue ? ['You open the bank.', 'Click here to continue'] : []);
    const resume = spyOn(Input, 'continueDialog').mockImplementation(() => {
        sent = true;
        state.bank.open = outcome === 'Shantay';
        dialogue = !state.bank.open;
        return true;
    });
    spyOn(EventSignal, 'pending').mockImplementation(() => outcome === 'interrupted' && sent);
    for (let i = 0; i < 4 && state.bank.pack.length && !report.mock.calls.length; i++) await engine.execute();
    expect(resume).toHaveBeenCalled();
    if (outcome === 'interrupted') {
        expect(walk.mock.calls.map(([tile]) => tile)).toEqual([shantay]);
        expect(report).not.toHaveBeenCalled();
        expect(Input.invButton).not.toHaveBeenCalled();
        return;
    }
    if (outcome === 'neither') {
        expect(walk.mock.calls.filter(([tile]) => draynor.equals(tile))).toHaveLength(3);
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', step: 'banking the pack to nothing',
            reason: 'could not prepare inventory: bank unreachable or deposit refused'
        }));
        expect(Input.invButton).not.toHaveBeenCalled();
        expect(state.bank.pack.map(row => row.id)).toEqual(pack);
        return;
    }
    expect(report.mock.calls.map(([event]) => [event.step, event.reason, event.evidence.dialogue])).toEqual([]);
    expect(state.tile).toEqual(outcome === 'Shantay' ? shantay : draynor);
    expect(state.bank.pack).toEqual([]);
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining([...new Set(pack)]));
});

test.each(['late', 'missing'])('Ikov waits for the Seers bank to close before restoring after a stalled deposit (%s acknowledgement)', async outcome => {
    const {engine, host, state, rows} = questAtBank(ikov, 265, [item(946, 'Knife', 1), {...item(1517, 'Maple logs', 2), count: 1269}]);
    state.tile = new Tile(2721, 3493, 0);
    state.bank.pack = [];
    const reset = new QuestBankReset();
    engine['runningId'] = 'ikov';
    engine['preparation'] = {id: 'ikov', request: {}, reset, phase: 'bank', tries: 0};
    const session = Symbol();
    let generation = 0;
    const now = spyOn(Date, 'now').mockReturnValue(100000);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({session, generation}));
    spyOn(actions, 'closeModal').mockImplementation(() => {
        state.bank.open = false;
        if (generation) generation++;
        return true;
    });
    const deposit = spyOn(Input, 'invButton').mockImplementation(id => {
        if (!generation) return true;
        rows.find(row => row.id === id)!.count += state.bank.pack.filter(row => row.id === id).length;
        state.bank.pack = state.bank.pack.filter(row => row.id !== id);
        return true;
    });
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => {
        if (!state.bank.pack.length) state.bank.pack = [item(946, 'Knife', 0), ...Array.from({length: 27}, (_, i) => item(1517, 'Maple logs', i + 1))];
        return runtime.tick(request);
    };
    const finish = mock();
    host.finish = finish;
    try {
        for (let tick = 0; tick < 3; tick++) {
            now.mockReturnValue(100000 + tick * 6000);
            await engine.execute();
        }
        expect(engine['preparation']?.error).toContain('attempt 3/3: Inventory did not empty at the bank. Waiting for bank close acknowledgement');
        expect(Bank.closePending()).toBe(true);
        state.bank.openCalls.length = 0;
        await engine.execute();
        expect(state.bank.openCalls).toHaveLength(0);
        expect(deposit).toHaveBeenCalledTimes(1);
        if (outcome === 'late') generation++;
        await engine.execute();
        if (outcome === 'missing') {
            expect(finish).toHaveBeenCalledWith('cannot restore Temple of Ikov: waiting for bank close acknowledgement');
            expect(state.bank.pack).toHaveLength(28);
            expect(reset.pending).toBe(true);
            expect(state.bank.openCalls).toHaveLength(0);
            expect(deposit).toHaveBeenCalledTimes(1);
        } else {
            expect(finish).not.toHaveBeenCalled();
            expect(reset.pending).toBe(false);
            expect(state.bank.pack).toEqual([]);
            expect(rows.find(row => row.id === 946)?.count).toBe(2);
            expect(rows.find(row => row.id === 1517)?.count).toBe(1296);
            expect(engine['blocked'].get('ikov')?.[0]).toContain('attempt 3/3');
            expect(deposit).toHaveBeenCalledTimes(3);
        }
    } finally {
        runtime.stop();
        generation++;
        await Bank.close();
    }
});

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

test.each([
    {slots: 288, partiallyBanked: true, short: 4},
    {slots: 284, partiallyBanked: true, short: 0},
    {slots: 287, partiallyBanked: false, short: 4},
    {slots: 284, partiallyBanked: false, short: 1},
    {slots: 283, partiallyBanked: false, short: 0}
])('Ikov accounts for the boots kit when banking Underground Pass spillover at $slots occupied slots (partially banked: $partiallyBanked)', async ({slots, partiallyBanked, short}) => {
    const stock = [[560, 247], [554, 3584], [882, 202], [855, 1], [2313, 6], [145, 869],
        [952, 1], [1925, 193], [590, 191], [946, 1], [33, 1], [86, 1], [857, 5], [1161, 4]];
    if (partiallyBanked) stock.push([1486, 1]);
    const f = questAtBank(ikov, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2655, 3283, 0);
    state.food = 'Lobster';
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 17});
    rows[0].count = partiallyBanked ? 50859330 : 50858405;
    const pack = [[954], [954], [882, 9], [590], [952], [1925], [855], [2313], [2313],
        [1409], [1494], [145], [127], [1033], [1035], [1495], [560, 15], [554, 30]];
    if (!partiallyBanked) pack.unshift([995, 925], [1486]);
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    const worn = [1161, 1305, 1127, 1079].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockReturnValue(worn.map(row => new InvItem(row)));
    const withdraw = mockLegendsBank(f, worn);
    spyOn(Quests, 'status').mockImplementation(name => name === ikov.record.name ? 'inProgress' : 'complete');
    spyOn(ikov, 'readProgress').mockImplementation(async () => ({stage: 10, flags: new Set<string>()}));
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 5 && !report.mock.calls.length && state.bank.pack.some(row => row.id === 954); i++) await engine.execute();
    if (!short) {
        expect(report.mock.calls).toEqual([]);
        expect(state.bank.pack.map(row => row.id)).toEqual(partiallyBanked ? [590, 855, 946, 33, 86] : [995, 590, 855, 946, 33, 86]);
        expect(rows).toHaveLength(288);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[954, 2], [1409, 1], [2313, 8], [560, 262]]));
        return;
    }
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([
        ['blocked', 'banking spillover', short === 1 ? 'free 1 more bank slot for the spillover' : 'free 4 more bank slots for the spillover']
    ]);
    expect(state.bank.pack.map(row => [row.id, row.count])).toEqual(pack.map(([id, count = 1]) => [id, count]));
    expect(state.bank.openCalls).toHaveLength(1);
    expect(withdraw).not.toHaveBeenCalled();
    expect(Input.invButton).not.toHaveBeenCalled();
    expect(state.bank.open).toBe(false);
});

test('Ikov resumes at a full Ardougne bank by swapping wizard boots for the knife', async () => {
    const {engine, host, state, rows} = ikovAtBank(288);
    state.tile = new Tile(2615, 3332, 0);
    state.food = 'Lobster';
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 19});
    const pack = [995, ...Array(6).fill(379), 86, 2579];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    state.bank.pack[0].count = 1000;
    spyOn(Quests, 'status').mockImplementation(name => name === ikov.record.name ? 'inProgress' : 'complete');
    spyOn(ikov, 'readProgress').mockImplementation(async () => ({stage: 10, flags: new Set<string>()}));
    const report = mock();
    host.reportQuest = report;
    const decide = spyOn(ikov, 'decide');
    for (let i = 0; i < 4 && !decide.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    const snap = decide.mock.calls[0][0];
    expect(snap.bankIds?.size).toBe(288);
    expect(snap.bankIds?.get(2579)).toBe(1);
    expect(snap.invIds).toEqual(new Map([[995, 1000], [379, 6], [86, 1], [946, 1]]));
    expect(state.bank.pack.map(row => row.id)).toEqual([995, 379, 379, 379, 379, 379, 379, 86, 946, 33]);
});

test.each([
    {slots: 288, kept: [1127, 423, 430, 1079]},
    {slots: 286, kept: [423, 430]},
    {slots: 284, kept: []}
])('Hazeel Cult provisions after Biohazard with $slots occupied bank slots', async ({slots, kept}) => {
    const {engine, host, state, rows} = questAtBank(hazeelcult, slots, [item(425, 'Pigeon cage', 1)]);
    state.tile = new Tile(2615, 3332, 0);
    state.food = 'Shark';
    const pack = [1127, 423, 430, 1079];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const report = mock();
    host.reportQuest = report;
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    for (let i = 0; i < 4 && !withdraw.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(rows.filter(row => pack.includes(row.id)).map(row => row.id)).toEqual(pack.filter(id => !kept.includes(id)));
    expect(withdraw.mock.calls).toEqual([['Coins', 1000], ['Shark', 6]]);
});

test.each([
    {quest: hazeelcult, tile: new Tile(2615, 3332, 0), sharks: 45096, food: 6},
    {quest: hazeelcult, tile: new Tile(2615, 3332, 0), sharks: 5, food: 6},
    {quest: sheepherder, tile: new Tile(2655, 3283, 0), sharks: 45344, food: 4},
    {quest: sheepherder, tile: new Tile(2655, 3283, 0), sharks: 3, food: 4}
])('$quest.record.name checks a closed full bank with $sharks sharks before resetting the loadout', async ({quest, tile, sharks, food}) => {
    const {engine, host, state, rows} = questAtBank(quest, 288, [{...item(890, itemName(890), 1), count: 7775}]);
    rows.find(row => row.id === 385)!.count = sharks;
    state.tile = tile;
    state.bank.open = false;
    state.food = 'Shark';
    const pack = [1127, 423, 430, 1079];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const worn = [1506, 616, 1303, 426, 428, 3105, 890].map((id, slot) =>
        new InvItem({...item(id, itemName(id), slot), count: id === 890 ? 197 : 1}));
    spyOn(Equipment, 'items').mockReturnValue(worn);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    const report = mock();
    host.reportQuest = report;
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    for (let i = 0; i < 5 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(Input.invButton).not.toHaveBeenCalled();
    if (sharks < food) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', step: 'banking before quest preparation',
            reason: `cannot safely prepare ${quest.record.name}: free 10 more bank slots for the loadout`
        }));
        expect(withdraw).not.toHaveBeenCalled();
        return;
    }
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(withdraw.mock.calls).toEqual([['Coins', 1000], ['Shark', food]]);
});

test.each([
    {pack: [423, 431], ready: true},
    {pack: [423], ready: false}
])('Hazeel Cult keeps the bank closed with rum or an incomplete pack (ready: $ready)', async ({pack, ready}) => {
    const {engine, state} = questAtBank(hazeelcult, 288, []);
    state.bank.open = false;
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(ready);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(0);
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
});

test('Hazeel Cult leaves banked gear alone and blocks on an unrelated key at a full bank', async () => {
    const {engine, state, rows} = questAtBank(hazeelcult, 288, [item(1127, 'Rune platebody', 1)]);
    state.bank.pack = [item(275, 'Key', 0)];
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(engine['blocked'].get('hazeelcult')?.join(' ')).toContain('inventory');
    expect(state.bank.pack.map(row => row.id)).toEqual([275]);
    expect(rows[1].id).toBe(1127);
});

test.each([
    {slots: 288, kept: [1127, 423, 430, 1079]},
    {slots: 286, kept: [423, 430]},
    {slots: 284, kept: []}
])('Tribal Totem reaches the ferry fare withdrawal after Biohazard with $slots occupied bank slots', async ({slots, kept}) => {
    const {engine, host, state, rows} = questAtBank(tribaltotem, slots, [item(425, 'Pigeon cage', 1)]);
    state.tile = new Tile(2655, 3283, 0);
    const pack = [1127, 423, 430, 1079];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const report = mock();
    host.reportQuest = report;
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    for (let i = 0; i < 4 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(rows.filter(row => pack.includes(row.id)).map(row => row.id)).toEqual(pack.filter(id => !kept.includes(id)));
    expect(withdraw.mock.calls).toEqual([['Coins', 1000]]);
});

test.each([
    {slots: 288, kept: [1494, 1033, 1035, 857]},
    {slots: 286, kept: [1494, 1033]},
    {slots: 284, kept: []}
])('Hero reaches the coin withdrawal after Underground Pass with $slots occupied bank slots', async ({slots, kept}) => {
    const f = questAtBank(heroquest, slots, [
        {...item(560, 'Death rune', 1), count: 142113}, {...item(554, 'Fire rune', 2), count: 180414}
    ]);
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2655, 3283, 0);
    state.food = 'Shark';
    rows.find(row => row.id === 385)!.count = 48302;
    const pack = [[1494], [1033], [1035], [560, 15], [554, 30], [385], [385], [385], [857]];
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    const worn = [1303, 1127, 1079].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockReturnValue(worn.map(row => new InvItem(row)));
    const withdraw = mockLegendsBank(f, worn).mockResolvedValue(true);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(withdraw.mock.calls).toEqual([[995, 10000]]);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(rows).toHaveLength(288);
    expect(rows.slice(slots).map(row => row.id)).toEqual([1494, 1033, 1035, 857].filter(id => !kept.includes(id)));
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[560, 142128], [554, 180444], [385, 48305]]));
});

test.each([288, 281])('Hero banks both ropes and Iban\'s staff at Ardougne with %i occupied slots', async slots => {
    const stock = [[560, 247], [554, 3584], [882, 202], [855, 1], [2313, 6], [145, 869],
        [952, 1], [1925, 193], [590, 191], [1591, 1], [1590, 1], [307, 1]];
    const f = questAtBank(heroquest, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2655, 3283, 0);
    state.food = 'Lobster';
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 17});
    rows[0].count = 50859330;
    const pack = [[954], [954], [882, 9], [590], [952], [1925], [855], [2313], [2313],
        [1409], [1494], [145], [127], [1033], [1035], [1495], [560, 15], [554, 30]];
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    const worn = [1161, 1305, 1127, 1079].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockReturnValue(worn.map(row => new InvItem(row)));
    const withdraw = mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && state.bank.pack.some(row => row.id === 1409) && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [954, 2], [1409, 1], [127, 1], [2313, 8], [560, 262], [554, 3614]
    ]));
    expect(state.bank.pack.map(row => row.id).sort((a, b) => a - b)).toEqual(slots === 288 ? [307, 1033, 1035, 1494, 1495, 1590, 1591] : []);
    withdraw.mockResolvedValue(true);
    await engine.execute();
    expect(withdraw).toHaveBeenLastCalledWith(995, 10000);
});

function afterDigsite(quest: QuestModule, slots: number, lobsters = 9) {
    const stock = [[590, 191], [1755, 1], [952, 2], [1161, 4], [1275, 1], [882, 211], [843, 1], [453, 453]];
    if (quest === heroquest) stock.push([1590, 1], [307, 1], [1591, 1]);
    if (quest === ikov) stock.push([946, 1], [33, 1], [86, 1], [857, 5]);
    const f = questAtBank(quest, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {state, rows} = f;
    rows[0].count = 50854330;
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: lobsters});
    state.tile = new Tile(3252, 3420, 0);
    const pack = [233, 995, 2357, 2357, 677, 670, 693, 1625, 1625, 1625, 1625, 379, 379, 379, 379,
        1494, 127, 1033, 1035, 1495, 676, 691, 692, 1755, 669, 590];
    state.bank.pack = pack.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 995 ? 5009 : 1}));
    const worn = [1161, 1305, 1127, 1079].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockReturnValue(worn.map(row => new InvItem(row)));
    if (quest === regicide) spyOn(Quests, 'status').mockImplementation(name => name === regicide.record.name ? 'inProgress' : 'complete');
    mockLegendsBank(f, worn);
    return {...f, pack};
}

test.each([
    {slots: 288, open: true},
    {slots: 288, open: false},
    {slots: 277, open: true},
    {slots: 276, open: true}
])('Ikov checks the entire Digsite pack on resume with $slots occupied bank slots (open: $open)', async ({slots, open}) => {
    const {engine, host, state, rows, pack} = afterDigsite(ikov, slots);
    state.bank.open = open;
    state.food = 'Lobster';
    spyOn(Quests, 'status').mockImplementation(name => name === ikov.record.name ? 'inProgress' : 'complete');
    spyOn(ikov, 'readProgress').mockReturnValue(Promise.resolve({stage: 10, flags: new Set<string>()}));
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && !report.mock.calls.length && state.bank.pack.some(row => row.id === 677); i++) await engine.execute();
    if (slots === 276) {
        expect(report).not.toHaveBeenCalled();
        expect(state.bank.pack.map(row => row.id)).toEqual([995, 379, 379, 379, 379, 590, 946, 33, 86]);
        expect(rows).toHaveLength(288);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[1755, 2], [2357, 2], [1625, 4]]));
    } else {
        const reason = slots === 288 ? 'free 12 more bank slots for the spillover' : 'free 1 more bank slot for the spillover';
        expect(report.mock.calls.map(([event]) => [event.stage, event.status, event.step, event.reason])).toEqual([
            [10, 'blocked', 'banking spillover', reason]
        ]);
        expect(state.bank.pack.map(row => row.id)).toEqual(pack);
        expect(Input.invButton).not.toHaveBeenCalled();
        expect(Bank.withdrawXById).not.toHaveBeenCalled();
    }
    expect(state.bank.openCalls).toHaveLength(1);
    expect(state.bank.open).toBe(false);
});

test.each([288, 273])('Hero banks gold bars and opals after Digsite with %i occupied bank slots', async slots => {
    const {engine, host, state, rows} = afterDigsite(heroquest, slots);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && state.bank.pack.some(row => row.id === 2357) && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([]);
    expect(state.bank.openCalls).toHaveLength(1);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [995, 50859339], [379, 13], [1755, 2], [590, 192], [2357, 2], [1625, 4], [127, 1]
    ]));
    expect(state.bank.pack.map(row => row.id)).toEqual(slots === 288
        ? [233, 677, 670, 693, 1494, 1033, 1035, 1495, 676, 691, 692, 669, 1590, 307, 1591] : []);
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'withdraw', items: [{id: 995, qty: 10000}]});
});

test('Hero leaves the tools banked if the Digsite pack cannot merge into existing stacks', async () => {
    const {engine, state, pack} = afterDigsite(heroquest, 288);
    spyOn(Input, 'invButton').mockReturnValue(false);
    await engine.execute();
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(1);
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(Bank.withdrawXById).not.toHaveBeenCalled();
    expect(state.bank.open).toBe(false);
});

test.each([9, 4, 3])('Regicide checks the closed bank for %i lobsters before resetting the Digsite loadout', async lobsters => {
    const {engine, host, state, pack} = afterDigsite(regicide, 288, lobsters);
    state.bank.open = false;
    const progress = spyOn(regicide, 'readProgress').mockReturnValue(Promise.resolve(undefined));
    const report = mock();
    host.reportQuest = report;
    const steps: string[] = [];
    host.noteState = (_rows, _id, step) => { steps.push(step); };
    for (let i = 0; i < 5 && !report.mock.calls.length && !steps.includes('Regicide journal stage unavailable'); i++) {
        await engine.execute();
    }
    expect(engine.bankedCount(379)).toBe(lobsters);
    if (lobsters < 4) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            stage: null, status: 'blocked', step: 'banking before quest preparation',
            reason: 'cannot safely prepare Regicide: free 18 more bank slots for the loadout',
            evidence: expect.objectContaining({bankKnown: true, bankItemTypes: 288})
        }));
    } else {
        expect(report.mock.calls.map(([event]) => [event.stage, event.step, event.reason])).toEqual([]);
        expect(steps).toContain('Regicide journal stage unavailable');
        expect(state.bank.openCalls).toHaveLength(1);
        progress.mockReturnValue(Promise.resolve({stage: 1, flags: new Set<string>()}));
        await engine.execute();
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            stage: 1, status: 'blocked', reason: 'free 10 more bank slots for the deposit'
        }));
    }
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(Input.invButton).not.toHaveBeenCalled();
});

test.each([288, 279, 278])('Regicide stage 1 checks the Digsite deposit once with %i occupied bank slots', async slots => {
    const {engine, host, state, rows, pack} = afterDigsite(regicide, slots);
    spyOn(regicide, 'readProgress').mockReturnValue(Promise.resolve({stage: 1, flags: new Set<string>()}));
    engine['refreshBankCounts']();
    state.bank.open = false;
    engine['freshened'].add('regicide');
    host.automaticRecovery = () => true;
    const report = mock();
    host.reportQuest = report;
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(1);
    expect(state.bank.open).toBe(false);
    expect(engine['recovery']).toBeNull();
    if (slots === 278) {
        expect(report).not.toHaveBeenCalled();
        expect(rows).toHaveLength(288);
        expect(state.bank.pack.map(row => row.id)).toEqual([233, 995, 379, 379, 379, 379, 1494, 1033, 1035, 1495, 590]);
        return;
    }
    const reason = slots === 288 ? 'free 10 more bank slots for the deposit' : 'free 1 more bank slot for the deposit';
    expect(engine['blocked'].get('regicide')).toEqual([reason]);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({status: 'blocked', reason}));
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(rows).toHaveLength(slots);
});

test.each([
    {slots: 288, ranged: 50, ropes: 0, bow: 861},
    {slots: 288, ranged: 40, ropes: 0, bow: 843, cachedBows: [[857, 5], [847, 58], [849, 64], [843, 1], [2883, 1]]},
    {slots: 288, ranged: 25, ropes: 2, bow: 841},
    {slots: 281, ranged: 50, ropes: 0, bow: 861}
])('Regicide provisions after Underground Pass with $slots occupied bank slots and $ranged Ranged', async ({slots, ranged, ropes, bow, cachedBows}) => {
    const stock = [[560, 247], [554, 3584], [882, 202], [855, 1], [2313, 6], [145, 869],
        [952, 1], [1925, 193], [590, 191], [233, 1], [453, 453], [1275, 1], [1271, 4], [1273, 1],
        [841, 380], [861, 1], [1897, 1], [1891, 137], [2309, 5], [1486, 1]];
    stock.push(...cachedBows ?? [[857, 1]]);
    const f = questAtBank(regicide, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'ranged' ? ranged : 60);
    state.tile = new Tile(2655, 3283, 0);
    rows[0].count = 50859330;
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 17});
    if (cachedBows) {
        engine['refreshBankCounts']();
        state.bank.open = false;
    }
    const pack = [[954], [954], [882, 9], [590], [952], [1925], [855], [2313], [2313],
        [1409], [1494], [145], [127], [1033], [1035], [1495], [560, 15], [554, 30]];
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    const worn = [1161, 1305, 1127, 1079].map((id, slot) => item(id, itemName(id), slot));
    spyOn(Equipment, 'items').mockReturnValue(worn.map(row => new InvItem(row)));
    mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && state.bank.pack.some(row => row.id === 1409) && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [1409, 1], [127, 1], [2313, 8], [882, 211], [560, 262], [554, 3614]
    ]));
    if (slots === 288) expect(state.bank.pack.map(row => row.id)).toEqual(expect.arrayContaining([1494, 1033, 1035, 1495]));
    expect(state.bank.pack.filter(row => row.id === 954)).toHaveLength(ropes);
    expect(rows.find(row => row.id === 954)?.count ?? 0).toBe(2 - ropes);
    if (slots === 281) expect(state.bank.pack).toEqual([]);
    const execute = questSteps.executeStep;
    const steps: QuestStep[] = [];
    spyOn(questSteps, 'executeStep').mockImplementation(async (step, hops, log) => {
        steps.push(step);
        if (step.kind === 'buy') {
            expect(['Ball of wool', 'Rope']).toContain(step.item);
            const id = step.item === 'Ball of wool' ? 1759 : 954;
            if (!state.bank.pack.some(row => row.id === 995)) state.bank.pack.push({...item(995, 'Coins', state.bank.pack.length), count: 1000});
            for (let i = 0; i < step.qty; i++) state.bank.pack.push(item(id, itemName(id), state.bank.pack.length));
            return true;
        }
        if (step.kind === 'withdraw' && step.items[0]?.id === 882) {
            const {qty} = step.items[0];
            rows.find(row => row.id === 882)!.count -= qty;
            state.bank.pack.push({...item(882, 'Bronze arrow', state.bank.pack.length), count: qty});
            return true;
        }
        return step.kind === 'custom' || execute(step, hops, log);
    });
    for (let i = 0; i < 24 && steps.at(-1)?.kind !== 'custom' && !report.mock.calls.length; i++) await engine.execute();
    expect(steps[0]).toMatchObject({kind: 'buy', item: 'Ball of wool', qty: 4});
    expect(steps.at(-1)).toMatchObject({kind: 'custom', name: "wait for the King's messenger"});
    expect(state.bank.pack.filter(row => row.id === 954)).toHaveLength(3);
    expect(state.bank.pack.map(row => row.id)).toContain(bow);
    expect(state.bank.pack.length).toBeLessThanOrEqual(25);
});

function afterHorror(quest: QuestModule, slots: number) {
    const stock = [229, 882, 139, 556, 555, 557, 554, 560, 562, 558];
    const {engine, host, state, rows} = questAtBank(quest, slots, stock.map((id, i) =>
        ({...item(id, itemName(id), i + 1), count: 1000})));
    state.tile = new Tile(2586, 3419, 0);
    state.food = 'Shark';
    const pack = [
        [3848, 1], [229, 1], [3841, 1], [882, 4], [279, 1], [284, 1], [1127, 1], [423, 1], [430, 1],
        [1079, 1], [285, 1], [3105, 1], [1303, 1], [139, 1], [556, 253], [555, 107], [557, 107],
        [554, 129], [560, 58], [562, 65], ...Array.from({length: 5}, () => [385, 1])
    ];
    state.bank.pack = pack.map(([id, count], slot) => ({...item(id, itemName(id), slot), count}));
    spyOn(Equipment, 'items').mockReturnValue([1506, 1478, 1393, 426, 428, 890].map((id, slot) =>
        new InvItem({...item(id, itemName(id), slot), count: id === 890 ? 197 : 1})));
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(quest === chompybird);
    const report = mock();
    host.reportQuest = report;
    return {engine, report, state, rows};
}

test.each([
    {slots: 288, kept: [1127, 1079, 1303, 1591, 177, 1590]},
    {slots: 285, kept: [1127, 1079, 1303]}
])('Chompy Bird reaches the melee kit after Scorpion Catcher with $slots occupied bank slots', async ({slots, kept}) => {
    const {engine, host, state, rows} = questAtBank(chompybird, slots, []);
    state.tile = new Tile(2945, 3368, 0);
    state.food = 'Shark';
    const pack = [1127, 1079, 1303, 995, 1591, 385, 385, 385, 385, 177, 1590];
    state.bank.pack = pack.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 995 ? 1416 : 1}));
    const report = mock();
    host.reportQuest = report;
    const equip = spyOn(Equipment, 'equip').mockResolvedValue(true);
    for (let i = 0; i < 4 && !equip.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([]);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(rows.slice(slots).map(row => row.id)).toEqual(slots === 288 ? [] : [1591, 177, 1590]);
    expect(equip).toHaveBeenCalledWith('Rune longsword');
});

test('Chompy Bird reaches the melee kit after Horror with a full bank', async () => {
    const {engine, report, state, rows} = afterHorror(chompybird, 288);
    const equip = spyOn(Equipment, 'equip').mockResolvedValue(true);
    for (let i = 0; i < 4 && !equip.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(state.bank.pack.map(row => row.id)).toEqual([3848, 3841, 279, 284, 1127, 423, 430, 1079, 285, 3105, 1303]);
    expect(equip).toHaveBeenCalledWith('Rune longsword');
});

test.each([
    {slots: 284, kept: [3848, 3841, 279, 284, 423, 430, 285]},
    {slots: 277, kept: []}
])('Chompy Bird banks everything that fits after Horror with $slots occupied bank slots', async ({slots, kept}) => {
    const {engine, state, rows} = afterHorror(chompybird, slots);
    await engine.execute();
    await engine.execute();
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(rows).toHaveLength(288);
});

test.each([288, 284, 277])('Fight Arena provisions after Horror with %i occupied bank slots', async slots => {
    const {engine, report, state, rows} = afterHorror(fightarena, slots);
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    for (let i = 0; i < 4 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    const banked = rows.slice(slots).map(row => row.id);
    const leftovers = [3848, 3841, 279, 284, 1127, 423, 430, 1079, 285, 3105, 1303];
    expect(state.bank.pack.map(row => row.id)).toEqual(leftovers.filter(id => !banked.includes(id)));
    expect(withdraw.mock.calls).toEqual([['Coins', 1000]]);
});

test.each([{stocked: true}, {stocked: false}])('Fight Arena checks for food after death before banking the surviving gear (stocked: $stocked)', async ({stocked}) => {
    const stock = [558, 556, 554].map((id, i) => ({...item(id, itemName(id), i + 1), count: 1000}));
    const {engine, host, state, rows} = questAtBank(fightarena, 288, stock);
    if (!stocked) Object.assign(rows.find(row => row.id === 385)!, item(1755, 'Chisel', 4));
    state.bank.open = false;
    state.food = 'Shark';
    state.tile = new Tile(2600, 3168, 0);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Quests, 'status').mockImplementation(name => name === 'Fight Arena' ? 'inProgress' : 'complete');
    spyOn(fightarena, 'readStage').mockImplementation(async () => 10).mockImplementationOnce(async () => 9);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    host.automaticRecovery = () => true;
    const finish = mock();
    host.finish = finish;
    spyOn(questSteps, 'executeStep').mockResolvedValueOnce(false);
    await engine.execute();
    state.tile = new Tile(3220, 3219, 0);
    const gear = [1127, 1079, 1303];
    state.bank.pack = gear.map((id, slot) => item(id, itemName(id), slot));
    host.consumeDeath = mock(() => false).mockReturnValueOnce(true);
    await engine.execute();
    const withdraw = spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        const row = rows.find(entry => entry.id === id);
        if (!row || row.count < qty) return false;
        row.count -= qty;
        const slots = id === 385 ? qty : 1;
        for (let i = 0; i < slots; i++) state.bank.pack.push({...item(id, itemName(id), state.bank.pack.length), count: qty / slots});
        return true;
    });
    for (let i = 0; i < 8 && !finish.mock.calls.length && !state.bank.pack.some(row => row.id === 385); i++) await engine.execute();
    if (stocked) {
        expect(finish.mock.calls).toEqual([]);
        expect(state.bank.pack.filter(row => row.id === 385)).toHaveLength(8);
        expect(state.bank.pack.slice(0, 3).map(row => row.id)).toEqual(gear);
    } else {
        expect(finish).toHaveBeenCalledWith('cannot safely prepare Fight Arena: free 3 more bank slots for the loadout');
        expect(withdraw).not.toHaveBeenCalled();
        expect(state.bank.pack.map(row => row.id)).toEqual(gear);
    }
});

test.each([
    {slots: 288, kept: [3848, 3841, 279, 284, 1127, 423, 430, 1079, 285, 3105, 1303]},
    {slots: 284, kept: [3848, 3841, 279, 284, 423, 430, 285]},
    {slots: 277, kept: []}
])('Scorpion Catcher provisions after Horror with $slots occupied bank slots', async ({slots, kept}) => {
    const {engine, report, state, rows} = afterHorror(scorpcatcher, slots);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(true);
    for (let i = 0; i < 4 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(withdraw.mock.calls).toEqual([['Coins', 1416], ['Shark', 8]]);
});

test.each([288, 284, 279])('Horror draws bridge supplies after Sheep Herder with %i occupied bank slots', async slots => {
    const {engine, host, state, rows} = questAtBank(horror, slots, [
        {...item(2347, 'Hammer', 1), count: 3}, {...item(2353, 'Steel bar', 2), count: 11306}
    ]);
    state.tile = new Tile(2615, 3332, 0);
    state.food = 'Shark';
    const pack = [279, 426, 1127, 423, 430, 1079, 428, 3105, 1303];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const worn = [1506, 616, 278, 284, 285, 890].map((id, slot) =>
        new InvItem({...item(id, itemName(id), slot), count: id === 890 ? 197 : 1}));
    spyOn(Equipment, 'items').mockReturnValue(worn);
    const report = mock();
    host.reportQuest = report;
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        const row = rows.find(entry => entry.id === id);
        const needed = id === 995 ? 1 : qty;
        if (!row || row.count < qty || state.bank.pack.length + needed > 28) return false;
        row.count -= qty;
        for (let i = 0; i < needed; i++) state.bank.pack.push({...item(id, itemName(id), state.bank.pack.length), count: qty / needed});
        return true;
    });
    for (let i = 0; i < 8 && !state.bank.pack.some(row => row.id === 2353) && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    const banked = rows.slice(slots).map(row => row.id);
    expect(state.bank.pack.map(row => row.id)).toEqual([
        ...pack.filter(id => !banked.includes(id)), 995, 385, 385, 385, 385, 2347, 2353, 2353, 2353, 2353
    ]);
    expect(state.bank.pack.find(row => row.id === 995)?.count).toBe(20000);
});

test.each([20, 7])('Shield of Arrav checks the bank for %i swordfish before resetting the Black Arm loadout', async swordfish => {
    const stock = [[563, 3117], [555, 4217], [464, 93], [2996, 261], [379, 5]];
    const {engine, host, state, rows} = questAtBank(shieldofarrav, 286, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    Object.assign(rows.find(row => row.id === 385)!, {id: 373, name: 'Swordfish', count: swordfish});
    state.tile = new Tile(2655, 3283, 0);
    state.bank.open = false;
    const pack = [[995, 260], [563, 2], [555, 2], [333, 1], [1619, 1], [464, 1], [2996, 8]];
    state.bank.pack = pack.map(([id, count], slot) => ({...item(id, itemName(id), slot), count}));
    spyOn(Equipment, 'items').mockReturnValue([1833, 1835, 1837].map((id, slot) => new InvItem(item(id, itemName(id), slot))));
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Quests, 'status').mockImplementation(name => name === shieldofarrav.record.name ? 'inProgress' : 'complete');
    spyOn(shieldofarrav, 'readProgress').mockImplementation(async () => ({stage: SOA_STAGE.KATRINE_TASK, flags: new Set<string>()}));
    const report = mock();
    host.reportQuest = report;
    const steps: string[] = [];
    host.noteState = (_rows, _id, step) => { steps.push(step); };
    const config = {...ArravConfig};
    Object.assign(ArravConfig, {gang: 'blackarm', partner: ''});
    resetGangCache();
    try {
        for (let i = 0; i < 5 && !report.mock.calls.length; i++) await engine.execute();
        expect(state.bank.pack.map(row => [row.id, row.count])).toEqual(pack);
        expect(Input.invButton).not.toHaveBeenCalled();
        if (swordfish < 8) {
            expect(report).toHaveBeenCalledWith(expect.objectContaining({
                status: 'blocked', step: 'banking before quest preparation',
                reason: 'cannot safely prepare Shield of Arrav: free 3 more bank slots for the loadout',
                evidence: expect.objectContaining({bankKnown: true, bankItemTypes: 286})
            }));
        } else {
            expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
            expect(steps).toContain('needs a Phoenix weapon-store key from a partner');
        }
    } finally {
        Object.assign(ArravConfig, config);
        resetGangCache();
    }
});

test.each([{stocked: true}, {stocked: false}])('Horror checks the full bank for food before resetting the lighthouse kit (stocked: $stocked)', async ({stocked}) => {
    const stock = [590, 882, 2347, 556, 555, 557, 554, 560, 562, 1775, 890, 139, 1393, 1387, 1478];
    const {engine, host, state, rows} = questAtBank(horror, 288, stock.map((id, i) => item(id, itemName(id), i + 1)));
    if (!stocked) Object.assign(rows.find(row => row.id === 385)!, item(1755, 'Chisel', stock.length + 1));
    state.tile = new Tile(3092, 3245, 0);
    state.bank.open = false;
    state.food = 'Shark';
    const pack = [
        [995, 19662], [3848, 1], [590, 1], [1205, 1], [882, 5], [279, 1], [426, 1], [1127, 1],
        [423, 1], [430, 1], [1079, 1], [428, 1], [3105, 1], [1303, 1], [2347, 1], [556, 350],
        [555, 120], [557, 120], [554, 130], [560, 80], [562, 80], [1939, 1], [1775, 1]
    ];
    state.bank.pack = pack.map(([id, count], slot) => ({...item(id, itemName(id), slot), count}));
    const worn = [1506, 616, 278, 284, 285, 890].map((id, slot) =>
        new InvItem({...item(id, itemName(id), slot), count: id === 890 ? 197 : 1}));
    spyOn(Equipment, 'items').mockReturnValue(worn);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Quests, 'status').mockImplementation(name => name === horror.record.name ? 'inProgress' : 'complete');
    spyOn(horror, 'readProgress').mockReturnValue({stage: 1, flags: new Set(['bridge', 'key'])});
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false);
    const report = mock();
    host.reportQuest = report;
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(true);
    for (let i = 0; i < 6 && !withdraw.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    if (stocked) {
        expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
        expect(withdraw.mock.calls).toEqual([[385, 4]]);
        expect(state.bank.pack.map(row => [row.id, row.count])).toEqual(pack.filter(([id]) => id !== 2347));
    } else {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', reason: 'cannot safely prepare Horror from the Deep: free 17 more bank slots for the loadout',
            evidence: expect.objectContaining({bankKnown: true, bankItemTypes: 288})
        }));
        expect(state.bank.pack.map(row => [row.id, row.count])).toEqual(pack);
    }
});

test.each([{id: 431}, {id: 723}, {id: null}])('Family Crest skips the stock check with fragile cargo or an incomplete inventory ($id)', async ({id}) => {
    const {engine, state} = questAtBank(familycrest, 288, []);
    state.bank.open = false;
    state.bank.pack = id ? [item(id, itemName(id), 0)] : [];
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(id !== null);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(0);
});

test.each([
    {open: false, slots: 288, mining: 40},
    {open: true, slots: 288, mining: 40},
    {open: false, slots: 281, mining: 40},
    {open: false, slots: 288, mining: 39}
])('Family Crest after Underground Pass with $slots bank slots occupied, Mining $mining, bank open $open', async ({open, slots, mining}) => {
    const stock = [[560, 247], [554, 3584], [882, 202], [855, 1], [2313, 6], [145, 869], [952, 1], [1925, 193],
        [590, 191], [1161, 4], [315, 400], [363, 924], [1891, 137], [309, 1], [311, 1], [1592, 1], [1619, 1], [1275, 1]];
    const f = questAtBank(familycrest, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 17});
    state.tile = new Tile(2655, 3283, 0);
    state.food = 'Lobster';
    state.bank.open = open;
    const pack = [[954], [954], [882, 9], [590], [952], [1925], [855], [2313], [2313], [1409], [1494], [145],
        [127], [1033], [1035], [1495], [560, 15], [554, 30]];
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    const gear = [1161, 1305, 1127, 1079];
    const worn = gear.map((id, slot) => ({...item(id, itemName(id), slot), comId: 1688, ops: ['Remove']}));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    const levels: Record<string, number> = {mining, hitpoints: 82, magic: 70, prayer: 58, herblore: 70, fishing: 76, cooking: 72};
    spyOn(Skills, 'level').mockImplementation(skill => levels[skill] ?? 60);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? 29 : Skills.level(skill));
    const withdraw = mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    const decide = familycrest.decide;
    const steps: QuestStep[] = [];
    spyOn(familycrest, 'decide').mockImplementation(snap => {
        steps.push(decide(snap));
        return {kind: 'wait', reason: 'ready'};
    });
    for (let i = 0; i < 6 && !steps.length && !report.mock.calls.length; i++) await engine.execute();
    expect(worn.map(row => row.id)).toEqual(gear);
    if (mining < 40) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', step: 'banking before quest preparation',
            reason: 'cannot safely prepare Family Crest: free 10 more bank slots for the loadout'
        }));
        expect(withdraw).not.toHaveBeenCalled();
        expect(Input.invButton).not.toHaveBeenCalled();
        return;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(steps[0]).toMatchObject({kind: 'talk', stop: {npc: 'Dimintheis'}});
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [954, 2], [1409, 1], [127, 1], [1495, 1], [2313, 8], [560, 262], [554, 3614]
    ]));
    expect(state.bank.pack.map(row => row.id).sort((a, b) => a - b)).toEqual(slots === 288 ? [309, 311, 1033, 1035, 1494, 1592, 1619] : []);
});

test.each([288, 284])('Fremennik Trials banks the Underground Pass pack before Brundt with %i occupied slots', async slots => {
    const stock = [[560, 142113], [554, 180414], [383, 130956], [590, 1], [946, 1], [1351, 1], [1942, 1], [1965, 1]];
    const f = questAtBank(fremenniktrials, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2655, 3283, 0);
    rows.find(row => row.id === 385)!.count = 48302;
    const pack = [1494, 1033, 1035, 560, 554, 385, 385, 385, 857];
    state.bank.pack = pack.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 560 ? 15 : id === 554 ? 30 : 1}));
    const worn = [1303, 1127, 1079].map((id, slot) => ({...item(id, itemName(id), slot), comId: 1688, ops: ['Remove']}));
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    mockLegendsBank(f, worn);
    spyOn(fremenniktrials, 'readProgress').mockReturnValue({stage: FT_STAGE.NOT_STARTED, flags: new Set<string>()});
    const report = mock();
    host.reportQuest = report;
    const decide = fremenniktrials.decide;
    const steps: QuestStep[] = [];
    spyOn(fremenniktrials, 'decide').mockImplementation(snap => {
        steps.push(decide(snap));
        return {kind: 'wait', reason: 'ready'};
    });
    for (let i = 0; i < 5 && !steps.length && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.step, event.reason])).toEqual([]);
    expect(steps[0]).toMatchObject({kind: 'talk', stop: {npc: 'Brundt the Chieftain'}});
    expect(worn.map(row => row.id)).toEqual([1303, 1127, 1079]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [1494, 1], [1033, 1], [1035, 1], [857, 1], [560, 142128], [554, 180444], [385, 48305]
    ]));
    expect(state.bank.pack.map(row => row.id)).toEqual(slots === 288 ? [590, 946, 1351, 1965] : []);
});

test.each([
    {level: 54, guam: 30, avantoe: 4, blocked: false},
    {level: 54, guam: 30, avantoe: 11, blocked: false},
    {level: 53, guam: 30, avantoe: 11, blocked: true},
    {level: 54, guam: 38, avantoe: 11, blocked: true},
    {level: 54, guam: 30, avantoe: 4, message: true, blocked: false},
    {level: 54, guam: 30, avantoe: 4, message: true, reserve: 52304, atPeer: true, blocked: false},
    {level: 53, guam: 30, avantoe: 4, message: true, reserve: 52304, atPeer: true, blocked: true},
    {level: 54, guam: 30, avantoe: 4, message: true, reserve: 52304, x: 2722, emptyReads: 1, blocked: false},
    {level: 53, guam: 30, avantoe: 4, message: true, reserve: 52304, x: 2722, emptyReads: 1, blocked: true},
    {level: 54, guam: 30, avantoe: 4, message: true, reserve: 52304, x: 2722, emptyReads: 3, reportedStage: null, blocked: true},
    {level: 54, guam: 30, avantoe: 11, message: true, reserve: 49804, x: 2722, blocked: false},
    {level: 53, guam: 30, avantoe: 11, message: true, reserve: 49804, x: 2722, blocked: true},
    {level: 54, guam: 30, avantoe: 11, message: true, reserve: 52304, x: 2721, blocked: false},
    {level: 54, guam: 30, avantoe: 4, message: true, salmon: 2, blocked: true},
    {level: 54, guam: 30, avantoe: 4, message: true, raw: 0, blocked: true},
    {level: 54, guam: 30, avantoe: 4, message: true, reserve: 7, blocked: true},
    {level: 53, guam: 30, avantoe: 4, message: true, blocked: true}
])('Fremennik Trials needs room for the whole loadout before Peer %j', async ({
    level, guam, avantoe, message, salmon = 1, raw = 343, reserve = 48804, x = 2724, emptyReads = 0, reportedStage = 5, atPeer, blocked
}) => {
    const stock = [[199, guam], [201, 21], [203, 11], [207, 11], [209, 7], [211, avantoe], [213, 2],
        [249, 21222], [251, 16742], [253, 12134], [257, 8450], [259, 7065], [261, 5950], [263, 4780]];
    if (message) {
        stock.push([329, salmon], [333, 20], [315, 16]);
        if (raw) stock.push([331, raw]);
    }
    const f = questAtBank(fremenniktrials, 288, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, rows, state} = f;
    rows.find(row => row.id === 385)!.count = reserve;
    state.tile = new Tile(x, 3493, 0);
    state.bank.open = false;
    const pack = message ? [3206, 946, 1351, 3689] : [946, 1351, 3689];
    const gear = [1159, 1303, 1127, 1079];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const worn = gear.map((id, slot) => ({...item(id, itemName(id), slot), comId: 1688, ops: ['Remove']}));
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Quests, 'status').mockImplementation(name => name === fremenniktrials.record.name ? 'inProgress' : 'complete');
    const flags = new Set(['navigator-done', 'merchant-done', 'hunter-done', 'seer-started', 'warrior-started', 'reveller-done', 'bard-done']);
    let reads = 0;
    spyOn(fremenniktrials, 'readProgress').mockImplementation(async () => {
        if (state.bank.open || reads++ < emptyReads) return undefined;
        return {stage: 5, flags};
    });
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'herblore' ? level : 60);
    const withdraw = mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    const steps: QuestStep[] = [];
    if (atPeer) {
        state.bank.open = true;
        await engine.execute();
        state.tile = new Tile(2635, 3667, 0);
        spyOn(questSteps, 'executeStep').mockImplementation(async step => { steps.push(step); return true; });
    }
    for (let i = 0; i < 4 && !prepare.mock.calls.length && !report.mock.calls.length && !steps.length; i++) await engine.execute();
    if (atPeer) {
        expect(steps).toMatchObject(blocked ? [] : [{kind: 'custom', name: "solve the lock on Peer's door"}]);
    }
    if (blocked) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', stage: reportedStage, step: 'banking before quest preparation',
            reason: `cannot safely prepare The Fremennik Trials: free ${message ? 8 : 7} more bank slots for the loadout`
        }));
        expect(withdraw).not.toHaveBeenCalled();
        expect(state.bank.pack.map(row => row.id)).toEqual(pack);
        expect(worn.map(row => row.id)).toEqual(gear);
        return;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(prepare).toHaveBeenCalledTimes(atPeer ? 0 : 1);
    expect(rows).toHaveLength(288);
    if (message) {
        expect(rows.some(row => row.id === 329)).toBe(false);
        expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[331, 343], [385, reserve]]));
    }
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [249, 21252], [251, 16763], [253, 12145], [257, 8461], [259, 7072], [261, 5950 + avantoe], [263, 4782],
        ...[...pack, ...gear].map(id => [id, 1])
    ]));
    expect(state.bank.pack).toEqual([]);
    expect(worn).toEqual([]);
    if (atPeer) return;

    host.prepare = async () => 'ready';
    spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: ['Wear']})));
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        if (!gear.includes(id)) return false;
        worn.push({...item(id, itemName(id), slot), comId: 1688, ops: ['Remove']});
        state.bank.pack = state.bank.pack.filter(row => row.id !== id);
        return true;
    });
    await engine.execute();
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(worn.map(row => row.id)).toEqual(gear);
    expect(rows).toHaveLength(message ? 280 : 281);
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'talk', stop: {npc: 'Peer the Seer'}});
});

test.each([
    {slots: 288, kept: [954, 954, 1494, 127, 1033, 1035, 1495, 233]},
    {slots: 287, kept: [1486, 1494, 127, 1033, 1035, 1495, 233]},
    {slots: 280, kept: []}
])('Digsite provisions after Underground Pass with $slots occupied bank slots', async ({slots, kept}) => {
    const stock = [[560, 247], [554, 3584], [882, 202], [855, 1], [2313, 6], [145, 869],
        [952, 1], [1925, 193], [590, 191], [1755, 2], [233, 1]];
    if (slots === 288) stock.push([1486, 1]);
    const f = questAtBank(digsite, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2655, 3283, 0);
    rows[0].count = slots === 288 ? 50859330 : 50858405;
    const pack = [[954], [954], [882, 9], [590], [952], [1925], [855], [2313], [2313],
        [1409], [1494], [145], [127], [1033], [1035], [1495], [560, 15], [554, 30]];
    if (slots < 288) pack.unshift([995, 925], [1486]);
    state.bank.pack = pack.map(([id, count = 1], slot) => ({...item(id, itemName(id), slot), count}));
    mockLegendsBank(f);
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && state.bank.pack.some(row => row.id === 1409) && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.status, event.step, event.reason])).toEqual([]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[995, 50859330], [1409, 1], [2313, 8]]));
    expect(rows.find(row => row.id === 954)?.count ?? 0).toBe(slots === 288 ? 0 : 2);
    expect(state.bank.pack.map(row => row.id)).toEqual(kept);
    expect(state.bank.pack.filter(row => isSpoil(new InvItem(row)))).toEqual([]);
    const execute = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({kind: 'withdraw', items: [{id: 995, qty: 5000}]});
});

test.each([
    {pack: [954]},
    {pack: [954, 954, 954]},
    {pack: [954, 954, 1409]}
])('Digsite still blocks when keeping exactly two ropes cannot free enough room for $pack', async ({pack}) => {
    const {engine, state} = questAtBank(digsite, 288, []);
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(engine['blocked'].get('itexam')?.join(' ')).toContain('could not prepare inventory');
    expect(Input.invButton).not.toHaveBeenCalled();
});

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

function grandTreeAtBank(stage: number | undefined, pack = [item(1478, 'Amulet of accuracy', 0), item(1059, 'Leather gloves', 1)]) {
    const {engine, host, state} = fixture(pack);
    state.tile = new Tile(2448, 3482, 1);
    host.pickedIds = () => new Set(['grandtree']);
    host.prepare = async () => 'ready';
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Quests, 'status').mockImplementation(name => name === grandtree.record.name ? 'inProgress' : 'complete');
    const readStage = spyOn(grandtree, 'readStage').mockReturnValue(stage);
    return {engine, host, state, readStage};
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

function grandTreeAtArdougne(stage?: number) {
    const {engine, host, state, readStage} = grandTreeAtBank(stage, [item(2998, 'Toadflax', 0), item(2998, 'Toadflax', 1)]);
    state.tile = new Tile(2655, 3283, 0);
    const rows = [{...item(995, 'Coins', 0), count: 50859006}, {...item(315, 'Shrimps', 1), count: 400}];
    while (rows.length < 288) rows.push(item(5000 + rows.length, 'Other', rows.length));
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => state.bank.open);
    spyOn(reader, 'bankItems').mockReturnValue(rows);
    const report = mock();
    host.reportQuest = report;
    return {engine, state, report, readStage};
}

test('Grand Tree waits for a readable stage before resetting the pack at a full Ardougne bank', async () => {
    const {engine, state, report, readStage} = grandTreeAtArdougne();
    for (let i = 0; i < 3; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.stage, event.step, event.reason])).toEqual([]);
    expect(state.bank.openCalls).toEqual([]);
    expect(state.bank.pack.map(entry => entry.id)).toEqual([2998, 2998]);

    readStage.mockReturnValue(GT_STAGE.UNLOCKED_TRAPDOOR);
    for (let i = 0; i < 3; i++) await engine.execute();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
        stage: GT_STAGE.UNLOCKED_TRAPDOOR, status: 'blocked', step: 'banking before quest preparation',
        reason: 'cannot safely prepare The Grand Tree: free 1 more bank slot for the loadout'
    }));
});

test.each([0, 1])('Grand Tree checks a full Ardougne bank for the Daconia rock without depositing Toadflax (missed reads: %i)', async missed => {
    const {engine, state, report, readStage} = grandTreeAtArdougne(GT_STAGE.SEARCHING_DACONIA);
    if (missed) readStage.mockReturnValueOnce(undefined);
    const execute = questSteps.executeStep;
    const run = spyOn(questSteps, 'executeStep').mockImplementation(async (step, hops, log) =>
        step.kind === 'scanBank' ? execute(step, hops, log) : true);
    for (let i = 0; i < 4 && run.mock.calls.length < 2 + missed && !report.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.stage, event.step, event.reason])).toEqual([]);
    expect(run.mock.calls.map(([step]) => step)).toMatchObject([
        ...(missed ? [{kind: 'wait', reason: 'The Grand Tree journal stage unavailable'}] : []),
        {kind: 'scanBank'}, {kind: 'custom', name: 'drop back into the root caves'}
    ]);
    expect(state.bank.deposits).toEqual([]);
    expect(state.bank.pack.map(entry => entry.id)).toEqual([2998, 2998]);
});

test.each([
    {reason: 'the demon fight', stage: GT_STAGE.UNLOCKED_TRAPDOOR},
    {reason: 'a full pack', stage: GT_STAGE.DEFEATED_BLACK_DEMON, pack: essencePack()},
    {reason: 'no room for the rock', stage: GT_STAGE.SEARCHING_DACONIA, pack: essencePack()},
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
    spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: [row.id === 329 ? 'Eat' : 'Identify']})));
    spyOn(Bank, 'close').mockImplementation(async () => { state.bank.open = false; return true; });
    let generation = 1;
    spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation);
    const withdraw = spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        if (herbByUnidId(id) && state.bank.pack.length + qty > 28) return false;
        const index = rows.findIndex(row => row.id === id && row.count >= qty);
        if (index < 0) return false;
        rows[index].count -= qty;
        if (!rows[index].count) rows.splice(index, 1);
        for (let i = 0; i < qty; i++) state.bank.pack.push(item(id, itemName(id), state.bank.pack.length));
        generation++;
        return true;
    });
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        if (id === 329) {
            state.bank.pack = state.bank.pack.filter(row => row.slot !== slot || row.id !== id);
            return true;
        }
        const clean = herbByUnidId(id)!;
        state.bank.pack[slot] = item(clean.id, clean.name, slot);
        return true;
    });
    spyOn(Input, 'invButton').mockImplementation((id, _slot, com) => {
        if (com === 1688) {
            const index = worn.findIndex(row => row.id === id);
            if (index < 0) return false;
            const [removed] = worn.splice(index, 1);
            state.bank.pack.push({...item(id, itemName(id), state.bank.pack.length), count: removed.count});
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

test.each([
    {toads: 1, vials: 5, blocked: false},
    {toads: 3, vials: 5, blocked: true},
    {toads: 1, vials: 1, blocked: true}
])('TBWT starts with two Toadflax at a full bank (toads $toads, vials $vials)', async ({toads, vials, blocked}) => {
    const stock = [[303, 1], [401, 1], [946, 2], [590, 191], [233, 1], [1891, 158], [2150, toads], [229, vials]];
    const f = questAtBank(tbwt, 288, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.bank.pack = [item(2998, 'Toadflax', 0), item(2998, 'Toadflax', 1)];
    Object.assign(rows.find(row => row.id === 385)!, item(383, 'Raw shark', stock.length + 1), {count: 4401});
    spyOn(tbwt, 'readProgress').mockImplementation(async () => ({stage: 0, flags: new Set(['tiadeche:0'])}));
    spyOn(Quests, 'all').mockReturnValue([]);
    mockLegendsBank(f);
    spyOn(reader, 'locs').mockReturnValue([{id: 512, name: 'Fountain', typecode: 2, ops: [], tile: VIAL_FOUNTAIN, distance: 1}]);
    spyOn(reader, 'toLocal').mockReturnValue({lx: 50, lz: 50});
    spyOn(Input, 'useItemOnLoc').mockImplementation((id, slot) => {
        if (state.bank.open || id !== 229) return false;
        state.bank.pack[slot] = item(227, itemName(227), slot);
        return true;
    });
    const failures: string[] = [];
    host.finish = reason => { failures.push(reason); };
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => runtime.tick(request);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({name, description: '', create: () => { throw new Error('Unexpected script start'); }}));
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    try {
        for (let i = 0; i < 5 && !start.mock.calls.length && !failures.length; i++) await engine.execute();
        if (blocked) {
            expect(failures).toEqual(['cannot safely prepare Tai Bwo Wannai Trio: free 1 more bank slot for the loadout']);
            expect(state.bank.pack.map(row => row.id)).toEqual([2998, 2998]);
            expect(rows).toHaveLength(288);
            return;
        }
        expect(failures).toEqual([]);
        expect(state.bank.pack.map(row => row.id)).toEqual([2998, 2998, 2150]);
        expect(rows).toHaveLength(287);
        expect(runtime.queue[0]).toContain('Gather swamp toad legs');
        state.bank.pack.splice(2, 1, item(2152, itemName(2152), 2), item(2152, itemName(2152), 3));
        await engine.execute();
        await engine.execute();
        expect(state.bank.pack.map(row => row.id)).toEqual([2998, 2998, 2152, 2152, 227, 227]);
        state.bank.pack = [0, 1].map(slot => item(3034, itemName(3034), slot));
        await engine.execute();
        await engine.execute();
        expect(failures).toEqual([]);
        expect(state.bank.pack).toEqual([]);
        expect(rows).toHaveLength(288);
        expect(rows.find(row => row.id === 3034)?.count).toBe(2);
        expect(engine['prepared'].has('tbwt')).toBe(true);
    } finally {
        runtime.stop();
    }
});

function watchtowerAtBank() {
    const stock = [379, 405, 1275, 1271].map((id, slot) => item(id, itemName(id), slot + 1));
    const f = questAtBank(watchtower, 279, stock);
    const {state} = f;
    const pack = [2372, 2376, 379, 379, 379, 379, 373, 373, 373, 995, 33, 365, 405];
    state.bank.pack = pack.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 995 ? 1980 : 1}));
    const gear = [1305, 1833, 1540, 1835, 1837];
    const worn = gear.map((id, slot) => ({...item(id, itemName(id), slot), comId: 1688, ops: ['Remove']}));
    mockLegendsBank(f, worn);
    spyOn(reader, 'equipment').mockReturnValue(worn);
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(Quests, 'status').mockImplementation(name => name === watchtower.record.name ? 'inProgress' : 'complete');
    return {...f, pack, gear, worn};
}

test('Watch Tower resumes with eight mixed rations before the first bank scan', async () => {
    const {engine, host, state, pack, gear, worn} = watchtowerAtBank();
    state.tile = new Tile(2613, 3091);
    state.bank.open = false;
    spyOn(watchtower, 'readProgress').mockImplementation(async () => undefined);
    const decide = spyOn(watchtower, 'decide');
    const report = mock();
    host.reportQuest = report;
    for (let i = 0; i < 4 && !report.mock.calls.length && !decide.mock.calls.length; i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => [event.stage, event.step, event.reason])).toEqual([]);
    expect(decide).toHaveBeenCalled();
    expect(state.bank.openCalls).toEqual([]);
    expect(state.bank.pack.map(row => row.id)).toEqual(pack);
    expect(worn.map(row => row.id)).toEqual(gear);
});

test('Watch Tower replaces the east gate bar when the loadout exceeds the bank by one slot', async () => {
    const {engine, host, state, rows, pack, gear, worn} = watchtowerAtBank();
    state.tile = new Tile(2612, 3092);
    spyOn(watchtower, 'readProgress').mockReturnValue({stage: 6, flags: new Set([
        'has-map', 'learning-skavid', 'learned-ig', 'learned-ar', 'learned-cur', 'learned-nod'
    ])});
    spyOn(gutanoth, 'goldGateNeedsPayment').mockReturnValue(true);
    engine['freshened'].add('itwatchtower');
    engine['prepared'].add('itwatchtower');
    const report = mock();
    host.reportQuest = report;
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { state.tile = Tile.from(tile); return true; });
    spyOn(reader, 'locs').mockImplementation(() => state.tile.equals(new Tile(2733, 3225))
        ? [{id: 2098, name: 'Rocks', typecode: 0, ops: ['Mine'], tile: state.tile, distance: 1}]
        : [{id: 2966, name: 'Furnace', typecode: 1, ops: [], tile: state.tile, distance: 1}]);
    spyOn(reader, 'toLocal').mockReturnValue({lx: 50, lz: 50});
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        if (!state.bank.pack.some(row => row.id === 1275)) return false;
        state.bank.pack.push(item(444, 'Gold ore', state.bank.pack.length));
        return true;
    });
    spyOn(Input, 'useItemOnLoc').mockImplementation((id, slot) => {
        if (id !== 444 || !state.tile.equals(new Tile(2601, 3310))) return false;
        state.bank.pack[slot] = item(2357, 'Gold bar', slot);
        return true;
    });
    for (let i = 0; i < 8 && !report.mock.calls.length && !state.bank.pack.some(row => row.id === 2357); i++) await engine.execute();
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(state.bank.pack.map(row => row.id)).toEqual([...pack, 1275, 2357]);
    expect(rows).toHaveLength(278);
    expect(worn.map(row => row.id)).toEqual(gear);
    const run = spyOn(questSteps, 'executeStep').mockResolvedValue(true);
    await engine.execute();
    expect(run.mock.calls[0]?.[0]).toMatchObject({kind: 'custom', name: 'answer the mad skavid for a crystal'});
});

test('Watch Tower waits for the deposited shield before planning the Falador food restock', async () => {
    const stock = [[379, 3], [377, 2], [381, 119], [335, 323], [1590, 1], [1323, 53]];
    const f = questAtBank(watchtower, 0, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    rows.pop();
    state.tile = new Tile(2945, 3368);
    state.bank.pack = [];
    const worn = [1323, 1540].map((id, i) => ({...item(id, itemName(id), 3 + i * 2), comId: 1688, ops: ['Remove']}));
    mockLegendsBank(f, worn);
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(Quests, 'status').mockReturnValue('inProgress');
    spyOn(watchtower, 'readProgress').mockReturnValue({stage: 2, flags: new Set(['helped-og', 'spoken-og', 'spoken-toban'])});
    engine['freshened'].add('itwatchtower');
    engine['prepared'].add('itwatchtower');
    let settled = false;
    spyOn(reader, 'bankItems').mockImplementation(() => rows.filter(row => settled || row.id !== 1540));
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({name, description: '', create: () => { throw new Error('Unexpected script start'); }}));
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    host.prepare = request => runtime.tick(request);
    try {
        for (let tick = 0; tick < 4 && !rows.some(row => row.id === 1540); tick++) await engine.execute();
        expect(rows.some(row => row.id === 1540)).toBe(true);
        expect(engine['preparation']?.error).toBeUndefined();
        expect(start).not.toHaveBeenCalled();
        settled = true;
        await engine.execute();
        expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'CookBot'}), expect.objectContaining({fish: 'Raw lobster'}));
        expect(engine['preparation']?.request.food).toEqual({item: 'Lobster', count: 12});
        expect(engine['preparation']?.request.items).toContainEqual({item: 'Dragonfire shield', id: 1540, count: 1});
    } finally {
        runtime.stop();
    }
});

test.each([54, 1])('Death Plateau makes one slot at Seers only with identifiable herbs at Herblore %i', async level => {
    const stock = [[2347, 2], [890, 7545], [2309, 275], [333, 2], [335, 420], [2351, 6491],
        [199, 30], [249, 18163], [203, 7], [253, 10367], [213, 2], [263, 4096]];
    const f = questAtBank(deathplateau, 277, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    state.tile = new Tile(2721, 3493, 0);
    state.bank.open = false;
    const pack = [2886, 946, 2887, 1275, 2347, 2890, 2888, 1733, ...Array(7).fill(385)];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    const gear = [1145, 616, 1303, 1127, 1079, 890];
    const worn = gear.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 890 ? 197 : 1, comId: 1688, ops: ['Remove']}));
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'herblore' ? level : 60);
    const withdraw = mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    const prepare = mock(async () => 'working' as const);
    host.prepare = prepare;
    for (let i = 0; i < 4 && !prepare.mock.calls.length && !report.mock.calls.length; i++) await engine.execute();
    if (level === 1) {
        expect(report).toHaveBeenCalledWith(expect.objectContaining({
            status: 'blocked', step: 'banking before quest preparation',
            reason: 'cannot safely prepare Death Plateau: free 1 more bank slot for the loadout'
        }));
        expect(withdraw).not.toHaveBeenCalled();
        expect(state.bank.pack.map(row => row.id)).toEqual(pack);
        expect(worn.map(row => row.id)).toEqual(gear);
        return;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
        items: expect.arrayContaining([expect.objectContaining({item: 'Trout', count: 10}), expect.objectContaining({id: 890, count: 197})])
    }));
    expect(withdraw.mock.calls).toEqual([[213, 2]]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([[263, 4098], [2347, 3], [890, 7742], [385, 44]]));
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining([...gear, 2886, 946, 2887, 1275, 2890, 2888, 1733]));
    expect(state.bank.pack).toEqual([]);
    expect(worn).toEqual([]);
});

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

test.each([0, 1, 2])('Horror eats on the snape grass return with %i bank retries', async failures => {
    const openBank = Banking.open;
    const f = questAtBank(horror, 235, [{...item(99, itemName(99), 1), count: 3}]);
    const {state, rows} = f;
    Object.assign(rows.find(row => row.id === 385)!, {id: 379, name: 'Lobster', count: 12});
    state.bank.pack = [];
    mockLegendsBank(f);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'hitpoints' ? 56 : 39);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({name, description: '', create: () => { throw new Error('Unexpected script start'); }}));
    spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    const request = {items: [{item: 'Prayer potion(3)', count: 3}]};
    try {
        await runtime.tick(request);
        expect(state.bank.pack.map(row => row.id)).toEqual(Array(6).fill(379));
        state.tile = new Tile(2907, 3296, 0);
        for (let i = 0; i < 3; i++) state.bank.pack.push(item(231, 'Snape grass', state.bank.pack.length));
        await runtime.tick(request);

        let hp = 56;
        spyOn(Game, 'inCombat').mockImplementation(() => hp < 56);
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : 39);
        spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: row.id === 379 ? ['Eat'] : []})));
        spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
            if (state.bank.open || id !== 379 || !state.bank.pack.some(row => row.slot === slot && row.id === id)) return false;
            state.bank.pack = state.bank.pack.filter(row => row.slot !== slot);
            hp += 12;
            return true;
        });
        spyOn(Banking, 'open').mockImplementation(openBank);
        spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { state.bank.open = true; return true; });
        let attempts = 0;
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
            if (attempts++ < failures) return false;
            state.tile = new Tile(2942, 3275, 0);
            hp = 19;
            for (const damage of [2, 1, 1, -1, 3, 2, 4, 2, 2, 2, 1]) {
                await Sustain.run();
                hp -= damage;
                if (hp <= 0) return false;
            }
            state.tile = Tile.from(tile);
            return true;
        });
        for (let i = 0; i <= failures && hp > 0; i++) await runtime.tick(request);
        expect(hp).toBeGreaterThan(0);
        expect(rows.find(row => row.id === 379)?.count).toBeLessThan(12);
        expect(rows.find(row => row.id === 231)?.count).toBe(3);
    } finally {
        runtime.stop();
    }
});

test.each([4, 21])('Horror returns to bank under attack with %i snape grass for four prayer potions', async count => {
    const f = questAtBank(horror, 185, [{...item(99, itemName(99), 1), count: 4}]);
    const {state, rows} = f;
    Object.assign(rows.find(row => row.id === 385)!, {id: 373, name: 'Swordfish', count: 12});
    state.bank.pack = [];
    mockLegendsBank(f);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({name, description: '', create: () => { throw new Error('Unexpected script start'); }}));
    const start = spyOn(ScriptActivity.prototype, 'start').mockResolvedValue();
    const collect = spyOn(ScriptActivity.prototype, 'loop').mockResolvedValue();
    const runtime = new QuestPreparation(() => {});
    const request = {items: [{item: 'Prayer potion(3)', count: 4}]};
    try {
        await runtime.tick(request);
        expect(runtime.queue[0]).toBe('Gather snape grass: 4 Snape grass');
        expect(state.bank.pack.filter(row => row.id === 373)).toHaveLength(6);
        if (count === 21) state.bank.pack = [];
        state.tile = new Tile(2907, 3296, 0);
        spyOn(Game, 'inCombat').mockReturnValue(true);
        for (let i = 0; i < count; i++) state.bank.pack.push(item(231, 'Snape grass', state.bank.pack.length));
        await runtime.tick(request);
        expect(collect).not.toHaveBeenCalled();
        expect(start).toHaveBeenCalledWith(expect.objectContaining({name: 'HerbloreSecondaries'}),
            expect.objectContaining({food: 'Swordfish', foodWithdraw: 6}));
        spyOn(Skills, 'effective').mockReturnValue(19);
        spyOn(reader, 'inventory').mockImplementation(() => state.bank.pack.map(row => ({...row, comId: 3214, ops: ['Eat']})));
        spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
            if (state.bank.open || id !== 373) return false;
            state.bank.pack.splice(slot, 1);
            return true;
        });
        await Sustain.run();
        expect(state.bank.pack.filter(row => row.id === 373)).toHaveLength(count === 21 ? 0 : 5);
        await runtime.tick(request);
        expect(runtime.queue[0]).toBe('Brew Prayer potion(3): 4 Prayer potion(3)');
        expect(rows.find(row => row.id === 231)?.count).toBe(count);
    } finally {
        runtime.stop();
    }
});

test.each([
    'provision', 'leftover food', 'restore', 'one charge', 'oversized', 'unconfirmed', 'skin only', 'interrupted first skin', 'interrupted restore',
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
    if (phase === 'leftover food') state.bank.pack.push(item(373, itemName(373), 4));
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

test.each([
    {open: true, slots: 282}, {open: false, slots: 282}, {open: true, slots: 284}
])('Underground Pass only draws planned gear if the pack will fit at $slots bank slots (open: $open)', async ({open, slots}) => {
    const stock = [[882, 44998], [857, 1], [952, 2], [590, 1], [2357, 18974], [1303, 1], [1127, 1], [1079, 1]];
    const f = questAtBank(upass, slots, stock.map(([id, count], slot) => ({...item(id, itemName(id), slot + 1), count})));
    const {engine, host, state, rows} = f;
    rows[0].count = 139562179;
    rows.find(row => row.id === 385)!.count = 47310;
    state.tile = new Tile(3252, 3420, 0);
    state.bank.open = open;
    const pack = [995, ...Array(8).fill(385), 677, 670, 2357, 2357, 676, 2875, 691, 692, 693, 669, 590, 233];
    state.bank.pack = pack.map((id, slot) => item(id, itemName(id), slot));
    state.bank.pack[0].count = 720;
    const gear = [87, 857, 1135, 1099, 1065, 89, 78];
    const worn = gear.map((id, slot) => ({...item(id, itemName(id), slot), count: id === 78 ? 9 : 1, comId: 1688, ops: ['Remove']}));
    spyOn(Equipment, 'items').mockImplementation(() => worn.map(row => new InvItem(row)));
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    mockLegendsBank(f, worn);
    const report = mock();
    host.reportQuest = report;
    const decide = upass.decide;
    const steps: QuestStep[] = [];
    spyOn(upass, 'decide').mockImplementation(snap => {
        steps.push(decide(snap));
        return {kind: 'wait', reason: 'ready'};
    });
    for (let i = 0; i < 6 && !steps.length && !report.mock.calls.length; i++) await engine.execute();
    expect(worn.map(row => row.id)).toEqual(gear);
    if (slots === 284) {
        expect(engine['blocked'].get('upass')?.join(' ')).toContain('inventory');
        expect(state.bank.pack.map(row => row.id)).toEqual(pack);
        expect(rows).toHaveLength(slots);
        return;
    }
    expect(report.mock.calls.map(([event]) => event.reason)).toEqual([]);
    expect(steps[0]).toMatchObject({kind: 'buy', item: 'Rope', qty: 3});
    expect(state.bank.pack.map(row => row.id)).toEqual([2875, 1303, 1127]);
    expect(rows).toHaveLength(288);
    expect(rows.map(row => [row.id, row.count])).toEqual(expect.arrayContaining([
        [995, 139562899], [385, 47318], [2357, 18976], [590, 2], [233, 1], [1079, 1]
    ]));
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

/** A Bloated toad as the open pack shows it, with the bank closed; `works` says whether its release takes. */
function heldToad(works = true) {
    const toad = (slot: number): InvItemSnapshot => ({ ...item(2875, 'Bloated toad', slot), ops: ['Drop', null, null, 'Release All', 'Release'] });
    const world = fixture([toad(0), toad(1), item(1438, 'Air talisman', 2)]);
    world.state.tile = new Tile(3222, 3218, 0);
    const release = spyOn(Input, 'heldOp').mockImplementation((id, _slot, _com, op) => {
        expect(world.state.bank.open).toBe(false);
        if (works && op === 4) world.state.bank.pack = world.state.bank.pack.filter(entry => entry.id !== id);
        return true;
    });
    return { ...world, release };
}

test('a leftover Bloated toad is let go before another quest decides', async () => {
    const { engine, state, release } = heldToad();
    const held: number[] = [];
    spyOn(runemysteries, 'decide').mockImplementation(snap => {
        held.push(snap.invIds?.get(2875) ?? 0);
        return { kind: 'custom', name: 'quest action', run: async () => { state.attempts++; return true; } };
    });
    await engine.execute();
    await engine.execute();
    expect(release).toHaveBeenCalledTimes(1);
    expect(held).toEqual([0]);
    expect(state.attempts).toBe(1);
    expect(state.bank.pack.map(entry => entry.id)).toEqual([1438]);
});

test('Big Chompy Bird Hunting keeps its Bloated toads', async () => {
    const { engine, host, state, release } = heldToad();
    host.pickedIds = () => new Set(['chompybird']);
    spyOn(Quests, 'status').mockImplementation(name => name === chompybird.record.name ? 'inProgress' : 'complete');
    spyOn(chompybird, 'readProgress').mockImplementation(async () => ({ stage: CB_STAGE.GIVEN_ARROWS, flags: new Set<string>() }));
    const decide = spyOn(chompybird, 'decide').mockReturnValue({ kind: 'wait', reason: 'ready' });
    await engine.execute();
    await engine.execute();
    expect(decide).toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(state.bank.pack.filter(entry => entry.id === 2875)).toHaveLength(2);
});

test('a Bloated toad that will not go is tried three times and does not hold the quest up', async () => {
    const { engine, state, release } = heldToad(false);
    for (let i = 0; i < 6; i++) await engine.execute();
    expect(release).toHaveBeenCalledTimes(3);
    expect(state.attempts).toBe(6);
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
