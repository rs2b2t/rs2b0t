import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import type { QuestModule, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { item, mockStartupBank } from '../startup-bank.fixture.js';

const mutated: { module: QuestModule; owned: boolean | undefined; read: QuestModule['readStage'] }[] = [];
afterEach(() => {
    mock.restore();
    // Why: a test that plays twice notes the already changed module second, so the first note has to be put back last.
    for (const { module, owned, read } of mutated.splice(0).reverse()) Object.assign(module, { ownsInventory: owned, readStage: read });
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
    spyOn(Bank, 'withdrawXById').mockImplementation((id, qty) => Bank.withdrawX(id, qty));
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
        const from = bank.find(entry => entry.name === name || entry.id === name);
        if (!from) return false;
        from.count -= qty;
        const slots = from.id === COINS ? [{ ...item(from.id, from.name, state.bank.pack.length), count: qty }]
            : Array.from({ length: qty }, (_, i) => item(from.id, from.name, state.bank.pack.length + i));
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

test.each([[3, 'last'], [12, 'on the way']] as [number, string][])('with %i quest points to begin with, the quest that asks for 12 gets its turn %s', async (points, when) => {
    const { state, run } = play(['falador'], { legs: { druid: [30, 300], gobdip: [80, 310], blackknight: [50] } });
    spyOn(Quests, 'points').mockImplementation(() => points + (state.done.includes('druid 1') ? 4 : 0) + (state.done.includes('gobdip 1') ? 5 : 0));
    let retaliates = true;
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliates);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { retaliates = on; return true; });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition());
    const order = await run();
    expect([...order].sort()).toEqual(['blackknight 0', 'druid 0', 'druid 1', 'gobdip 0', 'gobdip 1']);
    if (when === 'last') expect(order.at(-1)).toBe('blackknight 0');
    else expect(order.indexOf('blackknight 0')).toBeLessThan(3);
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

test('a finished quest takes its own way out before it hands over, and hands nothing over until that works', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 260], priest: [40, 270] } });
    const order: string[] = [];
    const module = defById('priest')!;
    module.exit = async () => { order.push(`exit after ${state.done.length}`); return order.length > 1; };
    spyOn(engine as unknown as { retreatToBank(): Promise<boolean> }, 'retreatToBank').mockImplementation(async () => {
        order.push(`retreat after ${state.done.length}`);
        return state.done.length === 4;
    });
    try {
        await run();
    } finally {
        delete module.exit;
    }
    expect(state.done.at(-1)).toBe('runemysteries 1');
    expect(order).toEqual(['exit after 3', 'retreat after 3', 'exit after 3', 'retreat after 4']);
});

test('a finished quest walks back to a bank when the other one would only wait there', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 260], priest: [40, 270] } });
    await run(3);
    expect(engine['sameArea']!.isStocked('priest')).toBe(true);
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

/** The quests of a script that starts while they are half done; their modules leave the pack to the engine. */
function resumed(state: ReturnType<typeof play>['state'], ...ids: string[]): void {
    for (const id of ids) {
        state.legsDone.set(id, 0);
        Object.assign(defById(id)!, { ownsInventory: false });
    }
}

const junk = (count: number): InvItemSnapshot[] => Array.from({ length: count }, (_, i) => item(1511, 'Logs', i));

test('a restart with a pack full of junk banks it before the second quest needs the room', async () => {
    const { state, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] }, pack: junk(28) });
    resumed(state, 'runemysteries', 'priest');
    const free: number[] = [];
    state.next.priest = {
        kind: 'custom', name: 'take the amulet', at: at(40),
        run: async () => { free.push(Inventory.free()); state.next.priest = undefined; return true; }
    };
    await run();
    expect(free).toEqual([28]);
    expect(state.done).toHaveLength(4);
});

test('a pack with one slot left is cleaned too, because the purse would take that slot', async () => {
    const { state, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] }, pack: junk(27) });
    resumed(state, 'runemysteries', 'priest');
    await run();
    expect(state.bank.pack.map(entry => entry.name)).not.toContain('Logs');
    expect(state.done).toHaveLength(4);
});

