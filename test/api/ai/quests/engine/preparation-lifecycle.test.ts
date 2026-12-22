import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { QuestBankReset, type QuestBankResetPort, type RecoveryItem } from '#/bot/api/ai/quests/engine/recovery.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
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
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const originals = { food: runemysteries.food, items: runemysteries.record.items, resumeAt: runemysteries.resumeAt, exit: runemysteries.exit };
afterEach(() => {
    mock.restore();
    runemysteries.food = originals.food;
    runemysteries.record.items = originals.items;
    runemysteries.resumeAt = originals.resumeAt;
    runemysteries.exit = originals.exit;
});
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
    spyOn(Inventory, 'count').mockImplementation(name => inventory().filter(item => item.name?.toLowerCase() === name.toLowerCase()).reduce((sum, item) => sum + item.count, 0));
    spyOn(Inventory, 'used').mockImplementation(() => inventory().length);
    spyOn(Inventory, 'free').mockImplementation(() => 28 - inventory().length);
    spyOn(Bank, 'isOpen').mockImplementation(() => state.bank);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'loaded').mockReturnValue(true);
    spyOn(Bank, 'items').mockImplementation(() => [inv(995, 'Coins', state.bankCoins).snap, inv(333, 'Trout', state.bankTrout).snap]);
    spyOn(Bank, 'close').mockImplementation(async () => { state.bank = false; return true; });
    spyOn(Banking, 'open').mockImplementation(async () => { state.bank = true; return true; });
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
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

function pendingPreparation(engine: QuestEngine): void {
    engine['preparation'] = { id: 'runemysteries', request: { food: { item: 'Trout', count: 8 } },
        reset: new QuestBankReset('Trout'), phase: 'bank', tries: 0 };
}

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

/** An account whose bank reset is held up; combat, the inventory snapshot and the clock move by hand. */
function heldUp() {
    const base = fixture();
    const world = {
        combat: true, snapshot: true, now: 1_000_000, trips: 0, tripMs: 0, deposits: 0, open: false,
        tile: { x: 3093, z: 3243, level: 0 }, reachable: true, event: false, eventOnWalk: false, outwalks: false, hitAtBank: false
    };
    let pack: RecoveryItem[] = [{ id: 1438, name: 'Air talisman', count: 1 }];
    const bank: RecoveryItem[] = [];
    spyOn(Date, 'now').mockImplementation(() => world.now);
    spyOn(Game, 'tile').mockImplementation(() => world.tile);
    spyOn(EventSignal, 'pending').mockImplementation(() => world.event);
    const port: QuestBankResetPort = {
        inventory: () => world.snapshot ? pack : null, equipment: () => [], tile: () => world.tile, inCombat: () => world.combat,
        openBank: async () => {
            world.trips++;
            world.now += world.tripMs;
            if (world.eventOnWalk) world.event = true;
            if (world.outwalks) world.combat = false;
            world.open = world.reachable && !world.event;
            return world.open;
        },
        closeBank: async () => { world.open = false; return true; },
        bankInventory: async () => pack,
        depositAll: async () => {
            world.deposits++;
            bank.push(...pack);
            pack = [];
            if (world.hitAtBank) world.combat = true;
            world.hitAtBank = false;
        },
        unequip: async () => true,
        withdraw: async id => { pack.push(...bank.splice(bank.findIndex(item => item.id === id), 1)); return true; },
        equip: async () => true, runStep: async () => true
    };
    const ticks = async (count: number): Promise<void> => {
        for (let i = 0; i < count; i++) {
            world.now += 600;
            await base.engine.execute();
        }
    };
    const die = (): void => {
        let died = true;
        pack = [];
        world.combat = false;
        base.host.consumeDeath = () => { const now = died; died = false; return now; };
    };
    return { ...base, world, ticks, die, reset: new QuestBankReset(null, port), hold: (item: RecoveryItem) => { pack.push(item); } };
}

