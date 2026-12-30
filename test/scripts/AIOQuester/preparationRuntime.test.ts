import { afterEach, expect, spyOn, test } from 'bun:test';
import { decantPrayerActivity } from '#/bot/scripts/AIOQuester/decantPrayerActivity.js';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { familycrest } from '#/bot/api/ai/quests/defs/familycrest/index.js';
import { ikov } from '#/bot/api/ai/quests/defs/ikov/index.js';
import { tbwt } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Input } from '#/bot/input/Input.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { AgilityCourseBot } from '#/bot/api/bot/AgilityCourseBot.js';
import { LoopingBot } from '#/bot/api/bot/Bot.js';
import { COMBAT_CAMPS } from '#/bot/scripts/AccountLeveler/combat.js';
import { enabledSkills, emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import type { ActivityPlan, LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { QuestPreparation, PreparationError, type PreparationEnvironment } from '#/bot/scripts/AIOQuester/preparationRuntime.js';
import { gameSupplyPort, provision, SupplyStockError } from '#/bot/scripts/AccountLeveler/supplies.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptAborted, ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Execution } from '#/bot/api/execution/Execution.js';

const active: QuestPreparation[] = [];
afterEach(() => { active.forEach(runtime => runtime.stop()); active.length = 0; Scheduler.active = null; Sustain.set(null); });
function fixture(loop: (plan: ActivityPlan, s: LevelerSnapshot) => void | Promise<void> = () => {}) {
    const s: LevelerSnapshot = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 40])), stock: { coins: 100000, lobster: 50 }, bankReady: false, quests: {}, target: 60, wilderness: false, now: 0 };
    let current: ActivityPlan;
    let stops = 0;
    let banks = 0;
    let hooks = 0;
    const parentHook = async () => {};
    let now = 0;
    const environment: PreparationEnvironment = {
        snapshot: () => s,
        bank: async () => { banks++; s.bankReady = true; },
        prepare: async plan => { current = plan; },
        invalidate: () => { s.bankReady = false; },
        progress: plan => JSON.stringify([s.levels[plan.objective], plan.output ? s.stock[plan.output.item.toLowerCase()] ?? 0 : 0]),
        canStop: () => true,
        eat: async () => {},
        now: () => now,
        dispose: () => {},
        meta: name => ({ name, description: '', create: () => new class extends LoopingBot {
            override loopDelay = 0;
            async loop() { await loop(current, s); }
            override onStop() { stops++; }
        }() })
    };
    const runtime = new QuestPreparation(() => {}, { environment, restoreHooks: () => { hooks++; Sustain.set(parentHook); } });
    active.push(runtime);
    return { runtime, s, environment, parentHook, stops: () => stops, banks: () => banks, hooks: () => hooks, advance: (ms: number) => { now += ms; } };
}

