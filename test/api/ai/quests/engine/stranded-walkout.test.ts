import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { STRAND_HOLD_MS, StrandLedger } from '#/bot/api/ai/quests/engine/stranded.js';
import type { QuestPocket } from '#/bot/api/ai/quests/engine/types.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import Tile from '#/bot/geometry/Tile.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const CELL: WorldTile = { x: 2400, z: 9500, level: 0 };
const OUTSIDE: WorldTile = { x: 3093, z: 3243, level: 0 };
const BANK = new Tile(3093, 3243, 0);

function fixture() {
    const state = {
        tile: { ...CELL } as WorldTile, now: 1_000_000, route: 'stranded' as 'stranded' | 'routable',
        leaveWorks: false, leaves: 0, teleports: 0, finished: [] as string[], picked: new Set(['runemysteries', 'doric'])
    };
    const cell: QuestPocket = {
        name: 'the test cell',
        contains: t => t.z >= 9400,
        leave: async () => {
            state.leaves++;
            if (state.leaveWorks) state.tile = { ...OUTSIDE };
            return state.leaveWorks;
        }
    };
    const originals = { pockets: doric.pockets, stage: runemysteries.readStage };
    restores.push(() => { doric.pockets = originals.pockets; runemysteries.readStage = originals.stage; });
    doric.pockets = [cell];
    runemysteries.readStage = undefined;
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null,
        pickedIds: () => state.picked,
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false,
        noteState: () => {},
        finish: reason => { state.finished.push(reason); }
    };
    const spies = [
        spyOn(Date, 'now').mockImplementation(() => state.now),
        spyOn(Game, 'tile').mockImplementation(() => state.tile),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Banking, 'open').mockResolvedValue(false),
        spyOn(Modals, 'close').mockResolvedValue(true),
        spyOn(Modals, 'closeIfOpen').mockResolvedValue(undefined),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Inventory, 'used').mockReturnValue(0),
        spyOn(Inventory, 'free').mockReturnValue(28),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'status').mockReturnValue('inProgress'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true),
        spyOn(doric, 'readStage').mockReturnValue(0),
        spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'withdraw', items: [{ name: 'Coins', qty: 1 }], bank: BANK }),
        spyOn(doric, 'decide').mockReturnValue({ kind: 'custom', name: 'work inside the cell', run: async () => true }),
        spyOn(WalkOut, 'bankRoute').mockImplementation(async () => state.route),
        spyOn(WalkOut, 'teleportOut').mockImplementation(async () => { state.teleports++; return false; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    for (const id of ['runemysteries', 'doric']) {
        engine['provisioned'].add(id);
        engine['deposited'].add(id);
        engine['freshened'].add(id);
    }
    return { engine, state };
}

test('a bank walk no route leaves goes out by the declared way out and does not park', async () => {
    const { engine, state } = fixture();
    state.picked = new Set(['runemysteries']);
    state.leaveWorks = true;
    await engine.execute();
    expect(state.leaves).toBe(1);
    expect(state.teleports).toBe(0);
    expect(state.tile).toEqual(OUTSIDE);
    expect(engine['parked'].size).toBe(0);
    expect(engine['runningId']).toBe('runemysteries');
});

test('a bank walk the planner routes keeps the old failure path', async () => {
    const { engine, state } = fixture();
    state.picked = new Set(['runemysteries']);
    state.route = 'routable';
    await engine.execute();
    await engine.execute();
    expect(state.leaves).toBe(0);
    expect(WalkOut.bankRoute).toHaveBeenCalledTimes(1);
    expect(engine['parked'].size).toBe(0);
});

test('with no way out the quest parks, and only the pocket\'s quests start from the tile', async () => {
    const { engine, state } = fixture();
    await engine.execute();
    expect(state.leaves).toBe(1);
    expect(state.teleports).toBe(1);
    expect(engine['parked'].has('runemysteries')).toBe(true);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('stranded at (2400,9500)');
    expect(engine['runningId']).toBeNull();

    await engine.execute();
    expect(engine['runningId']).toBe('doric');
    expect(state.finished).toEqual([]);
});

test('the run stops with the strand when no selected quest goes on from inside', async () => {
    const { engine, state } = fixture();
    state.picked = new Set(['runemysteries']);
    await engine.execute();
    await engine.execute();
    expect(state.finished).toHaveLength(1);
    expect(state.finished[0]).toContain('stranded at (2400,9500)');
    expect(state.teleports).toBe(1);
});

test('a held tile is not walked out of again until the hold runs out', async () => {
    const { engine, state } = fixture();
    state.picked = new Set(['runemysteries']);
    await engine.execute();
    engine['parked'].clear();
    engine['runningId'] = 'runemysteries';
    await engine.execute();
    expect(state.leaves).toBe(1);
    expect(state.teleports).toBe(1);
    state.now += STRAND_HOLD_MS + 1;
    engine['runningId'] = 'runemysteries';
    await engine.execute();
    expect(state.teleports).toBe(2);
});

test('the park lifts once the account stands somewhere else', async () => {
    const { engine, state } = fixture();
    await engine.execute();
    expect(engine['parked'].has('runemysteries')).toBe(true);
    state.tile = { ...OUTSIDE };
    state.route = 'routable';
    await engine.execute();
    expect(engine['parked'].has('runemysteries')).toBe(false);
    expect(engine['parkCounts'].get('runemysteries')).toBe(0);
});

test('a failed area recovery tries the teleport before it stops the run', async () => {
    const { engine, state } = fixture();
    state.tile = { ...OUTSIDE };
    const original = runemysteries.recover;
    restores.push(() => { runemysteries.recover = original; });
    runemysteries.recover = () => ({ kind: 'custom', name: 'climb out', run: async () => false });
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(state.teleports).toBe(1);
    expect(state.finished).toEqual(['could not recover from Rune Mysteries Quest: climb out after 4 attempts']);
});

test('a failed area recovery inside a pocket with its own quest holds and runs that quest', async () => {
    const { engine, state } = fixture();
    const original = runemysteries.recover;
    restores.push(() => { runemysteries.recover = original; });
    runemysteries.recover = () => ({ kind: 'custom', name: 'climb out', run: async () => false });
    for (let i = 0; i < 4; i++) await engine.execute();
    expect(state.finished).toEqual([]);
    await engine.execute();
    expect(engine['runningId']).toBe('doric');
});

test('standing in a blocked quest\'s declared pocket leaves it instead of stopping the run', async () => {
    const { engine, state } = fixture();
    state.picked = new Set(['runemysteries']);
    state.leaveWorks = true;
    const original = doric.resumeAt;
    restores.push(() => { doric.resumeAt = original; });
    doric.resumeAt = t => t.z >= 9400;
    await engine.execute();
    expect(state.leaves).toBe(1);
    expect(state.finished).toEqual([]);
    state.route = 'routable';
    await engine.execute();
    expect(engine['runningId']).toBe('runemysteries');
});

test('chained pockets are left in turn, and a failed way out is held from its tile', async () => {
    let tile: WorldTile = { x: 2500, z: 9600, level: 0 };
    const tileSpy = spyOn(Game, 'tile').mockImplementation(() => tile);
    restores.push(() => tileSpy.mockRestore());
    const calls: string[] = [];
    const lower: QuestPocket = { name: 'lower city', contains: t => t.z >= 9600, leave: async () => { calls.push('lower'); tile = { x: 2500, z: 9500, level: 0 }; return true; } };
    const upper: QuestPocket = { name: 'upper city', contains: t => t.z >= 9500 && t.z < 9600, leave: async () => { calls.push('upper'); return false; } };
    const modules = [{ ...doric, pockets: [upper] }, { ...runemysteries, pockets: [lower] }];
    const ledger = new StrandLedger();
    const end = await WalkOut.leavePockets(modules, ledger, tile, () => {});
    expect(calls).toEqual(['lower', 'upper']);
    expect(end).toEqual({ x: 2500, z: 9500, level: 0 });
    expect(ledger.leaveHeld('upper city', end, Date.now())).toBe(true);
    await WalkOut.leavePockets(modules, ledger, end, () => {});
    expect(calls).toEqual(['lower', 'upper']);
});
