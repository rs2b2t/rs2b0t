import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { refreshDragonBank, huntBatBones } from '#/bot/api/ai/quests/defs/watchtower/bones.js';
import { decide, watchtower } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { WT_ITEM } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fight from '#/bot/api/ai/quests/exec/fight.js';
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
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';

afterEach(() => mock.restore());

function fixture({ mockBank = true, mockExit = true, mockApproach = true } = {}) {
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
    if (mockApproach) spyOn(supply, 'enterLair').mockImplementation(async () => { state.tile = new Tile(2900, 9808, 0); return true; });
    if (mockExit) spyOn(supply, 'leaveLair').mockImplementation(async (_host, site) => {
        if (!site.inArea(state.tile)) return true;
        state.left = true;
        state.tile = new Tile(2884, 3398, 0);
        return true;
    });
    spyOn(supply, 'inCell').mockReturnValue(false);
    spyOn(Retreat.prototype, 'validate').mockReturnValue(false);
    if (mockApproach) spyOn(Fight.prototype, 'validate').mockReturnValue(true);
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

test.each([
    { food: 1, distance: 1, blocked: false, full: false, bones: 1 },
    { food: 2, distance: 0, blocked: false, full: false, bones: 1 },
    { food: 0, distance: 1, blocked: false, full: false, bones: 0 },
    { food: 1, distance: 8, blocked: false, full: false, bones: 0 },
    { food: 1, distance: 1, blocked: true, full: false, bones: 0 },
    { food: 1, distance: 1, blocked: false, full: true, bones: 0 }
])('low-food exit (food=$food, distance=$distance, blocked=$blocked, full=$full)', async ({ food, distance, blocked, full, bones }) => {
    const state = fixture();
    state.ration = { id: 1891, name: 'Cake' };
    spyOn(Skills, 'effective').mockReturnValue(57);
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => {
        state.kills++;
        state.tile = new Tile(2899, 9803);
        state.food = food;
        state.drop = true;
    });
    spyOn(Fight.prototype, 'blocksLoot').mockReturnValue(blocked);
    spyOn(Inventory, 'isFull').mockImplementation(() => full && state.drop);
    const eat = spyOn(InvItem.prototype, 'interact').mockReturnValue(false);
    spyOn(reader, 'groundItems').mockImplementation(() => state.drop ? [{
        id: 536, name: 'Dragon bones', count: 1, tile: new Tile(2899 + distance, 9803), distance, ops: ['Take']
    }] : []);

    expect(await hunt(new Map([['cake', 444]]))).toBe(bones === 1);
    expect(state).toMatchObject({ kills: 1, bones, left: true, bankOpen: true });
    expect(eat).not.toHaveBeenCalled();
});

test.each([37, 36])('with one ration left, uses the Falador escape if castable at %i Magic', async magic => {
    const state = fixture({ mockExit: false });
    state.ration = { id: 1901, name: 'Chocolate slice' };
    const runes = new Map([['Air rune', 3], ['Water rune', 1], ['Law rune', 1]]);
    spyOn(Inventory, 'count').mockImplementation(name => name === state.ration.name ? state.food : runes.get(String(name)) ?? 0);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'magic' ? magic : 50);
    spyOn(Skills, 'effective').mockImplementation(() => state.food === 1 ? 34 : 50);
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => { state.food = 1; });
    const gate = new Tile(2924, 9803, 0);
    spyOn(reader, 'locs').mockReturnValue([{ id: 2623, name: 'Gate', typecode: 0, ops: ['Open'], tile: gate, distance: 1 }]);
    const open = spyOn(Loc.prototype, 'interact').mockImplementation(action => {
        state.tile = gate;
        return action === 'Open';
    });
    const teleport = spyOn(Game, 'teleport').mockImplementation(async name => {
        state.tile = new Tile(2965, 3378, 0);
        return name === 'falador';
    });

    expect(await hunt(new Map([['chocolate slice', 16]]))).toBe(false);
    if (magic >= 37) {
        expect(teleport).toHaveBeenCalledWith('falador');
        expect(open).not.toHaveBeenCalled();
    } else {
        expect(teleport).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledWith('Open');
    }
    expect(state.bankOpen).toBe(true);
});

