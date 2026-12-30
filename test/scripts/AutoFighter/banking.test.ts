import { afterEach, beforeEach, expect, test } from 'bun:test';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import type { Task } from '#/bot/api/bot/Bot.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { BankTeleport } from '#/bot/api/bank/BankTeleport.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../lib/stubSingletons.js';

class Fighter extends AutoFighter {
    registered: Task[] = [];
    protected override add(...tasks: Task[]): void { this.registered.push(...tasks); }
}

const BASEMENT = new Tile(2700, 9774, 0);
const GUILD_BANK = new Tile(2732, 3378, 2);
let bot: Fighter;
let food: number;
let hp: number;
let walked: Tile[];
let opened: string[];
let restores: (() => void)[];
let withdrawals: { name: string; count: number }[];

beforeEach(async () => {
    food = 0;
    hp = 100;
    walked = [];
    opened = [];
    withdrawals = [];
    restores = [
        stubProps(Game, { tile: () => BASEMENT, ingame: () => true, inCombat: () => false }),
        stubProps(Skills, { xp: () => 0, level: () => 100, effective: () => hp, hpFraction: () => hp / 100 }),
        stubProps(Quests, { status: () => 'complete' }),
        stubProps(Sustain, { set: () => {} }),
        stubProps(Execution, { delayUntil: async (check: () => boolean) => check() }),
        stubProps(Inventory, { count: () => food, items: () => Array.from({ length: food }, (_, slot) => new InvItem({ name: 'Trout', id: 333, count: 1, slot, comId: 1, ops: ['Eat'] })), isFull: () => false, free: () => 28 - food }),
        stubProps(Navigator, { findPath: async (_from, to) => ({ ok: true, waypoints: [], expanded: 0, hops: [], cost: GUILD_BANK.equals(to) ? 50 : 300 }) }),
        stubProps(Traversal, { walkResilient: async (tile: Tile) => { walked.push(tile); return true; } }),
        stubProps(Bank, {
            openNpcAccess: async (access: { name: string; op: string }) => { opened.push(`${access.name}:${access.op}`); return true; },
            openNearest: async () => false,
            depositAllMatching: async () => {},
            withdraw: async () => { food++; return true; },
            setNoteMode: async () => {},
            withdrawX: async (name, count) => { if (typeof name !== 'string') return false; withdrawals.push({ name, count }); food += count; return true; },
            close: async () => true
        })
    ];
    bot = new Fighter();
    bot.settings = new SettingsBag({ target: 'Shadow warrior', food: 'Trout', foodWithdraw: 5, bankLocation: 'Nearest', solveClues: false });
    bot.bindLog(() => {});
    await bot.onStart();
});

afterEach(() => {
    bot.disposeSubscriptions();
    for (const restore of restores.reverse()) restore();
});

test.each([0, 1, 6])('a mage under continuous attack leaves on its last cast and restocks to %i casts', async casts => {
    const held: Record<string, number> = { 'Chaos rune': 24, 'Fire rune': 6 };
    restores.push(
        stubProps(reader, { selfSlot: () => 1, npcs: () => [{ index: 2, id: 82, name: 'Lesser demon', faceEntity: 32769,
            inCombat: true, anim: -1, level: 82, size: 2, tile: BASEMENT, distance: 1, ops: ['Attack'], health: 40, totalHealth: 79 }] }),
        stubProps(Game, { inCombat: () => true }),
        stubProps(Equipment, { items: () => [new InvItem({ name: 'Staff of air', id: 1381, count: 1, slot: 3, comId: 1, ops: [] })] }),
        stubProps(Inventory, { count: name => held[name] ?? 0 }),
        stubProps(Bank, {
            withdrawX: async name => { if (name === 'Fire rune') held[name] = Math.max(2, casts * 4); return casts > 0; },
            withdraw: async () => false
        })
    );
    bot.disposeSubscriptions();
    bot = new Fighter();
    let finished = '';
    bot.bindFinish(reason => { finished = reason; });
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ target: 'Lesser demon', combatStyle: 'mage', spell: 'Fire Bolt', runesWithdraw: 24, foodWithdraw: 0, solveClues: false });
    await bot.onStart();
    bot.noteSupplyEmpty(true);
    const bank = bot.registered.find(task => task.constructor.name === 'BankRun')!;
    const fight = bot.registered.find(task => task.constructor.name === 'Fight')!;
    expect(bank.validate()).toBe(false);
    held['Fire rune'] -= 4;
    expect(fight.validate()).toBe(false);
    expect(bank.validate()).toBe(true);
    await bank.execute();
    expect(walked).toEqual(casts < 6 ? [GUILD_BANK] : [GUILD_BANK, BASEMENT]);
    if (casts < 6) expect(finished).toBe('Insufficient runes for spell training');
    else expect(finished).toBe('');
});

