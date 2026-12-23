import { expect, spyOn, test } from 'bun:test';
import { bus, type EventMap } from '#/bot/api/events/EventBus.js';
import * as bankSorting from '#/bot/api/bank/bankSort.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';
import HerbloreSecondaries from '#/bot/scripts/HerbloreSecondaries/HerbloreSecondaries.js';
import Superheater from '#/bot/scripts/Superheater/Superheater.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { SolveClue } from '#/bot/api/ai/clues/SolveClue.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { enabledSkills, planNext } from '#/bot/scripts/AccountLeveler/planner.js';
import { producer } from '#/bot/scripts/AccountLeveler/methods.js';
import type { Decision } from '#/bot/scripts/AccountLeveler/types.js';
import { LoopingBot } from '#/bot/api/bot/Bot.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { ScriptAborted, ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import * as failures from '#/bot/runtime/captureFailure.js';

test.each([false, true])('an expired combat session keeps its clue unless progress stalls: stalled=%s', async stalled => {
    const bot = new AccountLeveler();
    const fighter = new AutoFighter();
    const reports: EventMap['activity.failure'][] = [];
    const off = bus.on('activity.failure', event => reports.push(event));
    const plan = { id: 'falador-west-guards', objective: 'attack', label: 'Guards', script: 'AutoFighter', combat: true, needs: [], settings: { solveClues: true } };
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Game, 'tile').mockReturnValue({ x: 3250, z: 3420, level: 0 }),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Skills, 'level').mockReturnValue(40),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(reader, 'inventory').mockReturnValue([{ id: 3490, name: 'Clue scroll', count: 1, slot: 0, comId: 1, ops: ['Read'] }]),
        spyOn(Equipment, 'items').mockReturnValue([])
    ];
    const loop = spyOn(fighter, 'loop').mockResolvedValue(undefined);
    try {
        fighter['solveClue'] = new SolveClue({ log: () => {}, setStatus: () => {}, foodName: () => '', foodWithdraw: () => 0, isFood: () => false });
        bot['activity'].child = fighter;
        bot['phase'] = 'train';
        bot['session'].start(plan, Date.now());
        bot['session'].remainingMs = 0;
        if (stalled) bot['session'].observe('unchanged clue preparation', Date.now() - 180001);
        await bot.loop();
        if (stalled) {
            expect(bot['activity'].child).toBeNull();
            expect(String(bot['phase'])).toBe('bank');
            expect(bot['lastFailure']?.reason).toContain('no progress');
            expect(reports).toContainEqual(expect.objectContaining({ kind: 'clue', clueId: 3490 }));
            return;
        }
        expect(bot['session'].plan).toBe(plan);
        expect(loop).toHaveBeenCalledTimes(1);
        spyOn(reader, 'inventory').mockReturnValue([]);
        await bot.loop();
        expect(bot['session'].plan).toBeNull();
        expect(String(bot['phase'])).toBe('bank');
    } finally {
        bot.onStop();
        off();
        loop.mockRestore();
        for (const patch of patches) patch.mockRestore();
    }
});

const fundedBank = { id: 995, name: 'Coins', count: 100000, slot: 0, comId: 5382, ops: [] };

function ironBatch(bars: number, tile = { x: 2725, z: 3490, level: 0 }) {
    const bot = new AccountLeveler();
    const child = new Superheater();
    const plan = { id: 'superheat-iron', label: 'Superheat Iron bars', script: 'Superheater', objective: 'smithing',
        settings: { bar: 'Iron' }, needs: [{ item: 'Nature rune', count: 27 }, { item: 'Iron ore', count: 27 }] };
    const item = { count: 1, comId: 3214, ops: [] };
    const pack = [
        { ...item, slot: 0, id: 561, name: 'Nature rune', count: 50 - bars },
        ...Array.from({ length: 27 }, (_, i) => ({ ...item, slot: i + 1,
            ...(i < bars ? { id: 2351, name: 'Iron bar' } : { id: 440, name: 'Iron ore' }) }))
    ];
    let now = 1000000;
    const cast = spyOn(Game, 'castOnItem').mockResolvedValue(true);
    const patches = [
        cast, spyOn(Date, 'now').mockImplementation(() => now), spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'openSideTab').mockResolvedValue(true), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Skills, 'level').mockReturnValue(55), spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(reader, 'inventory').mockReturnValue(pack), spyOn(reader, 'bankComId').mockReturnValue(-1),
        spyOn(reader, 'equipment').mockReturnValue([{ ...item, slot: 3, id: 1387, name: 'Staff of fire' }]),
        spyOn(child, 'resolveBank').mockResolvedValue(true), spyOn(Bank, 'ready').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]), spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(ChatDialog, 'isOpen').mockReturnValue(false), spyOn(ChatDialog, 'canContinue').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true), spyOn(Execution, 'delayTicks').mockResolvedValue()
    ];
    return {
        bot, child, pack, cast, item,
        advance(ms: number) { now += ms; },
        async start() {
            await bot.onStart();
            bot['session'].start(plan, now);
            await bot['travelAndTrain'](plan, { name: plan.script, description: '', create: () => child });
        },
        restore() {
            bot.onStop();
            bot.disposeSubscriptions();
            for (const patch of patches) patch.mockRestore();
        }
    };
}

test('an unconfirmed Superheat cast that lands between loops counts before the stall check', async () => {
    const { bot, pack, cast, item, start, advance, restore } = ironBatch(0);
    try {
        await start();
        advance(179900);
        await bot.loop();
        expect(bot['detail']).toContain('[Superheater] Superheat on Iron ore unconfirmed (1/6)');
        pack[0].count--;
        pack[1] = { ...item, slot: 1, id: 2351, name: 'Iron bar' };
        advance(500);
        await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(cast).toHaveBeenCalledTimes(2);

        advance(180001);
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBe('no progress for three minutes');
        expect(cast).toHaveBeenCalledTimes(2);
    } finally {
        restore();
    }
});

test('a ten-minute frame gap after three Iron bars resumes casting without a watchdog restart', async () => {
    const tile = { x: 3252, z: 3420, level: 0 };
    const { bot, child, pack, item, cast, start, advance, restore } = ironBatch(0, tile);
    const previous = Scheduler.active;
    const lastPump = Scheduler['lastPumpAt'];
    const shifts = Scheduler.gapShifts;
    const detect = spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const position = spyOn(reader, 'worldTile').mockReturnValue(tile);
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    try {
        await start();
        Supervisor.resetProgress();
        cast.mockImplementation(async (_spell, { slot }) => {
            pack[0].count--;
            pack[slot] = { ...item, slot, id: 2351, name: 'Iron bar' };
            return true;
        });
        for (let i = 0; i < 3; i++) {
            advance(child.loopDelay);
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            await bot.loop();
        }
        expect(Inventory.count('Iron bar')).toBe(3);
        expect(Inventory.count('Iron ore')).toBe(24);
        expect(Inventory.count('Nature rune')).toBe(47);
        Scheduler['lastPumpAt'] = performance.now();
        ctx.nextLoopAt = performance.now() + bot.loopDelay;
        advance(600_000);
        Scheduler['pump']();
        advance(ctx.nextLoopAt - performance.now());
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls).toEqual([]);
        await bot.loop();
        expect(Inventory.count('Iron bar')).toBe(4);
    } finally {
        Scheduler.active = previous;
        Scheduler['lastPumpAt'] = lastPump;
        Scheduler.gapShifts = shifts;
        restart.mockRestore();
        position.mockRestore();
        detect.mockRestore();
        restore();
        Supervisor.resetProgress();
    }
});

test.each([false, true])('Iron retries exclude frame gaps once, including during a scene hold (%p)', async held => {
    const { bot, child, cast, start, advance, restore } = ironBatch(13, { x: 3252, z: 3420, level: 0 });
    const previous = Scheduler.active;
    const lastPump = Scheduler['lastPumpAt'];
    const shifts = Scheduler.gapShifts;
    const open = spyOn(child, 'openBank').mockResolvedValue(true);
    const detect = spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const ctx = new ScriptContext();
    ctx.loopInFlight = true;
    Scheduler.active = ctx;
    function frame(ms: number) {
        advance(ms);
        Scheduler['pump']();
    }
    try {
        await start();
        Supervisor.resetProgress();
        Scheduler['lastPumpAt'] = performance.now();
        for (let i = 0; i < 3; i++) frame(1000);
        await bot.loop();
        frame(118_000);
        await bot.loop();
        expect(bot['detail']).toBe('[Superheater] Superheat on Iron ore unconfirmed (2/6), ore=14, nature runes=37');
        if (held) ctx.loopHeldAt = performance.now();
        frame(59_889);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(cast).toHaveBeenCalledTimes(3);
        expect(open).toHaveBeenCalledTimes(1);
        expect(bot['session'].stalled(Date.now() + 176_000)).toBe(false);
        expect(bot['session'].stalled(Date.now() + 178_000)).toBe(true);
    } finally {
        Scheduler.active = previous;
        Scheduler['lastPumpAt'] = lastPump;
        Scheduler.gapShifts = shifts;
        open.mockRestore();
        detect.mockRestore();
        restore();
        Supervisor.resetProgress();
    }
});