test.each([
    { status: 'notStarted', journal: '', route: ['Guild master', 'Oziach', 'Duke Horacio'] },
    { status: 'inProgress', journal: 'I should speak to Oziach.', route: ['Oziach', 'Duke Horacio'] },
    { status: 'inProgress', journal: 'I should return to Oziach for more detailed instructions.', route: ['Oziach', 'Duke Horacio'] },
    { status: 'inProgress', journal: 'I should see if there is a ship for sale.', route: ['Duke Horacio'] },
    { status: 'complete', journal: '', route: ['Duke Horacio'] }
] as const)('gets the missing shield before fetching the Dusty key with Dragon Slayer $status $journal', async ({ status, journal, route }) => {
    const state = fixture({ mockBank: false });
    state.shield = state.key = false;
    state.food = 0;
    state.tile = new Tile(2945, 3368, 0);
    const stock = [[1901, 78], [1891, 379], [351, 1]].map(([id, count], slot) => ({
        id, name: itemName(id), count, slot, ops: [], comId: 5382
    }));
    spyOn(reader, 'bankItems').mockReturnValue(stock);
    const gear = [[1161, 0], [1329, 3], [1833, 4], [1835, 7], [1837, 10], [886, 13]];
    spyOn(reader, 'equipment').mockImplementation(() => [...gear, ...(state.shield ? [[1540, 5]] : [])]
        .map(([id, slot]) => ({ id, name: itemName(id), slot, count: id === 886 ? 124 : 1, ops: [], comId: 3214 })));
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        if (!state.bankOpen || name !== 'Chocolate slice') return false;
        state.ration = { id: 1901, name };
        state.food += op === 'Withdraw-10' ? 10 : 1;
        return true;
    });
    let started = status !== 'notStarted';
    const replies = status === 'complete' || journal.includes('ship for sale') ? [] : [
        "Melzar's maze", 'Oracle on the Ice Mountain', 'goblins from the Goblin Village', 'Duke of Lumbridge Castle'
    ];
    const visits: string[] = [];
    spyOn(Quests, 'points').mockReturnValue(32);
    spyOn(Quests, 'status').mockImplementation(name => name === 'Dragon Slayer' ? status : 'unknown');
    spyOn(Quests, 'journal').mockResolvedValue([journal]);
    spyOn(dialogue, 'gotoNpc').mockImplementation(async stop => {
        visits.push(stop.npc);
        return !state.bankOpen && (stop.npc === 'Guild master' || (stop.npc === 'Oziach' && started));
    });
    spyOn(dialogue, 'openDialogue').mockResolvedValue(true);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => replies.length > 0);
    spyOn(ChatDialog, 'texts').mockImplementation(() => replies.slice(0, 1));
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => replies.length > 0);
    spyOn(ChatDialog, 'continue').mockImplementation(async () => !!replies.shift());
    let collected = false;
    spyOn(dialogue, 'talkStrict').mockImplementation(async name => {
        if (name === 'Guild master') {
            started = true;
            return true;
        }
        visits.push(name);
        collected = name === 'Duke Horacio' && replies.length === 0;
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
    const logs: string[] = [];
    const ok = await hunt(new Map(stock.map(i => [i.name.toLowerCase(), i.count])), message => logs.push(message));
    expect(ok, logs.join('\n')).toBe(true);
    expect(visits).toEqual([...route]);
    expect(state).toMatchObject({ shield: true, kills: 1, bones: 1, bankOpen: true });
});

test('does not travel for a locked shield below the Champions Guild quest point requirement', async () => {
    const state = fixture({ mockBank: false });
    state.shield = state.key = false;
    state.food = 0;
    spyOn(reader, 'bankItems').mockReturnValue([{ id: 379, name: 'Lobster', count: 20, slot: 0, ops: [], comId: 5382 }]);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Quests, 'status').mockReturnValue('notStarted');
    spyOn(Quests, 'points').mockReturnValue(31);
    const travel = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    expect(await hunt()).toBe(false);
    expect(travel).not.toHaveBeenCalled();
    expect(state).toMatchObject({ shield: false, kills: 0, bankOpen: true });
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

function stockedBank(rows: [number, number][]) {
    const state = fixture({ mockBank: false });
    state.tile = new Tile(2945, 3368, 0);
    state.key = false;
    state.food = 0;
    const stock = rows.map(([id, count], slot) => ({
        id, name: itemName(id), count, slot, ops: [], comId: 5382
    }));
    const bank = new Map(stock.map(item => [item.name.toLowerCase(), item.count]));
    const pack: number[] = [];
    spyOn(reader, 'bankItems').mockImplementation(() => stock);
    spyOn(Inventory, 'items').mockImplementation(() => pack.map((id, slot) =>
        new InvItem({ id, name: itemName(id), count: 1, slot, ops: ['Eat'], comId: 3214 })));
    spyOn(Inventory, 'count').mockImplementation(name => pack.filter(id => itemName(id) === name).length);
    spyOn(Inventory, 'countById').mockImplementation(id => id === 536 ? state.bones : pack.filter(i => i === id).length);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { pack.length = 0; });
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        const item = stock.find(row => row.name === name);
        if (!state.bankOpen || !item?.count) return false;
        const qty = Math.min(item.count, op === 'Withdraw-10' ? 10 : op === 'Withdraw-5' ? 5 : 1);
        pack.push(...Array(qty).fill(item.id));
        item.count -= qty;
        return true;
    });
    spyOn(Bank, 'withdrawById').mockImplementation(id => Bank.withdraw(itemName(id)));
    return { state, bank, pack };
}

