import ClueSolver from '#/bot/scripts/ClueSolver/ClueSolver.js';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';
import { bus, type ActivityFailure } from '#/bot/api/events/EventBus.js';
import * as teleports from '#/bot/api/ai/clues/teleportKit.js';
import * as tools from '#/bot/api/ai/clues/AcquireTools.js';
import * as guild from '#/bot/api/ai/quests/defs/legends/guild.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import * as market from '#/bot/scripts/AccountLeveler/market.js';
import { dragonArmourTrip } from '#/bot/runtime/WorldSwitch.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import JiveDragons from '#/bot/scripts/JiveDragons/JiveDragons.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { SolveClue, type SolveClueHost } from '#/bot/api/ai/clues/SolveClue.js';
import { ClueExecutor } from '#/bot/api/ai/clues/ClueExecutor.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { Input } from '#/bot/input/Input.js';

function item(id: number, name: string, count = 1): InvItemSnapshot {
    return { id, name, count, slot: 0, comId: 1, ops: ['Wield', 'Eat', 'Drink'] };
}
const clue = item(2723, 'Clue scroll (hard)');
const bow = item(861, 'Magic shortbow');
let pack: InvItemSnapshot[];
let bank: InvItemSnapshot[];
let worn: InvItemSnapshot[];
let open: boolean;
let equips: string[];
const host: SolveClueHost = {
    log: () => {}, setStatus: () => {}, isFood: n => n === 'Lobster', foodName: () => 'Lobster',
    foodWithdraw: () => 10, weaponName: () => 'Magic shortbow', useTeleports: () => false,
    restorePrayer: () => false, prepareInitialBank: async () => true
};

beforeEach(() => {
    pack = [clue, item(952, 'Spade'), item(2574, 'Sextant'), item(2575, 'Watch'), item(2576, 'Chart')];
    bank = [item(1231, 'Dragon dagger(p)'), item(2448, 'Superantipoison(4)'), item(385, 'Shark', 30)];
    worn = [{ ...bow, slot: 3 }]; open = false; equips = [];
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 1 : -1);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankItems').mockImplementation(() => bank);
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Skills, 'effective').mockReturnValue(60);
    spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'unknown');
    spyOn(Game, 'tile').mockReturnValue(new Tile(2946, 3369, 0));
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async predicate => predicate());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Bank, 'openNearest').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Bank, 'depositAllMatching').mockImplementation(async predicate => {
        bank.push(...pack.filter(i => predicate(i.name ?? '', i.id)));
        pack = pack.filter(i => !predicate(i.name ?? '', i.id));
    });
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        const source = bank.find(i => i.name === name && i.count > 0);
        if (!source) return false;
        const count = Math.min(source.count, op === 'Withdraw-10' ? 10 : op === 'Withdraw-5' ? 5 : 1, 28 - pack.length);
        source.count -= count;
        pack.push(...Array.from({ length: count }, () => ({ ...source, count: 1 })));
        return count > 0;
    });
    spyOn(Bank, 'withdrawX').mockImplementation(async (key, count) => {
        const source = bank.find(i => (typeof key === 'number' ? i.id === key : i.name === key) && i.count > 0);
        if (!source || pack.length >= 28) return false;
        const take = Math.min(count, source.count);
        source.count -= take;
        pack.push({ ...source, count: take });
        return true;
    });
    const equip = async (key: string | number) => {
        const matches = (i: InvItemSnapshot) => typeof key === 'number' ? i.id === key : i.name === key;
        const next = pack.find(matches);
        if (!next) return worn.some(matches);
        equips.push(next.name ?? '');
        const slot = next.slot || 3;
        pack = pack.filter(i => i !== next).concat(worn.filter(i => i.slot === slot));
        worn = worn.filter(i => i.slot !== slot).concat({ ...next, slot }); open = false;
        return true;
    };
    spyOn(Equipment, 'equip').mockImplementation(equip);
    spyOn(Equipment, 'equipById').mockImplementation(equip);
    spyOn(Equipment, 'unequip').mockImplementation(async name => {
        if (open || pack.length >= 28) return false;
        const index = worn.findIndex(i => typeof name === 'number' ? i.id === name : i.name === name);
        if (index >= 0) pack.push(...worn.splice(index, 1));
        return true;
    });
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('yield');
});
afterEach(() => { mock.restore(); Sustain.set(null); ClueExecutor.retryGuardian(); });

const ranged = { weapon: 'Magic shortbow', ammo: 'Rune arrow', quantity: 500, mode: 1 };

function rangedTask(): SolveClue {
    spyOn(Bank, 'withdrawById').mockImplementation(id => {
        const source = bank.find(i => i.id === id && i.count > 0);
        if (!source) return false;
        source.count--;
        pack.push({ ...source, count: 1 });
        return true;
    });
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        if (this.id === 861 && op === 'Wield' && !open) {
            pack = pack.filter(i => i !== this.snap).concat(worn.filter(i => i.slot === 3));
            worn = worn.filter(i => i.slot !== 3).concat({ ...this.snap, slot: 3 });
            return true;
        }
        if (this.id !== 892 || op !== 'Wield' || open) return false;
        const count = worn.filter(i => i.slot === 13 && i.id === 892).reduce((n, i) => n + i.count, 0) + this.count;
        worn = worn.filter(i => i.slot !== 13).concat({ ...this.snap, slot: 13, count });
        pack = pack.filter(i => i !== this.snap);
        return true;
    });
    return new SolveClue({ ...host, rangedLoadout: () => ranged });
}

test.each([0, 50])('ranged clue preparation withdraws and equips arrows with %s already worn', async count => {
    if (count) worn.push({ ...item(892, 'Rune arrow', count), slot: 13 });
    bank.push(item(892, 'Rune arrow', 600));
    await rangedTask().execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(worn.find(i => i.slot === 3)?.id).toBe(861);
    expect(worn.find(i => i.slot === 13)?.count).toBe(500);
    expect(bank.find(i => i.id === 892)?.count).toBe(100 + count);
    expect(bank.find(i => i.id === 1231)?.count).toBe(1);
    expect(pack.some(i => i.id === 892)).toBe(false);
});

test('ranged preparation withdraws the strung bow even when an unstrung namesake comes first', async () => {
    worn = [];
    bank.push(item(72, 'Magic shortbow'), { ...bow }, item(892, 'Rune arrow', 500));
    await rangedTask().execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(worn.find(i => i.slot === 3)?.id).toBe(861);
    expect(bank.find(i => i.id === 72)?.count).toBe(1);
    expect(bank.find(i => i.id === 1231)?.count).toBe(1);
});