test.each([
    { bars: 5, landsAfter: 1850 },
    { bars: 5, landsAfter: 2450 },
    { bars: 5, landsAfter: Infinity },
    { bars: 6, landsAfter: Infinity },
    { bars: 24, landsAfter: 2250 },
    { bars: 24, runes: 76, landsAfter: 2450 },
    { bars: 24, runes: 76, landsAfter: Infinity }
])('Superheat only stops after six misses, sixth cast lands after $landsAfter ms with $bars bars', async ({ bars, landsAfter, runes = 50 - bars }) => {
    const bot = new AccountLeveler();
    const child = new Superheater();
    const plan = { id: 'superheat-iron', label: 'Superheat Iron bars', script: 'Superheater', objective: 'smithing',
        settings: { bar: 'Iron' }, needs: [{ item: 'Nature rune', count: 27 }, { item: 'Iron ore', count: 27 }] };
    const item = { count: 1, comId: 3214, ops: [] };
    const bar = { ...item, id: 2351, name: 'Iron bar' };
    const ore = { ...item, id: 440, name: 'Iron ore' };
    const pack = [
        { ...item, slot: 0, id: 561, name: 'Nature rune', count: runes },
        ...Array.from({ length: 27 }, (_, i) => ({ ...(i < bars ? bar : ore), slot: i + 1 }))
    ];
    let now = 1000000, landsAt = Infinity, casts = 0, bank = false;
    function advance(ms: number) {
        now += ms;
        if (now < landsAt) return;
        landsAt = Infinity;
        pack[0].count--;
        pack[bars + 1] = { ...bar, slot: bars + 1 };
    }
    const patches = [
        spyOn(Date, 'now').mockImplementation(() => now), spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Game, 'tile').mockReturnValue({ x: 3308, z: 3120, level: 0 }),
        spyOn(Game, 'ingame').mockReturnValue(true),
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'openSideTab').mockResolvedValue(true), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Skills, 'level').mockReturnValue(55), spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(reader, 'inventory').mockReturnValue(pack), spyOn(reader, 'bankSideItems').mockReturnValue(pack),
        spyOn(reader, 'equipment').mockReturnValue([{ ...item, slot: 3, id: 1387, name: 'Staff of fire' }]),
        spyOn(reader, 'bankComId').mockImplementation(() => bank ? 5382 : -1),
        spyOn(child, 'resolveBank').mockResolvedValue(true), spyOn(Bank, 'ready').mockImplementation(() => bank),
        spyOn(Bank, 'items').mockReturnValue([fundedBank, { ...ore, slot: 1, count: 100 }, { ...pack[0], slot: 2, count: 100 }]),
        spyOn(child, 'openBank').mockImplementation(async () => { bank = true; return true; }),
        spyOn(Bank, 'close').mockImplementation(async () => { bank = false; return true; }),
        spyOn(EventSignal, 'pending').mockReturnValue(false), spyOn(ChatDialog, 'isOpen').mockReturnValue(false),
        spyOn(ChatDialog, 'canContinue').mockReturnValue(false),
        spyOn(Game, 'castOnItem').mockImplementation(async () => {
            if (++casts === 6) landsAt = now + landsAfter;
            return true;
        }),
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => advance(ticks * 600 - now % 600)),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, timeout = 6000) => {
            if (!check()) advance(Math.min(timeout, landsAt - now));
            return check();
        })
    ];
    try {
        bot['session'].start(plan, now);
        await bot['travelAndTrain'](plan, { name: plan.script, description: '', create: () => child });
        for (let i = 0; i < 30 && casts < 6; i++) {
            await bot.loop();
            advance(bot.loopDelay);
        }
        expect(casts).toBe(6);
        await bot.loop();
        if (landsAfter === Infinity) {
            expect(bot['lastFailure']?.reason).toBe('Superheat did not consume Iron ore after six attempts');
            expect(casts).toBe(6);
            return;
        }
        expect(Inventory.count('Iron bar')).toBe(bars + 1);
        expect(Inventory.count('Iron ore')).toBe(26 - bars);
        expect(Inventory.count('Nature rune')).toBe(runes - 1);
        expect(bot['lastFailure']).toBeUndefined();
        advance(child.loopDelay);
        await bot.loop();
        expect(casts).toBe(7);
    } finally {
        bot.onStop();
        for (const patch of patches) patch.mockRestore();
    }
});

test.each([
    { script: 'Superheater', objective: 'smithing', x: 2725, z: 3490, duration: 376496 },
    { script: 'JiveRC', objective: 'runecraft', x: 2464, z: 4819, duration: 186694 },
    { script: 'EdgevilleMonkeyBars', objective: 'agility', x: 3120, z: 9964, duration: 190000 }
])('$script resumes after a random event with only its previous idle time charged', async ({ script, objective, x, z, duration }) => {
    const bot = new AccountLeveler();
    const ctx = new ScriptContext();
    const realNow = performance.now;
    let now = 1000000;
    performance.now = () => now;
    const detect = spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const loop = spyOn(bot['activity'], 'loop').mockResolvedValue();
    const patches = [
        detect, loop, spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x, z, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(55), spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(false), spyOn(Bank, 'items').mockReturnValue([])
    ];
    try {
        await bot.onStart();
        bot['phase'] = 'train';
        bot['session'].start({ id: script, script, label: script, objective, needs: [], settings: {} }, now);
        bot['observe']();
        Supervisor.resetProgress();
        now += 30000;
        detect.mockReturnValue({ kind: 'dialog', name: 'mysterious old man' });
        expect(Supervisor.intercept(ctx, bot)).not.toBeNull();
        now += 30000;
        expect(Supervisor.intercept(ctx, bot)).not.toBeNull();
        now += duration - 30000;
        detect.mockReturnValue(null);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(loop).toHaveBeenCalledTimes(1);
        now += 150001;
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBe('no progress for three minutes');
    } finally {
        bot.onStop();
        bot.disposeSubscriptions();
        performance.now = realNow;
        Supervisor.resetProgress();
        for (const patch of patches) patch.mockRestore();
    }
});

test('a pending bank operation reports its action and position without claiming progress', async () => {
    let now = 1000;
    let frame: () => void = () => {};
    let finish: (opened: boolean) => void = () => {};
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    const previous = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    const patches = [
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond()),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 2595, z: 3419, level: 0 }),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Bank, 'ready').mockReturnValue(false),
        spyOn(BotHost, 'addFrameListener').mockImplementation(callback => { frame = callback; return () => {}; })
    ];
    const bot = new AccountLeveler();
    const logs: string[] = [];
    bot.bindLog(message => logs.push(message));
    patches.push(spyOn(bot['supplies'], 'bank').mockImplementation(() => pending));
    let loop: Promise<void> | undefined;
    try {
        await bot.onStart();
        loop = bot.loop();
        const before = logs.length;
        now += 29000;
        frame();
        expect(logs.length).toBe(before);
        const progress = ScriptRunner.ctx!.lastReportedProgressAt;
        now += 1000;
        frame();
        expect(logs.length).toBe(before + 1);
        expect(logs.at(-1)).toContain('nearest bank');
        expect(logs.at(-1)).toContain('2595,3419,0');
        expect(ScriptRunner.ctx!.lastReportedProgressAt).toBe(progress);
        frame();
        expect(logs.length).toBe(before + 1);
    } finally {
        finish(false);
        await loop;
        bot.onStop();
        bot.disposeSubscriptions();
        ScriptRunner.ctx = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('reaching combat 15 finishes the current fight then banks for food without resuming the death walk', async () => {
    const bot = new AccountLeveler();
    let fighting = true;
    const plan = { id: 'lumbridge-chickens', objective: 'attack', label: 'Chickens (death walk)', script: 'AutoFighter', deathWalk: true, combat: true, needs: [], settings: {} };
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3230, z: 3298, level: 0 }),
        spyOn(Game, 'inCombat').mockImplementation(() => fighting),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'hitpoints' ? 17 : ['attack', 'strength', 'defence'].includes(String(skill)) ? 12 : 1),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([])
    ];
    try {
        bot['phase'] = 'train';
        bot['session'].start(plan, Date.now());
        bot['pendingPlans'] = [plan];
        await bot.loop();
        expect(bot['session'].plan).toBe(plan);
        fighting = false;
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['session'].plan).toBeNull();
        expect(bot['retry']).toBeNull();
        expect(bot['pendingPlans']).toEqual([]);
        expect(bot['session'].memory.cooldowns).toEqual({});
        expect(bot['status']).toContain('food');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each(['retry', 'pendingPlans'] as const)('combat 15 replaces a stale death walk from %s with food preparation', async source => {
    const bot = new AccountLeveler();
    const plan = { id: 'lumbridge-chickens', objective: 'attack', label: 'Chickens (death walk)', script: 'AutoFighter', deathWalk: true, combat: true, needs: [], settings: {} };
    const patches = [
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'hitpoints' ? 17 : ['attack', 'strength', 'defence'].includes(String(skill)) ? 12 : 1),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([{ id: 995, name: 'Coins', count: 100000, slot: 0, comId: 5382, ops: [] }]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true),
        spyOn(bot['supplies'], 'deposit').mockRejectedValue(new Error('test bank failure')),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Fisher', description: '', create: () => bot })
    ];
    try {
        bot['shoppingChecked'] = true;
        if (source === 'retry') bot['retry'] = plan;
        else bot['pendingPlans'] = [plan];
        await expect(bot['selectAndStart']()).rejects.toThrow('test bank failure');
        expect(bot['session'].plan?.script).toBe('Fisher');
        expect(bot['pendingPlans'].map(next => next.script)).toEqual(['CookBot', 'AutoFighter']);
        expect(bot['pendingPlans'].at(-1)?.deathWalk).toBe(false);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('controller observes bank changes and training while a delegated loop is pending', async () => {
    let now = 1000;
    let bankOpen = true;
    let training = false;
    let frame: () => void = () => {};
    let removed = false;
    let entered = false;
    let finish: () => void = () => {};
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const previous = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    const patches = [
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond()),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 }),
        spyOn(Game, 'inCombat').mockImplementation(() => training),
        spyOn(Game, 'animating').mockImplementation(() => training),
        spyOn(Skills, 'level').mockReturnValue(1),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Bank, 'isOpen').mockImplementation(() => bankOpen),
        spyOn(Bank, 'ready').mockImplementation(() => bankOpen),
        spyOn(Bank, 'items').mockImplementation(() => bankOpen ? [{ id: 1511, name: 'Logs', count: 28, slot: 0, comId: 5382, ops: [] }] : []),
        spyOn(BotHost, 'addFrameListener').mockImplementation(callback => { frame = callback; return () => { removed = true; }; })
    ];
    const bot = new AccountLeveler();
    try {
        await bot.onStart();
        frame();
        bankOpen = false;
        frame();
        bot['session'].start({ id: 'burn', label: 'burn logs', script: 'Firemaker', objective: 'firemaking', settings: {}, needs: [{ item: 'Logs', count: 28 }] }, now);
        bot['phase'] = 'train';
        await bot['activity'].start({ name: 'pending', description: '', create: () => new class extends LoopingBot {
            async loop() { entered = true; await pending; }
        }() }, {});
        frame();
        const loop = bot.loop();
        await Promise.resolve();
        expect(entered).toBe(true);
        training = true;
        for (now = 1600; now <= 61000; now += 600) frame();
        expect(bot['session'].remainingMs).toBe(35_940_000);
        ScriptRunner.ctx!.state = 'paused';
        bot.onPause();
        now += 30000;
        frame();
        expect(bot['session'].remainingMs).toBe(35_940_000);
        ScriptRunner.ctx!.state = 'running';
        bot.onResume();
        now += 600;
        frame();
        expect(bot['session'].remainingMs).toBe(35_939_400);
        finish();
        await loop;
        expect(bot['session'].plan?.id).toBe('burn');
        expect(bot['session'].memory.cooldowns).toEqual({});
    } finally {
        finish();
        bot.onStop();
        bot.disposeSubscriptions();
        ScriptRunner.ctx = previous;
        for (const patch of patches) patch.mockRestore();
    }
    expect(removed).toBe(true);
});