test.each([true, false])('watchdog after a shield trip when the bank has ten of the expected twelve rations (shield worn=%p)', async worn => {
    const { state, bank, pack } = stockedBank([[315, 10], [1590, 1]]);
    bank.set('shrimps', 12);
    const previousFood = QuestFood.name;
    const booth = state.tile;
    state.shield = false;
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(Skills, 'effective').mockReturnValue(59);
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        now += 295_000;
        state.tile = Tile.from(dest);
        return true;
    });
    spyOn(dialogue, 'talkStrict').mockImplementation(async name => {
        if (name !== 'Duke Horacio') return false;
        now += 15_000;
        pack.push(1540);
        return true;
    });
    spyOn(Equipment, 'equipById').mockImplementation(async id => {
        state.shield = worn && id === 1540 && pack.pop() === id;
        return true;
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        if (worn) {
            expect(state.tile).toEqual(new Tile(2946, 3369));
            expect(Inventory.countById(315)).toBe(10);
        } else now += 295_000;
        now += 10_563;
        state.tile = booth;
        state.bankOpen = true;
        return true;
    });
    const bot = new class extends AbstractBot { loop(): void {} }();
    const previous = Scheduler.active;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    Supervisor.resetProgress();
    try {
        QuestFood.name = 'Shrimps';
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        expect(await hunt(bank)).toBe(false);
        expect(now).toBe(1_615_563);
        expect(state).toMatchObject({ tile: booth, shield: worn, kills: 0, bankOpen: true });
        if (worn) {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 600_001;
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        QuestFood.name = previousFood;
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test('fills the dragon pack across food families when only ten shrimps and partial cakes are banked', async () => {
    const { state, bank, pack } = stockedBank([[315, 10], [1893, 4], [1895, 7], [1901, 5], [381, 67], [1590, 1]]);
    spyOn(reader, 'equipment').mockReturnValue([[1161, 0], [1323, 3], [1121, 4], [1540, 5], [1073, 7], [3105, 10]]
        .map(([id, slot]) => ({ id, name: itemName(id), slot, count: 1, ops: [], comId: 3214 })));
    let hp = 59;
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(supply, 'acquireKey').mockImplementation(async () => {
        expect(Inventory.countById(1590)).toBe(1);
        expect(pack.filter(id => [315, 1893, 1895, 1901].includes(id))).toHaveLength(12);
        expect(pack).not.toContain(381);
        expect(Inventory.countById(1901)).toBe(5);
        hp = 36;
        return 'held';
    });
    const eat = spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, action) {
        if (action !== 'Eat' || this.id !== 1901) return false;
        pack.splice(this.slot, 1);
        hp += 5;
        return true;
    });
    const previous = QuestFood.name;
    const logs: string[] = [];
    try {
        QuestFood.name = questFoodRequest(watchtower, 'Trout', bank)!.item;
        expect(QuestFood.name).toBe('Shrimps');
        expect(await hunt(bank, message => logs.push(message)), logs.join('\n')).toBe(true);
        expect(eat).toHaveBeenCalledWith('Eat');
        expect(state).toMatchObject({ kills: 1, bones: 1, left: true, bankOpen: true });
    } finally {
        QuestFood.name = previous;
    }
});