test('a ranged guardian restock replenishes depleted arrows and keeps the bow', async () => {
    bank.push(item(892, 'Rune arrow', 1000));
    const task = rangedTask();
    await task.execute();
    worn = worn.filter(i => i.slot !== 13);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('supplies-needed').mockResolvedValue('yield');
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(3);
    expect(worn.find(i => i.slot === 3)?.id).toBe(861);
    expect(worn.find(i => i.slot === 13)?.count).toBe(500);
    expect(bank.find(i => i.id === 892)?.count).toBe(0);
    expect(bank.find(i => i.id === 1231)?.count).toBe(1);
    expect(pack.some(i => i.id === clue.id)).toBe(true);
});

test('ranged clue preparation resumes when missing ammunition arrives in the bank', async () => {
    const task = rangedTask();
    await task.execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    expect(worn.find(i => i.slot === 3)?.id).toBe(861);
    expect(task.validate()).toBe(false);
    bank.push(item(892, 'Rune arrow', 80));
    open = true;
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(worn.find(i => i.slot === 13)?.count).toBe(80);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
});

test('ranged clue preparation banks bow and arrows for Entrana and restores them afterward', async () => {
    pack[0] = { ...clue, id: 3579 };
    worn.push({ ...item(892, 'Rune arrow', 500), slot: 13 });
    const task = rangedTask();
    task['host'].wearBestArmour = true;
    bank.push(item(1163, 'Rune full helm'), item(72, 'Magic shortbow'));
    await task.execute();
    expect(Equipment.equipById).not.toHaveBeenCalled();
    bank = bank.filter(i => i.id !== 1163);
    expect(worn).toEqual([]);
    expect(pack.some(i => [861, 892, 1231].includes(i.id))).toBe(false);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    pack[0] = clue;
    spyOn(ClueExecutor, 'solveHeldClue').mockClear().mockResolvedValueOnce('supplies-needed').mockResolvedValue('yield');
    await task.execute();
    expect(worn.find(i => i.slot === 3)?.id).toBe(861);
    expect(worn.find(i => i.slot === 13)?.count).toBe(500);
    expect(bank.find(i => i.id === 72)?.count).toBe(1);
    expect(bank.find(i => i.id === 1231)?.count).toBe(1);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
});

test('JiveDragons ranged clues keep the configured bow and ammunition instead of taking a dagger', async () => {
    worn.push({ ...item(892, 'Rune arrow', 500), slot: 13 });
    spyOn(Skills, 'level').mockImplementation(name => name === 'attack' ? 1 : 60);
    spyOn(Quests, 'status').mockReturnValue('notStarted');
    const bot = new JiveDragons();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ combatStyle: 'range', bow: 'Magic shortbow', ammo: 'Rune arrow', ammoWithdraw: 500, solveClues: true });
    await bot.onStart();
    try {
        await bot.solveClue!.execute();
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
            weapon: 'Magic shortbow', ammo: 'Rune arrow', quantity: 500, mode: 1
        }, undefined, true, undefined);
        expect(worn.find(i => i.slot === 3)?.id).toBe(861);
        expect(worn.find(i => i.slot === 13)?.count).toBe(500);
        expect(bank.find(i => i.id === 1231)?.count).toBe(1);
        expect(pack.filter(i => i.id === 385)).toHaveLength(12);
        expect(equips).not.toContain('Dragon dagger(p)');
    } finally {
        bot.disposeSubscriptions();
    }
});

test.each([1231, 2448, 385])('keeps the clue and suppresses retries when the READY bank lacks %s', async id => {
    bank = bank.filter(i => i.id !== id);
    const task = new SolveClue(host);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    expect(pack.some(i => i.id === clue.id)).toBe(true);
    expect(task.validate()).toBe(false);
});
test('blocks fourteen Sharks', async () => {
    bank = bank.map(i => i.id === 385 ? { ...i, count: 14 } : i);
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
});
test('stocks a bank-only kit and equips DDS before the executor', async () => {
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(worn[0].id).toBe(1231);
    expect(pack.filter(i => i.id === 385).length).toBe(15);
    expect(pack.some(i => i.id === 2448)).toBe(true);
    expect(pack.some(i => i.id === bow.id)).toBe(true);
});
test('blocks an equip failure even when ownership and requirements pass', async () => {
    spyOn(Equipment, 'equip').mockResolvedValue(false);
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
});
test('does not confuse an unknown bank with a confirmed shortage', async () => {
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(false); bank = [];
    const task = new SolveClue(host);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    expect(task.validate()).toBe(true);
});
test('restoration remains runnable after the clue disappears', async () => {
    const task = new SolveClue(host);
    await task.execute();
    pack = pack.filter(i => i.id !== clue.id);
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
});
test('casket-only execution needs no hard kit', async () => {
    pack = [item(2724, 'Casket')]; bank = [];
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(Bank.openNearest).not.toHaveBeenCalled();
});

test('a resumed hard casket provisions the next guardian and restores the original weapon', async () => {
    pack[0] = item(2724, 'Casket');
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementationOnce(async () => {
        expect(Bank.openNearest).not.toHaveBeenCalled();
        pack[0] = clue;
        return 'supplies-needed';
    }).mockImplementation(async () => {
        expect(worn[0].id).toBe(1231);
        expect(pack.filter(i => i.id === 385)).toHaveLength(15);
        pack = pack.filter(i => i.id !== clue.id);
        return 'done';
    });
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
});

test('a new solver clears a previous session guardian death without retrying the failed session', async () => {
    const task = new SolveClue(host);
    task.noteDeath();
    spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
    spyOn(EventSignal, 'pending').mockReturnValue(true);
    expect(await ClueExecutor.solveHeldClue(() => {})).toBe('dead');
    expect(task.validate()).toBe(false);
    new SolveClue(host);
    expect(await ClueExecutor.solveHeldClue(() => {})).toBe('yield');
    expect(task.validate()).toBe(false);
});