test('preparation banks, trains a real child to the requested target, then stops it and restores hooks', async () => {
    const f = fixture((_, s) => { s.levels.prayer++; });
    const request = { skills: [{ skill: 'prayer', level: 43 }] };
    let result = await f.runtime.tick(request);
    for (let ticks = 0; ticks < 15 && result !== 'ready'; ticks++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(f.s.levels.prayer).toBe(43);
    expect(f.runtime.child).toBeNull();
    expect(f.stops()).toBe(1);
    expect(f.banks()).toBeGreaterThanOrEqual(2);
    expect(f.hooks()).toBeGreaterThan(0);
});

test('combat 42 ends the current melee milestone but still honors explicit skill requirements', async () => {
    const f = fixture((plan, s) => {
        s.levels[plan.objective]++;
        s.combatLevel = 42;
    });
    Object.assign(f.s.levels, { attack: 35, strength: 36, defence: 30, hitpoints: 38, prayer: 4, ranged: 10, magic: 10 });
    f.s.combatLevel = 41;
    const request = { minCombat: 42 };
    let result = await f.runtime.tick(request);
    for (let tick = 0; tick < 8 && result !== 'ready'; tick++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(f.s.levels.strength).toBe(37);
    const skills = { minCombat: 42, skills: [{ skill: 'attack', level: 36 }] };
    result = await f.runtime.tick(skills);
    for (let tick = 0; tick < 8 && result !== 'ready'; tick++) result = await f.runtime.tick(skills);
    expect(result).toBe('ready');
    expect(f.s.levels.attack).toBe(36);
});

test('Yanille prayer preparation uses the banked med helm after Peksa sells out of full helms', async () => {
    const f = fixture((_, s) => { s.levels.prayer = 43; });
    f.s.stock = { coins: 1624769, trout: 311, 'mithril scimitar': 1, 'mithril platebody': 1, 'adamant platelegs': 1, 'adamant med helm': 1 };
    for (const camp of COMBAT_CAMPS) {
        if (camp.id !== 'yanille-giants') f.runtime['memory'].cooldowns[camp.id] = 1000;
    }
    const helmets: string[] = [];
    const prepare = f.environment.prepare;
    f.environment.prepare = async plan => {
        const helm = plan.needs.find(need => need.equip && need.item.endsWith(' helm'))!;
        helmets.push(helm.item);
        if (helm.item === 'Adamant full helm') throw new SupplyStockError('Insufficient shop stock: Adamant full helm', [helm.item]);
        await prepare(plan);
    };
    const request = { skills: [{ skill: 'prayer', level: 43 }] };
    let result = await f.runtime.tick(request);
    expect(f.runtime.queue[0]).toBe('Giant at yanille giants: prayer 43');
    for (let tick = 0; tick < 8 && result !== 'ready'; tick++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(helmets).toEqual(['Adamant full helm', 'Adamant med helm']);
});

test('Falador guard prayer preparation falls back to banked gear when armour upgrades sell out', async () => {
    const f = fixture((_, s) => { s.levels.prayer = 43; });
    f.s.stock = { coins: 2111452, trout: 972, lobster: 13, 'mithril scimitar': 1, 'adamant platebody': 1, 'black platelegs': 1, 'steel full helm': 1 };
    for (const camp of COMBAT_CAMPS) {
        if (camp.id !== 'falador-west-guards') f.runtime['memory'].cooldowns[camp.id] = 1000;
    }
    const kits: string[][] = [];
    const prepare = f.environment.prepare;
    f.environment.prepare = async plan => {
        const kit = plan.needs.filter(need => need.equip).map(need => need.item);
        kits.push(kit);
        const missing = kit.filter(item => !f.s.stock[item.toLowerCase()]);
        if (missing.length) throw new SupplyStockError(`Insufficient shop stock: ${missing.join(', ')}`, missing);
        await prepare(plan);
    };
    const request = { skills: [{ skill: 'prayer', level: 43 }], food: { item: 'Lobster', count: 12 } };
    let result = await f.runtime.tick(request);
    expect(f.runtime.queue[0]).toBe('Guard at falador west guards: prayer 43');
    for (let tick = 0; tick < 8 && result !== 'ready'; tick++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(kits).toEqual([
        ['Mithril scimitar', 'Adamant platebody', 'Adamant platelegs', 'Adamant full helm'],
        ['Mithril scimitar', 'Adamant platebody', 'Black platelegs', 'Steel full helm']
    ]);
    await f.runtime.tick({ skills: [{ skill: 'prayer', level: 44 }] });
    expect(kits[2]).toEqual(kits[0]);
});

test('empty raw stock runs Fisher then CookBot and completes only at the requested food count', async () => {
    const scripts: string[] = [];
    const f = fixture((plan, s) => {
        scripts.push(plan.script);
        if (plan.output) s.stock[plan.output.item.toLowerCase()] = plan.output.count;
    });
    delete f.s.stock.lobster; f.s.stock.shrimps = 30;
    const request = { food: { item: 'Lobster', count: 35 } };
    let result = await f.runtime.tick(request);
    for (let ticks = 0; ticks < 15 && result !== 'ready'; ticks++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(scripts).toEqual(['Fisher', 'CookBot']);
    expect(f.s.stock.lobster).toBe(35);
});

test.each([
    { outcome: 'mines after a long trip', arrived: true, stalled: false },
    { outcome: 'times out at the rocks', arrived: true, stalled: true },
    { outcome: 'times out en route', arrived: false, stalled: true }
])('Family Crest at North Brimhaven $outcome', async ({ arrived, stalled }) => {
    const bank = { x: 3269, z: 3167, level: 0 };
    const mine = { x: 2732, z: 3226, level: 0 };
    let here = bank;
    let attempts = 0;
    const f = fixture((_, s) => {
        if (here === bank) {
            f.advance(181_000);
            if (arrived) here = mine;
            return;
        }
        attempts++;
        if (stalled) f.advance(181_000);
        else s.stock['gold ore'] = 13;
    });
    Object.assign(f.s.levels, { crafting: 35, mining: 55, attack: 65, strength: 65, defence: 65 });
    Object.assign(f.s.stock, { 'rune pickaxe': 1, ruby: 6, emerald: 13, sapphire: 40 });
    const request = questPreparationRequest(familycrest, null, 'notStarted', new Map(Object.entries(f.s.stock)))!;
    const openBank = f.environment.bank;
    f.environment.bank = async () => { here = bank; await openBank(); };
    const tile = spyOn(reader, 'worldTile').mockImplementation(() => here);
    try {
        await f.runtime.tick(request);
        expect(f.runtime.queue[0]).toBe('Mine quest gold at North Brimhaven: 13 Gold ore');
        const run = async () => {
            for (let tick = 0; tick < 15 && !f.runtime.status.startsWith('Completed'); tick++) await f.runtime.tick(request);
        };
        if (stalled) await expect(run()).rejects.toThrow('attempt 3/3: No progress for three minutes: Mine quest gold');
        else {
            await run();
            expect(f.runtime.status).toContain('Completed Mine quest gold');
        }
        expect(f.banks()).toBe(stalled ? 3 : 1);
        expect(attempts).toBe(arrived ? f.banks() : 0);
    } finally {
        tile.mockRestore();
    }
});

async function purseTrip(stalled: boolean) {
    const bank = { x: 3093, z: 3243, level: 0 };
    const wall = { x: 2850, z: 9477, level: 0 };
    let here = bank;
    let searches = 0;
    const f = fixture((plan, s) => {
        if (plan.script !== 'RoguesPurse') return;
        if (here === wall) {
            searches++;
            if (stalled) f.advance(181_000);
            else s.levels.herblore = 34;
        } else {
            f.advance(181_000);
            here = wall;
        }
    });
    f.s.levels.herblore = 10;
    f.s.quests = { 'Druidic Ritual': true, 'Jungle Potion': true };
    f.s.stock = { coins: 1620909, trout: 55, '#203': 4, 'vial of water': 27, 'small fishing net': 1, seaweed: 277 };
    const openBank = f.environment.bank;
    f.environment.bank = async () => { here = bank; await openBank(); };
    const request = questPreparationRequest(tbwt, 'Trout', 'notStarted', new Map(Object.entries(f.s.stock)))!;
    const tile = spyOn(reader, 'worldTile').mockImplementation(() => here);
    let failure: unknown;
    try {
        for (let tick = 0; tick < 20 && f.s.levels.herblore < 34; tick++) await f.runtime.tick(request);
        await f.runtime.tick(request);
    } catch (error) {
        failure = error;
    } finally {
        tile.mockRestore();
    }
    return { ...f, searches, failure };
}

test('TBWT can train Herblore after a three-minute trip to the Rogues purse wall', async () => {
    const f = await purseTrip(false);
    expect(f.failure).toBeUndefined();
    expect(f.s.levels.herblore).toBe(34);
    expect(f.banks()).toBe(1);
    expect(f.runtime.child).toBeNull();
});

test('reaching the Rogues purse wall without gaining XP still exhausts three attempts', async () => {
    const f = await purseTrip(true);
    expect(f.failure).toBeInstanceOf(PreparationError);
    expect(String(f.failure)).toContain('No progress for three minutes: rogues purse');
    expect(f.searches).toBe(3);
    expect(f.stops()).toBe(3);
});

test('stalled children terminate with a bounded failure across restarts', async () => {
    const f = fixture();
    const request = { skills: [{ skill: 'prayer', level: 43 }] };
    let failure: unknown;
    for (let ticks = 0; ticks < 20; ticks++) {
        try { await f.runtime.tick(request); } catch (error) { failure = error; break; }
        f.advance(181000);
    }
    expect(failure).toBeInstanceOf(PreparationError);
    expect(String(failure)).toContain('progress');
    expect(f.stops()).toBe(3);
    expect(f.runtime.child).toBeNull();
});

const AGILITY = { skills: [{ skill: 'agility', level: 56 }] };

test('a course that fails three times is left for the next one, and the last one ends the preparation', async () => {
    const f = fixture();
    const started: string[] = [];
    const prepare = f.environment.prepare;
    f.environment.prepare = async plan => { started.push(plan.script); await prepare(plan); };
    let failure: unknown;
    for (let ticks = 0; ticks < 30 && !failure; ticks++) {
        try { await f.runtime.tick(AGILITY); } catch (error) { failure = error; }
        f.advance(181000);
    }
    expect(started).toEqual([...Array(3).fill('BarbarianAgility'), ...Array(3).fill('BrimhavenAgility')]);
    expect(failure).toBeInstanceOf(PreparationError);
});

test('a course that killed the character is not run again by the next preparation', async () => {
    const f = fixture();
    const memory = emptyMemory();
    const started: string[] = [];
    f.environment.prepare = async plan => { started.push(plan.script); };
    for (let run = 0; run < 2; run++) {
        const runtime = new QuestPreparation(() => {}, { environment: f.environment, memory });
        active.push(runtime);
        await runtime.tick(AGILITY);
        runtime.died();
        runtime.stop();
    }
    expect(started).toEqual(['BarbarianAgility', 'BrimhavenAgility']);
});

test('a reached level stops a course when its lap is over', async () => {
    const f = fixture();
    const child = new class extends AgilityCourseBot {
        override course = ['rope', 'wall'];
        protected override logResync() {}
    }();
    f.environment.meta = name => ({ name, description: '', create: () => child });
    await f.runtime.tick(AGILITY);
    child.advance();
    f.s.levels.agility = 56;
    await f.runtime.tick(AGILITY);
    expect(f.runtime.child).toBe(child);
    child.advance();
    await f.runtime.tick(AGILITY);
    expect(f.runtime.child).toBeNull();
    expect(await f.runtime.tick(AGILITY)).toBe('ready');
});

test('the barcrawl a course starts with does not count as three minutes without progress', async () => {
    const f = fixture();
    f.environment.meta = name => ({ name, description: '', create: () => new class extends LoopingBot {
        override async onStart() { f.advance(17 * 60_000); }
        loop() {}
    }() });
    await f.runtime.tick(AGILITY);
    await f.runtime.tick(AGILITY);
    expect(f.runtime.child).not.toBeNull();
});

test.each(['late', 'missing'])('Ikov waits for a stalled knife deposit to close at Draynor (%s acknowledgement)', async outcome => {
    const f = fixture();
    Object.assign(f.s.levels, { thieving: 94, ranged: 40, fletching: 55, woodcutting: 60 });
    Object.assign(f.s.stock, { knife: 2, 'maple logs': 910 });
    const request = questPreparationRequest(ikov, null, 'notStarted', new Map(Object.entries(f.s.stock)))!;
    const port = gameSupplyPort(() => {});
    const session = Symbol();
    const knife = { id: 946, name: 'Knife', slot: 0, count: 1, comId: 5064, ops: ['Deposit-All'] };
    const pack = [knife];
    let open = true;
    let closedAt = Infinity;
    let generation = 1;
    const acknowledged = () => outcome === 'late' && f.environment.now() - closedAt >= 21000;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue({ x: 3092, z: 3243, level: 0 }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 })),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSnapshotGeneration').mockImplementation(() => generation),
        spyOn(reader, 'bankItems').mockImplementation(() => [{ ...knife, count: 2 - pack.length, comId: 5382 },
            { id: 1517, name: 'Maple logs', slot: 1, count: 910, comId: 5382, ops: [] }]),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open),
        spyOn(reader, 'bankSideItems').mockImplementation(() => open ? pack.slice() : []),
        spyOn(reader, 'inventory').mockImplementation(() => pack.slice()),
        spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged()) })),
        spyOn(actions, 'closeModal').mockImplementation(() => { open = false; closedAt = f.environment.now(); return true; }),
        spyOn(Banking, 'open').mockImplementation(async () => {
            if (!open) expect(acknowledged()).toBe(true);
            open = true;
            return true;
        }),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
            if (!check()) f.advance(ms);
            return check();
        }),
        spyOn(Input, 'invButton').mockImplementation(() => {
            if (acknowledged()) { pack.pop(); generation++; }
            return true;
        })
    ];
    const prepare = f.environment.prepare;
    f.environment.bank = async () => { f.s.bankReady = await port.bank(); };
    f.environment.prepare = async plan => { await provision(plan, port); await prepare(plan); };
    port.withdraw = async name => {
        if (name !== 'Knife' || pack.length) return false;
        pack.push(knife);
        return true;
    };
    port.closeBank = async () => { open = false; return true; };
    try {
        const run = async () => {
            for (let tick = 0; tick < 30 && !f.runtime.child; tick++) {
                await f.runtime.tick(request);
                f.advance(600);
            }
        };
        if (outcome === 'late') {
            await run();
            expect(f.runtime.child).not.toBeNull();
            expect(generation).toBe(2);
        } else {
            await expect(run()).rejects.toThrow('attempt 3/3: Inventory did not empty at the bank. Waiting for bank close acknowledgement');
            expect(generation).toBe(1);
        }
        expect(actions.closeModal).toHaveBeenCalledTimes(1);
        expect(pack).toEqual([knife]);
    } finally {
        patches.forEach(patch => patch.mockRestore());
        await Bank.close();
    }
});