test('tops up five trout with chocolate cake and slices after healing at Falador', async () => {
    const { state, bank, pack } = stockedBank([
        [383, 147], [1895, 3], [315, 5], [1897, 3], [335, 48], [381, 5], [1901, 7], [333, 5], [1590, 1]
    ]);
    spyOn(reader, 'equipment').mockReturnValue([[1329, 3], [1540, 5]]
        .map(([id, slot]) => ({ id, name: itemName(id), slot, count: 1, ops: [], comId: 3214 })));
    let hp = 51;
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, action) {
        if (action !== 'Eat' || this.id !== 333) return false;
        pack.splice(this.slot, 1);
        hp += 7;
        return true;
    });
    spyOn(supply, 'acquireKey').mockImplementation(async () => {
        expect(Inventory.countById(1590)).toBe(1);
        expect(Inventory.countById(333)).toBe(4);
        expect(Inventory.countById(1897) + Inventory.countById(1901)).toBe(8);
        return 'held';
    });
    const previous = QuestFood.name;
    const logs: string[] = [];
    try {
        QuestFood.name = questFoodRequest(watchtower, 'Trout', bank)!.item;
        const success = await hunt(bank, message => logs.push(message));
        expect(success, logs.join('\n')).toBe(true);
        expect(state).toMatchObject({ kills: 1, bones: 1, left: true });
    } finally {
        QuestFood.name = previous;
    }
});

test('stays at the bank when the cached twelve mixed rations turn out to be eleven and raw fish', async () => {
    const { state, bank, pack } = stockedBank([[315, 6], [1901, 5], [381, 67], [1590, 1]]);
    bank.set('shrimps', 7);
    expect(await hunt(bank)).toBe(false);
    expect(supply.acquireKey).not.toHaveBeenCalled();
    expect(state).toMatchObject({ bankOpen: true, kills: 0 });
    expect(pack).toEqual([]);
});

test.each(['Cake', 'Trout'])('hunts with nine cakes and three partial cakes when the preferred food is %s', async preferred => {
    const { state, bank, pack } = stockedBank([[1891, 9], [1893, 7], [1895, 7], [1901, 5], [315, 6], [1590, 1]]);
    let hp = 60;
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    const eat = spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, action) {
        if (action !== 'Eat' || this.id !== 1893) return false;
        pack[this.slot] = 1895;
        hp += 4;
        return true;
    });
    spyOn(supply, 'acquireKey').mockImplementation(async () => {
        expect(Inventory.countById(1590)).toBe(1);
        expect(Inventory.countById(1891)).toBe(9);
        expect(Inventory.countById(1893)).toBe(3);
        pack.splice(0, 9);
        hp = 36;
        return 'held';
    });
    const previous = QuestFood.name;
    const logs: string[] = [];
    try {
        expect(questFoodRequest(watchtower, 'Trout', bank)!.item).toBe('Cake');
        QuestFood.name = preferred;
        expect(await hunt(bank, message => logs.push(message)), logs.join('\n')).toBe(true);
        expect(eat).toHaveBeenCalledWith('Eat');
        expect(state).toMatchObject({ kills: 1, bones: 1, left: true });
    } finally {
        QuestFood.name = previous;
    }
});

