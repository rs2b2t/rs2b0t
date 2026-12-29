import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import AccountLeveler, { SETTINGS } from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills, planNext, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { bus } from '#/bot/api/events/EventBus.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Input } from '#/bot/input/Input.js';
import { ScriptAborted } from '#/bot/runtime/ScriptContext.js';
import BrimhavenAgility from '#/bot/scripts/BrimhavenAgility/BrimhavenAgility.js';
import EdgevilleMonkeyBars from '#/bot/scripts/EdgevilleMonkeyBars/EdgevilleMonkeyBars.js';

afterEach(() => mock.restore());

const snapshot = (): LevelerSnapshot => ({
    levels: Object.fromEntries(enabledSkills.map(skill => [skill, 60])),
    stock: { coins: 1000000, lobster: 100, 'air talisman': 1, 'rune pickaxe': 1 },
    quests: { 'Druidic Ritual': true, 'Rune Mysteries Quest': true },
    bankReady: true, target: 60, wilderness: true, now: 1000
});

test.each([undefined, 40, 60, 70, 85, 90, 99, 100])('target %s defaults to 70 and supports higher training through 99', async target => {
    expect(SETTINGS.targetLevel).toMatchObject({ default: 70, max: 99 });
    const bot = new AccountLeveler();
    bot.settings = new SettingsBag(target === undefined ? {} : { targetLevel: target });
    bot.bindLog(() => {});
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(BotHost, 'addFrameListener').mockReturnValue(() => {});
    try {
        await bot.onStart();
        expect(bot['target']).toBe(target === undefined ? 70 : Math.min(target, 99));
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test.each(enabledSkills)('%s still has a resolvable training method at 59', skill => {
    const s = snapshot();
    s.levels[skill] = 59;
    const next = planNext(s, emptyMemory(), () => 0);
    expect(next.kind).toBe('activity');
    if (next.kind === 'activity') expect(next.plan.objective).toBe(skill);
    s.levels[skill] = 60;
    expect(planNext(s, emptyMemory()).kind).toBe('complete');
});

test.each([1, 14, 15, 40, 52, 59, 60, 69])('agility %s selects the appropriate course and supplies', level => {
    const s = snapshot();
    s.target = 70;
    s.levels.agility = level;
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    if (level < 15) {
        expect(plan.script).toBe('GnomeCourse');
        expect(plan.prerequisiteLevels).toEqual({ agility: 15 });
    } else {
        expect(plan.script).toBe('EdgevilleMonkeyBars');
        expect(plan.wilderness).toBe(true);
        expect(plan.travel).toMatchObject({ x: 3094, z: 3493, level: 0 });
        expect(plan.settings).toMatchObject({ food: 'Lobster', foodAmount: 12, restockMode: 'Dungeon ladder (out of food)', loadout: '' });
        expect(plan.needs).toContainEqual({ item: 'Lobster', count: 24, carry: 12 });
    }
});

test('counts a monkey bars landing before checking for a three-minute stall', async () => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const s = snapshot();
    s.levels.agility = 59;
    s.stock.shark = 24;
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    bot['snapshot'] = () => s;
    const tick = BotHost.tickCount;
    let z = 9968;
    spyOn(Date, 'now').mockImplementation(() => s.now);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockImplementation(() => ({ x: 3120, z, level: 0 }));
    spyOn(Skills, 'level').mockReturnValue(59);
    spyOn(Skills, 'effective').mockReturnValue(59);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(reader, 'retaliateControls').mockReturnValue(null);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue([
        ...Array.from({ length: 9 }, (_, slot) => ({ id: 385, name: 'Shark', count: 1, slot, comId: 3214, ops: ['Eat'] })),
        { id: 995, name: 'Coins', count: 200, slot: 9, comId: 3214, ops: [] }
    ]);
    spyOn(reader, 'locs').mockImplementation(() => [3119, 3120].flatMap(x => [9964, 9969].map(row => ({
        id: 2320, typecode: 2, name: 'Monkeybars', ops: ['Swing across'], tile: { x, z: row, level: 0 },
        distance: Math.max(Math.abs(3120 - x), Math.abs(z - row))
    }))));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 3072, lz: z - 9920 }));
    const swing = spyOn(Input, 'interactLoc').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    try {
        bot['session'].start(plan, s.now);
        await bot['travelAndTrain']({ ...plan, travel: undefined }, { name: plan.script, description: '', create: () => new EdgevilleMonkeyBars() });
        await bot.loop();
        expect(bot['detail']).toContain("Swing across on 'Monkeybars' @ 3119,9969");
        z = 9964;
        s.now += 180001;
        BotHost.tickCount++;
        await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(swing).toHaveBeenLastCalledWith(48, 44, 2, 1);
        s.now += 180001;
        BotHost.tickCount++;
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBe('no progress for three minutes');
        expect(swing).toHaveBeenCalledTimes(2);
    } finally {
        BotHost.tickCount = tick;
        bot.onStop();
    }
});

