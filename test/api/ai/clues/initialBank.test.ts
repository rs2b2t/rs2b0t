import { afterEach, beforeEach, expect, spyOn, test, mock } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { SolveClue, type SolveClueHost } from '#/bot/api/ai/clues/SolveClue.js';
import { ClueExecutor } from '#/bot/api/ai/clues/ClueExecutor.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { bus } from '#/bot/api/events/EventBus.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import GreenDragon from '#/bot/scripts/JiveDragons/wildernessHunt.js';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';

const clue: InvItemSnapshot = { id: 3490, name: 'Clue scroll (easy)', count: 1, slot: 0, comId: 1, ops: ['Read'] };
let pack: InvItemSnapshot[];
let here: Tile;
let events: string[];
let open: boolean;
let rejectOpen: boolean;
let rejectDeposit: boolean;
const upkeep = async (): Promise<void> => {};
const host: SolveClueHost = {
    log: () => {}, setStatus: () => {}, isFood: n => n === 'Lobster',
    foodName: () => '', foodWithdraw: () => 20, useTeleports: () => false, restorePrayer: () => false
};

beforeEach(() => {
    pack = [clue, { ...clue, id: 536, name: 'Dragon bones', slot: 1 }];
    here = new Tile(2900, 9800, 0);
    events = [];
    open = false;
    rejectOpen = false;
    rejectDeposit = false;
    Sustain.set(upkeep);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 1 : -1);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankItems').mockReturnValue([]);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        here = Tile.from(tile);
        events.push(`walk:${here.x},${here.z}`);
        return true;
    });
    spyOn(Bank, 'openNearest').mockImplementation(async () => {
        events.push(`open:${here.x},${here.z}`);
        open = !rejectOpen;
        return open;
    });
    spyOn(Bank, 'depositAllMatching').mockImplementation(async predicate => {
        events.push('deposit');
        if (!rejectDeposit) pack = pack.filter(item => !predicate(item.name ?? '', item.id));
    });
    spyOn(Bank, 'withdraw').mockReturnValue(false);
    spyOn(Bank, 'withdrawX').mockResolvedValue(false);
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        events.push('solve');
        return 'yield';
    });
});
afterEach(() => { mock.restore(); Sustain.set(null); });

async function prepareInitialBank(): Promise<boolean> {
    expect(Sustain.hook).toBe(upkeep);
    events.push('exit');
    here = new Tile(2946, 3369, 0);
    return true;
}

test('keeps the clue and deposits loot before solving at the caller bank', async () => {
    const task = new SolveClue({ ...host, prepareInitialBank });
    await task.execute();
    expect(events).toEqual(['exit', 'open:2946,3369', 'deposit', 'solve']);
    expect(pack).toEqual([clue]);
    expect(task['bankedThisSolve']).toBe(true);
    expect(Sustain.hook).toBe(upkeep);
});

test('blocks solving and banking when initial preparation fails even without a known tile', async () => {
    spyOn(Game, 'tile').mockReturnValue(null);
    const task = new SolveClue({ ...host, prepareInitialBank: async () => false });
    await task.execute();
    expect(events).toEqual([]);
    expect(task['bankedThisSolve']).toBe(false);
    expect(pack[0]).toEqual(clue);
    expect(Sustain.hook).toBe(upkeep);
});

test.each(['open', 'deposit'])('blocks solving and keeps the clue when %s fails', async failure => {
    rejectOpen = failure === 'open';
    rejectDeposit = failure === 'deposit';
    const task = new SolveClue({ ...host, prepareInitialBank });
    await task.execute();
    expect(events).not.toContain('solve');
    expect(task['bankedThisSolve']).toBe(false);
    expect(pack[0]).toEqual(clue);
});

test('keeps the default nearest-bank route for a generic caller', async () => {
    const task = new SolveClue(host);
    await task.execute();
    expect(events).toEqual(['walk:3094,3493', 'open:3094,3493', 'deposit', 'solve']);
});

test('keeps the legacy no-known-bank behavior for a generic caller', async () => {
    spyOn(Game, 'tile').mockReturnValue(null);
    await new SolveClue(host).execute();
    expect(events).toEqual(['solve']);
});

test('uses the default bank for a mid-trail restock without repeating caller preparation', async () => {
    const task = new SolveClue({ ...host, foodName: () => 'Lobster', prepareInitialBank });
    task['bankedThisSolve'] = true;
    await task.execute();
    expect(events).toEqual(['walk:3094,3493', 'open:3094,3493', 'deposit', 'solve']);
});

test.each([true, false])('requires an actual open bank after the booth interaction succeeds=%s', async succeeds => {
    spyOn(Bank, 'openNearest').mockRestore();
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(reader, 'locs').mockImplementation(() => [{
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: here, distance: 0
    }]);
    spyOn(Loc.prototype, 'interact').mockImplementation(async () => {
        expect(here).toEqual(new Tile(2946, 3369, 0));
        open = succeeds;
        return true;
    });
    const task = new SolveClue({ ...host, prepareInitialBank });
    await task.execute();
    expect(events.includes('solve')).toBe(succeeds);
    expect(task['bankedThisSolve']).toBe(succeeds);
    expect(pack[0]).toEqual(clue);
});