test.each([
    { runeSlots: 5, stock: 30, food: 15, bankBow: true },
    { runeSlots: 0, stock: 30, food: 15, bankBow: false },
    { runeSlots: 0, stock: 20, food: 15, bankBow: false },
    { runeSlots: 0, stock: 19, food: 15, bankBow: false }
])('preserves restoration and mandatory items when preparing %j', async ({ runeSlots, stock, food, bankBow }) => {
    pack[0] = item(3552, 'Clue scroll (hard)');
    pack.push(item(995, 'Coins', 1000), item(1854, 'Shantay pass'));
    bank = bank.map(i => i.id === 385 ? { ...i, count: stock } : i);
    const required = [...pack, item(2448, 'Superantipoison(4)')];
    const runes = ['Air rune', 'Earth rune', 'Fire rune', 'Law rune', 'Water rune'].slice(0, runeSlots);
    const task = new SolveClue(host);
    task['stockTeleports'] = async () => {
        pack.push(...runes.map((name, i) => item(550 + i, name, 100)));
    };
    await task.execute();
    expect(pack.filter(i => i.id === 385)).toHaveLength(food);
    expect(required.every(requiredItem => pack.some(i => i.id === requiredItem.id))).toBe(true);
    expect(runes.every(name => pack.some(i => i.name === name))).toBe(true);
    expect(pack.some(i => i.id === bow.id)).toBe(!bankBow);
    expect(bank.some(i => i.id === bow.id)).toBe(bankBow);
    expect(worn[0].id).toBe(1231);
    pack = pack.filter(i => i.id !== 3552);
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
});
test('allows an Entrana strip and equips again for a later guardian', async () => {
    pack[0] = { ...clue, id: 3579 };
    const task = new SolveClue(host);
    await task.execute();
    expect(worn).toEqual([]);
    expect(pack.some(i => i.id === 1231)).toBe(false);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    pack[0] = clue;
    spyOn(ClueExecutor, 'solveHeldClue').mockClear().mockResolvedValueOnce('supplies-needed').mockResolvedValue('yield');
    await task.execute();
    expect(worn[0].id).toBe(1231);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
});
test.each([0, 23])('banks every equipment slot for Entrana with %s extra inventory items', async extra => {
    pack[0] = { ...clue, id: 3579 };
    pack.push(...Array.from({ length: extra }, () => item(379, 'Lobster')));
    const outfit = [
        { ...bow, slot: 3 }, { ...item(544, "Monk's robe"), slot: 4 },
        { ...item(1061, 'Leather boots'), slot: 10 }, { ...item(542, "Monk's robe"), slot: 7 },
        { ...item(1731, 'Amulet of power'), slot: 2 }, { ...item(1635, 'Gold ring'), slot: 12 },
        { ...item(1007, 'Cape'), slot: 1 }, { ...item(882, 'Bronze arrow', 100), slot: 13 }
    ];
    worn = outfit.map(i => ({ ...i }));
    spyOn(reader, 'equipment').mockImplementation(() => worn.map(i => ({ ...i, ops: ['Remove'] })));
    spyOn(Equipment, 'unequip').mockRestore();
    spyOn(Input, 'invButton').mockImplementation((id, slot) => {
        const index = worn.findIndex(i => i.id === id && i.slot === slot);
        if (open || index < 0) return false;
        pack.push(...worn.splice(index, 1));
        return true;
    });
    bank.push(item(1019, 'Cape'));
    const task = new SolveClue(host);
    let reachedEntrana = false;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        reachedEntrana = true;
        expect(worn).toEqual([]);
        expect(pack.some(i => i.id === 3579)).toBe(true);
        expect(outfit.every(i => bank.some(b => b.id === i.id && b.count >= i.count))).toBe(true);
        expect(outfit.some(i => pack.some(p => p.id === i.id))).toBe(false);
        pack = pack.filter(i => i.id !== 3579);
        return 'done';
    });
    await task.execute();
    expect(reachedEntrana).toBe(true);
    expect(worn.map(i => [i.id, i.count]).sort()).toEqual(outfit.map(i => [i.id, i.count]).sort());
    expect(bank.find(i => i.id === 1019)?.count).toBe(1);
    expect(task.validate()).toBe(false);
});

test('keeps a full Entrana pack and equipment when deposits fail', async () => {
    pack[0] = { ...clue, id: 3579 };
    pack.push(...Array.from({ length: 23 }, () => item(379, 'Lobster')));
    spyOn(Bank, 'depositAllMatching').mockResolvedValue();
    const task = new SolveClue(host);
    await task.execute();
    expect(pack).toHaveLength(28);
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(true);
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
});

test('an Entrana leg requests banking even when only allowed jewellery is equipped', async () => {
    pack[0] = { ...clue, id: 3579 };
    worn = [{ ...item(1635, 'Gold ring'), slot: 12 }];
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(Traversal, 'walkResilient').mockImplementation(async () => { pending = true; return false; });
    spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
    expect(await ClueExecutor.solveHeldClue(() => {})).toBe('supplies-needed');
});

test.each(['close', 'remove', 'reopen'])('retries an Entrana %s failure without losing the original equipment', async failure => {
    pack[0] = { ...clue, id: 3579 };
    const task = new SolveClue(host);
    if (failure === 'close') spyOn(Bank, 'close').mockResolvedValueOnce(false);
    if (failure === 'remove') spyOn(Equipment, 'unequip').mockResolvedValueOnce(false);
    if (failure === 'reopen') spyOn(Bank, 'openNearest')
        .mockImplementationOnce(async () => { open = true; return true; }).mockResolvedValueOnce(false);
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(pack.some(i => i.id === 3579)).toBe(true);
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    await task.execute();
    expect(worn).toEqual([]);
    expect(bank.some(i => i.id === bow.id)).toBe(true);
    pack = pack.filter(i => i.id !== 3579);
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
});

test.each([false, true])('restores the Entrana outfit before the next fight, with blocked equip=%s', async blocked => {
    pack[0] = { ...clue, id: 3579 };
    worn = [{ ...item(1305, 'Dragon longsword'), slot: 3 }, { ...item(1127, 'Rune platebody'), slot: 4 }, { ...item(1635, 'Gold ring'), slot: 12 }];
    const task = new SolveClue(host);
    let leg = 0;
    let fought = false;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async (_log, needsBank) => {
        if (leg++ === 0) {
            expect(worn).toEqual([]);
            pack[0] = clue;
            expect(needsBank?.()).toBe(true);
            if (blocked) spyOn(Equipment, 'equip').mockResolvedValue(false);
            return 'supplies-needed';
        }
        expect(worn.map(i => i.name).sort()).toEqual(['Dragon longsword', 'Gold ring', 'Rune platebody']);
        expect(needsBank?.()).toBe(false);
        fought = true;
        return 'yield';
    });
    await task.execute();
    expect(fought).toBe(!blocked);
    expect(task.validate()).toBe(true);
});