test('Crandor magic training banks under attack when the last lobster is gone and casts remain', async () => {
    const camp = new Tile(2834, 3279);
    const held: Record<string, number> = { Coins: 190, 'Chaos rune': 61, 'Air rune': 414, Lobster: 1 };
    hp = 29;
    restores.push(
        stubProps(Game, { tile: () => camp, inCombat: () => true }),
        stubProps(Skills, { level: () => 58, hpFraction: () => hp / 58 }),
        stubProps(Equipment, { items: () => [new InvItem({ name: 'Staff of fire', id: 1387, count: 1, slot: 3, comId: 1, ops: [] })] }),
        stubProps(Bank, { withdrawX: async (name, count) => { held[name] += count; return true; } }),
        stubProps(Inventory, {
            count: name => held[name] ?? 0,
            items: () => Array.from({ length: held.Lobster }, (_, slot) => new InvItem({ name: 'Lobster', id: 379, count: 1, slot, comId: 1, ops: ['Eat'] }))
        })
    );
    bot.disposeSubscriptions();
    bot = new Fighter();
    bot.bindLog(() => {});
    bot.bindFinish(reason => { throw new Error(reason); });
    bot.settings = new SettingsBag({ target: 'Lesser demon', combatStyle: 'mage', spell: 'Fire Bolt', runesWithdraw: 102,
        food: 'Lobster', foodWithdraw: 12, panicHp: 15, solveClues: false });
    await bot.onStart();
    const bank = bot.registered.find(task => task.label === 'Bank run')!;
    expect(bank.validate()).toBe(false);
    held.Lobster = 0;
    expect(bot.registered.find(task => task.label === 'Panic retreat')!.validate()).toBe(false);
    expect(bank.validate()).toBe(true);
    await bank.execute();
    expect(held.Lobster).toBe(12);
    expect(walked).toEqual([GUILD_BANK, camp]);
});