test('the clean-up leaves the ration in the pack, whichever food it is', async () => {
    const { state, engine, run } = play(['lumbridge-varrock'], {
        legs: { runemysteries: [30, 300], fluffs: [40, 320] },
        pack: [...junk(20), ...Array.from({ length: 8 }, (_, i) => item(351, 'Pike', 20 + i))]
    });
    resumed(state, 'runemysteries', 'fluffs');
    await run(1);
    expect(state.bank.deposits).toEqual([]);
    engine['runningId'] = 'fluffs';
    await run(1);
    expect(state.bank.pack.map(entry => entry.name)).toEqual(Array.from({ length: 8 }, () => 'Pike'));
});

test('a restart does not walk to a bank for a purse that stays in the pack', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] }, pack: [{ ...item(COINS, 'Coins', 0), count: 1000 }] });
    resumed(state, 'runemysteries', 'priest');
    await run(1);
    engine['runningId'] = 'priest';
    const visits = state.bank.openCalls.length;
    await run(1);
    expect(state.bank.openCalls).toHaveLength(visits);
    expect(state.bank.pack.map(entry => entry.name)).toContain('Coins');
});

test('a walk to the bank that is cut short does not spend the shared visit', async () => {
    const { state, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] } });
    let calls = 0;
    spyOn(Banking, 'open').mockImplementation(async () => {
        if (++calls === 2) return false;
        state.bank.open = true;
        return true;
    });
    await run();
    expect(state.log.filter(line => line.startsWith('working together'))).toHaveLength(1);
    expect(state.bank.pack.map(entry => entry.name)).toContain('Coins');
    expect(state.done).toHaveLength(4);
});

test('a bank that cannot be reached holds up the combination three times and no more', async () => {
    const { state, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] } });
    let calls = 0;
    spyOn(Banking, 'open').mockImplementation(async () => {
        state.bank.open = ++calls === 1;
        return state.bank.open;
    });
    await run(6);
    expect(calls).toBe(4);
    expect(state.done).toEqual(['runemysteries 0']);
});

test('a quest knows the ration in the pack by name, whoever it was drawn for', async () => {
    const vampire = defById('vampire')!;
    const { decide } = vampire;
    const { engine, run, state } = play(['lumbridge-draynor'], {
        legs: { haunted: [30, 300], vampire: [40, 320], runemysteries: [500] },
        bank: [{ id: COINS, name: 'Coins', count: 5000 }, { id: 351, name: 'Pike', count: 10 }]
    });
    await run(3);
    expect(state.bank.pack.map(entry => entry.name)).toContain('Pike');
    spyOn(vampire, 'decide').mockImplementation(snap => decide({ ...snap, stage: 0 }));
    expect(await engine['areaNext'](vampire)).toMatchObject({ kind: 'talk' });
    expect(QuestFood.name).toBe('Trout');
    engine['runningId'] = 'vampire';
    await engine.execute();
    expect(state.bank.pack.map(entry => entry.name)).toContain('Pike');
});

test('a restart leaves the things of a quest that has eaten its food in the pack', async () => {
    const { state, engine, run } = play(['lumbridge-draynor'], {
        legs: { runemysteries: [30, 300], haunted: [40, 320], priest: [50, 340] },
        pack: [item(277, 'Oil can', 0), item(333, 'Trout', 1)],
        bank: [{ id: COINS, name: 'Coins', count: 5000 }, { id: 333, name: 'Trout', count: 20 }]
    });
    resumed(state, 'runemysteries', 'haunted');
    Object.assign(engine['host'], { prepare: async () => 'ready' });
    await run(1);
    expect([...engine['buildSnapshot'](defById('runemysteries')!).inv.keys()]).toEqual(['trout']);
    expect([...engine['buildSnapshot'](defById('haunted')!).inv.keys()]).toEqual(['oil can', 'trout']);
});

