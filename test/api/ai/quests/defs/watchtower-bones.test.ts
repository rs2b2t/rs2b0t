import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide, watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import * as dialogue from '#/bot/api/ai/quests/exec/primitives.js';
import { Fight, Retreat } from '#/bot/api/combat/hunting/combat.js';
import * as supply from '#/bot/api/combat/hunting/supply.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { AbstractBot } from '#/bot/api/bot/Bot.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';

afterEach(() => mock.restore());

function fixture({ mockBank = true } = {}) {
    const state = { bones: 0, food: 12, ration: { id: 379, name: 'Lobster' }, shield: true, key: true, drop: false, kills: 0, left: false, cancelled: false,
        tile: new Tile(2946, 3369, 0), prepared: false, bankOpen: false };
    spyOn(Banking, 'open').mockImplementation(async () => { state.bankOpen = true; return true; });
    spyOn(Inventory, 'items').mockImplementation(() => [
        new InvItem({ id: 536, name: 'Dragon bones', slot: 0, count: state.bones, ops: ['Bury'], comId: 3214 }),
        new InvItem({ id: 1590, name: 'Dusty key', slot: 1, count: state.key ? 1 : 0, ops: [], comId: 3214 }),
        ...Array.from({ length: state.food }, (_, i) => new InvItem({ ...state.ration, slot: i + 2, count: 1, ops: ['Eat'], comId: 3214 }))
    ].filter(item => item.count > 0));
    spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
        if (matches(state.ration.name, state.ration.id)) state.food = 0;
        if (matches('Dragon bones', 536)) state.bones = 0;
        if (matches('Dusty key', 1590)) state.key = false;
    });
    spyOn(Inventory, 'countById').mockImplementation(id => id === 536 ? state.bones : id === 1590 && state.key ? 1 : 0);
    spyOn(Inventory, 'count').mockImplementation(name => name === state.ration.name ? state.food : 0);
    spyOn(Inventory, 'isFull').mockReturnValue(false);
    spyOn(reader, 'equipment').mockImplementation(() => [
        { id: 1303, name: 'Rune longsword', slot: 3, count: 1, ops: [], comId: 3214 },
        { id: state.shield ? 1540 : 1197, name: state.shield ? 'Dragonfire shield' : 'Mithril kiteshield', slot: 5, count: 1, ops: [], comId: 3214 }
    ]);
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Skills, 'effective').mockReturnValue(60);
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'setCombatStyle').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockImplementation(() => state.cancelled);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    if (mockBank) spyOn(supply, 'bankRoutine').mockImplementation(async host => {
        state.prepared = true;
        host.pickWeapon?.(['Rune longsword']);
    });
    else {
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen);
        spyOn(Bank, 'openNearest').mockImplementation(async () => { state.bankOpen = true; return true; });
        spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; });
    }
    spyOn(supply, 'acquireKey').mockImplementation(async () => state.key ? 'held' : 'fetch');
    spyOn(supply, 'enterLair').mockImplementation(async () => { state.tile = new Tile(2900, 9808, 0); return true; });
    spyOn(supply, 'leaveLair').mockImplementation(async () => {
        state.left = true;
        state.tile = new Tile(2884, 3398, 0);
        return true;
    });
    spyOn(supply, 'inCell').mockReturnValue(false);
    spyOn(Retreat.prototype, 'validate').mockReturnValue(false);
    spyOn(Fight.prototype, 'validate').mockReturnValue(true);
    spyOn(Fight.prototype, 'blocksLoot').mockReturnValue(false);
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => { state.kills++; state.drop = true; });
    spyOn(reader, 'groundItems').mockImplementation(() => state.drop ? [{
        id: 536, name: 'Dragon bones', count: 1, tile: state.tile, distance: 1, ops: ['Take']
    }] : []);
    spyOn(GroundItem.prototype, 'interact').mockImplementation(async action => {
        if (action !== 'Take') return false;
        state.bones++;
        state.drop = false;
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { state.tile = Tile.from(tile); return true; });
    return state;
}

async function hunt(bank = new Map([['lobster', 20]]), log = (_message: string): void => {}): Promise<boolean> {
    const step = decide({
        journal: 'inProgress', stage: 2, progress: { stage: 2, flags: new Set(['helped-og', 'spoken-toban']) },
        inv: new Map(), invIds: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        bankKnown: true, bank, bankIds: new Map(), tile: Game.tile()
    });
    return step.kind === 'custom' && await step.run(log);
}

test('kills one adult dragon, takes its bones and leaves the lair', async () => {
    const state = fixture();
    expect(await hunt()).toBe(true);
    expect(state).toMatchObject({ prepared: true, kills: 1, bones: 1, left: true, bankOpen: true });
});