test('monkey bars retry a bite blocked by the leveler meal cooldown before the next hit', async () => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const s = snapshot();
    Object.assign(s.levels, { agility: 59, hitpoints: 20 });
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    bot['snapshot'] = () => s;
    const pack = Array.from({ length: 4 }, (_, slot) => ({ id: 379, name: 'Lobster', count: 1, slot, comId: 3214, ops: ['Eat'] }));
    const bites: number[] = [];
    let tick = 0;
    let hp = 4;
    let eating = false;
    const wait = async (ready: () => boolean, ticks: number) => {
        for (let i = 0; i < ticks && !ready() && hp > 0; i++) {
            tick++;
            if (eating && tick >= (bites.at(-1) ?? -3) + 3) {
                hp += foodHealAmount(pack.shift()!.name);
                bites.push(tick);
            }
            eating = false;
            if (tick === 1 || tick === 5) hp -= 8;
            if (hp <= 0) bus.emit('chat.message', { type: 0, username: null, text: 'Oh dear, you are dead!' });
        }
        return ready();
    };
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockReturnValue({ x: 3121, z: 9969, level: 0 });
    spyOn(Skills, 'level').mockImplementation(skill => s.levels[skill]);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : s.levels[skill]);
    spyOn(reader, 'retaliateControls').mockReturnValue(null);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockImplementation(() => [...pack, { id: 995, name: 'Coins', count: 200, slot: 4, comId: 3214, ops: [] }]);
    spyOn(BotHost, 'addFrameListener').mockReturnValue(() => {});
    spyOn(Input, 'heldOp').mockImplementation(() => { eating = true; return true; });
    spyOn(Execution, 'delayUntil').mockImplementation((ready, ms = 6000) => wait(ready, Math.ceil(ms / 600)));
    spyOn(Execution, 'delayUntilTicks').mockImplementation(wait);
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { await wait(() => false, n); });
    try {
        await bot.onStart();
        bot['session'].start(plan, Date.now());
        await bot['travelAndTrain']({ ...plan, travel: undefined }, { name: plan.script, description: '', create: () => new EdgevilleMonkeyBars() });
        await bot.loop();
        await wait(() => tick >= 5, 5);
        expect({ died: bot['died'], hp, food: pack.length, bites }).toEqual({ died: false, hp: 12, food: 2, bites: [1, 4] });
    } finally {
        bot.onStop();
        bot.disposeSubscriptions();
    }
});

test('monkey bars eat swordfish before an eight-damage hit even above the leveler threshold', async () => {
    const bot = new AccountLeveler();
    bot.bindLog(() => {});
    const s = snapshot();
    Object.assign(s.levels, { agility: 59, hitpoints: 12 });
    s.stock.swordfish = 24;
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    bot['snapshot'] = () => s;
    const pack = Array.from({ length: 10 }, (_, slot) => ({ id: 373, name: 'Swordfish', count: 1, slot, comId: 3214, ops: ['Eat'] }));
    let hp = 8;
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockReturnValue({ x: 3121, z: 9969, level: 0 });
    spyOn(Skills, 'level').mockImplementation(skill => s.levels[skill]);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : s.levels[skill]);
    spyOn(reader, 'retaliateControls').mockReturnValue(null);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'locs').mockReturnValue([{
        id: 2320, typecode: 2, name: 'Monkeybars', ops: ['Swing across'], tile: { x: 3120, z: 9964, level: 0 }, distance: 5
    }]);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 48, lz: 44 });
    const swing = spyOn(Input, 'interactLoc').mockReturnValue(true);
    spyOn(Input, 'heldOp').mockImplementation(() => {
        hp = Math.min(s.levels.hitpoints, hp + foodHealAmount(pack.shift()!.name));
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    try {
        bot['session'].start(plan, Date.now());
        await bot['travelAndTrain']({ ...plan, travel: undefined }, { name: plan.script, description: '', create: () => new EdgevilleMonkeyBars() });
        await bot.loop();
        hp -= 8;
        expect({ hp, food: pack.length, swings: swing.mock.calls.length }).toEqual({ hp: 4, food: 9, swings: 0 });
    } finally { bot.onStop(); }
});