test('the quest that goes on from a cellar is the one that can leave it', async () => {
    const { state, engine } = play(['lumbridge-draynor'], { legs: { runemysteries: [30, 300], vampire: [40], cook: [50, 60] } });
    for (const id of ['runemysteries', 'cook']) state.legsDone.set(id, 1);
    state.legsDone.set('vampire', 1);
    state.tile = new Tile(3077, 9771, 0);
    engine['runningId'] = 'vampire';
    engine['sameArea']!.noteStocked(['runemysteries', 'vampire', 'cook'].map(id => defById(id)!));
    engine['bankKnown'] = true;
    engine['sessionStart'] = false;
    await engine.execute();
    expect(engine['runningId']).toBeNull();
    spyOn(engine as unknown as { passTurn(): Promise<boolean> }, 'passTurn').mockResolvedValue(true);
    await engine.execute();
    expect(engine['runningId']).toBe('cook');
});

test('a journal that did not open is read again before the next comparison', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [30, 300], priest: [40, 320] } });
    await run(2);
    state.legsDone.set('priest', 0);
    const read = mock(async (): Promise<number | undefined> => read.mock.calls.length > 1 ? 1 : undefined);
    Object.assign(defById('priest')!, { readStage: read });
    await engine['areaNext'](defById('priest')!);
    await engine['areaNext'](defById('priest')!);
    await engine['areaNext'](defById('priest')!);
    expect(read).toHaveBeenCalledTimes(2);
});

/** Two quests under way with the visit made, the first of them running. */
function between(legs: Record<string, number[]>, pack: InvItemSnapshot[] = [], areas: readonly string[] = ['lumbridge']) {
    const played = play(areas, { legs, pack });
    const { state, engine } = played;
    for (const id of Object.keys(legs)) state.legsDone.set(id, 0);
    engine['sameArea']!.enter('runemysteries', id => id in legs);
    engine['sameArea']!.noteStocked(Object.keys(legs).map(id => defById(id)!));
    engine['bankKnown'] = true;
    engine['sessionStart'] = false;
    engine['runningId'] = 'runemysteries';
    return played;
}

test('a bank step of a combination goes to the nearest bank, not to the one its quest names', async () => {
    const { state, engine } = between({ runemysteries: [30], priest: [400] }, junk(3));
    state.next.runemysteries = { kind: 'deposit', keep: [], bank: at(500) };
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(1);
    expect(state.bank.openCalls[0]?.stand).not.toEqual(at(500));
    state.next.priest = { kind: 'deposit', keep: [], bank: at(500) };
    expect(await engine['areaNext'](defById('priest')!)).toEqual({ kind: 'deposit', keep: [], bank: undefined });
});

test('a quest that starts beside others does not bank their things', async () => {
    const { state, engine } = between({ runemysteries: [400], priest: [30] }, [item(1438, 'Air talisman', 0)]);
    state.legsDone.delete('priest');
    engine['runningId'] = 'priest';
    await engine.execute();
    expect(state.bank.pack.map(entry => entry.name)).toEqual(['Air talisman']);
    expect(state.done).toEqual(['priest 0']);
});

test('a quest that banks for room goes on when the whole pack belongs to open quests', async () => {
    const eggs = Array.from({ length: 26 }, (_, slot) => item(1944, 'Egg', slot));
    for (const [pack, banks] of [[eggs, 0], [[...eggs, item(1511, 'Logs', 26)], 1]] as const) {
        const { state, engine } = between({ runemysteries: [30], cook: [400] }, [...pack]);
        const leg: QuestStep = { kind: 'custom', name: 'leg', at: at(5), run: async () => { state.done.push('leg'); return true; } };
        spyOn(defById('runemysteries')!, 'decide').mockImplementation(snap => (snap.freeSlots ?? 0) < 4 ? { kind: 'deposit', keep: [] } : leg);
        await engine.execute();
        expect(state.bank.openCalls).toHaveLength(banks);
        expect(state.done).toEqual(banks ? [] : ['leg']);
        expect(state.bank.pack.map(entry => entry.name)).not.toContain('Logs');
        mock.restore();
    }
});