/** Puts `reset` at the start of a preparation or a recovery, or with the loadout banked and its restore still to do. */
async function holdUp({ engine, world, reset }: ReturnType<typeof heldUp>, at: 'preparation' | 'recovery' | 'restore'): Promise<void> {
    if (at === 'recovery') {
        engine['recovery'] = { id: 'runemysteries', mode: 'bank', reset, tries: 0 };
        return;
    }
    pendingPreparation(engine);
    engine['preparation']!.reset = reset;
    if (at === 'preparation') return;
    world.combat = false;
    expect(await reset.prepare(runemysteries, { journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0 }, () => {})).toBe(true);
    engine['preparation']!.phase = 'restore';
    world.combat = true;
}

for (const at of ['preparation', 'recovery', 'restore'] as const) {
    test(`combat at the start of a ${at} is waited out at the bank instead of ending the run`, async () => {
        const held = heldUp();
        const { engine, state, world, ticks, reset } = held;
        await holdUp(held, at);
        const { trips, deposits } = world;
        await ticks(10);
        expect(state.finished).toBe('');
        expect(world.trips).toBe(trips + 1);
        expect(world.deposits).toBe(deposits);
        expect(world.open).toBe(false);
        world.combat = false;
        await ticks(1);
        expect(state.finished).toBe('');
        expect(engine['preparation']).toBeNull();
        expect(engine['recovery']).toBeNull();
        expect(reset.pending).toBe(false);
        expect(state.preparations).toBe(at === 'preparation' ? 1 : 0);
    });
}

for (const refusal of ['combat', 'snapshot'] as const) {
    test(`a ${refusal} refusal that never clears still stops the run, after about a minute`, async () => {
        const { engine, state, world, ticks, reset } = heldUp();
        pendingPreparation(engine);
        engine['preparation']!.reset = reset;
        world.combat = refusal === 'combat';
        world.snapshot = refusal !== 'snapshot';
        const began = world.now;
        for (let i = 0; i < 300 && !state.finished; i++) await ticks(1);
        expect(state.finished).toContain(`cannot safely prepare Rune Mysteries Quest: ${refusal === 'combat' ? 'leave combat before' : 'waiting for a complete inventory'}`);
        expect(world.now - began).toBeGreaterThanOrEqual(60_000);
        expect(world.now - began).toBeLessThan(75_000);
        expect(state.preparations).toBe(0);
    });
}

test('a retreat longer than the wait still leaves the last hit time to lapse at the bank', async () => {
    const { engine, state, world, ticks, reset } = heldUp();
    pendingPreparation(engine);
    engine['preparation']!.reset = reset;
    world.tripMs = 90_000;
    await ticks(6);
    expect(state.finished).toBe('');
    world.combat = false;
    await ticks(1);
    expect(state.finished).toBe('');
    expect(state.preparations).toBe(1);
});

test('a way out taken after the wait gives the refusal a fresh wait where the account lands', async () => {
    const { engine, state, world, ticks, reset } = heldUp();
    pendingPreparation(engine);
    engine['preparation']!.reset = reset;
    const route = spyOn(WalkOut, 'bankRoute').mockResolvedValue('stranded');
    spyOn(WalkOut, 'leavePockets').mockResolvedValue({ x: 3200, z: 3200, level: 0 });
    for (let i = 0; i < 300 && !route.mock.calls.length; i++) await ticks(1);
    await ticks(10);
    expect(state.finished).toBe('');
    world.combat = false;
    await ticks(1);
    expect(state.preparations).toBe(1);
});

test('a pause does not use up the wait for combat to end', async () => {
    const { engine, state, world, ticks, reset } = heldUp();
    pendingPreparation(engine);
    engine['preparation']!.reset = reset;
    await ticks(5);
    engine.pause();
    world.now += 600_000;
    engine.resume();
    await ticks(5);
    expect(state.finished).toBe('');
    world.combat = false;
    await ticks(1);
    expect(state.preparations).toBe(1);
});

const CELL = { x: 2400, z: 9500, level: 0 };
const OPEN_GROUND = { x: 3200, z: 3200, level: 0 };

