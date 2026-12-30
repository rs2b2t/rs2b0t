import { spyOn } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { decisionKey } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import type { DeathPile } from '#/bot/api/ai/quests/engine/deathPile.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QueueRow } from '#/bot/api/ai/quests/engine/queue.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as pileRun from '#/bot/api/ai/quests/exec/deathPile.js';
import * as steps from '#/bot/api/ai/quests/exec/steps.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { itemIds, itemName } from '#/bot/data/itemName.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

/** The two quests the engine is given; their decisions are set by each test. */
export const FIRST = runemysteries.record.id;
export const SECOND = doric.record.id;
const MODULES = { [FIRST]: runemysteries, [SECOND]: doric };
export const COINS = 995;

type Journal = QuestSnapshot['journal'];

/** An account the engine drives without a client: every step works on plain counts, unless `refuses` says it fails. */
export interface EngineState {
    now: number;
    tile: WorldTile;
    picked: string[];
    journal: Record<string, Journal>;
    stage: number;
    level: number;
    decide: Record<string, (snap: QuestSnapshot) => QuestStep>;
    refuses: (step: QuestStep) => boolean;
    pack: Map<number, number>;
    bank: Map<number, number>;
    worn: Set<number>;
    bankOpen: boolean;
    death: boolean;
    pile: DeathPile | null;
    /** Tiles of path back to a pile. */
    pilePath: number | null;
    /** What was picked up from piles, by id, in the order it was asked for. */
    fetched: number[][];
    /** Every step carried out, as its decision key. */
    ran: string[];
    /** Spawns waited for. */
    awaited: string[];
    log: string[];
    rows: QueueRow[];
    running: string | null;
    status: string;
    finished: string[];
}

export interface EngineWorld {
    engine: QuestEngine;
    host: QuestHost;
    state: EngineState;
    /** Runs the engine's loop, `everyMs` of game time apart. */
    ticks(count: number, everyMs?: number): Promise<void>;
    row(id: string): QueueRow | undefined;
    restore(): void;
}

export const work = (name = 'work', run: () => boolean | Promise<boolean> = () => true): QuestStep => ({ kind: 'custom', name, run: async () => run() });

const idOf = (item: { name: string; id?: number }): number => item.id ?? (item.name === 'Coins' ? COINS : itemIds(item.name)[0]!);

function move(from: Map<number, number>, to: Map<number, number>, id: number, count: number): boolean {
    const held = from.get(id) ?? 0;
    if (held < count) return false;
    if (held === count) from.delete(id);
    else from.set(id, held - count);
    to.set(id, (to.get(id) ?? 0) + count);
    return true;
}

function wear(state: EngineState, name: string): boolean {
    const id = idOf({ name });
    if (!move(state.pack, new Map(), id, 1)) return false;
    state.worn.add(id);
    return true;
}

async function carryOut(state: EngineState, step: QuestStep, log: (m: string) => void): Promise<boolean> {
    state.ran.push(decisionKey(step));
    if (state.refuses(step)) return false;
    switch (step.kind) {
        case 'custom': return step.run(log);
        case 'equip': return wear(state, step.item);
        case 'grabGround': case 'buy': return move(new Map([[idOf({ name: step.item }), 1]]), state.pack, idOf({ name: step.item }), 1);
        case 'scanBank': state.bankOpen = true; return true;
        case 'withdraw': state.bankOpen = true; return step.items.map(item => move(state.bank, state.pack, idOf(item), item.qty)).every(Boolean);
        case 'deposit':
            state.bankOpen = true;
            for (const [id, count] of [...state.pack]) if (!step.keepIds?.includes(id)) move(state.pack, state.bank, id, count);
            return true;
        default: return true;
    }
}

const items = (counts: ReadonlyMap<number, number>): InvItem[] => [...counts].map(([id, count], slot) => new InvItem({ id, name: itemName(id), count, slot, comId: 3214, ops: [] }));

/** The loadout reset banks the pack and gives nothing back, which is all these tests need of it. */
function stubReset(state: EngineState): (() => void)[] {
    const prepare = spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async function (this: QuestBankReset, module) {
        this['saved'] = { module, inventory: [], equipment: [], checkRationsOnArrival: false };
        for (const [id, count] of [...state.pack]) move(state.pack, state.bank, id, count);
        state.bankOpen = true;
        return true;
    });
    const restore = spyOn(QuestBankReset.prototype, 'restore').mockImplementation(async function (this: QuestBankReset) {
        this['saved'] = null;
        state.bankOpen = true;
        return true;
    });
    return [() => prepare.mockRestore(), () => restore.mockRestore()];
}