test('keeps restoration pending after a partial ammunition withdrawal', async () => {
    pack[0] = { ...clue, id: 3579 };
    worn.push({ ...item(882, 'Bronze arrow', 100), slot: 13 });
    const task = new SolveClue(host);
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        const source = bank.find(i => (typeof name === 'number' ? i.id === name : i.name === name) && i.count > 0);
        if (!source) return false;
        const taken = Math.min(count, 50, source.count);
        source.count -= taken;
        const held = pack.find(i => i.id === source.id);
        if (held) held.count += taken;
        else pack.push({ ...source, count: taken });
        return true;
    });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        pack = pack.filter(i => i.id !== 3579);
        return 'done';
    });
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(pack.find(i => i.id === 882)?.count).toBe(50);
    await task.execute();
    expect(worn.find(i => i.id === 882)?.count).toBe(100);
    expect(task.validate()).toBe(false);
});

test('the executor stops before travel while the host has gear to restore', async () => {
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(Traversal, 'walkResilient').mockImplementation(async () => { pending = true; return false; });
    spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
    expect(await ClueExecutor.solveHeldClue(() => {}, () => true)).toBe('supplies-needed');
    expect(pending).toBe(false);
});

test('a completed Entrana clue retains ownership until a failed armour equip succeeds', async () => {
    pack[0] = { ...clue, id: 3579 };
    worn.push({ ...item(1127, 'Rune platebody'), slot: 4 });
    let blocked = true;
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        if (name === 'Rune platebody' && blocked) return false;
        open = false;
        const next = pack.find(i => i.name === name);
        if (!next) return worn.some(i => i.name === name);
        const slot = next.slot || 3;
        pack = pack.filter(i => i !== next).concat(worn.filter(i => i.slot === slot));
        worn = worn.filter(i => i.slot !== slot).concat({ ...next, slot });
        return true;
    });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        pack = pack.filter(i => i.id !== 3579);
        return 'done';
    });
    const task = new SolveClue(host);
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(task.ownsEquipment()).toBe(true);
    expect(worn.some(i => i.id === 1127)).toBe(false);
    blocked = false;
    await task.execute();
    expect(worn.some(i => i.id === 1127)).toBe(true);
    expect(task.validate()).toBe(false);
    expect(task.ownsEquipment()).toBe(false);
});

test('gives supply-needed one restock attempt and preserves the held clue', async () => {
    bank = bank.map(i => i.id === 385 ? { ...i, count: 20 } : i);
    const task = new SolveClue(host);
    await task.execute();
    pack = pack.filter(i => i.id !== 385);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('supplies-needed');
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
    expect(pack.some(i => i.id === clue.id)).toBe(true);
    expect(task.validate()).toBe(false);
});
test('death stops retries even if the kit is still present', async () => {
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('dead');
    await task.execute();
    expect(task.validate()).toBe(false);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    task.retry();
    expect(task.validate()).toBe(true);
});
test('hard upkeep eats Sharks despite the host selecting Lobster', async () => {
    spyOn(Skills, 'effective').mockImplementation(name => name === 'hitpoints' ? 25 : 60);
    const eaten: number[] = [];
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        if (op === 'Eat') { eaten.push(this.id); pack.splice(pack.findIndex(i => i.id === this.id), 1); }
        return true;
    });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => { await Sustain.run(); return 'yield'; });
    await new SolveClue(host).execute();
    expect(eaten).toEqual([385]);
});

test('a confirmed shortage stays suppressed across bank reopen until kit contents change', async () => {
    bank = bank.filter(i => i.id !== 1231);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open);
    const task = new SolveClue(host);
    await task.execute();
    expect(task.validate()).toBe(false);
    open = true;
    expect(task.validate()).toBe(false);
    bank.push(item(1231, 'Dragon dagger(p)'));
    expect(task.validate()).toBe(true);
});

test('does not mistake the temporary DDS for original gear after a mid-trail Entrana strip', async () => {
    const task = new SolveClue(host);
    await task.execute();
    pack = pack.map(i => i.id === clue.id ? { ...i, id: 3579 } : i);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('supplies-needed').mockImplementation(async () => {
        pack = pack.filter(i => i.id !== 3579);
        return 'done';
    });
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
});

test('a failed retreat remains runnable rather than releasing the host into a live guardian', async () => {
    const task = new SolveClue(host);
    await task.execute();
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('guardian-lost');
    await task.execute();
    expect(task.validate()).toBe(true);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2946, 3369, 0));
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
});

test('a failed mid-trail bank trip does not repeat the caller initial-bank hook', async () => {
    let initialTrips = 0;
    const task = new SolveClue({ ...host, prepareInitialBank: async () => { initialTrips++; return true; } });
    await task.execute();
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('supplies-needed');
    spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    await task.execute();
    await task.execute();
    expect(initialTrips).toBe(1);
});

test('a puzzle clue leaves room for its box without reducing the guardian food supply', async () => {
    pack[0] = item(2799, 'Clue scroll (hard)');
    pack.push(item(995, 'Coins', 1000), item(1854, 'Shantay pass'));
    const task = new SolveClue(host);
    task['stockTeleports'] = async () => {
        pack.push(...['Air rune', 'Earth rune', 'Fire rune', 'Law rune', 'Water rune'].map((name, i) => item(550 + i, name, 100)));
    };
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(pack.filter(i => i.id === 385)).toHaveLength(15);
    expect(pack.length).toBeLessThan(28);
    expect(pack.some(i => i.id === 2799)).toBe(true);
});

test('bank preparation preserves a held puzzle box with its clue', async () => {
    pack[0] = item(2799, 'Clue scroll (hard)');
    pack.push(item(2800, 'Puzzle box'));
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(pack.some(i => i.id === 2800)).toBe(true);
    expect(bank.some(i => i.id === 2800)).toBe(false);
});

test('bank preparation retrieves the current clue puzzle box when it was banked earlier', async () => {
    pack[0] = item(2799, 'Clue scroll (hard)');
    bank.push({ ...item(2795, 'Puzzle box'), ops: ['Withdraw-1'] }, { ...item(2800, 'Puzzle box'), ops: ['Withdraw-1'] });
    spyOn(Input, 'invButton').mockImplementation(id => {
        const source = bank.find(i => i.id === id && i.count > 0);
        if (!source || pack.length >= 28) return false;
        source.count--;
        pack.push({ ...source, count: 1 });
        return true;
    });
    await new SolveClue(host).execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    expect(pack.some(i => i.id === 2800)).toBe(true);
    expect(pack.some(i => i.id === 2795)).toBe(false);
});

test('reward pickup keeps ownership after the scroll disappears until collection finishes', async () => {
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementationOnce(async () => {
        pack = pack.filter(i => i.id !== clue.id);
        ClueExecutor.current = { clueId: clue.id, name: 'hard clue', step: 'reward', leg: 1, attempt: 1, startedAt: 0, target: null, startDist: 0 };
        return 'yield';
    }).mockImplementation(async () => { ClueExecutor.current = null; return 'done'; });
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(task.ownsEquipment()).toBe(true);
    expect(worn[0].id).toBe(1231);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
});

