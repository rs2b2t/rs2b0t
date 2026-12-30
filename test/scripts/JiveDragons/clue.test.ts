import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Game } from '#/bot/api/game/Game.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { SolveClue } from '#/bot/api/ai/clues/SolveClue.js';
import { ClueExecutor } from '#/bot/api/ai/clues/ClueExecutor.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { scenario, restoreScenario } from './scheduler.fixture.js';

beforeEach(() => { spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'no test route', expanded: 0 }); });
afterEach(restoreScenario);

test('post-clue restocking keeps the trail teleport policy for the trip back to the bank', async () => {
    const fixture = await scenario('taverley-blue', 'melee');
    fixture.bot.clueRestock = true;
    spyOn(Game, 'tile').mockReturnValue(new Tile(3305, 3494, 0));
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);

    await fixture.task('BankRun').execute();

    expect(walk).toHaveBeenCalledTimes(1);
    expect(walk.mock.calls[0]?.[1]?.policy?.useTeleports).toBe(true);
    expect(fixture.bot.clueRestock).toBe(true);
});

async function clueScenario(weapon = '', style = 'range', site = 'taverley-blue') {
    const fixture = await scenario(site, style, { solveClues: true, weapon });
    const task = fixture.task('SolveClue');
    if (!(task instanceof SolveClue)) throw new Error('Missing clue task');
    spyOn(task, 'validate').mockRestore();
    spyOn(Inventory, 'items').mockReturnValue([new InvItem({ id: 3490, name: 'Clue scroll', count: 1, slot: 0, comId: 1, ops: ['Read'] })]);
    return { ...fixture, clue: task };
}

test('does not hand off an early clue while the victim is alive', async () => {
    const fixture = await clueScenario();
    await fixture.engage();
    expect(fixture.fight.blocksLoot()).toBe(true);
    expect(fixture.clue.validate()).toBe(false);
});

test('does not hand off a clue while safe food return is pending', async () => {
    const fixture = await clueScenario();
    fixture.bot.lootRun = { food: [] };
    expect(fixture.clue.validate()).toBe(false);
});

test('hands off after fight and loot finish without changing emergency or ammo priority', async () => {
    const fixture = await clueScenario();
    expect(fixture.clue.validate()).toBe(true);
    const tasks = fixture.bot['tasks'];
    expect(tasks.indexOf(fixture.task('GearEquip'))).toBeLessThan(tasks.indexOf(fixture.clue));
    expect(tasks.indexOf(fixture.task('PanicBank'))).toBeLessThan(tasks.indexOf(fixture.clue));
    expect(tasks.indexOf(fixture.task('Retreat'))).toBeLessThan(tasks.indexOf(fixture.clue));
});

