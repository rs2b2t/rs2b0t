import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestModule, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { item, mockStartupBank } from '../startup-bank.fixture.js';

const mutated: { module: QuestModule; owned: boolean | undefined; read: QuestModule['readStage'] }[] = [];
afterEach(() => {
    mock.restore();
    for (const { module, owned, read } of mutated.splice(0)) Object.assign(module, { ownsInventory: owned, readStage: read });
});

const START = new Tile(3222, 3218, 0);
const COINS = 995;
const at = (tiles: number): Tile => new Tile(START.x + tiles, START.z, 0);

interface World {
    /** Where the legs of a quest are, in tiles east of the start; the quest is complete after the last. */
    legs: Record<string, number[]>;
    pack: InvItemSnapshot[];
    bank: { id: number; name: string; count: number }[];
}

/** Three or four made-up quests of a few legs each, on a line where every walk costs its length. */
function play(areas: readonly string[], { legs, pack = [], bank = [{ id: COINS, name: 'Coins', count: 5000 }] }: Partial<World> & Pick<World, 'legs'>) {
    const ids = Object.keys(legs);
    const state = {
        bank: mockStartupBank(pack), tile: START as Tile, done: [] as string[], walked: 0, log: [] as string[], finished: '',
        legsDone: new Map<string, number>(), next: {} as Record<string, QuestStep | undefined>, food: null as string | null, dead: false
    };
    const statusOf = (id: string): QuestStatus => {
        const count = state.legsDone.get(id);
        return count === undefined ? 'notStarted' : count >= legs[id]!.length ? 'complete' : 'inProgress';
    };
    const walk = (to: Tile): void => { state.walked += state.tile.distanceTo(to); state.tile = to; };
    const host: QuestHost = {
        log: line => state.log.push(line), verbose: () => false, foodItem: () => state.food, pickedIds: () => new Set(ids),
        skipPending: () => false, consumeSkip: () => false,
        consumeDeath: () => { const { dead } = state; state.dead = false; return dead; },
        noteState: () => {}, finish: reason => { state.finished = reason; }
    };
    spyOn(reader, 'bankItems').mockImplementation(() => bank.map((entry, slot) => item(entry.id, entry.name, slot)).map((entry, slot) => ({ ...entry, count: bank[slot]!.count })));
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
        const from = bank.find(entry => entry.name === name);
        if (!from) return false;
        from.count -= qty;
        const slots = from.id === COINS ? [{ ...item(from.id, name, state.bank.pack.length), count: qty }]
            : Array.from({ length: qty }, (_, i) => item(from.id, name, state.bank.pack.length + i));
        state.bank.pack = [...state.bank.pack, ...slots];
        return true;
    });
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Traversal, 'walkResilient').mockImplementation(async to => { walk(Tile.from(to)); return true; });
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => ({ ok: true, cost: Tile.from(from).distanceTo(to), waypoints: [], hops: [], expanded: 1 }));
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Skills, 'effective').mockReturnValue(60);
    spyOn(Skills, 'xp').mockReturnValue(10_000);
    spyOn(Quests, 'points').mockReturnValue(100);
    spyOn(Quests, 'status').mockImplementation(name => {
        const id = ids.find(quest => defById(quest)!.record.name === name);
        return id ? statusOf(id) : 'complete';
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    for (const id of ids) {
        const module = defById(id)!;
        mutated.push({ module, owned: module.ownsInventory, read: module.readStage });
        Object.assign(module, { ownsInventory: true, readStage: undefined });
        spyOn(module, 'decide').mockImplementation(snap => {
            if (snap.journal === 'complete') return { kind: 'done' };
            const leg = state.legsDone.get(id) ?? 0;
            const place = at(legs[id]![leg]!);
            return state.next[id] ?? {
                kind: 'custom', name: `leg ${leg}`, at: place,
                run: async () => { walk(place); state.legsDone.set(id, leg + 1); state.done.push(`${id} ${leg}`); return true; }
            };
        });
    }
    const engine = new QuestEngine(host, null, areas);
    const run = async (ticks = 200): Promise<string[]> => {
        for (let i = 0; i < ticks && !state.finished; i++) await engine.execute();
        return state.done;
    };
    return { state, engine, run };
}

// The queue takes Rune Mysteries before The Restless Ghost.
const CROSSED = { runemysteries: [30, 300, 60], priest: [40, 320, 50] };

test('with the option off each quest runs to its end before the next one starts', async () => {
    const { state, run } = play([], { legs: CROSSED });
    expect(await run()).toEqual(['runemysteries 0', 'runemysteries 1', 'runemysteries 2', 'priest 0', 'priest 1', 'priest 2']);
    expect(state.log.join('\n')).not.toContain('together');
    expect(state.log.join('\n')).not.toContain('shorter walk');
});

test('a combination of other quests changes nothing for these', async () => {
    const off = play([], { legs: CROSSED });
    const order = [...await off.run()];
    const walked = off.state.walked;
    mock.restore();
    const other = play(['ardougne'], { legs: CROSSED });
    expect(await other.run()).toEqual(order);
    expect(other.state.walked).toBe(walked);
});

test('two quests of a chosen combination share the walk out and the walk back', async () => {
    const apart = play([], { legs: CROSSED });
    await apart.run();
    const walked = apart.state.walked;
    mock.restore();
    const { state, run } = play(['lumbridge'], { legs: CROSSED });
    const order = await run();
    expect([...order].sort()).toEqual(['priest 0', 'priest 1', 'priest 2', 'runemysteries 0', 'runemysteries 1', 'runemysteries 2']);
    expect(order.slice(0, 2).sort()).toEqual(['priest 0', 'runemysteries 0']);
    expect(order.slice(2, 4).sort()).toEqual(['priest 1', 'runemysteries 1']);
    expect(state.walked).toBeLessThan(walked * 0.7);
    expect(state.finished).toContain('queue drained');
});

test('a quest that is not in the queue gets no turn', async () => {
    const { state, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300] } });
    expect(await run()).toEqual(['runemysteries 0', 'runemysteries 1']);
    expect(state.log.join('\n')).not.toContain('together');
});