test('unsupported supplies do not launch children or retry indefinitely', async () => {
    const f = fixture();
    await expect(f.runtime.tick({ items: [{ item: 'Mystery token', count: 1 }] })).rejects.toBeInstanceOf(PreparationError);
    expect(f.runtime.child).toBeNull();
});

test('root cancellation propagates and cleans up the active child', async () => {
    const ctx = new ScriptContext(); Scheduler.active = ctx;
    const f = fixture(async () => { await Execution.delayTicks(100); });
    const request = { skills: [{ skill: 'prayer', level: 43 }] };
    await f.runtime.tick(request);
    const pending = f.runtime.tick(request);
    ctx.state = 'stopping'; ctx.abortWaiters();
    await expect(pending).rejects.toBeInstanceOf(ScriptAborted);
    expect(f.runtime.child).toBeNull();
    expect(f.stops()).toBe(1);
});

test('death interrupts in-flight child work and returns to a fresh bank check', async () => {
    Scheduler.active = new ScriptContext();
    const f = fixture(async () => { await Execution.delayTicks(100); });
    const request = { skills: [{ skill: 'prayer', level: 43 }] };
    await f.runtime.tick(request);
    const pending = f.runtime.tick(request);
    f.runtime.interrupt('Player died');
    await pending;
    expect(f.stops()).toBe(1);
    expect(f.runtime.child).toBeNull();
    expect(f.s.bankReady).toBe(false);
    await f.runtime.tick(request);
    expect(f.banks()).toBe(2);
});