function stubClient(state: EngineState): (() => void)[] {
    const slots = (): InvItem[] => items(state.pack);
    const used = (): number => slots().reduce((sum, item) => sum + (item.id === COINS ? 1 : item.count), 0);
    const spies = [
        spyOn(Date, 'now').mockImplementation(() => state.now),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(steps, 'executeStep').mockImplementation(async (step, _hops, log) => carryOut(state, step, log)),
        spyOn(steps, 'awaitSpawn').mockImplementation(async ({ item }) => { state.awaited.push(item); }),
        spyOn(pileRun, 'pathTiles').mockImplementation(async () => state.pilePath),
        spyOn(pileRun, 'fetchDeathPile').mockImplementation(async (_pile, wanted) => { state.fetched.push(wanted.map(item => item.id)); return true; }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(WalkOut, 'sideStep').mockResolvedValue(undefined),
        spyOn(Game, 'tile').mockImplementation(() => state.tile),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'loaded').mockReturnValue(true),
        spyOn(Bank, 'waitReady').mockResolvedValue(true),
        spyOn(Bank, 'items').mockImplementation(() => items(state.bank).map(item => item.snap)),
        spyOn(Modals, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(Modals, 'closeIfOpen').mockImplementation(async () => { state.bankOpen = false; }),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockImplementation(() => items(new Map([...state.worn].map(id => [id, 1])))),
        spyOn(Inventory, 'items').mockImplementation(slots),
        spyOn(Inventory, 'used').mockImplementation(used),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - used()),
        spyOn(Skills, 'level').mockImplementation(() => state.level),
        spyOn(Skills, 'effective').mockImplementation(() => state.level),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Quests, 'journal').mockResolvedValue([]),
        spyOn(Quests, 'status').mockImplementation(name => {
            const id = Object.keys(MODULES).find(key => MODULES[key]!.record.name === name);
            return id === undefined ? 'complete' : state.journal[id] ?? 'complete';
        }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(runemysteries, 'readStage').mockImplementation(() => state.stage),
        spyOn(doric, 'readStage').mockReturnValue(10),
        ...Object.entries(MODULES).map(([id, module]) => spyOn(module, 'decide').mockImplementation(snap => state.decide[id]!(snap)))
    ];
    return [...spies.map(spy => () => spy.mockRestore()), stubProps(QuestFood, { extra: 0 })];
}

/** An engine with both quests underway and their packs already seen to, at the bank in Draynor. */
export function engineWorld(): EngineWorld {
    const state: EngineState = {
        now: 1_000_000, tile: { x: 3093, z: 3243, level: 0 }, picked: [FIRST], journal: { [FIRST]: 'inProgress', [SECOND]: 'inProgress' }, stage: 2, level: 70,
        decide: { [FIRST]: () => work('first'), [SECOND]: () => work('second') }, refuses: () => false,
        pack: new Map(), bank: new Map(), worn: new Set(), bankOpen: false, death: false, pile: null, pilePath: 50, fetched: [],
        ran: [], awaited: [], log: [], rows: [], running: null, status: '', finished: []
    };
    const host: QuestHost = {
        log: line => state.log.push(line), verbose: () => false, foodItem: () => null, automaticRecovery: () => true,
        pickedIds: () => new Set(state.picked), skipPending: () => false, consumeSkip: () => false,
        consumeDeath: () => { const death = state.death; state.death = false; return death; },
        deathPile: () => { const pile = state.pile; state.pile = null; return pile; },
        noteState: (rows, running, status) => { Object.assign(state, { rows, running, status }); },
        finish: reason => state.finished.push(reason)
    };
    const restores = [...stubReset(state), ...stubClient(state)];
    const engine = new QuestEngine(host);
    for (const id of [FIRST, SECOND]) for (const seen of ['provisioned', 'deposited', 'freshened', 'prepared'] as const) engine[seen].add(id);
    return {
        engine, host, state,
        ticks: async (count, everyMs = 600) => {
            for (let i = 0; i < count; i++) {
                await engine.execute();
                state.now += everyMs;
            }
        },
        row: id => state.rows.find(row => row.id === id),
        restore: () => { for (const undo of restores.reverse()) undo(); }
    };
}