for (const at of ['preparation', 'recovery', 'restore'] as const) {
    test(`a ${at} attacked where no walk reaches a bank takes the way out at once`, async () => {
        const held = heldUp();
        const { engine, state, world, ticks, reset } = held;
        await holdUp(held, at);
        const { trips } = world;
        world.tile = CELL;
        world.reachable = false;
        spyOn(WalkOut, 'bankRoute').mockImplementation(async () => world.reachable ? 'routable' : 'stranded');
        const leave = spyOn(WalkOut, 'leavePockets').mockImplementation(async () => {
            world.tile = OPEN_GROUND;
            world.reachable = true;
            return OPEN_GROUND;
        });
        await ticks(3);
        expect(leave).toHaveBeenCalledTimes(1);
        expect(world.trips).toBe(trips + 2);
        expect(state.finished).toBe('');
        world.combat = false;
        await ticks(1);
        expect(state.finished).toBe('');
        expect(reset.pending).toBe(false);
        expect(engine['preparation']).toBeNull();
        expect(engine['recovery']).toBeNull();
    });

    test(`a ${at} attacked where nothing leaves for a bank stops the run after its three tries`, async () => {
        const held = heldUp();
        const { state, world, ticks } = held;
        await holdUp(held, at);
        world.tile = CELL;
        world.reachable = false;
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('stranded');
        const leave = spyOn(WalkOut, 'leavePockets').mockResolvedValue(CELL);
        const teleport = spyOn(WalkOut, 'teleportOut').mockResolvedValue(false);
        await ticks(2);
        expect(state.finished).toBe('');
        await ticks(1);
        expect(state.finished).toContain(`cannot ${{ preparation: 'safely prepare', recovery: 'safely restart', restore: 'restore' }[at]} Rune Mysteries Quest`);
        expect(leave).toHaveBeenCalledTimes(1);
        expect(teleport).toHaveBeenCalledTimes(1);
    });
}

for (const at of ['preparation', 'recovery'] as const) {
    for (const [why, reason] of [['an area with no way out declared', 'explicit safe exit'], ['a pack that must not be banked', 'Karamja rum']] as const) {
        test(`a ${at} attacked with ${why} does not wait the minute out`, async () => {
            const held = heldUp();
            const { state, world, ticks, hold } = held;
            await holdUp(held, at);
            if (reason === 'Karamja rum') hold({ id: 431, name: 'Karamja rum', count: 1 });
            else runemysteries.resumeAt = () => true;
            spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
            await ticks(2);
            expect(state.finished).toBe('');
            await ticks(1);
            expect(state.finished).toContain(reason);
            expect(world.trips).toBe(0);
        });
    }
}

for (const opens of [true, false]) {
    test(`a way out that fails under attack is tried again ${opens ? 'until it opens' : 'for about a minute'}, and the walk-out only once`, async () => {
        const held = heldUp();
        const { engine, state, world, ticks, reset } = held;
        await holdUp(held, 'recovery');
        world.tile = CELL;
        let exits = 0;
        runemysteries.exit = async () => {
            exits++;
            world.now += 8000;
            if (!opens || exits < 5) return false;
            world.tile = OPEN_GROUND;
            return true;
        };
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('stranded');
        const leave = spyOn(WalkOut, 'leavePockets').mockResolvedValue(CELL);
        const teleport = spyOn(WalkOut, 'teleportOut').mockResolvedValue(false);
        const began = world.now;
        await ticks(4);
        expect(state.finished).toBe('');
        expect(exits).toBe(4);
        if (opens) {
            world.combat = false;
            await ticks(1);
            expect(exits).toBe(5);
            expect(state.finished).toBe('');
            expect(reset.pending).toBe(false);
            expect(engine['recovery']).toBeNull();
        } else {
            for (let i = 0; i < 300 && !state.finished; i++) await ticks(1);
            expect(state.finished).toContain('leave combat before resetting the loadout');
            expect(world.now - began).toBeGreaterThanOrEqual(60_000);
            expect(world.now - began).toBeLessThan(90_000);
            expect(world.trips).toBe(0);
        }
        expect(leave).toHaveBeenCalledTimes(1);
        expect(teleport).toHaveBeenCalledTimes(1);
    });
}