test('restores Entrana gear at the default bank without caller preparation', async () => {
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => { events.push('solve'); return 'abandon'; });
    const task = new SolveClue({ ...host, prepareInitialBank });
    task['bankedThisSolve'] = true;
    task['strippedGear'] = [{ name: 'Rune platebody', key: 'Rune platebody', count: 1 }];
    await task.execute();
    expect(events).toEqual(['solve', 'walk:3094,3493', 'open:3094,3493']);
});

test('blocks the initial handoff when the bank opens without a ready snapshot', async () => {
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(false);
    const task = new SolveClue({ ...host, prepareInitialBank });
    await task.execute();
    expect(events).toEqual(['exit', 'open:2946,3369']);
    expect(task['bankedThisSolve']).toBe(false);
    expect(pack[0]).toEqual(clue);
});


test('a stuck clue rebuilds its pack at the nearest bank without repeating the host trip', async () => {
    const task = new SolveClue({ ...host, prepareInitialBank });
    task['bankedThisSolve'] = true;
    here = new Tile(3250, 3420, 0);
    pack = [clue, ...Array.from({ length: 27 }, (_, slot) => ({ ...clue, id: 952, name: 'Spade', slot: slot + 1 }))];
    let solves = 0;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        events.push('solve');
        return ++solves === 1 ? 'reset-needed' : 'yield';
    });
    await task.execute();
    expect(events).toEqual(['solve']);
    expect(task.ownsEquipment()).toBe(true);
    await task.execute();
    expect(events).toEqual(['solve', 'walk:3253,3420', 'open:3253,3420', 'deposit', 'solve']);
    expect(pack).toEqual([clue]);
    expect(task['bankedThisSolve']).toBe(true);
});

test('a failed reset deposit blocks the fresh attempt until the pack is rebuilt', async () => {
    const task = new SolveClue({ ...host, prepareInitialBank });
    task['bankedThisSolve'] = true;
    let solves = 0;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => ++solves === 1 ? 'reset-needed' : 'yield');
    await task.execute();
    rejectDeposit = true;
    await task.execute();
    expect(solves).toBe(1);
    expect(task.ownsEquipment()).toBe(true);
    rejectDeposit = false;
    await task.execute();
    expect(solves).toBe(2);
    expect(pack).toEqual([clue]);
});


test('reset keeps an earned riddle key so the server does not refuse another drop', async () => {
    const task = new SolveClue(host);
    task['bankedThisSolve'] = true;
    const riddle = { ...clue, id: 2831, name: 'Clue scroll (medium)' };
    const key = { ...clue, id: 2832, name: 'Key', slot: 1 };
    pack = [riddle, key, { ...clue, id: 536, name: 'Dragon bones', slot: 2 }];
    let solves = 0;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => ++solves === 1 ? 'reset-needed' : 'yield');
    await task.execute();
    await task.execute();
    expect(pack).toEqual([riddle, key]);
    expect(solves).toBe(2);
});

test('an opted-in trail retries its first abandonment and discards only after the second', async () => {
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Input, 'heldOp').mockImplementation(id => { pack = pack.filter(item => item.id !== id); return true; });
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('abandon');
    const task = new SolveClue({ ...host, retryAbandoned: true, discardAbandoned: true });
    await task.execute();
    expect(pack.map(item => item.id)).toEqual([3490]);
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(solve).toHaveBeenCalledTimes(2);
    expect(pack).toEqual([]);
    expect(task.validate()).toBe(false);
    expect(task.canLoot(3490, here)).toBe(false);
    expect(task.canLoot(3490, here.translate(1, 0))).toBe(true);
    expect(task.canLoot(536, here)).toBe(true);
    spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
    expect(task.canLoot(3490, here)).toBe(true);
});

test('random-event yields do not spend the second attempt', async () => {
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('abandon').mockResolvedValueOnce('yield').mockImplementation(async () => {
        pack = [];
        return 'done';
    });
    const statuses: string[] = [];
    const task = new SolveClue({ ...host, retryAbandoned: true, discardAbandoned: true, setStatus: status => statuses.push(status) });
    await task.execute();
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(solve).toHaveBeenCalledTimes(3);
    expect(statuses).toContain('clue solved');
});

test('a failed discard retries dropping without starting a third solve', async () => {
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    const drop = spyOn(Input, 'heldOp').mockReturnValue(false);
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('abandon');
    const task = new SolveClue({ ...host, retryAbandoned: true, discardAbandoned: true });
    await task.execute();
    await task.execute();
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(solve).toHaveBeenCalledTimes(2);
    expect(pack.map(item => item.id)).toEqual([3490]);
    drop.mockImplementation(id => { pack = pack.filter(item => item.id !== id); return true; });
    await task.execute();
    expect(pack).toEqual([]);
    expect(task.validate()).toBe(false);
    expect(solve).toHaveBeenCalledTimes(2);
});