test('eats carried trout on the bank walk after finishing Edgeville monkey bars', async () => {
    const bot = new AccountLeveler();
    const s = snapshot();
    s.levels.agility = 59;
    s.stock = { coins: 1000000, trout: 24 };
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    s.levels.agility = 60;
    s.stock.trout = 7;
    bot['snapshot'] = () => s;
    const tile = { x: 3120, z: 9968, level: 0 };
    const trout = Array.from({ length: s.stock.trout }, (_, slot) =>
        ({ id: 333, name: 'Trout', count: 1, slot, comId: 3214, ops: ['Eat'] }));
    let hp = 16;
    const previous = WalkExecutor.lastOutcome;
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'worldTile').mockReturnValue(tile);
    spyOn(reader, 'locs').mockReturnValue([]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(trout);
    spyOn(Skills, 'hpFraction').mockImplementation(() => hp / 20);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(BotHost, 'addFrameListener').mockReturnValue(() => {});
    const eat = spyOn(Input, 'heldOp').mockImplementation(() => {
        hp += foodHealAmount(trout.shift()!.name);
        return true;
    });
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => to.x === 3094 && to.z === 3493
        ? { ok: true, cost: 176, waypoints: [], expanded: 1, hops: [] } : { ok: false, reason: 'unreachable', expanded: 1 });
    spyOn(Traversal, 'walkTo').mockImplementation(async () => {
        hp -= 8;
        if (hp <= 0) {
            bus.emit('chat.message', { type: 0, username: null, text: 'Oh dear, you are dead!' });
            throw new ScriptAborted();
        }
        WalkExecutor.lastOutcome = tile.z === 9968 ? 'closest' : 'interrupted';
        Object.assign(tile, { x: 3121, z: 9965 });
        return false;
    });
    try {
        await bot.onStart();
        bot['phase'] = 'train';
        bot['displayPlan'] = plan;
        bot['session'].start(plan, Date.now());
        Sustain.set(() => bot['eat']());
        bot['activity'].child = new EdgevilleMonkeyBars();
        await bot.loop();
        expect(bot['session'].plan).toBeNull();
        expect(String(bot['phase'])).toBe('bank');
        await bot.loop();
        if (bot['died']) await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(eat).toHaveBeenCalledWith(333, 0, 3214, 1);
        expect(hp).toBeGreaterThan(0);
        expect(Sustain.hook).toBeNull();
    } finally {
        WalkExecutor.lastOutcome = previous;
        bot.onStop();
        bot.disposeSubscriptions();
    }
});

test('a queued Gnome trip expires as soon as monkey bars unlock', () => {
    const s = snapshot();
    s.levels.agility = 14;
    const memory = emptyMemory();
    const gnome = methodFor(s, 'agility', memory, () => 0)!;
    s.levels.agility = 15;
    expect(resolveActivity(s, gnome, memory, () => 0).kind).toBe('blocked');
    expect(planNext(s, memory)).toMatchObject({ kind: 'activity', plan: { script: 'EdgevilleMonkeyBars' } });
});