test('a failed optional stock-up is recorded and yields to normal planning on retry', async () => {
    const bot=new AccountLeveler();
    const patches=[
        spyOn(Game,'sceneReady').mockReturnValue(true),
        spyOn(Game,'myName').mockReturnValue(null),
        spyOn(Game,'tile').mockReturnValue({x:3093,z:3244,level:0}),
        spyOn(Skills,'level').mockReturnValue(1),
        spyOn(Bank,'ready').mockReturnValue(true),
        spyOn(Bank,'items').mockReturnValue([{id:995,name:'Coins',count:100000,slot:0,comId:5382,ops:[]}]),
        spyOn(Inventory,'items').mockReturnValue([]),
        spyOn(Equipment,'items').mockReturnValue([]),
        spyOn(bot['supplies'],'bank').mockResolvedValue(true),
        spyOn(bot['supplies'],'deposit').mockRejectedValue(new Error('bank busy'))
    ];
    try {
        await bot.loop();
        expect(bot['shoppingChecked']).toBe(true);
        expect(bot['session'].plan).toBeNull();
        expect(bot['actions'].items.some(item=>item.state==='failed')).toBe(true);
        expect(bot['actions'].history.at(-1)?.message).toContain('resetting at the nearest bank');
        expect(bot['waitingUntil']).toBeGreaterThan(Date.now());
    } finally {bot.onStop();for(const patch of patches)patch.mockRestore();}
});

test('a sold-out tool returns to the bank and excludes the missing tier from replanning', async () => {
    const { SupplyUnavailableError } = await import('#/bot/scripts/AccountLeveler/supplies.js');
    const bot = new AccountLeveler();
    const reports: EventMap['activity.failure'][] = [];
    const off = bus.on('activity.failure', event => reports.push(event));
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 2997, z: 9844, level: 0 }),
        spyOn(bot['supplies'], 'bank').mockRejectedValue(new SupplyUnavailableError('No mithril pickaxes in stock', ['Mithril pickaxe']))
    ];
    try {
        bot['session'].start({ id: 'mine-copper', objective: 'mining', label: 'Mine copper', script: 'Miner', needs: [], settings: {} }, Date.now());
        await bot.loop();
        expect(bot['unavailableItems'].has('mithril pickaxe')).toBe(true);
        expect(reports).toEqual([expect.objectContaining({
            kind: 'script', step: 'Mine copper', reason: 'No mithril pickaxes in stock',
            evidence: expect.objectContaining({ activity: 'Mine copper', phase: 'bank' })
        })]);
        expect(bot['session'].plan).toBeNull();
        expect(bot['retry']).toBeNull();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['actions'].current).toContain('checking available alternatives');
    } finally { off(); bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('supply shopping walks avoid White Wolf Mountain when returning east', async () => {
    const bot = new AccountLeveler();
    const destination = { x: 3231, z: 3203, level: 0 };
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    try {
        expect(await bot['supplies'].walk(destination)).toBe(true);
        expect(walk.mock.calls[0][0]).toEqual(destination);
        expect(walk.mock.calls[0][1]).toMatchObject({ avoidZones: expect.arrayContaining(['white-wolf-mountain']) });
    } finally { walk.mockRestore(); }
});

test.each([0, 200])('parent travel hands crossings to the safe route planner with %i carried coins', async coins => {
    const bot = new AccountLeveler();
    const travel = { x: 2809, z: 3440, level: 0 };
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const start = spyOn(bot['activity'], 'start').mockImplementation(async () => {
        expect(walk).toHaveBeenCalledTimes(1);
    });
    const patches = [
        walk, start,
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 }),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'cooking' ? 20 : 70),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([fundedBank]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true),
        spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(Inventory, 'count').mockImplementation(item => item === 'Coins' ? coins : 0),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'CookBot', description: '', create: () => bot })
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['retry'] = { id: 'cook-catherby', label: 'Catherby cooking', script: 'CookBot', objective: 'cooking', settings: {}, needs: [], travel };
        await bot['selectAndStart']();
        expect(walk.mock.calls[0][0]).toEqual(travel);
        expect(walk.mock.calls[0][1]).toMatchObject({ avoidZones: expect.arrayContaining(['white-wolf-mountain']) });
        expect(start).toHaveBeenCalledTimes(1);
        expect(String(bot['phase'])).toBe('train');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    {
        label: 'smelt steel at Ardougne', id: 'smelt-steel-ardougne', script: 'SmelterBot', settings: { bar: 'Steel' },
        from: { x: 2654, z: 3290, level: 0 }, travel: { x: 2655, z: 3283, level: 0 }, level: 35, pending: true
    },
    {
        label: 'smith steel platebodies at Varrock West', id: 'smith-steel-platebodies', script: 'SmithingBot', settings: { bar: 'Steel', product: 'Platebody' },
        from: { x: 3182, z: 3436, level: 0 }, travel: { x: 3185, z: 3440, level: 0 }, level: 60, pending: false
    }
])('interrupted travel to $label resumes without reporting a failure or banking again', async ({ from, level, pending, ...activity }) => {
    const bot = new AccountLeveler();
    const plan = { ...activity, objective: 'smithing', needs: [] };
    const reports: EventMap['activity.failure'][] = [];
    const off = bus.on('activity.failure', event => reports.push(event));
    const outcome = WalkExecutor.lastOutcome;
    const bank = spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    let here = from;
    const walk = spyOn(WalkExecutor, 'walkTo').mockImplementation(async () => {
        WalkExecutor.lastOutcome = 'arrived';
        here = plan.travel;
        return true;
    });
    if (!pending) walk.mockImplementationOnce(async () => {
        WalkExecutor.lastOutcome = 'interrupted';
        return false;
    });
    const patches = [
        bank, start, walk,
        spyOn(EventSignal, 'pending').mockReturnValueOnce(pending).mockReturnValue(false),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'smithing' ? level : 70),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([fundedBank]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: plan.script, description: '', create: () => bot })
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['resetCount'] = 2;
        bot['retry'] = plan;
        await bot.loop();
        expect(WalkExecutor.lastOutcome).toBe('interrupted');
        expect(reports).toEqual([]);
        expect(bot['resetCount']).toBe(2);
        expect(start).not.toHaveBeenCalled();
        bank.mockClear();
        walk.mockClear();
        await bot.loop();
        expect(walk.mock.calls[0][0]).toEqual(plan.travel);
        expect(bank).not.toHaveBeenCalled();
        expect(start).toHaveBeenCalledTimes(1);
        expect(bot['phase']).toBe('train');
    } finally {
        bot.onStop();
        off();
        WalkExecutor.lastOutcome = outcome;
        for (const patch of patches) patch.mockRestore();
    }
});

test('a Mime mid-walk to Ardougne moss giants resumes the camp without a travel failure or cooldown', async () => {
    const bot = new AccountLeveler();
    const plan = { id: 'ardougne-moss-giants', label: 'Moss giant at ardougne moss giants', objective: 'herblore', script: 'AutoFighter',
        combat: true, settings: { target: 'Moss giant' }, needs: [], travel: { x: 2553, z: 3405, level: 0 } };
    const meta = { name: plan.script, description: '', create: () => new AutoFighter() };
    const from = { x: 2687, z: 3356, level: 0 };
    let here = from;
    const handling = RandomEvents.handling;
    const outcome = WalkExecutor.lastOutcome;
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const walk = spyOn(Traversal, 'walkTo').mockImplementation(async () => {
        here = { x: 2008, z: 4762, level: 0 };
        RandomEvents.handling = RandomEvents.detect()?.kind === 'mime';
        WalkExecutor.lastOutcome = 'unreachable';
        return false;
    });
    const patches = [
        start, walk, spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(DirectNavigator, 'walkTo').mockResolvedValue(false), spyOn(WalkExecutor, 'tryNearbyDoor').mockResolvedValue(false),
        spyOn(WalkExecutor, 'probeDest').mockResolvedValue({ ok: false, terminal: null }), spyOn(Execution, 'delayTicks').mockResolvedValue()
    ];
    try {
        bot['session'].start(plan, Date.now());
        bot['selectAndStart'] = async () => {
            bot['phase'] = 'train';
            await bot['travelAndTrain'](plan, meta);
        };
        await bot.loop();
        expect(RandomEvents.handling).toBe(true);
        expect(bot['lastFailure']?.reason).toBeUndefined();
        expect(bot['session'].memory.cooldowns[plan.id]).toBeUndefined();
        expect(WalkExecutor.lastOutcome).toBe('interrupted');
        expect(DirectNavigator.walkTo).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();

        RandomEvents.handling = false;
        here = from;
        walk.mockImplementation(async destination => {
            here = destination;
            WalkExecutor.lastOutcome = 'arrived';
            return true;
        });
        await bot.loop();
        expect(here).toEqual(plan.travel);
        expect(start).toHaveBeenCalledWith(meta, plan.settings);
    } finally {
        bot.onStop();
        RandomEvents.handling = handling;
        WalkExecutor.lastOutcome = outcome;
        for (const patch of patches) patch.mockRestore();
    }
});