test.each([
    { id: 1333, name: 'Rune scimitar', outcome: 'done' as const },
    { id: 1301, name: 'Adamant longsword', outcome: 'done' as const },
    { id: 1333, name: 'Rune scimitar', outcome: 'abandon' as const }
])('a normal trail restores its equipped weapon: %j', async ({ id, name, outcome }) => {
    pack[0] = item(3599, 'Clue scroll (medium)');
    worn = [{ ...item(id, name), slot: 3 }];
    const statuses: string[] = [];
    const task = new SolveClue({ ...host, setStatus: s => statuses.push(s) });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        bank.push(...worn);
        worn = [];
        if (outcome === 'done') pack = Array.from({ length: 28 }, () => item(379, 'Lobster'));
        return outcome;
    });

    await task.execute();

    expect(worn.map(i => i.id)).toEqual([id]);
    expect(task.ownsEquipment()).toBe(false);
    expect(statuses.includes('clue solved')).toBe(outcome === 'done');
});

test('an ordinary clue keeps restoration pending when the weapon cannot be reclaimed yet', async () => {
    pack[0] = item(3599, 'Clue scroll (medium)');
    worn = [{ ...item(1333, 'Rune scimitar'), slot: 3 }];
    const statuses: string[] = [];
    const task = new SolveClue({ ...host, setStatus: s => statuses.push(s) });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        bank.push(...worn);
        worn = [];
        pack = [];
        spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
        return 'done';
    });
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(task.ownsEquipment()).toBe(true);
    expect(statuses).not.toContain('clue solved');

    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    await task.execute();
    expect(worn.map(i => i.id)).toEqual([1333]);
    expect(statuses).toContain('clue solved');
    expect(task.validate()).toBe(false);
});

test('each ordinary trail remembers its current weapon rather than the previous trail or host fallback', async () => {
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        bank.push(...worn);
        worn = [];
        pack = [];
        return 'done';
    });
    for (const [id, name] of [[1333, 'Rune scimitar'], [1301, 'Adamant longsword'], [1333, 'Rune scimitar']] as const) {
        pack = [item(3599, 'Clue scroll (medium)')];
        worn = [{ ...item(id, name), slot: 3 }];
        await task.execute();
        expect(worn.map(i => i.id)).toEqual([id]);
    }
});

test('a normal restock preserves the starting weapon in the pack ahead of a stale host weapon', async () => {
    pack[0] = item(3599, 'Clue scroll (medium)');
    worn = [{ ...item(1333, 'Rune scimitar'), slot: 3 }];
    const task = new SolveClue(host);
    await task.execute();
    pack.push(...worn, item(995, 'Coins'), item(592, 'Ashes'));
    worn = [];
    pack = pack.filter(i => i.name !== 'Lobster');

    await task.execute();

    expect(pack.some(i => i.id === 1333)).toBe(true);
    expect(bank.some(i => i.id === 1333)).toBe(false);
    expect(bank.some(i => i.id === 592)).toBe(true);
    expect(task.ownsEquipment()).toBe(true);
});

test('a normal trail started unarmed does not require an unavailable host weapon to finish', async () => {
    pack[0] = item(3599, 'Clue scroll (medium)');
    worn = [];
    const statuses: string[] = [];
    const task = new SolveClue({ ...host, setStatus: s => statuses.push(s) });
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => { pack = []; return 'done'; });

    await task.execute();

    expect(statuses).toContain('clue solved');
    expect(task.validate()).toBe(false);
    expect(task.ownsEquipment()).toBe(false);
});


test.each([12, 30])('JiveDragons prepares exactly twelve Sharks with %s banked', async stock => {
    if (stock === 30) pack.push(...Array.from({ length: 20 }, () => item(385, 'Shark')));
    bank = bank.map(i => i.id === 385 ? { ...i, count: stock } : i);
    const bot = new JiveDragons();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ combatStyle: 'melee', solveClues: true, foodWithdraw: 20 });
    await bot.onStart();

    await bot.solveClue!.execute();

    expect(pack.filter(i => i.id === 385)).toHaveLength(12);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
});

test('JiveDragons restocks a hard clue to twelve Sharks after supplies run low', async () => {
    const bot = new JiveDragons();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ combatStyle: 'melee', solveClues: true, foodWithdraw: 20 });
    await bot.onStart();
    const loads: number[] = [];
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => {
        loads.push(pack.filter(i => i.id === 385).length);
        if (loads.length === 1) {
            pack = pack.filter(i => i.id !== 385);
            return 'supplies-needed';
        }
        return 'yield';
    });

    await bot.solveClue!.execute();

    expect(loads).toEqual([12, 12]);
});

test('clue prayer restoration walks to the reachable Lumbridge altar', async () => {
    spyOn(Game, 'tile').mockReturnValue(new Tile(3222, 3218, 0));
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'full').mockReturnValue(false);
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => to.x === 3243
        ? { ok: true, cost: 25, waypoints: [], hops: [], expanded: 0 }
        : { ok: false, reason: 'unreachable', expanded: 0 });
    await new SolveClue({ ...host, restorePrayer: () => true }).execute();
    expect(Traversal.walkResilient).toHaveBeenCalledWith(new Tile(3243, 3205, 0), expect.anything());
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
});

test('an unrelated hard clue leaves Shantay passes in the bank', async () => {
    bank.push(item(1854, 'Shantay pass', 10));
    await new SolveClue(host).execute();
    expect(pack.some(i => i.id === 1854)).toBe(false);
    expect(bank.find(i => i.id === 1854)?.count).toBe(10);
});

test('an unrelated clue deposits a pass left over from an earlier trip', async () => {
    pack.push(item(1854, 'Shantay pass'));
    await new SolveClue(host).execute();
    expect(pack.some(i => i.id === 1854)).toBe(false);
    expect(bank.find(i => i.id === 1854)?.count).toBe(1);
});

test('the desert dig packs a banked Shantay pass', async () => {
    pack[0] = item(3552, 'Clue scroll (hard)');
    bank.push(item(1854, 'Shantay pass', 10));
    await new SolveClue(host).execute();
    expect(pack.filter(i => i.id === 1854)).toHaveLength(1);
    expect(bank.find(i => i.id === 1854)?.count).toBe(9);
});