test('Crandor ranged training leaves combat when the last arrow runs out after a short refill', async () => {
    const leveler = new AccountLeveler();
    const fighter = new AutoFighter();
    const camp = new Tile(2831, 3244);
    const plan = {
        id: 'crandor-moss-giants', label: 'Crandor moss giants', objective: 'ranged', script: 'AutoFighter', combat: true, travel: camp,
        settings: { target: 'Moss giant', spot: 'Custom coordinates', coordinates: camp, leashRadius: 12, combatStyle: 'range',
            ammo: 'Bronze arrow', ammoWithdraw: 300, food: 'Shark', foodWithdraw: 12, solveClues: false },
        needs: [{ item: 'Bronze arrow', count: 300, minimum: 1, equip: true }]
    };
    const item = (name: string, id: number, slot: number, count = 1) => new InvItem({ name, id, slot, count, comId: 1, ops: [] });
    const worn = [item('Magic shortbow', 861, 3), item("Green d'hide body", 1135, 4), item("Green d'hide chaps", 1099, 7), item("Green d'hide vambraces", 1065, 9)];
    const pack = [...Array.from({ length: 10 }, (_, slot) => item('Shark', 385, slot)), item('Coins', 995, 10, 170)];
    let now = 1000000;
    let fighting = false;
    const attacks: string[] = [];
    restores.push(
        stubProps(Date, { now: () => now }),
        stubProps(Game, { sceneReady: () => true, myName: () => null, tile: () => new Tile(2833, 3243),
            inCombat: () => fighting, autoRetaliateOn: () => true, combatMode: () => 1 }),
        stubProps(Skills, { level: () => 60, effective: () => 60 }),
        stubProps(reader, { selfSlot: () => 1, npcs: () => [{ index: 2, id: 112, name: 'Moss giant', faceEntity: -1,
            inCombat: false, anim: -1, level: 42, size: 2, tile: new Tile(2832, 3243), distance: 1, ops: ['Attack'], health: 60, totalHealth: 60 }] }),
        stubProps(Inventory, { items: () => pack, count: name => pack.reduce((sum, i) => sum + (i.name === name ? i.count : 0), 0) }),
        stubProps(Equipment, { items: () => fighting ? worn : [...worn, item('Bronze arrow', 882, 13)] }),
        stubProps(Bank, { ready: () => false, items: () => [], withdrawX: async () => false, withdraw: async () => false }),
        stubProps(Npc.prototype, { interact: op => { attacks.push(op); return true; } })
    );
    try {
        leveler['session'].start(plan, now);
        leveler['phase'] = 'train';
        await leveler['activity'].start({ name: plan.script, description: '', create: () => fighter }, plan.settings);
        const bank = fighter['tasks'].find(task => task.label === 'Bank run')!;
        const fight = fighter['tasks'].find(task => task.label === 'Fight')!;
        expect(bank.validate()).toBe(true);
        await bank.execute();
        expect(walked).toEqual([GUILD_BANK, camp]);
        expect(bank.validate()).toBe(false);
        expect(fight.validate()).toBe(true);
        fighting = true;
        now += 13000;
        await leveler.loop();
        now += 180001;
        await leveler.loop();
        expect(leveler['lastFailure']?.reason).toBeUndefined();
        expect(attacks).toEqual([]);
        expect(walked).toEqual([GUILD_BANK, camp, GUILD_BANK]);
        expect(String(leveler['phase'])).toBe('bank');
        expect(leveler['retry']).toBe(plan);
    } finally { leveler.onStop(); }
});

test.each(['BankRun', 'PanicRetreat'])('%s attempts the configured escape before walking to the bank', async taskName => {
    const events: string[] = [];
    restores.push(stubProps(BankTeleport, {
        cast: async name => { events.push(`teleport:${name}`); return false; },
        stock: async name => { events.push(`stock:${name}`); }
    }));
    restores.push(stubProps(Traversal, { walkResilient: async () => { events.push('walk'); return true; } }));
    bot.settings = new SettingsBag({ target: 'Baby blue dragon', food: 'Trout', foodWithdraw: 5, bankTeleport: 'Falador', solveClues: false });
    await bot.onStart();
    await bot.registered.find(task => task.constructor.name === taskName)!.execute();
    expect(events[0]).toBe('teleport:Falador');
    expect(events).toContain('walk');
    expect(events).toContain('stock:Falador');
});

test('baby dragon melee uses the equipped longsword controlled stance', async () => {
    let selected = 'strength';
    restores.push(stubProps(Equipment, { contains: name => name === 'Dragon longsword' }));
    restores.push(stubProps(Game, { hasCombatStyle: style => style === selected,
        setCombatStyle: style => { selected = String(style); return true; }, combatStyleResolution: () => null }));
    bot.settings = new SettingsBag({ target: 'Baby red dragon', combatStyle: 'melee', meleeStyle: 'strength', solveClues: false });
    await bot.onStart();
    await bot.registered.find(task => task.constructor.name === 'SetAttackStyle')!.execute();
    expect(selected).toBe('controlled');
});