test.each([27, 0])('a 2/3 cake preference packs whole cakes first and eats the last slice (%i whole banked)', async whole => {
    const { state, bank, pack } = stockedBank([[1891, whole], [1893, 23], [1895, 33], [1901, 5], [315, 37], [1590, 1]]);
    spyOn(supply, 'acquireKey').mockResolvedValue('held');
    let hp = 60;
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => {
        expect(Inventory.countById(whole ? 1891 : 1893)).toBe(12);
        pack.splice(0, 12, 1895);
        hp = 34;
    });
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, action) {
        if (action !== 'Eat' || this.id !== 1895) return false;
        pack.splice(this.slot, 1);
        hp += 4;
        return true;
    });
    const previous = QuestFood.name;
    try {
        QuestFood.name = questFoodRequest(watchtower, 'Trout', bank)!.item;
        expect(await hunt(bank)).toBe(false);
        expect(hp).toBe(38);
        expect(state).toMatchObject({ left: true, bankOpen: true });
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

test.each([
    'pickup', 'walking pickup', 'missed pickup', 'foodless retreat', 'missed walking pickup', 'ration spent on exit'
])('watchdog after a long dragon hunt ending in %s', async outcome => {
    const ateOnExit = outcome === 'ration spent on exit';
    const walkOut = ateOnExit || outcome === 'missed walking pickup';
    const walkToDrop = outcome === 'walking pickup' || walkOut;
    const state = fixture({ mockExit: !walkOut });
    const bank = new Tile(2945, 3368, 0);
    state.tile = bank;
    state.drop = outcome !== 'foodless retreat';
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(supply, 'enterLair').mockImplementation(async () => {
        now += 298_000;
        state.tile = walkToDrop ? new Tile(2911, 9809) : new Tile(2900, 9808);
        return true;
    });
    if (walkToDrop) {
        const tile = new Tile(2900, 9808);
        spyOn(reader, 'groundItems').mockImplementation(() => [{
            id: 536, name: 'Dragon bones', count: 1, tile, distance: state.tile.distanceTo(tile), ops: ['Take']
        }]);
        let taking = false;
        spyOn(GroundItem.prototype, 'interact').mockImplementation(action => {
            taking = action === 'Take';
            return taking;
        });
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, ms = 6000) => {
            const deadline = now + ms;
            while (taking && !ready() && now + 600 <= deadline) {
                now += 600;
                if (state.tile.equals(tile)) {
                    if (walkOut) return false;
                    state.bones = 1;
                } else state.tile = new Tile(state.tile.x - 1, tile.z);
            }
            return ready();
        });
    }
    if (walkOut) {
        const gate = new Tile(2924, 9803);
        spyOn(reader, 'locs').mockReturnValue([{ id: 2623, name: 'Gate', typecode: 0, ops: ['Open'], tile: gate, distance: 1 }]);
        spyOn(Loc.prototype, 'interact').mockImplementation(action => {
            state.tile = gate;
            return action === 'Open';
        });
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (state.tile.equals(gate)) {
                now += 200_000;
                if (ateOnExit) state.food--;
                state.left = true;
            }
            state.tile = Tile.from(dest);
            return true;
        });
    }
    if (outcome === 'missed pickup') spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => true);
    if (outcome === 'foodless retreat') spyOn(Fight.prototype, 'execute').mockImplementation(async () => {
        state.tile = new Tile(2906, 9803, 0);
        state.food = 0;
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        if (walkOut) expect(state.food).toBe(ateOnExit ? 11 : 12);
        now += walkOut ? 95_328 : 295_328;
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
        const collected = await hunt();
        expect(state).toMatchObject({ kills: 0, left: true, bankOpen: true, tile: bank });
        if (outcome !== 'missed pickup' && outcome !== 'missed walking pickup') {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 600_001;
        }
        expect(collected).toBe(outcome === 'pickup' || outcome === 'walking pickup');
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each([true, false])('watchdog after a 15-minute hunt back at Falador (ate inside the lair=%p)', async ateInside => {
    const state = fixture();
    const bank = new Tile(2945, 3368);
    state.tile = bank;
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(supply, 'enterLair').mockImplementation(async () => {
        now += 298_000;
        state.food = 11;
        state.tile = new Tile(2909, 9808);
        return true;
    });
    spyOn(Fight.prototype, 'validate').mockReturnValueOnce(true).mockReturnValue(false);
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => {
        state.tile = new Tile(2902, 9803);
        if (ateInside) state.food--;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { now += ticks * 600; });
    spyOn(Banking, 'open').mockImplementation(async () => {
        expect(state.food).toBe(ateInside ? 10 : 11);
        now += 302_000;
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
        expect(await hunt()).toBe(false);
        expect(state).toMatchObject({ tile: bank, bankOpen: true, food: 0, bones: 0, left: true });
        expect(now).toBe(1_900_000);
        if (ateInside) {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 600_001;
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test.each([true, false])('watchdog after a walk stops three tiles short of the Dusty key gate (retry reaches gate=%p)', async reachesGate => {
    const state = fixture({ mockApproach: false });
    const bank = new Tile(2945, 3368);
    const gate = new Tile(2924, 9803);
    state.tile = bank;
    state.food = 20;
    state.drop = true;
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(reader, 'locs').mockReturnValue([{ id: 2623, name: 'Gate', typecode: 0, ops: ['Open'], tile: gate, distance: 0 }]);
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        if (gate.equals(dest) && state.tile.equals(bank)) {
            now += 300_000;
            state.food--;
            state.tile = new Tile(2927, 9803);
            return false;
        }
        if (gate.equals(dest) && !reachesGate) return false;
        state.tile = Tile.from(dest);
        return true;
    });
    spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem) {
        if (this.id !== 1590 || !state.tile.equals(gate)) return false;
        state.tile = new Tile(2923, 9803);
        return true;
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        now += 310_000;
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
        const collected = await hunt();
        expect(state).toMatchObject({ tile: bank, bankOpen: true, food: 0 });
        expect(Supervisor.intercept(ctx, bot)?.label).toBe(reachesGate ? undefined : 'watchdog recovery');
        expect(collected).toBe(reachesGate);
        expect(state.bones).toBe(reachesGate ? 1 : 0);
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test('yields after displacement from the Dusty key gate before returning to the same bank tile', async () => {
    const state = fixture({ mockApproach: false, mockExit: false });
    const bank = new Tile(2945, 3368);
    const gate = new Tile(2924, 9803);
    const surface = new Tile(2550, 3434);
    state.tile = bank;
    let now = 1_000_000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(reader, 'locs').mockReturnValue([{ id: 2623, name: 'Gate', typecode: 0, ops: ['Open'], tile: gate, distance: 0 }]);
    spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem) {
        if (this.id !== 1590 || !state.tile.equals(gate)) return false;
        state.tile = new Tile(2923, 9803);
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        if (gate.equals(dest)) {
            now += 270_000;
            state.tile = gate;
            return true;
        }
        now += 60_000;
        state.tile = state.tile.equals(surface) ? new Tile(2605, 3393) : surface;
        return false;
    });
    spyOn(Banking, 'open').mockImplementation(async () => {
        now += 390_000;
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
        expect(await hunt()).toBe(false);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        expect(state).toMatchObject({ tile: surface, kills: 0, food: 12, bankOpen: false });
        expect(await hunt()).toBe(true);
        expect(state).toMatchObject({ tile: bank, kills: 0, bones: 0, food: 0, bankOpen: true });
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        now += 600_001;
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        Scheduler.active = previous;
        clock.mockRestore();
        Supervisor.resetProgress();
    }
});

test('a low-food retreat with a failed bank deposit earns no watchdog progress', async () => {
    const state = fixture();
    spyOn(Fight.prototype, 'execute').mockImplementation(async () => { state.food = 2; });
    spyOn(Bank, 'depositAllMatching').mockResolvedValueOnce(undefined);
    const progress = spyOn(Execution, 'noteProgress');
    expect(await hunt()).toBe(false);
    expect(state).toMatchObject({ left: true, bankOpen: true, food: 2 });
    expect(progress).not.toHaveBeenCalled();
    expect(await refreshDragonBank(() => {})).toBe(true);
    expect(state).toMatchObject({ food: 0, bones: 0 });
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

function potionLeg(bankIds: [number, number][]) {
    return decide({
        journal: 'inProgress', stage: 9, progress: { stage: 9, flags: new Set() },
        inv: new Map([['lobster', 6]]), invIds: new Map([[WT_ITEM.GUAM_JANGER_VIAL.id, 1], [WT_ITEM.PESTLE.id, 1]]), worn: new Set(), noProgress: 0, bankCoins: 0,
        bankKnown: true, bank: new Map(), bankIds: new Map(bankIds), tile: new Tile(2612, 3092, 0)
    });
}

test('bat bones come from the bank first, and from the preparation when it has none', async () => {
    expect(potionLeg([[WT_ITEM.BAT_BONES.id, 1]]).kind).toBe('withdraw');
    expect(potionLeg([])).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Bat bones', count: 1 }] });
});

test('kills a level 6 bat and takes its bones', async () => {
    const state = { bones: 0, drop: false };
    const kills: FightStep[] = [];
    spyOn(fight, 'runFightStep').mockImplementation(async step => { kills.push(step); state.drop = true; return true; });
    spyOn(Inventory, 'countById').mockImplementation(id => id === WT_ITEM.BAT_BONES.id ? state.bones : 0);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async predicate => predicate());
    spyOn(reader, 'groundItems').mockImplementation(() => state.drop ? [{
        id: WT_ITEM.BAT_BONES.id, name: 'Bat bones', count: 1, tile: new Tile(3365, 3484, 0), distance: 1, ops: ['Take']
    }] : []);
    spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { state.bones++; state.drop = false; return true; });
    expect(await huntBatBones(() => {})).toBe(true);
    expect(kills).toEqual([expect.objectContaining({ npcId: 412 })]);
});

test('a bat fight that fails ends the hunt', async () => {
    spyOn(fight, 'runFightStep').mockResolvedValue(false);
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    expect(await huntBatBones(() => {})).toBe(false);
});