test('a Kharazi leg banks for its tools after an earlier ordinary leg', async () => {
    spyOn(Quests, 'status').mockReturnValue('complete');
    bank.push(item(975, 'Machete'), item(1351, 'Bronze axe'));
    const task = new SolveClue(host);
    await task.execute();
    pack = pack.map(i => i.id === clue.id ? { ...i, id: 3532 } : i);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('supplies-needed').mockImplementation(async () => {
        expect(pack.some(i => i.name === 'Machete')).toBe(true);
        expect(pack.some(i => i.name === 'Bronze axe')).toBe(true);
        return 'yield';
    });
    await task.execute();
    expect(pack.some(i => i.id === 3532)).toBe(true);
    expect(task.validate()).toBe(true);
});

test('a delegated trail that rolls #3532 without notes returns the scroll after restoring gear', async () => {
    bank.push(item(975, 'Machete'), item(1351, 'Bronze axe'));
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(dragonArmourTrip, 'world').mockReturnValue(null);
    const solver = new ClueSolver();
    const finished: string[] = [];
    solver.bindFinish(reason => finished.push(reason));
    solver.bindLog(() => {});
    try {
        await solver.onStart();
        await solver.loop();
        expect(worn.some(i => i.id === 1231)).toBe(true);
        pack = pack.map(i => i.id === clue.id ? { ...i, id: 3532 } : i);
        spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
        await solver.loop();
        await solver.loop();
        expect(finished).toEqual(['clue requirements needed']);
        expect(pack.some(i => i.id === 3532)).toBe(true);
        expect(worn.some(i => i.id === bow.id)).toBe(true);
    } finally { solver.disposeSubscriptions(); }
});

test('hard clue farming retains an initial #3532 for Legends training before stocking jungle supplies', async () => {
    pack[0] = { ...clue, id: 3532 };
    pack.push(item(995, 'Coins', 1000), item(975, 'Machete'), item(1359, 'Rune axe'));
    worn = [{ ...item(1231, 'Dragon dagger(p)'), slot: 3 }];
    spyOn(Game, 'tile').mockReturnValue(new Tile(2655, 3283, 0));
    spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'notStarted');
    spyOn(Quests, 'all').mockReturnValue([{ name: 'Legends Quest', status: 'notStarted' }]);
    spyOn(ClueExecutor, 'solveHeldClue').mockRestore();
    const fighter = new AutoFighter();
    fighter.settings = new SettingsBag({ solveClues: true, prepareClueRequirements: true });
    const finished: string[] = [];
    fighter.bindFinish(reason => finished.push(reason));
    fighter.bindLog(() => {});
    const failures: ActivityFailure[] = [];
    const off = bus.on('activity.failure', event => failures.push(event));
    try {
        await fighter.onStart();
        const task = fighter['solveClue']!;
        await task.execute();
        expect(failures).toEqual([]);
        expect(task.validate()).toBe(true);
        await task.execute();
        expect(finished).toEqual(['Clue retained for prerequisite training']);
        expect(pack.some(i => i.id === 3532)).toBe(true);
        expect(open).toBe(false);
    } finally {
        off();
        fighter.disposeSubscriptions();
    }
});

test('a delegated first leg withdraws banked Radimus notes for #3532', async () => {
    pack[0] = { ...clue, id: 3532 };
    bank.push(item(975, 'Machete'), item(1359, 'Rune axe'), item(714, 'Radimus notes'));
    spyOn(Quests, 'status').mockImplementation(name => name === 'Lost City' ? 'complete' : 'inProgress');
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(dragonArmourTrip, 'world').mockReturnValue(null);
    const solver = new ClueSolver();
    solver.bindFinish(() => {});
    solver.bindLog(() => {});
    try {
        await solver.onStart();
        await solver.loop();
        expect(pack.some(i => i.id === 714)).toBe(true);
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    } finally { solver.disposeSubscriptions(); }
});

test('missing jungle tools keep the clue and resume when the bank receives the tools', async () => {
    spyOn(Quests, 'status').mockReturnValue('complete');
    pack[0] = { ...clue, id: 3532 };
    const task = new SolveClue(host);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    expect(task.validate()).toBe(false);
    expect(pack.some(i => i.id === 3532)).toBe(true);
    bank.push(item(975, 'Machete'), item(1351, 'Bronze axe'));
    open = true;
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(pack.some(i => i.name === 'Machete')).toBe(true);
    expect(pack.some(i => i.name === 'Bronze axe')).toBe(true);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
});

test.each([false, true])('jungle clue reserves its food before optional runes, already carried: %s', carried => {
    spyOn(Quests, 'status').mockReturnValue('complete');
    pack[0] = { ...clue, id: 3536 };
    const runes = ['Air rune', 'Earth rune', 'Fire rune', 'Law rune', 'Water rune'];
    const runeIds = [556, 557, 554, 563, 555];
    bank.push(item(975, 'Machete'), item(1359, 'Rune axe'), item(995, 'Coins', 5000));
    bank.push(...runes.map((name, index) => item(runeIds[index], name, 1000)));
    if (carried) pack.push(...runes.map((name, index) => item(runeIds[index], name, 100)));
    spyOn(teleports, 'teleportKitFor').mockReturnValue({
        runes: runes.map(name => ({ name, perCast: 1 })), jewelleryPrefixes: [], usable: ['varrock', 'camelot']
    });
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        const source = bank.find(i => i.name === name && i.count > 0);
        const held = pack.find(i => i.name === name);
        if (!source || (!held && pack.length >= 28)) return false;
        const take = Math.min(count, source.count);
        source.count -= take;
        if (held) held.count += take;
        else pack.push({ ...source, count: take });
        return true;
    });
    return new SolveClue({ ...host, useTeleports: () => true }).execute().then(() => {
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
        expect(pack.filter(i => i.id === 385)).toHaveLength(15);
        expect(pack.some(i => i.id === 2448)).toBe(true);
        expect(pack.some(i => i.id === 975)).toBe(true);
        expect(pack.some(i => i.id === 1359)).toBe(true);
        expect(pack.length).toBeLessThanOrEqual(28);
        expect(pack.filter(i => runes.includes(i.name!))).toHaveLength(4);
        expect(pack.some(i => i.name === 'Law rune')).toBe(true);
        expect(pack.some(i => i.name === 'Water rune')).toBe(false);
    });
});