test('shop preparation that returns without stocking the requested item fails after three attempts', async () => {
    const f = fixture();
    const request = { items: [{ item: 'Small fishing net', count: 1 }] };
    let failure: unknown;
    for (let tick = 0; tick < 10; tick++) {
        try { await f.runtime.tick(request); } catch (error) { failure = error; break; }
    }
    expect(failure).toBeInstanceOf(PreparationError);
    expect(String(failure)).toContain('Small fishing net');
    expect(f.runtime.child).toBeNull();
});

test('stopping during bank preparation prevents a late child launch', async () => {
    const f = fixture();
    let release: (() => void) | undefined;
    f.environment.bank = () => new Promise<void>(resolve => { release = resolve; });
    const pending = f.runtime.tick({ skills: [{ skill: 'prayer', level: 43 }] });
    f.runtime.stop();
    release?.();
    await pending;
    expect(f.runtime.child).toBeNull();
    await expect(f.runtime.tick({})).rejects.toBeInstanceOf(PreparationError);
});

test('stopping in-flight child startup restores parent hooks after the child actually stops', async () => {
    Scheduler.active = new ScriptContext();
    const f = fixture();
    let started: (() => void) | undefined;
    const starting = new Promise<void>(resolve => { started = resolve; });
    f.environment.meta = name => ({ name, description: '', create: () => new class extends LoopingBot {
        override async onStart() { started?.(); await Execution.delayTicks(100); }
        loop() {}
    }() });
    const pending = f.runtime.tick({ skills: [{ skill: 'prayer', level: 43 }] });
    await starting;
    f.runtime.stop();
    await pending;
    expect(f.runtime.child).toBeNull();
    expect(Sustain.hook).toBe(f.parentHook);
});