test('a yielded melee hard clue keeps its guardian weapon through the host scheduler', async () => {
    const fixture = await clueScenario('Rune scimitar', 'melee');
    const clue = new InvItem({ id: 2723, name: 'Clue scroll (hard)', count: 1, slot: 0, comId: 1, ops: ['Read'] });
    const weapon = new InvItem({ id: 1333, name: 'Rune scimitar', count: 1, slot: 1, comId: 1, ops: ['Wield'] });
    let armed = 'Rune scimitar';
    spyOn(Inventory, 'items').mockReturnValue([clue, weapon]);
    spyOn(Equipment, 'contains').mockImplementation(name => name === armed);
    spyOn(Equipment, 'equip').mockImplementation(async name => { armed = name; return true; });
    fixture.clue['host'].prepareInitialBank = async () => true;
    fixture.clue['bankFirst'] = async () => { armed = 'Dragon dagger(p)'; return true; };
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('yield');
    await fixture.clue.execute();
    const gear = fixture.task('GearEquip');
    spyOn(gear, 'validate').mockRestore();
    const style = fixture.task('SetAttackStyle');
    spyOn(style, 'validate').mockRestore();
    spyOn(Game, 'combatMode').mockReturnValue(-1);
    expect(gear.validate()).toBe(false);
    expect(style.validate()).toBe(false);
    spyOn(EventSignal, 'pending').mockReturnValue(true);
    expect(gear.validate()).toBe(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    await fixture.bot.loop();
    expect(armed).toBe('Dragon dagger(p)');
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
});

test('low HP with a hard-clue Shark pack does not trigger dragon banking during a yielded trail', async () => {
    const fixture = await clueScenario('Rune scimitar', 'melee');
    spyOn(Inventory, 'items').mockReturnValue([
        new InvItem({ id: 2723, name: 'Clue scroll (hard)', count: 1, slot: 0, comId: 1, ops: ['Read'] }),
        new InvItem({ id: 385, name: 'Shark', count: 1, slot: 1, comId: 1, ops: ['Eat'] })
    ]);
    fixture.clue['host'].prepareInitialBank = async () => true;
    fixture.clue['bankFirst'] = async () => true;
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('yield');
    await fixture.clue.execute();
    spyOn(Skills, 'effective').mockReturnValue(10);
    const panic = fixture.task('PanicBank');
    spyOn(panic, 'validate').mockRestore();
    expect(fixture.clue.ownsEquipment()).toBe(true);
    expect(panic.validate()).toBe(false);
    expect(fixture.task('BankRun').validate()).toBe(false);
});

test('finishing a hard clue requires a dragon restock even when food and weapons remain', async () => {
    const fixture = await clueScenario('Rune scimitar', 'melee');
    let here = new Tile(2900, 9800, 0);
    let pack = [new InvItem({ id: 2723, name: 'Clue scroll (hard)', count: 1, slot: 0, comId: 1, ops: ['Read'] })];
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Inventory, 'items').mockImplementation(() => pack);
    spyOn(Inventory, 'count').mockReturnValue(100);
    spyOn(Equipment, 'contains').mockImplementation(name => name === 'Rune scimitar');
    spyOn(Equipment, 'items').mockReturnValue([new InvItem({ id: 1333, name: 'Rune scimitar', count: 1, slot: 3, comId: 1688, ops: ['Remove'] })]);
    spyOn(Game, 'teleport').mockImplementation(async () => { here = new Tile(2965, 3379, 0); return true; });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { here = Tile.from(tile); return true; });
    fixture.clue['bankFirst'] = async () => true;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        pack = [new InvItem({ id: 379, name: 'Lobster', count: 1, slot: 0, comId: 1, ops: ['Eat'] })];
        return 'done';
    });

    await fixture.clue.execute();

    expect(fixture.clue.ownsEquipment()).toBe(false);
    expect(fixture.task('BankRun').validate()).toBe(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    await fixture.task('BankRun').execute();
    expect(fixture.bot.bankTrips).toBe(0);
    expect(fixture.task('BankRun').validate()).toBe(true);
});

test('finishing a casket-only trail requires post-clue restocking', async () => {
    const fixture = await clueScenario('Rune scimitar', 'melee');
    let pack = [new InvItem({ id: 2714, name: 'Casket', count: 1, slot: 0, comId: 1, ops: ['Open'] })];
    spyOn(Inventory, 'items').mockImplementation(() => pack);
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        pack = [new InvItem({ id: 379, name: 'Lobster', count: 1, slot: 0, comId: 1, ops: ['Eat'] })];
        return 'done';
    });
    expect(fixture.bot.clueRestock).toBe(false);

    await fixture.clue.execute();

    expect(fixture.bot.clueRestock).toBe(true);
    expect(fixture.bot.cluesSolved).toBe(1);
    expect(fixture.task('BankRun').validate()).toBe(true);
});

test.each(['teleport', 'missing runes', 'failed teleport', 'failed egress'])('uses existing %s egress before choosing a nearby bank', async mode => {
    const fixture = await clueScenario();
    let here = new Tile(2900, 9800, 0);
    const events: string[] = [];
    const upkeep = async (): Promise<void> => {};
    Sustain.set(upkeep);
    spyOn(reader, 'locs').mockImplementation(() => mode === 'failed egress' ? [] : [{
        id: 2623, typecode: 0, name: 'Gate', ops: ['Open'], tile: new Tile(2923, 9803, 0), distance: 0
    }]);
    spyOn(Loc.prototype, 'interact').mockImplementation(async () => {
        events.push('gate');
        here = new Tile(2924, 9803, 0);
        return true;
    });
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Skills, 'level').mockReturnValue(99);
    spyOn(Inventory, 'count').mockReturnValue(mode === 'missing runes' || mode === 'failed egress' ? 0 : 100);
    spyOn(Game, 'teleport').mockImplementation(async () => {
        expect(Sustain.hook).toBe(upkeep);
        events.push('teleport');
        if (mode === 'failed teleport') return false;
        here = new Tile(2965, 3379, 0);
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        expect(Sustain.hook).toBe(upkeep);
        events.push(`walk:${tile.x},${tile.z}`);
        if (mode === 'failed egress') return false;
        here = Tile.from(tile);
        return true;
    });
    spyOn(Bank, 'openNearest').mockImplementation(async () => {
        events.push(`open:${here.x},${here.z}`);
        return false;
    });
    await fixture.clue.execute();
    expect(events).not.toContain('walk:3094,3493');
    expect(fixture.clue['bankedThisSolve']).toBe(false);
    if (mode === 'failed egress') {
        expect(events).toEqual(['walk:2923,9803', 'walk:2923,9803']);
        expect(events.some(event => event.startsWith('open:'))).toBe(false);
    } else {
        expect(events.at(-1)).toBe('open:2946,3369');
        expect(events.at(-2)).toBe('walk:2946,3369');
        expect(events.length).toBeGreaterThan(2);
    }
});