test.each([true, false])('exhausted route replans without stopping and cools down only combat camps: %s', async combat => {
    const bot = new AccountLeveler();
    const now = 1000000;
    const objective = combat ? 'attack' : 'cooking';
    const plan = { id: combat ? 'lumbridge-chickens' : 'cook-shrimps', label: 'unreachable site', script: combat ? 'AutoFighter' : 'CookBot', objective, settings: {}, needs: [], combat, travel: { x: 3230, z: 3298, level: 0 } };
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const patches = [
        walk, finish, start,
        spyOn(Date, 'now').mockReturnValue(now),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 }),
        spyOn(Skills, 'level').mockImplementation(skill => skill === objective ? 1 : 70),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([
            { id: 995, name: 'Coins', count: 100000, slot: 0, comId: 5382, ops: [] },
            { id: 385, name: 'Shark', count: 100, slot: 1, comId: 5382, ops: [] }
        ]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true),
        spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: plan.script, description: '', create: () => bot })
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['resetCount'] = 2;
        bot['retry'] = plan;
        bot['pendingPlans'] = [plan];
        await bot.loop();
        expect(walk).toHaveBeenCalledTimes(1);
        expect(walk.mock.calls[0][1]).toMatchObject({ attempts: 4, timeoutMs: 120000 });
        expect(start).not.toHaveBeenCalled();
        expect(bot['lastFailure']?.reason).toContain('Cannot reach');
        if (!combat) {
            expect(finish).not.toHaveBeenCalled();
            expect(bot['waitingUntil']).toBeGreaterThan(now);
            expect(bot['retry']).toBeNull();
            expect(bot['pendingPlans']).toEqual([]);
            expect(bot['resetCount']).toBe(3);
            expect(bot['session'].memory.cooldowns).toEqual({});
            return;
        }
        expect(finish).not.toHaveBeenCalled();
        expect(bot['resetCount']).toBe(2);
        expect(bot['session'].memory.cooldowns[plan.id]).toBe(now + 900000);
        expect(bot['session'].memory.objective).toBe(objective);
        expect(bot['session'].plan).toBeNull();
        expect(bot['retry']).toBeNull();
        expect(bot['pendingPlans']).toEqual([]);
        expect(String(bot['phase'])).toBe('bank');
        const next = planNext(bot['snapshot'](), bot['session'].memory, () => 0);
        expect(next.kind).toBe('activity');
        if (next.kind !== 'activity') throw new Error('No replacement activity');
        expect(next.queue.at(-1)?.combat).toBe(true);
        expect(next.plan.objective).toBe(objective);
        expect(next.plan.id).not.toBe(plan.id);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('bank preparation errors do not count as failed fishing attempts', async () => {
    const bot = new AccountLeveler();
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const name = spyOn(Game, 'myName').mockReturnValue(null);
    const tile = spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 });
    const plan = { id: 'fish-shrimps', label: 'fish shrimps', script: 'Fisher', objective: 'attack', settings: {}, needs: [] };
    try {
        bot['session'].start(plan, Date.now());
        for (let n = 0; n < 3; n++) bot['fail']('Could not open a loaded bank');
        expect(bot['session'].memory.cooldowns).toEqual({});
        expect(finish).not.toHaveBeenCalled();
        expect(bot['lastFailure']?.reason).toBe('Could not open a loaded bank');
        expect(bot['waitingUntil']).toBeGreaterThan(Date.now());
    } finally { bot.onStop(); for (const patch of [finish, name, tile]) patch.mockRestore(); }
});

test('saved gathering cooldowns are removed while the original failure survives diagnostic history rotation', () => {
    const bot = new AccountLeveler();
    let saved = JSON.stringify({ cooldowns: { 'fish-shrimps': Date.now() + 900000, 'lumbridge-goblins': Date.now() + 900000, 'ranging-guild': Date.now() + 900000 }, diagnostics: {} });
    const storage = bot['storage'];
    bot['storage'] = () => ({ getItem: () => saved, setItem: (_key, value) => { saved = value; } });
    const name = spyOn(Game, 'myName').mockReturnValue('leveler-test');
    const tile = spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 });
    try {
        bot['load']();
        expect(bot['session'].memory.cooldowns['fish-shrimps']).toBeUndefined();
        expect(bot['session'].memory.cooldowns['lumbridge-goblins']).toBeGreaterThan(Date.now());
        expect(bot['session'].memory.cooldowns['ranging-guild']).toBeGreaterThan(Date.now());
        bot['fail']('Could not open a loaded bank');
        for (let n = 0; n < 30; n++) bot['actions'].note(`walk ${n}`);
        bot['save']();
        const diagnostic = JSON.parse(saved).diagnostics;
        expect(diagnostic.failure).toMatchObject({ reason: 'Could not open a loaded bank', phase: 'bank' });
        expect(diagnostic.history.some((event: { message: string }) => event.message.includes('loaded bank'))).toBe(false);
        bot['load'](); bot['save']();
        expect(JSON.parse(saved).diagnostics.failure.reason).toBe('Could not open a loaded bank');
    } finally { bot.onStop(); bot['storage'] = storage; for (const patch of [name, tile]) patch.mockRestore(); }
});