test.each([false, true])('retries a stocked jungle-tool withdrawal after interruption=%s', async interrupt => {
    spyOn(Quests, 'status').mockReturnValue('complete');
    pack[0] = { ...clue, id: 3532 };
    bank.push(item(975, 'Machete'), item(1351, 'Bronze axe'));
    let failed = false;
    let pending = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => pending);
    spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
        if (name === 'Machete' && !failed) { failed = true; pending = interrupt; return false; }
        const source = bank.find(i => i.name === name && i.count > 0);
        if (!source) return false;
        const count = Math.min(source.count, op === 'Withdraw-10' ? 10 : op === 'Withdraw-5' ? 5 : 1, 28 - pack.length);
        source.count -= count;
        pack.push(...Array.from({ length: count }, () => ({ ...source, count: 1 })));
        return count > 0;
    });
    const task = new SolveClue(host);
    await task.execute();
    expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
    pending = false;
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(pack.some(i => i.name === 'Machete')).toBe(true);
    expect(pack.some(i => i.name === 'Bronze axe')).toBe(true);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
});

test('bank reset rebuilds a full hard-clue pack with twelve Sharks and preserves the original outfit ledger', async () => {
    const task = new SolveClue({ ...host, hardFoodTarget: 12 });
    let solves = 0;
    spyOn(ClueExecutor, 'solveHeldClue').mockImplementation(async () => ++solves === 1 ? 'reset-needed' : 'yield');
    await task.execute();
    const remembered = [...task['strippedGear']];
    expect(remembered).toContainEqual({ name: 'Magic shortbow', key: 861, count: 1 });
    while (pack.length < 28) pack.push(item(536, 'Dragon bones'));
    await task.execute();
    expect(solves).toBe(2);
    expect(pack.some(i => i.id === 536)).toBe(false);
    expect(pack.filter(i => i.id === 385)).toHaveLength(12);
    expect(pack.filter(i => i.id === 952)).toHaveLength(1);
    expect(pack.length).toBeLessThan(28);
    expect(task['strippedGear']).toEqual(remembered);
    expect(worn[0].id).toBe(1231);
    expect(task.ownsEquipment()).toBe(true);
});

test.each(['abandon', 'reset-needed'] as const)('a %s outcome retains combat gear until retreat succeeds', async outcome => {
    const task = new SolveClue(host);
    await task.execute();
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue(outcome);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    await task.execute();
    await task.execute();
    expect(task.validate()).toBe(true);
    expect(task.ownsEquipment()).toBe(true);
    expect(worn[0].id).toBe(1231);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    walk.mockResolvedValue(true);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('yield');
    await task.execute();
    expect(worn[0].id).toBe(outcome === 'abandon' ? bow.id : 1231);
});

test('death during bank recovery releases the recovery flag and restores remembered gear', async () => {
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValue('reset-needed');
    await task.execute();
    task.noteDeath();
    await task.execute();
    expect(task['recoveryPending']).toBe(false);
    expect(task['deathBlocked']).toBe(true);
    expect(task.validate()).toBe(false);
    expect(worn[0].id).toBe(bow.id);
});

test('a recovery kit shortage restores the host outfit and resumes after supplies arrive', async () => {
    const task = new SolveClue(host);
    spyOn(ClueExecutor, 'solveHeldClue').mockResolvedValueOnce('reset-needed').mockResolvedValue('yield');
    await task.execute();
    pack = pack.filter(i => i.id !== 385);
    bank = bank.filter(i => i.id !== 385);
    await task.execute();
    expect(worn[0].id).toBe(bow.id);
    expect(task.validate()).toBe(false);
    expect(task.ownsEquipment()).toBe(false);
    expect(task['recoveryPending']).toBe(true);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    open = true;
    expect(task.validate()).toBe(false);
    bank.push(item(385, 'Shark', 30));
    expect(task.validate()).toBe(true);
    await task.execute();
    expect(task['recoveryPending']).toBe(false);
    expect(worn[0].id).toBe(1231);
    expect(pack.filter(i => i.id === 385)).toHaveLength(15);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(2);
});

test.each([
    { home: 1, result: 'bought' }, { home: 1, result: 'unavailable' },
    { home: 3, result: 'bought' }, { home: 3, result: 'unavailable' }
] as const)('standalone ClueSolver restocks missing superantipoison at Seers %j', async ({ home, result }) => {
    bank = bank.filter(i => i.id !== 2448);
    bank.push(item(995, 'Coins', 50000));
    const flasks = [item(2448, 'Superantipoison(4)'), item(181, 'Superantipoison(3)')];
    resetLiveCatalog();
    spyOn(reader, 'objCatalog').mockReturnValue(flasks.flatMap(({ id, name }) => [
        { id, name: name!, cost: 100, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 },
        { id: id + 1, name: name!, cost: 100, stackable: true, members: true, equippable: false, certlink: id, certtemplate: 799 }
    ]));
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    let world: 1 | 3 = home;
    let phase: ReturnType<typeof dragonArmourTrip.status> = 'home';
    spyOn(dragonArmourTrip, 'world').mockImplementation(() => world);
    spyOn(dragonArmourTrip, 'status').mockImplementation(() => phase);
    const visit = spyOn(dragonArmourTrip, 'visit').mockImplementation(() => { phase = 'switching'; return true; });
    const back = spyOn(dragonArmourTrip, 'returnHome').mockImplementation(success => {
        phase = success ? 'home' : 'failed';
        world = home;
        return true;
    });
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(world).toBe(1);
        expect(open).toBe(false);
        expect(order).toMatchObject({ world: 1, quantity: 50, exactQuantity: true, reserve: 5000 });
        if (result === 'bought') pack.push(item(order.id + 1, 'Superantipoison(4)', 50));
        return result;
    });
    spyOn(Bank, 'depositXById').mockImplementation(async (id, count) => {
        if (!open || !pack.some(i => i.id === id && i.count === count)) return false;
        pack = pack.filter(i => i.id !== id);
        bank.push(item(id - 1, 'Superantipoison(4)', count));
        return true;
    });
    const start = async () => {
        const bot = new ClueSolver();
        bot.bindLog(() => {});
        await bot.onStart();
        return bot;
    };
    let bot = await start();
    try {
        await bot.loop();
        if (home !== 1) {
            expect(visit).toHaveBeenCalledTimes(1);
            expect(buy).not.toHaveBeenCalled();
            bot.disposeSubscriptions();
            phase = 'shopping';
            world = 1;
            bot = await start();
            await bot.loop();
            expect(back.mock.calls[0]?.[0]).toBe(result === 'bought');
            expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
            bot.disposeSubscriptions();
            bot = await start();
        }
        await bot.loop();
        expect(buy.mock.calls.map(([order]) => order.id)).toEqual(result === 'bought' ? [2448] : [2448, 181]);
        expect(pack.some(i => i.id === clue.id)).toBe(true);
        if (result === 'bought') {
            expect(ClueExecutor.solveHeldClue).toHaveBeenCalled();
            expect(pack.some(i => i.id === 2448)).toBe(true);
        } else {
            expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
        }
    } finally {
        resetLiveCatalog();
        bot.disposeSubscriptions();
    }
});