for (const [when, tripMs] of [['at once', 0], ['after a walk longer than the wait', 90_000]] as const) {
    test(`a bank reached ${when} does not stay open once the attacker catches up there`, async () => {
        const held = heldUp();
        const { state, world, ticks } = held;
        await holdUp(held, 'recovery');
        world.tripMs = tripMs;
        world.outwalks = true;
        await ticks(1);
        expect(world.open).toBe(true);
        world.combat = true;
        await ticks(1);
        expect(world.open).toBe(false);
        expect(world.trips).toBe(1);
        expect(state.finished).toBe('');
    });
}

test('a failed walk to the bank the planner can route is walked again until the attacker is gone', async () => {
    const held = heldUp();
    const { state, world, ticks } = held;
    await holdUp(held, 'preparation');
    world.reachable = false;
    const route = spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
    await ticks(10);
    expect(state.finished).toBe('');
    expect(world.trips).toBe(10);
    expect(route).toHaveBeenCalledTimes(1);
    world.reachable = true;
    await ticks(1);
    world.combat = false;
    await ticks(1);
    expect(state.finished).toBe('');
    expect(state.preparations).toBe(1);
});

test('a retreat an event cut short is not taken for a tile with no way to a bank', async () => {
    const held = heldUp();
    const { state, world, ticks } = held;
    await holdUp(held, 'recovery');
    world.eventOnWalk = true;
    const route = spyOn(WalkOut, 'bankRoute').mockResolvedValue('stranded');
    const leave = spyOn(WalkOut, 'leavePockets').mockResolvedValue(OPEN_GROUND);
    await ticks(5);
    expect(world.trips).toBe(1);
    world.event = world.eventOnWalk = false;
    await ticks(5);
    expect(world.trips).toBe(2);
    expect(route).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    expect(state.finished).toBe('');
});

for (const clears of [true, false]) {
    test(`combat at the restore of a bank restart gets a wait of its own${clears ? '' : ', and still stops the run when it never clears'}`, async () => {
        const held = heldUp();
        const { engine, state, world, ticks, reset } = held;
        await holdUp(held, 'recovery');
        world.tripMs = 90_000;
        await ticks(2);
        world.tripMs = 0;
        world.combat = false;
        world.hitAtBank = true;
        await ticks(1);
        expect(reset.banked).toBe(true);
        expect(world.combat).toBe(true);
        const hit = world.now;
        await ticks(20);
        expect(state.finished).toBe('');
        if (clears) {
            world.combat = false;
            await ticks(1);
            expect(state.finished).toBe('');
            expect(reset.pending).toBe(false);
            expect(engine['recovery']).toBeNull();
            return;
        }
        for (let i = 0; i < 300 && !state.finished; i++) await ticks(1);
        expect(state.finished).toContain('leave combat before restoring the quest loadout');
        expect(world.now - hit).toBeGreaterThanOrEqual(60_000);
        expect(world.now - hit).toBeLessThan(75_000);
        expect(reset.pending).toBe(true);
    });
}

for (const when of ['while combat holds it up', 'on the walk to the bank', 'in the wait after a walk that failed'] as const) {
    for (const [at, carried, blocked] of [
        ['recovery', 'skip', 'skipped by user this session'], ['recovery', 'abort', 'no progress; aborted for this session'], ['preparation', 'skip', 'skipped by user this session']
    ] as const) {
        test(`a death in a ${at} ${when} does not lose the ${carried} it carries`, async () => {
            const held = heldUp();
            const { engine, state, host, ticks, world, reset, die } = held;
            await holdUp(held, at);
            host.pickedIds = () => new Set(['runemysteries']);
            spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
            if (carried === 'skip') state.skip = true;
            else engine['recovery']!.abort = blocked;
            if (when !== 'while combat holds it up') {
                world.combat = world.reachable = false;
                await ticks(1);
                expect(reset.pending).toBe(true);
                world.combat = true;
            }
            if (when !== 'on the walk to the bank') await ticks(5);
            expect(engine['blocked'].size).toBe(0);
            expect(world.deposits).toBe(0);
            die();
            await ticks(2);
            expect(engine['blocked'].get('runemysteries')).toEqual([blocked]);
            expect(engine['recovery']).toBeNull();
            await ticks(3);
            expect(state.questActions).toBe(0);
            expect(state.finished).toContain('quest queue drained');
        });
    }
}