test('failed guild rounds count toward cooldown even after some entry coins were spent', async () => {
    const bot = new AccountLeveler();
    const plan = { id: 'ranging-guild', objective: 'ranged', label: 'Ranging Guild', script: 'RangingGuild', needs: [{ item: 'Coins', count: 1000, carry: 1000 }], settings: {} };
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'tile').mockReturnValue({ x: 2670, z: 3418, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(40), spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(false), spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue([new InvItem({ id: 995, name: 'Coins', count: 600, slot: 0, comId: 1, ops: [] })]),
        spyOn(Equipment, 'items').mockReturnValue([])
    ];
    try {
        bot['target'] = 60;
        for (let attempt = 0; attempt < 2; attempt++) {
            bot['phase'] = 'train';
            bot['waitingUntil'] = 0;
            bot['session'].start(plan, Date.now());
            bot['activity'].outcome = { kind: 'failed', reason: 'RangingGuild: gave up after 3 recoveries' };
            await bot.loop();
        }
        expect(bot['session'].memory.cooldowns['ranging-guild']).toBeGreaterThan(Date.now());
        expect(bot['retry']).toBeNull();
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('empty shop stock retries without blacklisting the item or the activity', async () => {
    const { SupplyStockError } = await import('#/bot/scripts/AccountLeveler/supplies.js');
    const bot = new AccountLeveler();
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 }),
        spyOn(bot['supplies'], 'bank').mockRejectedValue(new SupplyStockError('Lowe has no Bronze arrow', ['Bronze arrow']))
    ];
    try {
        bot['session'].start({ id: 'goblins', objective: 'ranged', label: 'goblins', script: 'AutoFighter', needs: [], settings: {}, combat: true }, Date.now());
        const before = Date.now();
        await bot.loop();
        expect(bot['unavailableItems'].size).toBe(0);
        expect(bot['session'].memory.cooldowns).toEqual({});
        expect(bot['temporarilyUnavailable'].get('bronze arrow')).toBeGreaterThanOrEqual(before + 60000);
        expect(bot['waitingUntil']).toBeGreaterThanOrEqual(before + 3000);
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['actions'].current).toContain('shop restocks');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { count: 0, supplier: 'Woodcutter' },
    { count: 27, supplier: 'SeersMarket' }
])('fletching queues $supplier when the reopened bank has $count yew logs', async ({ count, supplier }) => {
    const bot = new AccountLeveler();
    const yews = { ...fundedBank, id: 1515, name: 'Yew logs', count: 28, slot: 1 };
    const items = [fundedBank, yews, { ...fundedBank, id: 946, name: 'Knife', count: 1, slot: 2 },
        { ...fundedBank, id: 1351, name: 'Bronze axe', count: 1, slot: 3 }];
    const snapshot = bot['snapshot'].bind(bot);
    bot['snapshot'] = () => ({ ...snapshot(), marketItem: need => supplier === 'SeersMarket' && need.item === 'Yew logs' ? 1515 : undefined });
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 2721, z: 3493, level: 0 }),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'fletching' ? 65 : 70),
        spyOn(Bank, 'isOpen').mockReturnValue(true), spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockImplementation(() => items.filter(item => item.count > 0)),
        spyOn(Inventory, 'items').mockReturnValue([]), spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true), spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'equipment').mockReturnValueOnce(['Iron full helm']),
        spyOn(bot['supplies'], 'unequip').mockResolvedValue(true),
        spyOn(bot['supplies'], 'closeBank').mockImplementation(async () => { yews.count = count; return true; }),
        spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot }))
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['session'].memory.cooldowns['rune-reserves'] = Date.now() + 60000;
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBeUndefined();
        expect(bot['session'].plan).toBeNull();
        expect(bot['session'].memory.objective).toBe('fletching');
        const decisions: Decision[] = [];
        bot['enactDecision'] = async decision => { decisions.push(decision); };
        await bot.loop();
        expect(decisions).toMatchObject([{ kind: 'activity', queue: [
            { script: supplier, output: { item: 'Yew logs', count: 1000 } },
            { script: 'BankFletcher', settings: { material: 'Yew logs' } }
        ] }]);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([false, true])('Cooking 65 chooses its next catch after running out of shrimp: explicit output=%s', async explicit => {
    const bot = new AccountLeveler();
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, 65]));
    bot['snapshot'] = () => ({ levels, stock: { coins: 100000, 'lobster pot': 1, 'small fishing net': 1 },
        bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 });
    const decisions: Decision[] = [];
    bot['enactDecision'] = async decision => { decisions.push(decision); };
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Bank, 'isOpen').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([]), spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true)
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['session'].start({ id: 'cook-shrimps', objective: 'cooking', label: 'Cook shrimps', script: 'CookBot',
            needs: [{ item: 'Raw shrimps', count: 28 }], settings: { fish: 'Raw shrimps' },
            ...(explicit ? { output: { item: 'Shrimps', count: 24 } } : {}) }, Date.now());
        bot['phase'] = 'train';
        await bot.loop();
        await bot.loop();
        const raw = explicit ? 'Raw shrimps' : 'Raw lobster';
        expect(decisions).toMatchObject([{ kind: 'activity', queue: [
            { script: 'Fisher', output: { item: raw } }, { script: 'CookBot', settings: { fish: raw } }
        ] }]);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { script: 'GemCutter', item: 'Uncut ruby', id: 1619, reason: 'all gems confirmed empty in bank' },
    { script: 'JiveCrafting', item: 'Gold bar', id: 2357, reason: '[crafting] the bank has no Gold bar' }
])('$script finishing its banked materials replans crafting with fresh stock', async ({ script, item, id, reason }) => {
    const bot = new AccountLeveler();
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'tile').mockReturnValue({ x: 3269, z: 3167, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(34), spyOn(Bank, 'ready').mockReturnValue(false)
    ];
    try {
        bot['stock'].observe([{ name: item, id, count: 10 }], true);
        bot['session'].start({ id: 'craft', objective: 'crafting', label: 'craft', script, needs: [{ item, count: 1 }], settings: {} }, Date.now());
        bot['phase'] = 'train';
        bot['activity'].outcome = { kind: 'finished', reason };
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['actions'].current).toContain('Supplies exhausted');
        expect(bot['retry']).toBeNull();
        expect(bot['session'].memory.objective).toBe('crafting');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { id: 'edgeville-dungeon-giants', target: 'Giant', x: 3110, z: 9837, fighting: false, food: 4 },
    { id: 'edgeville-dungeon-giants', target: 'Giant', x: 3110, z: 9837, fighting: true, food: 4 },
    { id: 'ardougne-moss-giants', target: 'Moss giant', x: 2556, z: 3401, fighting: true, food: 4 },
    { id: 'ardougne-moss-giants', target: 'Moss giant', x: 2556, z: 3401, fighting: true, food: 0 }
])('$id banks at three food or fewer, starting food=$food, in combat=$fighting', async ({ id, target, x, z, fighting, food }) => {
    const bot = new AccountLeveler();
    const herbs = id === 'ardougne-moss-giants';
    const plan = {
        id, label: target, objective: herbs ? 'herblore' : 'defence', script: 'AutoFighter',
        output: herbs ? { item: '#199', count: 14 } : undefined,
        combat: true, food: 'Trout', settings: { food: 'Trout', foodWithdraw: 12, target },
        needs: [{ item: 'Trout', count: 24, carry: 12 }]
    };
    const trout = { id: 333, name: 'Trout', count: 1, slot: 2, comId: 3214, ops: ['Eat'] };
    const pack = [{ ...fundedBank, count: 130 }, { ...trout, id: 532, name: 'Big bones', slot: 1, ops: ['Bury'] },
        ...Array.from({ length: food }, (_, i) => ({ ...trout, slot: i + 2 }))];
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(fighting),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'tile').mockReturnValue({ x, z, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(herbs ? 35 : 28), spyOn(Skills, 'hpFraction').mockReturnValue(food ? 0.6 : 5 / 35),
        spyOn(Bank, 'ready').mockReturnValue(false), spyOn(Bank, 'isOpen').mockReturnValue(false), spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(reader, 'inventory').mockImplementation(() => pack), spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op) {
            if (op !== 'Eat' || this.id !== trout.id) return false;
            pack.splice(pack.findIndex(item => item.slot === this.slot), 1);
            return true;
        }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined), spyOn(bot['activity'], 'loop').mockResolvedValue(undefined)
    ];
    try {
        bot['stock'].observe([{ ...trout, count: 24 }], true);
        bot['activity'].child = new AutoFighter();
        bot['phase'] = 'train';
        bot['displayPlan'] = plan;
        bot['session'].start(plan, Date.now());
        if (food) {
            await bot.loop();
            expect(Inventory.count('Trout')).toBe(3);
        }
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['retry']).toBe(plan);
        if (!food) return;
        expect(Inventory.count('Trout')).toBe(3);
        bot['supplies'].bank = async () => { await Sustain.run(); throw new ScriptAborted(); };
        await expect(bot.loop()).rejects.toBeInstanceOf(ScriptAborted);
        expect(Inventory.count('Trout')).toBe(2);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([true, false])('the last arrow gets a pickup before resupply when recoverable=%s', async recoverable => {
    const bot = new AccountLeveler();
    const fighter = new AutoFighter();
    const patches = [
        spyOn(fighter, 'canRecoverAmmo').mockReturnValue(recoverable),
        spyOn(bot['activity'], 'loop').mockResolvedValue(undefined),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 }),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Skills, 'level').mockReturnValue(1),
        spyOn(Bank, 'ready').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([])
    ];
    try {
        bot['activity'].child = fighter;
        bot['session'].start({ id: 'goblins', objective: 'ranged', label: 'goblins', script: 'AutoFighter', needs: [{ item: 'Bronze arrow', count: 1, carry: 1, minimum: 1, equip: true }], settings: { ammo: 'Bronze arrow', combatStyle: 'range' }, combat: true }, Date.now());
        bot['phase'] = 'train';
        await bot.loop();
        expect(String(bot['phase'])).toBe(recoverable ? 'train' : 'bank');
        expect(bot['session'].memory.cooldowns).toEqual({});
        if (recoverable) expect(bot['activity'].loop).toHaveBeenCalledTimes(1);
        else expect(bot['actions'].current).toContain('Supplies exhausted');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([{ inCombat: false }, { inCombat: true }])('a short Brimhaven fare rechecks the bank despite cached coins, in combat=$inCombat', async ({ inCombat }) => {
    const bot = new AccountLeveler();
    const fighter = new AutoFighter();
    const plan = {
        id: 'brimhaven-dungeon-fire-giants', label: 'Fire giant at brimhaven dungeon fire giants', objective: 'attack',
        script: 'AutoFighter', combat: true, settings: { travelCoins: 1200, travelItems: ['Bronze axe'] },
        needs: [{ item: 'Coins', count: 1200, carry: 1200 }, { item: 'Bronze axe', count: 1, carry: 1 }]
    };
    const axe = { ...fundedBank, name: 'Bronze axe', id: 1351, count: 1, slot: 1 };
    let open = true;
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(inCombat),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'tile').mockReturnValue({ x: 2655, z: 3283, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(65), spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Bank, 'ready').mockImplementation(() => open), spyOn(Bank, 'isOpen').mockImplementation(() => open),
        spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; }),
        spyOn(Bank, 'withdrawX').mockResolvedValue(false), spyOn(Bank, 'withdraw').mockReturnValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(reader, 'inventory').mockReturnValue([{ ...fundedBank, count: 390 }, axe]),
        spyOn(Equipment, 'items').mockReturnValue([]), spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'bank').mockImplementation(async () => { open = true; return true; })
    ];
    try {
        bot['stock'].observe([fundedBank], true);
        bot['session'].start(plan, Date.now());
        bot['phase'] = 'train';
        fighter.travelSupplies = plan.needs;
        fighter.bindFinish(reason => { bot['activity'].outcome = { kind: 'finished', reason }; });
        expect(await fighter.restockTravel()).toBe(false);
        expect(bot['activity'].outcome).toEqual({ kind: 'finished', reason: 'Missing travel supply: Coins' });
        await bot.loop();
        expect(bot['lastFailure']?.reason).toBeUndefined();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['stock'].ready).toBe(false);
        expect(bot['session'].plan).toBeNull();
        expect(bot['retry']).toBe(plan);
        bot['enactDecision'] = async () => {};
        await bot.loop();
        expect(bot['lastFailure']).toBeUndefined();
        expect(bot['cashRecovery']?.resume).toBe('attack');
        expect(bot['retry']).toBeNull();
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('a mage handing back an understocked trip at the bank replans supplies even with combat still active', async () => {
    const bot = new AccountLeveler();
    const plan = { id: 'lesser-demons', objective: 'magic', label: 'Lesser demons', script: 'AutoFighter', needs: [], settings: { combatStyle: 'mage' }, combat: true };
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'inCombat').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'tile').mockReturnValue({ x: 2655, z: 3283, level: 0 }),
        spyOn(Skills, 'level').mockReturnValue(40), spyOn(Bank, 'ready').mockReturnValue(false)
    ];
    try {
        bot['session'].start(plan, Date.now());
        bot['phase'] = 'train';
        bot['activity'].outcome = { kind: 'finished', reason: 'Insufficient runes for spell training' };
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['actions'].current).toContain('Supplies exhausted');
        expect(bot['retry']).toBe(plan);
        expect(bot['session'].memory.cooldowns).toEqual({});
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});