test('food restocking walks to the upstairs guild banker and returns to the shadow warriors', async () => {
    const bank = bot.registered.find(task => task.constructor.name === 'BankRun')!;
    expect(await bank.validate()).toBe(true);
    await bank.execute();
    expect(walked).toEqual([GUILD_BANK, BASEMENT]);
    expect(opened).toEqual(['Banker:Bank']);
    expect(food).toBe(5);
    expect(withdrawals).toEqual([{ name: 'Trout', count: 5 }]);
});

test('a foodless panic retreat uses the upstairs guild bank too', async () => {
    hp = 10;
    const panic = bot.registered.find(task => task.constructor.name === 'PanicRetreat')!;
    expect(await panic.validate()).toBe(true);
    await panic.execute();
    expect(walked).toEqual([GUILD_BANK]);
    expect(opened).toEqual(['Banker:Bank']);
    expect(food).toBe(5);
    expect(withdrawals).toEqual([{ name: 'Trout', count: 5 }]);
});

test('banking preserves Big bones selected for burial and deposits other loot', async () => {
    let inventory = [
        new InvItem({ name: 'Big bones', id: 532, count: 1, slot: 0, comId: 1, ops: ['Bury'] }),
        new InvItem({ name: 'Bones', id: 526, count: 1, slot: 1, comId: 1, ops: ['Bury'] }),
        new InvItem({ name: 'Uncut ruby', id: 1619, count: 1, slot: 2, comId: 1, ops: ['Drop'] })
    ];
    restores.push(
        stubProps(Inventory, { items: () => inventory }),
        stubProps(Bank, { depositAllMatching: async match => { inventory = inventory.filter(item => !match(item.name!, item.id)); } })
    );
    bot.disposeSubscriptions();
    bot = new Fighter();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ foodWithdraw: 0, buryBigBones: true, solveClues: false });
    await bot.onStart();
    bot.bankAfterSolve = true;
    const bank = bot.registered.find(task => task.constructor.name === 'BankRun')!;
    expect(bank.validate()).toBe(true);
    await bank.execute();
    expect(inventory.map(item => item.name)).toEqual(['Big bones']);
});

test('delegated banking keeps travel tools and replenishes the fare before returning', async () => {
    const held: Record<string, number> = { Coins: 25, 'Bronze axe': 1, 'Uncut ruby': 1, 'Limpwurt root': 2, Herb: 3, 'Nature rune': 10 };
    restores.push(
        stubProps(Inventory, { count: name => held[name] ?? 0, items: () => Object.entries(held).filter(([, count]) => count > 0).map(([name, count], slot) => new InvItem({ name, count, id: slot + 1, slot, comId: 1, ops: [] })) }),
        stubProps(Bank, {
            depositAllMatching: async match => { for (const name of Object.keys(held)) if (match(name, 1)) held[name] = 0; },
            withdrawX: async (name, count) => { held[name] = (held[name] ?? 0) + count; return true; }
        })
    );
    bot.disposeSubscriptions();
    bot = new Fighter();
    bot.bindLog(() => {});
    bot.bindFinish(reason => { throw new Error(reason); });
    bot.settings = new SettingsBag({ foodWithdraw: 0, solveClues: false, travelCoins: 1200, travelItems: ['Bronze axe'] });
    await bot.onStart();
    bot.bankAfterSolve = true;
    await bot.registered.find(task => task.constructor.name === 'BankRun')!.execute();
    expect(held).toEqual({ Coins: 1200, 'Bronze axe': 1, 'Uncut ruby': 0, 'Limpwurt root': 0, Herb: 0, 'Nature rune': 0 });
    expect(walked).toEqual([GUILD_BANK, BASEMENT]);
});