for (const at of ['preparation', 'recovery'] as const) {
    test(`a death on the walk to the bank of a ${at} goes on with the quest, not with a pack that is lost`, async () => {
        const held = heldUp();
        const { engine, state, ticks, world, reset, die } = held;
        await holdUp(held, at);
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
        world.combat = world.reachable = false;
        await ticks(1);
        expect(reset.pending).toBe(true);
        world.reachable = true;
        die();
        for (let i = 0; i < 10 && !state.questActions && !state.finished; i++) await ticks(1);
        expect(state.finished).toBe('');
        expect(state.questActions).toBe(1);
        expect(world.deposits).toBe(0);
        expect(engine['deathCounts'].get('runemysteries')).toBe(1);
    });
}

test('a death with the pack already banked still stops the run, whatever the reset was for', async () => {
    const held = heldUp();
    const { engine, state, host, ticks, world, reset } = held;
    await holdUp(held, 'recovery');
    world.combat = false;
    world.hitAtBank = true;
    state.skip = true;
    await ticks(1);
    expect(reset.pending).toBe(true);
    host.consumeDeath = () => true;
    await ticks(1);
    expect(state.finished).toContain('died while restoring Rune Mysteries Quest');
    expect(engine['blocked'].size).toBe(0);
});

test('a permanent refusal after combat keeps its three tries', async () => {
    const { engine, state, world, ticks } = heldUp();
    pendingPreparation(engine);
    let fighting = true;
    const prepare = spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async function (this: QuestBankReset) {
        this.reason = fighting ? 'leave combat before resetting the loadout' : 'deliver the Karamja rum before a bank reset';
        this.refusal = fighting ? 'combat' : null;
        return false;
    });
    spyOn(QuestBankReset.prototype, 'retreat').mockResolvedValue('bank');
    await ticks(5);
    expect(state.finished).toBe('');
    fighting = false;
    world.combat = false;
    await ticks(2);
    expect(state.finished).toBe('');
    await ticks(1);
    expect(state.finished).toContain('deliver the Karamja rum');
    expect(prepare).toHaveBeenCalledTimes(8);
});

test('a lost fight that parks one quest does not end the run when the next quest wants preparing at once', async () => {
    const { engine, state } = fixture();
    const clock = { now: 1_000_000, combat: true };
    const doricFood = doric.food;
    try {
        doric.food = 8;
        spyOn(Date, 'now').mockImplementation(() => clock.now);
        spyOn(Game, 'inCombat').mockImplementation(() => clock.combat);
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        spyOn(doric, 'readStage').mockReturnValue(0);
        spyOn(reader, 'selfSlot').mockReturnValue(0);
        spyOn(reader, 'npcs').mockReturnValue([{ id: 100, index: 1, name: 'Goblin', level: 2, size: 1, tile: { x: 3093, z: 3244, level: 0 }, distance: 1,
            ops: ['Attack'], inCombat: true, health: 30, totalHealth: 30, faceEntity: 32768, anim: -1 }]);
        spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
        spyOn(reader, 'inventorySize').mockReturnValue(28);
        spyOn(Input, 'interactNpc').mockReturnValue(true);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(Bank, 'backpackReady').mockResolvedValue(true);
        const deposit = spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined);
        spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'fight', npc: 'Goblin', anchor: new Tile(3093, 3243, 0), retreat: new Tile(3093, 3250, 0), leave: () => 'the fight is being lost' });
        await engine.execute();
        expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('the fight is being lost');
        expect(engine['runningId']).toBeNull();
        for (let tick = 0; tick < 9; tick++) {
            clock.now += 600;
            await engine.execute();
        }
        expect(engine['preparation']?.id).toBe('doric');
        expect(state.finished).toBe('');
        expect(Banking.open).toHaveBeenCalledTimes(1);
        expect(deposit).not.toHaveBeenCalled();
        clock.combat = false;
        clock.now += 600;
        await engine.execute();
        expect(state.finished).toBe('');
        expect(state.preparations).toBe(1);
        expect(engine['parked'].has('runemysteries')).toBe(true);
    } finally {
        doric.food = doricFood;
    }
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