test('repeated bank failures keep retrying with bounded backoff and respect cancellation', async () => {
    const bot = new AccountLeveler();
    let now = 1000000;
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const bank = spyOn(bot['supplies'], 'bank').mockResolvedValue(false);
    const patches = [finish, bank,
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 })
    ];
    try {
        const delays: number[] = [];
        for (let attempt = 1; attempt <= 12; attempt++) {
            await bot.loop();
            expect(bank).toHaveBeenCalledTimes(attempt);
            expect(finish).not.toHaveBeenCalled();
            const delay = bot['waitingUntil'] - now;
            delays.push(delay);
            expect(delay).toBeGreaterThan(0);
            expect(delay).toBeLessThanOrEqual(60000);
            await bot.loop();
            expect(bank).toHaveBeenCalledTimes(attempt);
            now = bot['waitingUntil'] + 1;
        }
        expect(delays.at(-1)).toBe(60000);
        expect(delays[2]).toBeGreaterThan(delays[0]);
        expect(bot['lastFailure']?.reason).toBe('Nearest bank could not be opened');
        bank.mockRejectedValue(new ScriptAborted());
        await expect(bot.loop()).rejects.toBeInstanceOf(ScriptAborted);
        expect(finish).not.toHaveBeenCalled();
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('repeated combat preparation failure abandons the plan, not the account leveler', () => {
    const bot = new AccountLeveler();
    const now = 1000000;
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const patches = [finish, spyOn(Date, 'now').mockReturnValue(now), spyOn(Game, 'myName').mockReturnValue(null)];
    const plan = { id: 'lumbridge-chickens', label: 'chickens', script: 'AutoFighter', objective: 'attack', settings: {}, needs: [], combat: true };
    try {
        bot['session'].start(plan, now);
        bot['pendingPlans'] = [plan];
        for (let n = 0; n < 3; n++) bot['fail']('Could not equip weapon');
        expect(finish).not.toHaveBeenCalled();
        expect(bot['retry']).toBeNull();
        expect(bot['pendingPlans']).toEqual([]);
        expect(bot['session'].plan).toBeNull();
        expect(bot['session'].memory.cooldowns[plan.id]).toBeGreaterThan(now);
        expect(bot['session'].memory.objective).toBe('attack');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { target: 70, smithing: 69, crafting: 56, agility: 70, fletching: 60, emeralds: 13, plan: { objective: 'fletching', id: 'gather-maple-logs-seers-maples' } },
    { target: 70, smithing: 69, crafting: 56, agility: 70, plan: { objective: 'smithing' } },
    { target: 70, smithing: 70, crafting: 56, agility: 70, plan: { objective: 'crafting' } },
    { target: 70, smithing: 69, crafting: 70, agility: 70, plan: { objective: 'smithing' } },
    { target: 50, smithing: 50, crafting: 50, agility: 14, plan: { objective: 'agility', id: 'gnome-course' } }
])('the watchdog allows crowd cooldown rechecks for %j', async ({ target, smithing, crafting, agility, fletching = target, emeralds = 0, plan }) => {
    const bot = new AccountLeveler();
    let now = 1_000_000;
    const until = now + 30 * 60_000;
    const memory = bot['session'].memory;
    memory.objective = agility < target ? 'agility' : 'smithing';
    if (agility < target) memory.cooldowns['crowd:2474,3436,0'] = until;
    if (smithing < target) memory.cooldowns['crowd:3188,3425,0'] = until;
    if (crafting < target) memory.cooldowns['crowd:2733,3224,0'] = until;
    const levels = Object.fromEntries(enabledSkills.map(skill => [skill, target]));
    levels.agility = agility;
    levels.smithing = smithing;
    levels.crafting = crafting;
    levels.fletching = fletching;
    const stock = { coins: 1000000, lobster: 100, hammer: 1, 'steel bar': 2, 'rune pickaxe': 1, emerald: emeralds };
    let tile = agility < target ? { x: 2448, z: 3482, level: 1 } : { x: 3185, z: 3436, level: 0 };
    if (fletching < target) {
        memory.objective = 'fletching';
        memory.cooldowns['crowd:2728,3501,0'] = until;
        Object.assign(stock, { knife: 1, 'rune axe': 1, 'maple logs': 3 });
        tile = { x: 2721, z: 3493, level: 0 };
    }
    const snapshot = () => ({ levels, stock, bankReady: true, quests: {}, allowQuests: false, target, wilderness: true, now });
    const previous = Scheduler.active;
    const patches = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue(tile),
        spyOn(Bank, 'close').mockResolvedValue(true)
    ];
    try {
        const ctx = new ScriptContext();
        Scheduler.active = ctx;
        Supervisor.resetProgress();
        while (now < until) {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            const decision = planNext(snapshot(), memory, () => 0);
            if (decision.kind !== 'blocked') throw new Error('Expected a crowd cooldown');
            if (agility < target) expect(decision.reason).toBe('Train skills to 50: gnome course is on cooldown because the area was crowded');
            if (smithing < target) expect(decision.reason).toContain('No eligible method for smithing');
            if (fletching < target) expect(decision.reason).toContain('Cannot source 28 Maple logs for fletch maple logs (crowd cooldown at Seers Maples)');
            if (crafting < target) expect(decision.reason).toContain(`Cannot source ${emeralds || 27} Gold ore for smelt gold at Ardougne (crowd cooldown at North Brimhaven Mine)`);
            await bot['enactDecision'](decision, snapshot());
            expect(bot['waitingUntil']).toBe(now + 30_000);
            now = bot['waitingUntil'];
        }
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        expect(planNext(snapshot(), memory, () => 0)).toMatchObject({ kind: 'activity', plan });
        memory.cooldowns['crowd:3121,9964,0'] = now + 30 * 60_000;
        levels.mining = 0;
        for (let i = 0; i < 21; i++) {
            await bot['enactDecision'](planNext(snapshot(), memory), snapshot());
            now += 30_000;
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        Scheduler.active = previous;
        for (const patch of patches) patch.mockRestore();
        Supervisor.resetProgress();
    }
});

test('blocked supplies are rechecked and training starts when supplies arrive', async () => {
    const bot = new AccountLeveler();
    let now = 1000000;
    let stocked = false;
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const bank = spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    const patches = [finish, start, bank,
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockReturnValue({ x: 3092, z: 3245, level: 0 }),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'fishing' ? 1 : 70),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockImplementation(() => stocked ? [fundedBank, { id: 303, name: 'Small fishing net', count: 1, slot: 1, comId: 5382, ops: [] }] : [fundedBank]),
        spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'stock').mockImplementation(() => ({ 'small fishing net': stocked ? 1 : 0, coins: fundedBank.count })),
        spyOn(bot['supplies'], 'held').mockImplementation(item => item === 'Coins' ? 200 : 1),
        spyOn(bot['supplies'], 'equipment').mockReturnValue([]),
        spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'withdraw').mockResolvedValue(true),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Fisher', description: '', create: () => bot })
    ];
    try {
        bot['shoppingChecked'] = true;
        bot['temporarilyUnavailable'].set('small fishing net', now + 5 * 30000);
        for (let attempt = 0; attempt < 5; attempt++) {
            await bot.loop();
            expect(finish).not.toHaveBeenCalled();
            expect(start).not.toHaveBeenCalled();
            expect(bot['waitingUntil']).toBeGreaterThan(now);
            expect(bot['waitingUntil']).toBeLessThanOrEqual(now + 60000);
            const calls = bank.mock.calls.length;
            await bot.loop();
            expect(bank).toHaveBeenCalledTimes(calls);
            now = bot['waitingUntil'] + 1;
        }
        expect(bot['unavailableItems'].size).toBe(0);
        stocked = true;
        await bot.loop();
        expect(start).toHaveBeenCalledTimes(1);
        expect(bot['session'].plan?.script).toBe('Fisher');
        expect(String(bot['phase'])).toBe('train');
        expect(finish).not.toHaveBeenCalled();
        expect(bot['resetCount']).toBe(0);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('reaching every target still finishes the leveler', async () => {
    const bot = new AccountLeveler();
    bot.settings = new SettingsBag({ supplySeers: false });
    const finish = spyOn(bot, 'requestFinish').mockImplementation(() => {});
    const patches = [finish,
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Skills, 'level').mockReturnValue(70),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockReturnValue([fundedBank]),
        spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true)
    ];
    try {
        bot['shoppingChecked'] = true;
        await bot.loop();
        expect(finish).toHaveBeenCalledTimes(1);
        expect(finish).toHaveBeenCalledWith('All 19 enabled skills reached 70');
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { tile: { x: 3087, z: 3470, level: 0 }, id: 'gather-yew-logs', objective: 'firemaking', script: 'Woodcutter',
        settings: { treeName: 'Yew', location: 'Edgeville Yews', bank: true }, output: { item: 'Yew logs', count: 1000 } },
    { tile: { x: 2733, z: 3224, level: 0 }, id: 'mine-gold-north-brimhaven-mine', objective: 'crafting', script: 'Miner',
        settings: { rocks: ['Gold'], location: 'North Brimhaven Mine', bank: true }, output: { item: 'Gold ore', count: 27 } }
])('crowding interrupts gold mining but lets firemaking finish its yew batch: $id', async ({ tile, ...activity }) => {
    const bot = new AccountLeveler();
    const plan = { ...activity, label: activity.id, needs: [] };
    const item = plan.output.item.toLowerCase();
    const count = plan.output.count;
    const previous = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    const patches = [
        spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(reader, 'players').mockReturnValue(['One', 'Two'].map((name, index) => ({ name, index, tile, distance: 1, inCombat: false, combatLevel: 30, faceEntity: -1 })))
    ];
    try {
        bot['activity'].child = new class extends LoopingBot { async loop() {} }();
        bot['session'].start(plan, 1000);
        bot['phase'] = 'train';
        for (let now = 1000; now < 11000; now += 1000) bot['sampleCrowd'](now);
        expect(bot['crowdedPlan']).toBeNull();
        bot['sampleCrowd'](11000);
        expect(bot['session'].memory.cooldowns[`crowd:${tile.x},${tile.z},0`]).toBe(11000 + 30 * 60000);
        const s = { levels: { [plan.objective]: 60 }, stock: { [item]: count }, bankStock: { [item]: count - 1 },
            bankReady: true, quests: {}, target: 70, wilderness: false, now: 12000 };
        expect(bot['reached'](plan, s)).toBe(false);
        if (plan.script === 'Miner') {
            expect(bot['crowdedPlan']).toBe(plan);
            bot['snapshot'] = () => s;
            bot['pendingPlans'] = [plan];
            await bot.loop();
            expect(bot['activity'].child).toBeNull();
            expect(String(bot['phase'])).toBe('bank');
            expect(bot['pendingPlans']).toEqual([]);
            expect(bot['session'].memory.objective).toBe('crafting');
            return;
        }
        expect(bot['crowdedPlan']).toBeNull();
        s.bankStock[item] = count;
        expect(bot['reached'](plan, s)).toBe(true);
    } finally {
        ScriptRunner.ctx = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('leaves a secondary before the next pickup when one other player is present', async () => {
    const tile = { x: 2908, z: 3294, level: 0 };
    const bank = { x: 3013, z: 3355, level: 0 };
    const plan = { id: 'gather-Snape grass', label: 'Gather Snape grass', script: 'HerbloreSecondaries',
        objective: 'economy', settings: { secondary: 'Snape grass' }, needs: [], travel: bank };
    const bot = new AccountLeveler();
    const child = new HerbloreSecondaries();
    const previous = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    const pickup = spyOn(child, 'loop').mockResolvedValue(undefined);
    const walk = spyOn(child, 'walkTo').mockResolvedValue(true);
    const patches = [
        pickup, walk,
        spyOn(Date, 'now').mockReturnValue(1000),
        spyOn(Game, 'myName').mockReturnValue('Tester'),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(reader, 'selfSlot').mockReturnValue(42),
        spyOn(reader, 'players').mockReturnValue([{ name: 'Other', index: 7, tile, distance: 0, inCombat: false, combatLevel: 30, faceEntity: -1 }])
    ];
    try {
        bot['storage'] = () => null;
        bot['activity'].child = child;
        bot['session'].start(plan, 1000);
        bot['phase'] = 'train';
        bot['pendingPlans'] = [plan];
        await bot.loop();
        expect(pickup).not.toHaveBeenCalled();
        expect(walk).toHaveBeenCalledWith(bank, expect.any(String));
        expect(bot['activity'].child).toBeNull();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['pendingPlans']).toHaveLength(0);
        expect(bot['session'].memory.cooldowns).toEqual({ 'crowd:2908,3294,0': 1000 + 30 * 60000 });
    } finally {
        bot.onStop();
        ScriptRunner.ctx = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('a crowded camp is replanned and its original deadline survives restart', async () => {
    let now = 1000;
    const tile = { x: 3175, z: 3427, level: 0 };
    const plan = { id: 'varrock-west-guards', objective: 'attack', label: 'Guards', script: 'AutoFighter', needs: [], settings: {}, travel: tile };
    const storage = new Map<string, string>();
    const store = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
    const bot = new AccountLeveler();
    const previous = ScriptRunner.ctx;
    ScriptRunner.ctx = new ScriptContext();
    let frame = () => {};
    const patches = [
        spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond()),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(Game, 'myName').mockReturnValue('Tester'),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(BotHost, 'addFrameListener').mockImplementation(callback => { frame = callback; return () => {}; }),
        spyOn(reader, 'players').mockReturnValue(['One', 'Two'].map((name, index) => ({ name, index, tile, distance: 1, inCombat: false, combatLevel: 30, faceEntity: -1 })))
    ];
    try {
        bot['storage'] = () => store;
        await bot.onStart();
        bot['activity'].child = new AutoFighter();
        bot['session'].start(plan, now);
        bot['phase'] = 'train';
        bot['pendingPlans'] = [plan];
        const key = 'crowd:3175,3427,0';
        for (; now < 11000; now += 1000) frame();
        expect(bot['session'].memory.cooldowns[key]).toBeUndefined();
        frame();
        const until = now + 30 * 60000;
        expect(bot['session'].memory.cooldowns[key]).toBe(until);
        await bot.loop();
        expect(bot['activity'].child).toBeNull();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['pendingPlans']).toHaveLength(0);
        const restarted = new AccountLeveler();
        restarted['storage'] = () => store;
        restarted['load']();
        expect(restarted['session'].memory.cooldowns[key]).toBe(until);
        now = until;
        restarted['load']();
        expect(restarted['session'].memory.cooldowns[key]).toBeUndefined();
    } finally {
        bot.onStop();
        ScriptRunner.ctx = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test.each([
    { food: 6, needsBank: false, move: true },
    { food: 0, needsBank: true, move: false },
    { food: 6, needsBank: true, move: false }
])('crowded Crandor moss giants redirect only with a usable kit: %j', async ({ food, needsBank, move }) => {
    const bot = new AccountLeveler();
    const here = { x: 2831, z: 3244, level: 0 };
    const plan = { id: 'crandor-moss-giants', objective: 'attack', label: 'Crandor moss giants', script: 'AutoFighter',
        combat: true, food: 'Lobster', travel: here, needs: [{ item: 'Lobster', count: 24, carry: 12 }],
        settings: { target: 'Moss giant', combatStyle: 'melee', meleeStyle: 'attack', food: 'Lobster', foodWithdraw: 12 } };
    const held = (name: string) => name === 'Coins' ? 170 : name === 'Lobster' ? food : 0;
    const walk = spyOn(bot['supplies'], 'walk').mockResolvedValue(true);
    const bank = spyOn(bot['supplies'], 'bank').mockResolvedValue(false);
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const fighter = new AutoFighter();
    bot['activity'].child = fighter;
    const patches = [walk, bank, start, spyOn(fighter, 'needsBankBeforeTravel').mockReturnValue(needsBank), spyOn(bot['supplies'], 'held').mockImplementation(held),
        spyOn(bot['supplies'], 'worn').mockReturnValue(0),
        spyOn(Game, 'tile').mockReturnValue(here), spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'AutoFighter', description: '', create: () => new AutoFighter() })];
    bot['snapshot'] = () => ({
        levels: { attack: 65, strength: 65, defence: 65, hitpoints: 65, prayer: 50 }, stock: { coins: 100000, lobster: 100 },
        quests: { 'Dragon Slayer': true }, target: 70, wilderness: false, now: 1000, bankReady: true
    });
    try {
        bot['session'].start(plan, 1000);
        bot['phase'] = 'train';
        bot['crowdedPlan'] = plan;
        bot['session'].memory.cooldowns['crowd:2831,3244,0'] = 1900000;
        await bot.loop();
        if (move) {
            expect(walk).toHaveBeenCalledTimes(1);
            expect(start).toHaveBeenCalledTimes(1);
            expect(bot['session'].plan?.id).not.toBe(plan.id);
            expect(bot['session'].plan?.settings.target).toBe('Moss giant');
            expect(bot['session'].plan?.id).not.toBe('brimhaven-dungeon-moss-giants');
            expect(bot['phase']).toBe('train');
            expect(bank).not.toHaveBeenCalled();
        } else {
            expect(walk).not.toHaveBeenCalled();
            expect(String(bot['phase'])).toBe('bank');
        }
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('a Mime during departure for Al Kharid keeps the gold order without a bank failure', async () => {
    const bot = new AccountLeveler();
    const stock = { 'gold ore': 28, shark: 12, coins: 200 };
    const snapshot = { levels: { smithing: 40 }, stock, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1 };
    const plan = producer(snapshot, 'crafting', { item: 'Gold bar', count: 28 }, bot['session'].memory, () => 0)!;
    const runes: Record<string, number> = { 'Earth rune': 1, 'Air rune': 3, 'Law rune': 1 };
    const held: Record<string, number> = {};
    let tile = { x: 2725, z: 3491, level: 0 };
    let bankOpen = true;
    const handling = RandomEvents.handling;
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    const patches = [
        walk, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(Game, 'tile').mockImplementation(() => tile), spyOn(reader, 'worldTile').mockImplementation(() => tile),
        spyOn(reader, 'locs').mockReturnValue([]), spyOn(Skills, 'effective').mockReturnValue(40),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: plan.script, description: '', create: () => bot }),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true), spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'stock').mockReturnValue(stock), spyOn(bot['supplies'], 'equipment').mockReturnValue([]),
        spyOn(bot['supplies'], 'held').mockImplementation(name => held[name] ?? 0),
        spyOn(Bank, 'isOpen').mockImplementation(() => bankOpen),
        spyOn(Bank, 'close').mockImplementation(async () => { bankOpen = false; return true; }),
        spyOn(Bank, 'count').mockImplementation(name => runes[name] ?? 0),
        spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => { held[name] = count; return true; }),
        spyOn(Inventory, 'count').mockImplementation(name => held[name] ?? 0), spyOn(Inventory, 'free').mockReturnValue(15),
        spyOn(Navigator, 'findPath').mockImplementation(async from => from.x === 2008
            ? { ok: false, reason: 'unreachable', expanded: 1 }
            : { ok: true, cost: 10, expanded: 1, hops: [], waypoints: [{ ...tile, transport: { kind: 'teleport',
                teleportId: 'lumbridge', locName: '', locX: 0, locZ: 0, action: 'Cast', toTile: { x: 3221, z: 3218 }, toLevel: 0 } }] }),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(Game, 'teleport').mockImplementation(async () => {
            tile = { x: 2008, z: 4762, level: 0 };
            RandomEvents.handling = RandomEvents.detect()?.kind === 'mime';
            return true;
        })
    ];
    bot['selectAndStart'] = async () => bot['startPlannedActivity'](plan, snapshot);
    try {
        await bot.loop();
        expect(held).toEqual({ Shark: 12, Coins: 200, ...runes });
        expect(bot['lastFailure']).toBeFalsy();
        expect(walk).not.toHaveBeenCalled();
        expect(bot['retry']).toBe(plan);
        expect(bot['resetCount']).toBe(0);
    } finally {
        RandomEvents.handling = handling;
        bot.onStop();
        for (const patch of patches) patch.mockRestore();
    }
});

test.each(['interrupted', 'failed'] as const)('bank walk from the Mining Guild returns %s during a mine switch', async outcome => {
    const bot = new AccountLeveler();
    const tile = { x: 3027, z: 9736, level: 0 };
    const plan = { id: 'mine-coal-barbarian-village', label: 'mine coal at Barbarian Village', script: 'Miner',
        objective: 'smithing', needs: [], settings: { location: 'Barbarian Village', rocks: ['Coal'] } };
    const previous = WalkExecutor.lastOutcome;
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
        WalkExecutor.lastOutcome = outcome;
        return false;
    });
    const patches = [
        walk, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(Bank, 'isOpen').mockReturnValue(false), spyOn(Skills, 'level').mockReturnValue(60),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => to.x === 3013 && to.z === 3355
            ? { ok: true, cost: 58, waypoints: [], expanded: 1, hops: [] } : { ok: false, reason: 'unreachable', expanded: 1 }),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Miner', description: '', create: () => bot })
    ];
    bot['selectAndStart'] = async () => bot['startPlannedActivity'](plan, bot['snapshot'](), true);
    try {
        await bot.loop();
        expect(walk.mock.calls[0][0]).toMatchObject({ x: 3013, z: 3355 });
        if (outcome === 'interrupted') {
            expect(bot['lastFailure']).toBeFalsy();
            expect(bot['retry']).toBe(plan);
            expect(bot['resetCount']).toBe(0);
        } else expect(bot['lastFailure']?.reason).toBe('Could not open a loaded bank');
    } finally {
        bot.onStop();
        WalkExecutor.lastOutcome = previous;
        for (const patch of patches) patch.mockRestore();
    }
});