test('the retry budget covers the whole trail and resets for the next clue', async () => {
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Input, 'heldOp').mockImplementation(id => { pack = pack.filter(item => item.id !== id); return true; });
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('abandon').mockImplementationOnce(async () => {
        pack = [{ ...clue, id: 2831, ops: ['Read', 'Drop'] }];
        return 'abandon';
    }).mockResolvedValue('abandon');
    const task = new SolveClue({ ...host, retryAbandoned: true, discardAbandoned: true });
    await task.execute();
    await task.execute();
    expect(pack).toEqual([]);
    expect(task.validate()).toBe(false);
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(pack.map(item => item.id)).toEqual([3490]);
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(pack).toEqual([]);
    expect(solve).toHaveBeenCalledTimes(4);
});

test.each([false, true])('AutoFighter retries and discards clues only when delegated: %s', async delegated => {
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Input, 'heldOp').mockImplementation(id => { pack = pack.filter(item => item.id !== id); return true; });
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('abandon');
    const fighter = new AutoFighter();
    fighter.bindLog(() => {});
    if (delegated) fighter.bindFinish(() => {});
    fighter.settings = new SettingsBag({ solveClues: true, foodWithdraw: 0 });
    try {
        await fighter.onStart();
        const task = fighter['solveClue']!;
        await task.execute();
        expect(task.validate()).toBe(delegated);
        expect(pack.map(item => item.id)).toEqual([3490]);
        if (delegated) {
            await task.execute();
            expect(solve).toHaveBeenCalledTimes(2);
            expect(pack).toEqual([]);
            expect(fighter.bankAfterSolve).toBe(true);
            expect(fighter.canLoot(3490, here)).toBe(false);
        }
    } finally {
        fighter.disposeSubscriptions();
    }
});

test.each([
    { id: 3582, combatStyle: 'range', x: 3011, z: 3355 },
    { id: 3614, combatStyle: 'mage', x: 2721, z: 3493 }
])('delegated Guard training retains $id without retrying while Priest in Peril is not started', async ({ id, combatStyle, x, z }) => {
    here = new Tile(x, z, 0);
    pack = [{ ...clue, id, name: 'Clue scroll (medium)', ops: ['Read', 'Drop'] }];
    spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(reader, 'questStatuses').mockReturnValue([{ comId: 1, name: 'Priest in Peril', colour: 0xf80000 }]);
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    const drop = spyOn(Input, 'heldOp').mockReturnValue(false);
    const finish = mock();
    const failure = mock();
    const off = bus.on('activity.failure', failure);
    const fighter = new AutoFighter();
    fighter.bindLog(() => {});
    fighter.bindFinish(finish);
    fighter.settings = new SettingsBag({ target: 'Guard', combatStyle, solveClues: true, foodWithdraw: 0 });
    try {
        await fighter.onStart();
        const task = fighter['solveClue']!;
        await task.execute();
        await task.execute();
        expect(failure).not.toHaveBeenCalled();
        expect(finish).toHaveBeenCalledWith('Clue retained for prerequisite training');
        expect(events.filter(event => event === 'deposit')).toHaveLength(1);
        expect(pack.map(item => item.id)).toContain(id);
        expect(drop).not.toHaveBeenCalled();
        expect(task.validate()).toBe(false);
    } finally {
        off();
        fighter.disposeSubscriptions();
    }
});

test('retains prerequisite-blocked clues through gear restoration without spending an abandonment attempt', async () => {
    pack = [{ ...clue, ops: ['Read', 'Drop'] }];
    const statuses: string[] = [];
    const policy = () => 'prepare' as const;
    const solve = spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('requirements-needed');
    const drop = spyOn(Input, 'heldOp').mockReturnValue(false);
    const task = new SolveClue({ ...host, retryAbandoned: true, discardAbandoned: true, beforeStep: policy, setStatus: status => statuses.push(status) });
    await task.execute();
    expect(solve.mock.calls[0][3]).toBe(policy);
    expect(task.validate()).toBe(true);
    expect(statuses).not.toContain('clue requirements needed');
    await task.execute();
    expect(statuses).toContain('clue requirements needed');
    expect(pack.map(item => item.id)).toEqual([3490]);
    expect(drop).not.toHaveBeenCalled();
    expect(task['retriedAbandonment']).toBe(false);
    expect(task.validate()).toBe(false);
    expect(Sustain.hook).toBe(upkeep);
});

test('a first Wilderness clue stocks the strongest food available for its capped trip', async () => {
    const stock = [
        { ...clue, name: 'Swordfish', id: 373, count: 10 },
        { ...clue, name: 'Lobster', id: 379, count: 20 }
    ];
    spyOn(reader, 'bankItems').mockImplementation(() => open ? stock : []);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        const fish = stock.find(i => i.name === name);
        if (!fish || !fish.count) return false;
        const count = Math.min(fish.count, Number(op?.split('-')[1]));
        fish.count -= count;
        for (let i = 0; i < count; i++) pack.push({ ...fish, count: 1, slot: pack.length });
        return true;
    });
    const bot = new GreenDragon();
    bot.bindLog(() => {});
    await bot.onStart();
    await bot['solveClue']!.execute();
    expect(pack.filter(i => i.id === 373)).toHaveLength(10);
});