test('replaces a missing Dragonfire shield before fetching the Dusty key and hunting', async () => {
    const state = fixture({ mockBank: false });
    state.shield = state.key = false;
    state.food = 0;
    state.tile = new Tile(2945, 3368, 0);
    spyOn(reader, 'bankItems').mockReturnValue([{ id: 379, name: 'Lobster', count: 15979, slot: 0, ops: [], comId: 5382 }]);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        if (!state.bankOpen || name !== 'Lobster') return false;
        state.food += op === 'Withdraw-10' ? 10 : 1;
        return true;
    });
    let collected = false;
    const duke = spyOn(dialogue, 'talkStrict').mockImplementation(async name => {
        collected = name === 'Duke Horacio';
        return collected;
    });
    spyOn(Inventory, 'countById').mockImplementation(id => id === 1540 && collected ? 1 : id === 536 ? state.bones : 0);
    spyOn(Equipment, 'equipById').mockImplementation(async id => {
        state.shield = collected && id === 1540;
        collected = false;
        return state.shield;
    });
    spyOn(supply, 'acquireKey').mockImplementation(async () => {
        expect(state.shield).toBe(true);
        expect(state.tile).toEqual(new Tile(2946, 3369, 0));
        return 'held';
    });
    const ok = await hunt();
    expect(duke).toHaveBeenCalledTimes(1);
    expect(ok).toBe(true);
    expect(state).toMatchObject({ shield: true, kills: 1, bones: 1, bankOpen: true });
});

test('the dragon hunt draws twelve trout when the bank has only eight swordfish', async () => {
    const state = fixture({ mockBank: false });
    state.food = 0;
    state.key = false;
    const stock = [
        { id: 373, name: 'Swordfish', count: 8 },
        { id: 333, name: 'Trout', count: 1138 },
        { id: 1891, name: 'Cake', count: 534 }
    ];
    const bank = new Map(stock.map(item => [item.name.toLowerCase(), item.count]));
    spyOn(reader, 'bankItems').mockImplementation(() => stock.map((item, slot) => ({ ...item, slot, ops: [], comId: 5382 })));
    spyOn(supply, 'acquireKey').mockResolvedValue('held');
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        const item = stock.find(row => row.name === name);
        if (!state.bankOpen || !item?.count) return false;
        const qty = Math.min(item.count, op === 'Withdraw-10' ? 10 : op === 'Withdraw-5' ? 5 : 1);
        item.count -= qty;
        state.ration = item;
        state.food += qty;
        return true;
    });
    const previous = QuestFood.name;
    const logs: string[] = [];
    try {
        QuestFood.name = questFoodRequest(watchtower, 'Lobster', bank)!.item;
        expect(QuestFood.name).toBe('Swordfish');
        expect(await hunt(bank, message => logs.push(message)), logs.join('\n')).toBe(true);
        expect(stock.map(item => item.count)).toEqual([8, 1126, 534]);
        expect(state.bones).toBe(1);
    } finally {
        QuestFood.name = previous;
    }
});

test('takes existing dragon bones before attacking another dragon', async () => {
    const state = fixture();
    state.drop = true;
    expect(await hunt()).toBe(true);
    expect(state).toMatchObject({ kills: 0, bones: 1, left: true });
});

test.each([true, false])('watchdog credits a long round trip only when the bones reach the pack (picked up %p)', async pickedUp => {
    const state = fixture();
    const bank = new Tile(2945, 3368, 0);
    state.tile = bank;
    state.drop = true;
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(supply, 'enterLair').mockImplementation(async () => {
        now += 298_000;
        state.tile = new Tile(2900, 9808, 0);
        return true;
    });
    if (!pickedUp) spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => true);
    spyOn(Banking, 'open').mockImplementation(async () => {
        now += 295_328;
        state.tile = bank;
        state.bankOpen = true;
        return true;
    });
    const bot = new class extends AbstractBot { loop(): void {} }();
    const previous = Scheduler.active;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    Supervisor.resetProgress();
    try {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        now += 7_000;
        expect(await hunt()).toBe(pickedUp);
        expect(state).toMatchObject({ kills: 0, left: true, bankOpen: true, tile: bank });
        expect(Supervisor.intercept(ctx, bot)?.label).toBe(pickedUp ? undefined : 'watchdog recovery');
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each(['shield', 'key'] as const)('does not attack without its %s', async missing => {
    const state = fixture();
    state[missing] = false;
    expect(await hunt()).toBe(false);
    expect(state.kills).toBe(0);
    expect(state.bankOpen).toBe(true);
});

test('does not enter combat when banking cannot supply food', async () => {
    const state = fixture();
    state.food = 0;
    expect(await hunt()).toBe(false);
    expect(state.kills).toBe(0);
});

test('cancellation stops the hunt before banking or attacking', async () => {
    const state = fixture();
    state.cancelled = true;
    expect(await hunt()).toBe(false);
    expect(state).toMatchObject({ prepared: false, kills: 0, bones: 0 });
});

test('refreshes the bank after an interrupted hunt before trusting cached quest supplies', async () => {
    const state = fixture();
    spyOn(supply, 'bankRoutine').mockImplementation(async () => { state.cancelled = true; });
    expect(await hunt()).toBe(false);
    state.cancelled = false;
    const step = decide({
        journal: 'inProgress', stage: 2, progress: { stage: 2, flags: new Set(['helped-og', 'spoken-toban']) },
        inv: new Map([['dragon bones', 1]]), invIds: new Map([[536, 1]]), worn: new Set(), noProgress: 0,
        bankCoins: 0, bankKnown: true, bank: new Map(), bankIds: new Map(), tile: new Tile(2946, 3369, 0)
    });
    expect(step.kind === 'custom' && step.name).toMatch(/refresh.*bank/i);
    if (step.kind !== 'custom') return;
    expect(await step.run(() => {})).toBe(true);
    expect(state.bankOpen).toBe(true);
});

test('clears hunt supplies at the return bank while keeping the bones for Toban', async () => {
    const state = fixture();
    expect(await hunt()).toBe(true);
    expect(state).toMatchObject({ food: 0, key: false, bones: 1, bankOpen: true });
});