test('a quest that still gathers goes on gathering when there is nothing to bank for room', async () => {
    const { state, engine } = between({ runemysteries: [400], gobdip: [30] }, Array.from({ length: 27 }, (_, slot) => item(1438, 'Air talisman', slot)));
    const gobdip = defById('gobdip')!;
    Object.assign(gobdip, { ownsInventory: false });
    state.legsDone.delete('gobdip');
    const gather = spyOn(gobdip.gather!, 'goblin mail').mockImplementation(snap => (snap.freeSlots ?? 0) < 3
        ? { kind: 'deposit', keep: [] }
        : { kind: 'custom', name: 'farm', at: at(5), run: async () => { state.done.push('farm'); return true; } });
    const area = engine['sameArea']!;
    Object.assign(area, { group: { id: 'made up', quests: ['runemysteries', 'gobdip'] }, open: ['runemysteries', 'gobdip'] });
    spyOn(area, 'enter').mockReturnValue(true);
    area.noteStocked([gobdip]);
    engine['deposited'].add('gobdip');
    engine['runningId'] = 'gobdip';
    await engine.execute();
    expect(gather).toHaveBeenCalled();
    expect(state.done).toEqual(['farm']);
    expect(state.bank.openCalls).toEqual([]);
});

test('a quest that has to eat fetches a new ration when it takes the turn after another one ate it', async () => {
    const trout = (count: number) => Array.from({ length: count }, (_, slot) => item(333, 'Trout', slot));
    for (const [left, held, takesOver] of [[2, 8, true], [5, 5, true], [2, 2, false]] as const) {
        const { state, engine } = between({ runemysteries: [400], vampire: [30] }, trout(left), ['lumbridge-draynor']);
        engine['lastBankCounts'] = new Map([['trout', 20]]);
        engine['runningId'] = 'vampire';
        engine['takesOver'] = takesOver;
        spyOn(reader, 'bankItems').mockReturnValue([{ ...item(333, 'Trout', 0), count: 20 }]);
        spyOn(Bank, 'withdrawX').mockImplementation(async (_name, qty) => { state.bank.pack = [...state.bank.pack, ...trout(qty)]; return true; });
        for (let i = 0; i < 3 && state.done.length === 0; i++) await engine.execute();
        expect(state.done).toEqual(['vampire 0']);
        expect(state.bank.pack).toHaveLength(held);
        mock.restore();
    }
});

test('a full pack is cleaned before a bank visit without the things of the others', async () => {
    const { state, engine } = between({ runemysteries: [30], cook: [400] }, [...junk(26), item(1944, 'Egg', 26)]);
    state.next.runemysteries = { kind: 'withdraw', items: [{ name: 'Air talisman', qty: 1 }] };
    engine['deposited'].add('runemysteries');
    await engine.execute();
    expect(state.bank.pack.map(entry => entry.name)).toEqual(['Egg']);
});

test('a bank reset learns what the others have in the pack', async () => {
    const named: (readonly string[])[] = [];
    const learn = async (module: QuestModule): Promise<boolean> => { named.push(module.tools ?? []); return true; };
    const { state, engine, run } = between({ runemysteries: [30], priest: [400] });
    Object.assign(engine['host'], { automaticRecovery: () => true });
    spyOn(QuestBankReset.prototype, 'tick').mockImplementation(learn);
    state.next.runemysteries = { kind: 'custom', name: 'broken leg', at: at(5), run: async () => false };
    for (let i = 0; i < 40 && named.length === 0; i++) await run(1);
    expect(named[0]).toContain('ghostspeak amulet');
    mock.restore();

    named.length = 0;
    const fed = between({ runemysteries: [30], priest: [400], vampire: [50] }, [], ['lumbridge-draynor']);
    Object.assign(fed.engine['host'], { prepare: async () => 'ready' });
    spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(learn);
    fed.engine['runningId'] = 'vampire';
    await fed.run(1);
    expect(named[0]).toContain('ghostspeak amulet');
});

test('a half-done quest that is not ticked gets no turn and has no claim on the pack', async () => {
    const { state, engine, run } = play(['lumbridge'], { legs: { runemysteries: [300], cook: [320], priest: [40] } });
    Object.assign(engine['host'], { pickedIds: () => new Set(['runemysteries', 'cook']) });
    state.legsDone.set('priest', 0);
    await run(2);
    state.bank.pack = [...state.bank.pack, item(552, 'Ghostspeak amulet', 1)];
    expect([...engine['buildSnapshot'](defById('runemysteries')!).inv.keys()]).toContain('ghostspeak amulet');
    await run();
    expect([...state.done].sort()).toEqual(['cook 0', 'runemysteries 0']);
});