test.each([14, 15, 52, 69])('Wilderness off at Agility %s switches to Brimhaven at 15', level => {
    const s = snapshot();
    s.wilderness = false;
    s.target = 70;
    s.levels.agility = level;
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    if (level < 15) return expect(plan.script).toBe('GnomeCourse');
    expect(plan.script).toBe('BrimhavenAgility');
    expect(plan.wilderness).toBeFalsy();
    expect(plan.travel).toMatchObject({ x: 2655, z: 3283, level: 0 });
    expect(plan.settings).toMatchObject({ food: 'Lobster', foodWithdraw: 12 });
    expect(plan.needs).toContainEqual({ item: 'Coins', count: 260, carry: 260 });
    expect(plan.needs).toContainEqual({ item: 'Lobster', count: 24, carry: 12 });
});

test.each(['target', 'crowd'])('leaves the Brimhaven arena before banking for %s', async reason => {
    const s = snapshot();
    s.wilderness = false;
    s.levels.agility = 59;
    const plan = methodFor(s, 'agility', emptyMemory(), () => 0)!;
    const bot = new AccountLeveler();
    const child = new BrimhavenAgility();
    const leave = spyOn(child, 'leaveArena').mockResolvedValue();
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'tile').mockReturnValue({ x: 2805, z: 9591, level: 3 });
    spyOn(Bank, 'ready').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    bot['snapshot'] = () => s;
    bot['session'].start(plan, Date.now());
    bot['activity'].child = child;
    bot['phase'] = 'train';
    if (reason === 'crowd') bot['crowdedPlan'] = plan;
    else s.levels.agility = 60;
    try {
        await bot.loop();
        expect(leave).toHaveBeenCalledTimes(1);
        expect(bot['activity'].child).toBe(child);
        expect(bot['phase']).toBe('train');
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('Fishing 40 keeps the shrimp run for hitpoints until the cooking batch is ready', async () => {
    const s = snapshot();
    s.target = 30;
    s.quests = {};
    Object.assign(s.levels, { fishing: 40, cooking: 1, hitpoints: 29 });
    s.stock = { coins: 100000, 'small fishing net': 1 };
    const next = planNext(s, { ...emptyMemory(), objective: 'hitpoints' }, () => 0);
    expect(next.kind).toBe('activity');
    if (next.kind !== 'activity') return;
    expect(next.queue.map(step => step.script)).toEqual(['Fisher', 'CookBot', 'AutoFighter']);
    const bot = new AccountLeveler();
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    bot['snapshot'] = () => s;
    bot['observe'] = () => {};
    const work = spyOn(bot['activity'], 'loop').mockResolvedValue(undefined);
    try {
        bot['phase'] = 'train';
        bot['session'].start(next.plan, Date.now());
        bot['pendingPlans'] = next.queue.slice(1);
        for (const count of [0, 27]) {
            s.stock['raw shrimps'] = count;
            await bot.loop();
            expect(bot['session'].plan).toBe(next.plan);
        }
        expect(work).toHaveBeenCalledTimes(2);
        s.stock['raw shrimps'] = 28;
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['session'].plan).toBeNull();
        expect(bot['pendingPlans']).toEqual(next.queue.slice(1));
    } finally { bot.onStop(); }
});

test('hitpoints training finishes the current fight before switching from Strength to Attack', async () => {
    const s = snapshot();
    Object.assign(s.levels, { attack: 20, strength: 24, defence: 1, hitpoints: 25 });
    const plan = methodFor(s, 'hitpoints', emptyMemory(), () => 0)!;
    expect(plan).toMatchObject({ meleeMilestone: 25, settings: { meleeStyle: 'strength' } });
    const bot = new AccountLeveler();
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(null);
    const combat = spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'myName').mockReturnValue(null);
    bot['snapshot'] = () => s;
    bot['eat'] = async () => {};
    bot['observe'] = () => {};
    spyOn(bot['activity'], 'loop').mockResolvedValue(undefined);
    try {
        bot['phase'] = 'train';
        bot['session'].start(plan, Date.now());
        bot['pendingPlans'] = [plan];
        s.levels.strength = 25;
        await bot.loop();
        expect(bot['session'].plan).toBe(plan);
        combat.mockReturnValue(false);
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['pendingPlans']).toEqual([]);
        expect(planNext(s, bot['session'].memory, () => 0)).toMatchObject({ plan: {
            objective: 'hitpoints', meleeMilestone: 25, settings: { meleeStyle: 'attack' }
        } });
    } finally { bot.onStop(); }
});