test('delegated banking finishes at the bank when it cannot restore travel supplies', async () => {
    restores.push(stubProps(Inventory, { count: () => 0 }), stubProps(Bank, { withdraw: async () => false, withdrawX: async () => false }));
    bot.disposeSubscriptions();
    bot = new Fighter();
    bot.bindLog(() => {});
    bot.bindFinish(reason => { throw new Error(reason); });
    bot.settings = new SettingsBag({ foodWithdraw: 0, solveClues: false, travelCoins: 1200 });
    await bot.onStart();
    bot.bankAfterSolve = true;
    await expect(bot.registered.find(task => task.constructor.name === 'BankRun')!.execute()).rejects.toThrow('Missing travel supply: Coins');
    expect(walked).toEqual([GUILD_BANK]);
});

test('bank trips preserve partial selected potions and restock missing ones before food', async () => {
    const { FighterPotions, fighterPotionPlans } = await import('#/bot/scripts/AutoFighter/potions.js');
    let pack = ['Super attack(1)', 'Uncut ruby', 'Super defence(3)'];
    const stock = new Map([['Super strength(4)', 2]]);
    restores.push(
        stubProps(Inventory, {
            items: () => pack.map((name, slot) => new InvItem({ name, id: slot + 1, count: 1, slot, comId: 1, ops: [] })),
            count: name => pack.filter(item => item === name).length,
            isFull: () => pack.length >= 28
        }),
        stubProps(Bank, {
            setNoteMode: async () => {},
            count: name => stock.get(name) ?? 0,
            depositAllMatching: async match => { pack = pack.filter(name => !match(name, 1)); },
            withdrawX: async (name, count) => { if (typeof name !== 'string') return false; pack.push(...Array(count).fill(name)); stock.set(name, stock.get(name)! - count); return true; },
            withdraw: async name => { pack.push(name); return true; }
        })
    );
    bot.potions = new FighterPotions(fighterPotionPlans(new SettingsBag({ useSuperAttack: true, useSuperStrength: true }), 'melee', []), () => {});
    bot.bankAfterSolve = true;
    await bot.registered.find(task => task.constructor.name === 'BankRun')!.execute();
    expect(pack).toEqual(['Super attack(1)', 'Super strength(4)', ...Array(5).fill('Trout')]);
});


test.each([
    { carried: 2, free: 26, expected: 3 },
    { carried: 0, free: 2, expected: 2 },
    { carried: 5, free: 23, expected: 0 },
    { carried: 0, free: 0, expected: 0 }
])('bulk food top-up respects the target and free slots: %j', async ({ carried, free, expected }) => {
    food = carried;
    restores.push(stubProps(Inventory, { free: () => free }));
    bot.bankAfterSolve = true;
    await bot.registered.find(task => task.constructor.name === 'BankRun')!.execute();
    expect(withdrawals).toEqual(expected ? [{ name: 'Trout', count: expected }] : []);
    expect(food).toBe(carried + expected);
});

test('a full supplied pack only triggers loot banking when it contains something to deposit', async () => {
    const items = Array.from({ length: 27 }, (_, slot) => new InvItem({ name: 'Lobster', id: 379, count: 1, slot, comId: 1, ops: ['Eat'] }));
    const stack = (name: string, id: number) => new InvItem({ name, id, count: 1, slot: 27, comId: 1, ops: [] });
    items.push(stack('Law rune', 563));
    restores.push(stubProps(Inventory, { items: () => items, isFull: () => true }));
    bot.settings = new SettingsBag({ target: 'Lesser demon', food: 'Lobster', bankTeleport: 'Falador', loot: ['Law rune', 'Uncut ruby'], bankAtLootSlots: 27 });
    await bot.onStart();
    const bank = bot.registered.find(task => task.constructor.name === 'BankRun')!;
    expect(bank.validate()).toBe(false);
    items[27] = stack('Uncut ruby', 1619);
    expect(bank.validate()).toBe(true);
});