test('standalone ClueSolver uses a partial flask and orders only the missing Sharks', async () => {
    bank = bank.filter(i => i.id !== 2448 && i.id !== 385);
    bank.push(item(995, 'Coins', 50000), item(385, 'Shark', 13), item(185, 'Superantipoison(1)'));
    resetLiveCatalog();
    spyOn(reader, 'objCatalog').mockReturnValue([
        { id: 385, name: 'Shark', cost: 100, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1 }
    ]);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(dragonArmourTrip, 'world').mockReturnValue(1);
    const buy = spyOn(market, 'buyMarketItem').mockImplementation(async order => {
        expect(order).toMatchObject({ id: 385, quantity: 2, exactQuantity: true });
        bank.find(i => i.id === 385)!.count += 2;
        return 'bought';
    });
    const bot = new ClueSolver();
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        await bot.loop();
        expect(buy).toHaveBeenCalledTimes(1);
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
    } finally {
        resetLiveCatalog();
        bot.disposeSubscriptions();
    }
});

test.each(['shop', 'cupboard', 'sold out'] as const)('ClueSolver sources tools for #3534 on its home world: %s', async source => {
    const spade = item(952, 'Spade');
    const machete = item(975, 'Machete');
    const axe = item(1351, 'Bronze axe');
    pack = [{ ...clue, id: 3534 }, ...pack.filter(i => i.id !== clue.id && i.id !== spade.id)];
    bank.push(item(995, 'Coins', 5000));
    if (source !== 'shop') bank.push(axe);
    resetLiveCatalog();
    spyOn(reader, 'objCatalog').mockReturnValue([spade, machete, axe].map(({ id, name }) => ({
        id, name: name!, cost: 16, stackable: false, members: true, equippable: false, certlink: -1, certtemplate: -1
    })));
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    spyOn(dragonArmourTrip, 'world').mockReturnValue(3);
    const visit = spyOn(dragonArmourTrip, 'visit').mockReturnValue(true);
    const buy = spyOn(market, 'buyMarketItem').mockResolvedValue('unavailable');
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
        expect(open).toBe(true);
        expect(id).toBe(995);
        bank.find(i => i.id === id)!.count -= count;
        pack.push(item(id, 'Coins', count));
        return true;
    });
    spyOn(tools, 'ensureSpade').mockImplementation(async () => {
        expect(open).toBe(false);
        pack.push(spade);
        return true;
    });
    const cupboard = spyOn(guild, 'takeMachete').mockImplementation(async () => {
        if (source === 'cupboard') pack.push(machete);
        return source === 'cupboard';
    });
    const counter = spyOn(Shop, 'open').mockResolvedValue(true);
    spyOn(Shop, 'close').mockResolvedValue();
    spyOn(Shop, 'buy').mockImplementation(async name => {
        if (source === 'sold out') return 0;
        pack.push(name === 'Machete' ? machete : axe);
        return 1;
    });
    const bot = new ClueSolver();
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        await bot.loop();
        expect(pack.some(i => i.id === 3534)).toBe(true);
        expect(pack.some(i => i.id === spade.id)).toBe(true);
        expect(cupboard.mock.calls.length).toBe(source === 'shop' ? 0 : 1);
        expect(counter.mock.calls.map(([npc]) => npc)).toEqual(source === 'shop' ? ['Jiminua', 'Jiminua'] : source === 'sold out' ? ['Jiminua'] : []);
        expect(buy).not.toHaveBeenCalled();
        if (source === 'sold out') {
            expect(visit).toHaveBeenCalledTimes(1);
            expect(ClueExecutor.solveHeldClue).not.toHaveBeenCalled();
        } else {
            expect(visit).not.toHaveBeenCalled();
            expect(pack.some(i => i.id === machete.id)).toBe(true);
            expect(pack.some(i => i.id === axe.id)).toBe(true);
            expect(ClueExecutor.solveHeldClue).toHaveBeenCalledTimes(1);
        }
    } finally {
        resetLiveCatalog();
        bot.disposeSubscriptions();
    }
});

test('standalone clue solving wears the strongest accepted armour before the first leg', async () => {
    const old = { ...item(1139, 'Bronze med helm'), slot: 0 };
    const best = item(1163, 'Rune full helm');
    const next = item(1161, 'Adamant full helm');
    const legs = item(1079, 'Rune platelegs');
    const shield = item(1201, 'Rune kiteshield');
    worn.push(old);
    bank.push(best, next, legs, shield);
    const withdraw = spyOn(Bank, 'withdrawById').mockImplementation(id => {
        const piece = bank.find(i => i.id === id && i.count > 0);
        if (!piece || !open) return false;
        piece.count--;
        pack.push({ ...piece, count: 1 });
        return true;
    });
    const wear = spyOn(Equipment, 'equipById').mockImplementation(async id => {
        open = false;
        if (id === best.id) return false;
        const piece = pack.find(i => i.id === id)!;
        const slot = id === legs.id ? 7 : id === shield.id ? 5 : 0;
        pack = pack.filter(i => i !== piece).concat(worn.filter(i => i.slot === slot));
        worn = worn.filter(i => i.slot !== slot).concat({ ...piece, slot });
        return true;
    });
    spyOn(Bank, 'depositXById').mockImplementation(async id => {
        pack = pack.filter(i => i.id !== id);
        return true;
    });
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    const bot = new ClueSolver();
    try {
        await bot.onStart();
        const task = bot['solveClue']!;
        task['host'].restockClueSupplies = async () => true;
        await task.execute();
        expect(wear.mock.calls.flat()).toEqual([best.id, next.id, legs.id, shield.id]);
        expect(withdraw.mock.calls.flat()).toContain(shield.id);
        expect(worn.map(i => i.id)).toEqual(expect.arrayContaining([next.id, legs.id]));
        expect(ClueExecutor.solveHeldClue).toHaveBeenCalled();
    } finally { bot.disposeSubscriptions(); }
});

test('a two-handed guardian bow keeps its offhand clear during armour selection', async () => {
    const task = rangedTask();
    task['host'].wearBestArmour = true;
    bank.push(item(1201, 'Rune kiteshield'), item(892, 'Rune arrow', 500));
    await task.execute();
    expect(Equipment.items().some(i => i.id === 861)).toBe(true);
    expect(Bank.withdrawById).not.toHaveBeenCalledWith(1201);
    expect(ClueExecutor.solveHeldClue).toHaveBeenCalled();
});