test('quest potion preparation leaves the arena before banking and consumes the gathered ingredients', async () => {
    let inside = false;
    const scripts: string[] = [];
    const f = fixture((plan, s) => {
        if (scripts.at(-1) !== plan.script) scripts.push(plan.script);
        switch (plan.script) {
            case 'QuestArenaTickets':
                if ((s.stock['agility arena ticket'] ?? 0) >= 6) inside = false;
                else { inside = true; s.stock['agility arena ticket'] = (s.stock['agility arena ticket'] ?? 0) + 1; }
                break;
            case 'QuestToadflax':
                s.stock['agility arena ticket'] -= 3;
                s.stock.toadflax = (s.stock.toadflax ?? 0) + 1;
                break;
            case 'HerbloreSecondaries': s.stock["toad's legs"] = 2; break;
            case 'PotionMaker':
                s.stock.toadflax--;
                s.stock["toad's legs"]--;
                s.stock['vial of water']--;
                s.stock['agility potion(3)'] = (s.stock['agility potion(3)'] ?? 0) + 1;
                break;
        }
    });
    f.s.stock['vial of water'] = 2;
    f.environment.canStop = () => !inside;
    const bank = f.environment.bank;
    f.environment.bank = async () => { expect(inside).toBe(false); await bank(); };
    const request = { items: [{ item: 'Agility potion(3)', count: 2 }] };
    let result = await f.runtime.tick(request);
    for (let tick = 0; tick < 40 && result !== 'ready'; tick++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(scripts).toEqual(['QuestArenaTickets', 'QuestToadflax', 'HerbloreSecondaries', 'PotionMaker']);
    expect(f.s.stock['agility potion(3)']).toBe(2);
    expect(f.s.stock['agility arena ticket']).toBe(0);
    expect(f.s.stock.toadflax).toBe(0);
    expect(f.s.stock["toad's legs"]).toBe(0);
});

test('empty vial shops trigger a gathering trip and the prayer brew resumes', async () => {
    const f = fixture((plan, s) => {
        if (plan.output) s.stock[plan.output.item.toLowerCase()] = plan.output.count;
    });
    Object.assign(f.s.stock, { 'ranarr weed': 1, 'snape grass': 1 });
    const request = { items: [{ item: 'Prayer potion(3)', count: 1 }] };
    const scripts: string[] = [];
    const prepare = f.environment.prepare;
    f.environment.prepare = async plan => {
        scripts.push(plan.script);
        if (plan.script === 'PotionMaker' && !f.s.stock.vial) throw new SupplyStockError('Sold out', ['Vial of water']);
        await prepare(plan);
    };
    let result = await f.runtime.tick(request);
    for (let i = 0; i < 12 && result !== 'ready'; i++) result = await f.runtime.tick(request);
    expect(result).toBe('ready');
    expect(scripts).toEqual(['PotionMaker', 'QuestGroundSupply', 'PotionMaker']);
});

test('decanting uses separate partial slots and preserves surplus doses', async () => {
    const slots = [2434, 139, 139];
    const inventory = spyOn(reader, 'inventory').mockImplementation(() => slots.map((id, slot) => ({ id, slot, count: 1, name: 'Prayer potion', comId: 3214, ops: [] })));
    const use = spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, other) {
        expect(this.slot).toBe(1);
        expect(other).toBeInstanceOf(InvItem);
        if (!(other instanceof InvItem)) return false;
        expect(other.slot).toBe(2);
        slots[this.slot] = 2434;
        slots[other.slot] = 141;
        return true;
    });
    const wait = spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    try {
        const child = decantPrayerActivity.create();
        if (!(child instanceof LoopingBot)) throw new Error('Expected a looping activity');
        await child.loop();
        expect(use).toHaveBeenCalledTimes(1);
        expect(wait).toHaveBeenCalledTimes(1);
        expect(slots).toEqual([2434, 2434, 141]);
    } finally {
        wait.mockRestore();
        use.mockRestore();
        inventory.mockRestore();
    }
});
