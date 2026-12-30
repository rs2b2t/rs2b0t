import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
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
import Tile from '#/bot/geometry/Tile.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const BANK = new Tile(3093, 3243, 0);
const COINS = { id: 995, name: 'Coins', count: 2000 };
const NOTES = { id: 291, name: 'Research notes', count: 1 };
const LOGS = { id: 1511, name: 'Logs', count: 1 };
const SHARK = { id: 385, name: 'Shark', count: 1 };
const VIAL = { id: 227, name: 'Vial of water', count: 1 };
const LAMP = { id: 2528, name: 'Lamp', count: 1 };

type Slot = typeof COINS;
const copies = (slot: Slot, n: number): Slot[] => Array.from({ length: n }, () => slot);

const roomFor = (snap: QuestSnapshot): QuestStep | null => (snap.freeSlots ?? 0) >= 4 ? null
    : { kind: 'deposit', keep: ['coins', 'research notes'], exactKeep: true, room: 4, reason: '4 free for the next step', bank: BANK };

/** The engine on one quest whose next step needs the bank; `open` and `deposit` say how each visit goes, and `refuses` what the bank never takes. */
function fixture(pack: Slot[], bankStep: (snap: QuestSnapshot) => QuestStep | null) {
    const state = {
        pack, bankOpen: false, opens: 0, wentOn: 0, finished: '', refuses: new Set<number>(),
        open: (_visit: number): boolean => true,
        deposit: (_visit: number): boolean => true
    };
    const count = (match: (slot: Slot) => boolean): number => state.pack.filter(match).reduce((sum, slot) => sum + slot.count, 0);
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null, pickedIds: () => new Set(['runemysteries']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false, noteState: () => {}, finish: reason => { state.finished = reason; }
    };
    const spies = [
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(reader, 'objCatalog').mockReturnValue([]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.bankOpen),
        spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true),
        spyOn(reader, 'inventorySize').mockReturnValue(28),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Game, 'tile').mockReturnValue(BANK),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'status').mockReturnValue('inProgress'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockImplementation(() => state.pack.map((slot, i) => new InvItem({ ...slot, slot: i, comId: 0, ops: [] }))),
        spyOn(Inventory, 'used').mockImplementation(() => state.pack.length),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - state.pack.length),
        spyOn(Inventory, 'count').mockImplementation(name => count(slot => slot.name.toLowerCase() === String(name).toLowerCase())),
        spyOn(Inventory, 'countById').mockImplementation(id => count(slot => slot.id === id)),
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'loaded').mockReturnValue(true),
        spyOn(Bank, 'waitReady').mockResolvedValue(true),
        spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
            if (state.deposit(state.opens)) state.pack = state.pack.filter(slot => state.refuses.has(slot.id) || !match(slot.name, slot.id));
        }),
        spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
            const slot = [VIAL, SHARK].find(item => item.id === id);
            if (!slot || state.pack.length + qty > 28) return false;
            state.pack = [...state.pack, ...copies(slot, qty)];
            return true;
        }),
        spyOn(Banking, 'open').mockImplementation(async () => {
            state.opens++;
            state.bankOpen = state.open(state.opens);
            return state.bankOpen;
        }),
        spyOn(Modals, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(Modals, 'closeIfOpen').mockImplementation(async () => { state.bankOpen = false; }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(runemysteries, 'readStage').mockImplementation(async () => 4),
        spyOn(runemysteries, 'decide').mockImplementation(snap => bankStep(snap)
            ?? { kind: 'custom', name: 'go on with the quest', run: async () => { state.wentOn++; return true; } })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    engine['runningId'] = 'runemysteries';
    for (const done of ['provisioned', 'deposited', 'freshened'] as const) engine[done].add('runemysteries');
    const ticks = async (n: number): Promise<void> => { for (let i = 0; i < n; i++) await engine.execute(); };
    return { engine, state, host, ticks };
}

const fullOfLogs = (): Slot[] => [COINS, NOTES, ...copies(LOGS, 26)];

test.each(['open', 'deposit'] as const)('a deposit for room whose first %s fails is tried again, and the quest carries on', async part => {
    const { engine, state, ticks } = fixture(fullOfLogs(), roomFor);
    state[part] = visit => visit > 1;
    await ticks(2);
    expect(engine['parkCounts'].size).toBe(0);
    expect(state.opens).toBe(2);
    expect(state.pack).toEqual([COINS, NOTES]);
    await ticks(1);
    expect(engine['runningId']).toBe('runemysteries');
    expect(state.wentOn).toBe(1);
});

test('a deposit for room that never reaches the bank is left to the failed-step watchdog', async () => {
    const { engine, state, ticks } = fixture(fullOfLogs(), roomFor);
    state.open = () => false;
    await ticks(7);
    expect(state.opens).toBe(7);
    expect(engine['parkCounts'].size).toBe(0);
    await ticks(2);
    expect(state.opens).toBe(8);
    expect(engine['parkCounts'].get('runemysteries')).toBe(1);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('no progress on');
});

test('a deposit for room that finished short parks the quest instead of asking again', async () => {
    const { engine, state, ticks } = fixture([COINS, ...copies(NOTES, 27)], roomFor);
    await ticks(2);
    expect(state.opens).toBe(1);
    expect(engine['parkCounts'].get('runemysteries')).toBe(1);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('asked again over the same pack');
});

test.each([
    { why: 'refuses an item', pack: [COINS, ...copies(NOTES, 26), LAMP], refused: LAMP.id },
    { why: 'is full', pack: [COINS, ...copies(NOTES, 20), ...copies(LOGS, 7)], refused: LOGS.id }
])('a deposit for room at a bank that $why parks the quest after a second try, and the next quest runs', async ({ pack, refused }) => {
    const { engine, state, host, ticks } = fixture(pack, roomFor);
    let doricRan = 0;
    host.automaticRecovery = () => true;
    host.pickedIds = () => new Set(['runemysteries', 'doric']);
    restores.push(...[
        spyOn(Quests, 'journal').mockResolvedValue([]),
        spyOn(doric, 'readStage').mockReturnValue(0),
        spyOn(doric, 'decide').mockReturnValue({ kind: 'custom', name: 'go on with the next quest', run: async () => { doricRan++; return true; } })
    ].map(spy => () => spy.mockRestore()));
    for (const done of ['provisioned', 'deposited', 'freshened'] as const) engine[done].add('doric');
    state.refuses.add(refused);
    await ticks(2);
    expect(state.opens).toBe(2);
    expect(engine['parkCounts'].size).toBe(0);
    await ticks(1);
    expect(engine['parkCounts'].get('runemysteries')).toBe(1);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('asked again over the same pack');
    await ticks(1);
    expect(doricRan).toBe(1);
    expect(state.opens).toBe(2);
    expect(state.finished).toBe('');
});

test('a deposit for room the bank cut short twice parks the quest, and the re-picked quest tries the bank again', async () => {
    const { engine, state, ticks } = fixture(fullOfLogs(), roomFor);
    state.deposit = visit => visit > 2;
    await ticks(8);
    expect(engine['parkCounts'].get('runemysteries')).toBe(1);
    expect(state.opens).toBe(3);
    expect(state.pack).toEqual([COINS, NOTES]);
    expect(state.finished).toBe('');
    expect(state.wentOn).toBeGreaterThan(0);
});

test('a bank that never takes the deposit for room ends the quest after three parks of two visits', async () => {
    const { engine, state, ticks } = fixture(fullOfLogs(), roomFor);
    state.deposit = () => false;
    await ticks(14);
    expect(state.opens).toBe(6);
    expect(engine['parkCounts'].get('runemysteries')).toBe(3);
    expect(state.finished).not.toBe('');
    expect(state.wentOn).toBe(0);
});

test('a deposit for room refused once over each of two packs does not park the quest', async () => {
    const { engine, state, ticks } = fixture(fullOfLogs(), roomFor);
    state.refuses = new Set([LOGS.id, SHARK.id]);
    await ticks(1);
    state.pack = [COINS, NOTES, ...copies(SHARK, 26)];
    await ticks(1);
    expect(state.opens).toBe(2);
    state.refuses.clear();
    await ticks(2);
    expect(engine['parkCounts'].size).toBe(0);
    expect(state.pack).toEqual([COINS, NOTES]);
    expect(state.wentOn).toBe(1);
});

test('a kit withdrawal that makes room is tried again after a failed bank open', async () => {
    const { engine, state, ticks } = fixture([COINS, ...copies(SHARK, 27)], snap => snap.invIds?.has(VIAL.id) ? null
        : { kind: 'withdraw', kit: 'potion', items: [{ name: VIAL.name, id: VIAL.id, qty: 1 }], room: { foods: [SHARK.id] }, bank: BANK });
    state.open = visit => visit > 1;
    await ticks(3);
    expect(engine['parkCounts'].size).toBe(0);
    expect(state.opens).toBe(2);
    expect(state.pack.filter(slot => slot.id === SHARK.id)).toHaveLength(26);
    expect(state.wentOn).toBe(1);
});