test('Jive deposits corpse loot at Falador before invoking the clue executor without combat restock', async () => {
    const fixture = await clueScenario();
    let here = new Tile(2900, 9800, 0);
    let pack = [3490, 536].map((id, slot) => new InvItem({ id, slot, name: id === 3490 ? 'Clue scroll' : 'Dragon bones', count: 1, comId: 1, ops: ['Read'] }));
    const events: string[] = [];
    const withdrawals: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Inventory, 'items').mockImplementation(() => pack);
    spyOn(Inventory, 'count').mockReturnValue(100);
    spyOn(Game, 'teleport').mockImplementation(async () => { events.push('exit'); here = new Tile(2965, 3379, 0); return true; });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { here = Tile.from(tile); events.push(`walk:${here.x},${here.z}`); return true; });
    spyOn(Bank, 'isOpen').mockReturnValue(true);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(Bank, 'openNearest').mockImplementation(async () => { events.push(`open:${here.x},${here.z}`); return true; });
    spyOn(Bank, 'depositAllMatching').mockImplementation(async predicate => {
        events.push('deposit');
        pack = pack.filter(item => !predicate(item.name ?? '', item.id));
    });
    spyOn(Bank, 'withdraw').mockImplementation(async name => { withdrawals.push(name); return false; });
    spyOn(Bank, 'withdrawX').mockImplementation(async name => { withdrawals.push(String(name)); return false; });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        expect(pack.map(item => item.id)).toEqual([3490]);
        events.push('solve');
        return 'yield';
    });
    await fixture.clue.execute();
    expect(events).toEqual(['exit', 'walk:2946,3369', 'open:2946,3369', 'deposit', 'solve']);
    expect(fixture.bot.bankTrips).toBe(0);
    expect(withdrawals).not.toContain('Rune arrow');
});


test.each(['taverley-blue', 'gutanoth-blue'])('starts a held clue at the nearby bank instead of the %s farming bank', async site => {
    const fixture = await clueScenario('', 'range', site);
    let here = new Tile(3185, 3440, 0);
    const destinations: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => here);
    const teleport = spyOn(Game, 'teleport').mockResolvedValue(false);
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        destinations.push(`${tile.x},${tile.z}`);
        here = Tile.from(tile);
        return true;
    });
    spyOn(Bank, 'openNearest').mockResolvedValue(false);

    await fixture.clue.execute();

    expect(destinations).toEqual(['3185,3440']);
    expect(teleport).not.toHaveBeenCalled();
    expect(fixture.bot.clueRestock).toBe(true);
});


test('initial clue banking selects the shortest available bank route', async () => {
    const fixture = await clueScenario();
    let here = new Tile(3200, 3430, 0);
    const destinations: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => {
        if (to.x === 3253 && to.z === 3420) return { ok: true, waypoints: [], hops: [], cost: 10, expanded: 1 };
        if (to.x === 3185 && to.z === 3440) return { ok: true, waypoints: [], hops: [], cost: 80, expanded: 1 };
        return { ok: false, reason: 'unreachable', expanded: 1 };
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        destinations.push(`${tile.x},${tile.z}`);
        here = Tile.from(tile);
        return true;
    });
    spyOn(Bank, 'openNearest').mockResolvedValue(false);

    await fixture.clue.execute();

    expect(destinations).toEqual(['3253,3420']);
});