test.each([0, 26, 27, 500, 999])('runecrafting with %s essence only stocks up below a load', count => {
    const s = snapshot(); s.levels.runecraft = 20; s.stock['rune essence'] = count;
    const next = planNext(s, { ...emptyMemory(), objective: 'runecraft' }, () => 0);
    expect(next.kind).toBe('activity');
    if (next.kind !== 'activity') return;
    expect(next.plan.script).toBe(count < 27 ? 'EssMiner' : 'RuneCrafter');
    if (count < 27) {
        expect(next.plan.output).toEqual({ item: 'Rune essence', count: 1000 });
        expect(next.queue.map(plan => plan.script)).toEqual(['EssMiner', 'RuneCrafter']);
        s.stock['rune essence'] = 1008;
        expect(resolveActivity(s, next.queue[1], emptyMemory(), () => 0)).toMatchObject({ kind: 'activity', plan: { script: 'RuneCrafter' } });
    }
});

test.each(['Rune essence', 'Coal', 'Oak logs'])('larger gathering requests keep their requested quantity for %s', item => {
    expect(producer(snapshot(), 'economy', { item, count: 1500 }, emptyMemory(), () => 0)?.output?.count).toBe(1500);
});

test.each([['mining', 'Iron ore'], ['woodcutting', 'Willow logs']])('%s tops up the selected resource before rotating', (skill, item) => {
    const s = snapshot();
    s.levels[skill] = 59;
    Object.assign(s.stock, { 'copper ore': 1200, logs: 1200, [item.toLowerCase()]: 999 });
    const plan = () => methodFor(s, skill, emptyMemory(), () => 0)!;
    expect(plan().output).toEqual({ item, count: 1000 });
    s.stock[item.toLowerCase()]++;
    s.bankStock = { ...s.stock, [item.toLowerCase()]: 999 };
    expect(plan().output).toEqual({ item, count: 1000 });
    s.bankStock = { ...s.stock };
    expect(plan().output).toBeUndefined();
});

test.each([
    ['runecraft', 'Rune essence'], ['smithing', 'Coal'], ['fletching', 'Oak logs']
])('%s waits for the final deposit of %s even after session expiry', async (skill, item) => {
    const bot = new AccountLeveler();
    const s = snapshot(); s.levels[skill] = 20;
    const plan = producer(s, skill, { item, count: 27 }, emptyMemory(), () => 0)!;
    const craft = methodFor(s, skill, emptyMemory(), () => 0)!;
    let bankOpen = false;
    let carried = 27;
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Bank, 'isOpen').mockImplementation(() => bankOpen);
    spyOn(Bank, 'ready').mockImplementation(() => bankOpen);
    spyOn(Inventory, 'count').mockImplementation(name => name === item ? carried : 0);
    bot['snapshot'] = () => s;
    bot['eat'] = async () => {};
    bot['observe'] = () => {};
    const work = spyOn(bot['activity'], 'loop').mockResolvedValue(undefined);
    try {
        bot['phase'] = 'train';
        bot['session'].start(plan, Date.now());
        bot['session'].remainingMs = 0;
        bot['pendingPlans'] = [craft];
        s.stock[item.toLowerCase()] = 54;
        await bot.loop();
        expect(work).toHaveBeenCalledTimes(1);
        expect(bot['session'].plan).toBe(plan);
        s.stock[item.toLowerCase()] = 1008;
        s.bankStock = { ...s.stock, [item.toLowerCase()]: 981 };
        await bot.loop();
        expect(work).toHaveBeenCalledTimes(2);
        expect(bot['session'].plan).toBe(plan);
        s.bankStock = { ...s.stock };
        bankOpen = plan.script === 'EssMiner'; carried = 0;
        await bot.loop();
        expect(bot['session'].plan).toBeNull();
        expect(bot['session'].memory.objective).toBe(skill);
        expect(bot['pendingPlans']).toEqual([craft]);
        expect(String(bot['phase'])).toBe('bank');
    } finally { bot.onStop(); }
});