test('a crowded coal mine banks the haul and resumes the same smithing order at another mine', async () => {
    const bot = new AccountLeveler();
    const original = { id: 'mine-coal', label: 'mine coal at Mining Guild', objective: 'smithing', script: 'Miner',
        settings: { rocks: ['Coal'], bank: true, location: 'Mining Guild' }, needs: [], output: { item: 'Coal', count: 2500 } };
    const queued = { id: 'smelt-steel', label: 'smelt steel', objective: 'smithing', script: 'SmelterBot', settings: { bar: 'Steel' }, needs: [] };
    const stock = { 'bronze pickaxe': 1 };
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    const deposit = spyOn(bot['supplies'], 'deposit').mockResolvedValue();
    const patches = [start, deposit, spyOn(Game, 'sceneReady').mockReturnValue(true), spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(bot['supplies'], 'bank').mockResolvedValue(true), spyOn(bot['supplies'], 'equipment').mockReturnValue([]),
        spyOn(bot['supplies'], 'stock').mockReturnValue(stock), spyOn(bot['supplies'], 'held').mockReturnValue(1),
        spyOn(bot['supplies'], 'withdraw').mockResolvedValue(true), spyOn(bot['supplies'], 'walk').mockResolvedValue(true),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'Miner', description: '', create: () => bot })];
    bot['snapshot'] = () => ({ levels: { mining: 60 }, stock, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 });
    try {
        bot['session'].start(original, 1000);
        bot['session'].remainingMs = 123456;
        bot['session'].memory.cooldowns['crowd:3025,9735,0'] = 1900000;
        bot['pendingPlans'] = [queued];
        bot['crowdedPlan'] = original;
        bot['phase'] = 'train';
        await bot.loop();
        expect(deposit).toHaveBeenCalled();
        expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: 'Miner' }), expect.objectContaining({ location: 'Barbarian Village', rocks: ['Coal'] }));
        expect(bot['session'].plan).toMatchObject({ objective: 'smithing', output: original.output });
        expect(bot['session'].remainingMs).toBe(123456);
        expect(bot['pendingPlans']).toEqual([queued]);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test.each([
    { id: 2811, quest: 'Waterfall Quest', added: {}, complete: false, expected: '#2811' },
    { id: 2815, quest: 'Dragon Slayer', added: {}, complete: true, expected: '#2815' },
    { id: 2815, quest: 'Dragon Slayer', added: { '#2817': 1 }, complete: false, expected: '#2817' },
    { id: 3532, quest: 'Legends Quest', added: { 'radimus notes': 1 }, complete: false, expected: '#3532' },
    { id: 3534, quest: 'Legends Quest', added: {}, complete: true, expected: '#3534' },
    { id: 3536, quest: 'Legends Quest', added: { '#3538': 1 }, complete: false, expected: '#3538' },
    { id: 3564, quest: 'Regicide', added: {}, complete: true, expected: '#3564' }
])('rechecks access before selecting a banked clue %j', async ({ id, quest, added, complete, expected }) => {
    const bot = new AccountLeveler();
    const withdraw = spyOn(bot['supplies'], 'withdraw').mockResolvedValue(true);
    const patches = [withdraw, spyOn(Game, 'myName').mockReturnValue(null), spyOn(bot['supplies'], 'deposit').mockResolvedValue(),
        spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true), spyOn(bot['activity'], 'start').mockResolvedValue(),
        spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot }))];
    const snapshot = { levels: {}, stock: { ['#' + id]: 1, machete: 1, 'bronze axe': 1 }, bankReady: true,
        quests: { [quest]: false }, inProgressQuests: new Array<string>(), target: 70, wilderness: true, now: 1000 };
    try {
        expect(await bot['startBankClue'](snapshot)).toBe(false);
        expect(withdraw).not.toHaveBeenCalled();
        expect(bot['phase']).toBe('bank');
        Object.assign(snapshot.stock, added);
        snapshot.quests[quest] = complete;
        if (!complete) snapshot.inProgressQuests.push(quest);
        expect(await bot['startBankClue'](snapshot)).toBe(true);
        expect(withdraw).toHaveBeenCalledWith(expected, 1);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('a banked clue gets the first activity even when shopping and training are pending', async () => {
    const bot = new AccountLeveler();
    const patches = [spyOn(Game, 'myName').mockReturnValue(null), spyOn(bot['supplies'], 'bank').mockResolvedValue(true),
        spyOn(bot['supplies'], 'deposit').mockResolvedValue(), spyOn(bot['supplies'], 'withdraw').mockResolvedValue(true), spyOn(bot['supplies'], 'closeBank').mockResolvedValue(true),
        spyOn(Inventory, 'countById').mockReturnValue(0), spyOn(Inventory, 'isFull').mockReturnValue(false),
        spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot })),
        spyOn(bot['activity'], 'start').mockResolvedValue()];
    bot['snapshot'] = () => ({ levels: { attack: 70 }, stock: { '#2677': 1, coins: 500000 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 });
    const queued = { id: 'fish', label: 'Fish', objective: 'fishing', script: 'Fisher', settings: {}, needs: [] };
    bot['pendingPlans'] = [queued];
    try {
        await bot['selectAndStart']();
        expect(bot['supplies'].withdraw).toHaveBeenCalledWith('#2677', 1);
        expect(bot['activity'].start).toHaveBeenCalledWith(expect.objectContaining({ name: 'ClueSolver' }), expect.objectContaining({ allowClueWilderness: false }));
        expect(bot['pendingPlans']).toEqual([queued]);
        expect(bot['shoppingChecked']).toBe(false);
        bot['activity'].outcome = { kind: 'finished', reason: 'clue solved' };
        await bot['runBankClue']();
        expect(bot['phase']).toBe('bank');
        expect(bot['pendingPlans']).toEqual([queued]);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('a routine bank check sorts the open bank before selecting work', async () => {
    const bot = new AccountLeveler();
    bot.settings = new SettingsBag({ supplySeers: false });
    const sort = spyOn(bankSorting, 'sortBank').mockResolvedValue({ sorted: true, moves: 1, mode: 'swap', unmatched: [], reason: 'sorted' });
    const patches = [sort, spyOn(bot['supplies'], 'bank').mockResolvedValue(true), spyOn(Bank, 'close').mockResolvedValue(true),
        spyOn(Game, 'myName').mockReturnValue(null), spyOn(Bank, 'items').mockReturnValue([fundedBank]), spyOn(Skills, 'level').mockReturnValue(70),
        spyOn(Bank, 'ready').mockReturnValue(true), spyOn(bot, 'requestFinish').mockImplementation(() => {})];
    try {
        bot['shoppingChecked'] = true;
        await bot['selectAndStart']();
        expect(sort).toHaveBeenCalledTimes(1);
    } finally { bot.onStop(); for (const patch of patches) patch.mockRestore(); }
});

test('a watchdog restart captures the current camp, fighter task and carried fare before shutdown', () => {
    const bot = new AccountLeveler();
    const fighter = new AutoFighter();
    const capture = spyOn(failures, 'captureFailure').mockImplementation(() => {});
    const patches = [
        capture, spyOn(bot, 'onStart').mockResolvedValue(), spyOn(bot, 'onStop').mockImplementation(() => {}),
        spyOn(reader, 'inventory').mockReturnValue([{ ...fundedBank, count: 30 }]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(fighter, 'stallDetails').mockReturnValue('Looking for Moss giant')
    ];
    try {
        ScriptRunner.start({ name: 'AccountLeveler', description: '', create: () => bot });
        bot['session'].start({ id: 'crandor-moss-giants', label: 'Crandor moss giants', objective: 'attack', script: 'AutoFighter', settings: {}, needs: [] }, Date.now());
        bot['phase'] = 'train';
        bot['activity'].child = fighter;
        fighter.activeTaskName = 'Find target';
        bot['actions'].note('old activity', Date.now() - 61000);
        bot['setDetail']('Attack was rejected');
        ScriptRunner.fail('watchdog: no progress for 10min');
        expect(capture).toHaveBeenCalledTimes(1);
        expect(capture.mock.calls[0][0]).toMatchObject({
            script: 'AccountLeveler', kind: 'script', step: 'Find target', evidence: {
                phase: 'train', planId: 'crandor-moss-giants', objective: 'attack',
                recentActions: [{ at: expect.any(Number), message: 'Attack was rejected' }],
                childDetail: 'Looking for Moss giant', inventory: [[995, 30]], equipment: []
            }
        });
    } finally {
        ScriptRunner.stop('test cleanup');
        for (const patch of patches) patch.mockRestore();
    }
});

test.each([true, false])('the watchdog counts a return to Rimmington only after movement (moved=%p)', async moved => {
    const bot = new AccountLeveler();
    const camp = { x: 2956, z: 3205, level: 0 };
    const plan = {
        id: 'rimmington-rats', label: 'Rat at rimmington rats', objective: 'magic', script: 'AutoFighter', combat: true,
        travel: { x: 2957, z: 3204, level: 0 }, prerequisiteLevels: { magic: 5 }, needs: [],
        settings: { target: 'Rat', combatStyle: 'mage', spell: 'Wind Strike' }
    };
    let here = camp;
    let now = 1_000_000;
    const previous = Scheduler.active;
    const patches = [
        spyOn(performance, 'now').mockImplementation(() => now),
        spyOn(Date, 'now').mockImplementation(() => now),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Game, 'myName').mockReturnValue(null),
        spyOn(bot['supplies'], 'walk').mockImplementation(async () => {
            now += 60_000;
            here = camp;
            return true;
        }),
        spyOn(bot['activity'], 'start').mockResolvedValue()
    ];
    try {
        const ctx = new ScriptContext();
        Scheduler.active = ctx;
        Supervisor.resetProgress();
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        now += 10 * 60_000;
        if (moved) here = { x: 3012, z: 3355, level: 0 };
        bot['session'].start(plan, now);
        await bot['travelAndTrain'](plan, { name: plan.script, description: '', create: () => new AutoFighter() });
        expect(bot['phase']).toBe('train');
        now += 143;
        if (moved) {
            expect(Supervisor.intercept(ctx, bot)).toBeNull();
            now += 10 * 60_000;
        }
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        bot.onStop();
        Scheduler.active = previous;
        for (const patch of patches) patch.mockRestore();
        Supervisor.resetProgress();
    }
});

test('inventory changes at a stationary camp count as watchdog progress once', () => {
    const bot = new AccountLeveler();
    const progress = spyOn(Execution, 'noteProgress').mockImplementation(() => {});
    const coins = { ...fundedBank, count: 30 };
    const patches = [
        progress, spyOn(reader, 'inventory').mockImplementation(() => [coins]),
        spyOn(Game, 'tile').mockReturnValue({ x: 2832, z: 3243, level: 0 }), spyOn(Skills, 'xp').mockReturnValue(0)
    ];
    try {
        bot['observe']();
        bot['observe']();
        expect(progress).not.toHaveBeenCalled();
        coins.count++;
        bot['observe']();
        bot['observe']();
        expect(progress).toHaveBeenCalledTimes(1);
    } finally { for (const patch of patches) patch.mockRestore(); }
});
