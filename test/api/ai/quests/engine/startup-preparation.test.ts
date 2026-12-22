import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import type { InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { CB_STAGE } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { chompybird } from '#/bot/api/ai/quests/defs/chompybird/index.js';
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
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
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