test('a quest that is parked, given up, held back or still to be trained for gets no turn', () => {
    const { engine } = between({ runemysteries: [30], priest: [40], vampire: [50] }, [], ['lumbridge-draynor']);
    expect(engine['canGoOn']('priest')).toBe(true);
    engine['parked'].add('priest');
    expect(engine['canGoOn']('priest')).toBe(false);
    engine['parked'].clear();
    engine['blocked'].set('priest', ['given up']);
    expect(engine['canGoOn']('priest')).toBe(false);
    engine['blocked'].clear();
    for (let i = 0; i < 2; i++) engine['nearDeaths'].note('priest', 'a fight', Date.now());
    expect(engine['canGoOn']('priest')).toBe(false);
    expect(engine['canGoOn']('vampire')).toBe(true);
    Object.assign(engine['host'], { prepare: async () => 'ready' });
    expect(engine['canGoOn']('vampire')).toBe(false);
    engine['prepared'].add('vampire');
    expect(engine['canGoOn']('vampire')).toBe(true);
});

test('a step that fails keeps the turn, so its own watchdog counts it', async () => {
    const { state, run } = between({ runemysteries: [30], priest: [400] });
    state.next.runemysteries = { kind: 'custom', name: 'broken leg', at: at(300), run: async () => false };
    await run(1);
    state.legsDone.set('priest', 0);
    state.next.priest = { kind: 'custom', name: 'near leg', at: at(60), run: async () => true };
    await run(3);
    expect(state.log.join('\n')).not.toContain('goes first');
});

test('a quest whose journal did not open keeps the turn until it is read', async () => {
    const { state, run } = between({ runemysteries: [300], priest: [40] });
    Object.assign(defById('runemysteries')!, { readStage: async () => undefined });
    await run(1);
    expect(state.log.join('\n')).not.toContain('goes first');
    Object.assign(defById('runemysteries')!, { readStage: async () => 1 });
    state.legsDone.set('runemysteries', 0);
    state.tile = START;
    await run(1);
    expect(state.log.join('\n')).toContain('The Restless Ghost has the shorter walk');
});

test('the purse and the food of the shared visit are not drawn again for each quest', async () => {
    const { state, engine, run } = play(['lumbridge-varrock'], {
        legs: { fluffs: [30, 300], priest: [40, 320] },
        bank: [{ id: COINS, name: 'Coins', count: 5000 }, { id: 333, name: 'Trout', count: 40 }]
    });
    for (const id of ['fluffs', 'priest']) Object.assign(defById(id)!, { ownsInventory: false });
    state.food = 'Trout';
    for (let i = 0; i < 10 && !engine['sameArea']!.isStocked('fluffs'); i++) await run(1);
    const names = (): string[] => (Bank.withdrawX as unknown as { mock: { calls: [string, number][] } }).mock.calls.map(([name]) => name);
    expect(names().sort()).toEqual(['Coins', 'Trout']);
    const ration = Array.from({ length: 8 }, (_, slot) => item(333, 'Trout', slot));
    state.bank.pack = [...ration, ...defById('fluffs')!.record.items.map(({ name }, slot) => item(2000 + slot, name, 8 + slot))];
    await run();
    expect(names()).toHaveLength(2);
    expect(state.done).toHaveLength(4);
});

test('a quest that still lacks its items is compared by the walk to them', async () => {
    const { engine } = between({ runemysteries: [30], cook: [400] });
    Object.assign(defById('cook')!, { ownsInventory: false });
    engine['lastBankCounts'] = new Map([['egg', 1], ['pot of flour', 1], ['bucket of milk', 1]]);
    expect(await engine['areaNext'](defById('cook')!)).toMatchObject({ kind: 'withdraw' });
    engine['provisioned'].add('cook');
    expect(await engine['areaNext'](defById('cook')!)).toMatchObject({ kind: 'custom', name: 'leg 0' });
});