test('one bank visit draws for the whole combination', async () => {
    const { state, run } = play(['lumbridge'], {
        legs: { runemysteries: [30], priest: [40], cook: [50] },
        bank: [{ id: COINS, name: 'Coins', count: 5000 }, { id: 1944, name: 'Egg', count: 3 }, { id: 1933, name: 'Pot of flour', count: 3 }]
    });
    await run();
    expect(state.log).toContain("working together: Rune Mysteries Quest, The Restless Ghost, Cook's Assistant");
    expect(state.bank.pack.map(entry => entry.name)).toEqual(expect.arrayContaining(['Egg', 'Pot of flour', 'Coins']));
    expect(state.done).toHaveLength(3);
    expect(Bank.withdrawX).toHaveBeenCalledTimes(3);
});

test('a quest that fails is parked by its own watchdog and the others go on', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320], cook: [50] } });
    state.next.runemysteries = { kind: 'custom', name: 'broken leg', at: at(5), run: async () => false };
    await run();
    expect(state.done.filter(leg => !leg.startsWith('runemysteries')).sort()).toEqual(['cook 0', 'priest 0', 'priest 1']);
    expect(engine['blocked'].has('runemysteries')).toBe(true);
    expect(engine['blocked'].has('priest')).toBe(false);
    expect(state.finished).toContain('queue drained');
});

test('a deposit of one quest leaves the things of the others in the pack', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [400], cook: [400] } });
    await run(3);
    state.bank.pack = [...state.bank.pack, item(552, 'Ghostspeak amulet', 1), item(1944, 'Egg', 2), item(1511, 'Logs', 3)];
    state.next.runemysteries = { kind: 'deposit', keep: ['air talisman'] };
    engine['runningId'] = 'runemysteries';
    await engine.execute();
    expect(state.bank.pack.map(entry => entry.name)).toEqual(['Coins', 'Ghostspeak amulet', 'Egg']);
});

test('a quest does not see what belongs to another quest of the combination', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] } });
    await run(3);
    state.bank.pack = [...state.bank.pack, item(552, 'Ghostspeak amulet', 1), item(1438, 'Air talisman', 2)];
    expect([...engine['buildSnapshot'](defById('runemysteries')!).inv.keys()]).toEqual(['coins', 'air talisman']);
    expect([...engine['buildSnapshot'](defById('priest')!).inv.keys()]).toEqual(['coins', 'ghostspeak amulet']);
});

test('a finished quest hands over where it stands, and only the last one walks back to a bank', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 260], priest: [40, 270] } });
    const retreats: number[] = [];
    spyOn(engine as unknown as { retreatToBank(): Promise<boolean> }, 'retreatToBank').mockImplementation(async () => {
        retreats.push(state.done.length);
        return true;
    });
    expect(await run()).toHaveLength(4);
    expect(retreats).toEqual([4]);
});

test('a finished quest walks back to a bank when the other one would only wait there', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 260], priest: [40, 270] } });
    await run(1);
    const retreat = spyOn(engine as unknown as { retreatToBank(): Promise<boolean> }, 'retreatToBank').mockImplementation(async () => {
        state.next.priest = undefined;
        return true;
    });
    state.legsDone.set('priest', 1);
    state.legsDone.set('runemysteries', 2);
    state.next.priest = { kind: 'wait', reason: 'return to the mainland' };
    engine['runningId'] = 'runemysteries';
    await engine.execute();
    expect(retreat).toHaveBeenCalledTimes(1);
    await run();
    expect(state.done).toContain('priest 1');
});

test('a death has every quest under way drawn for again', async () => {
    const { state, engine, run } = play(['lumbridge'], {
        legs: { runemysteries: [30, 300], priest: [40, 320] },
    });
    await run(5);
    const visits = state.log.filter(line => line.startsWith('working together')).length;
    expect(visits).toBe(1);
    state.dead = true;
    state.bank.pack = [];
    await run();
    expect(state.log.filter(line => line.startsWith('working together')).length).toBeGreaterThan(1);
    expect(engine['blocked'].size).toBe(0);
    expect(state.finished).toContain('queue drained');
});
