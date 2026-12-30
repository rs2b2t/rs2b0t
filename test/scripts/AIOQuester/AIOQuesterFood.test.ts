import { Game } from '#/bot/api/game/Game.js';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { Input } from '#/bot/input/Input.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { decide, TROLL_STAGE } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import { foeByNpc, foeMaxHit } from '#/bot/api/ai/quests/fight/melee.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { stubProps } from '../../lib/stubSingletons.js';
import { expect, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { shilo } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { waterfall } from '#/bot/api/ai/quests/defs/waterfall.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';

test('Waterfall draws stocked food after the coin withdrawal instead of training for the fallback', () => {
    const original = QuestFood.name;
    try {
        const bot = new AIOQuester();
        const engine = new QuestEngine(bot);
        bot['engine'] = engine;
        engine['lastBankCounts'] = new Map([['trout', 1]]);
        bot.noteState([], 'waterfall', 'checking quest requirements', 0, 0);
        expect(QuestFood.name).toBe('Lobster');
        const bank = new Map<string, number>([['cake', 675], ['chocolate slice', 118], ['shrimps', 24], ['coins', 2245538],
            ['rope', 1], ['air rune', 16549], ['earth rune', 1077], ['water rune', 1000]]);
        engine['lastBankCounts'] = bank;
        bot.noteState([], 'waterfall', 'withdraw Coins', 0, 0);
        expect(questPreparationRequest(waterfall, bot.foodItem(), 'notStarted', bank)?.food).toBeUndefined();
        const step = waterfall.decide({
            journal: 'notStarted', stage: 0, tile: { x: 3092, z: 3244, level: 0 }, noProgress: 0,
            inv: new Map([['coins', 500]]), invIds: new Map([[995, 500]]), worn: new Set(), freeSlots: 27,
            bankKnown: true, bankCoins: 2245538, bank,
            bankIds: new Map([[1891, 675], [1901, 118], [315, 24], [995, 2245538], [954, 1], [556, 16549], [557, 1077], [555, 1000]])
        });
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1901, name: 'Chocolate slice', qty: 8 }] });
    } finally {
        QuestFood.name = original;
    }
});

test('quest food overrides reach the module and the sustain policy together', () => {
    const original = QuestFood.name;
    try {
        const bot = new AIOQuester();
        bot.noteState([], 'regicide', 'preparing', 0, 0);
        expect(bot.foodItem()).toBe('Shark');
        expect(QuestFood.name).toBe('Shark');
        expect(bot.sustainPolicy().foods).toContain('shark');
        bot.noteState([], 'upass', 'preparing', 0, 0);
        expect(bot.foodItem()).toBe('Lobster');
        expect(QuestFood.name).toBe('Lobster');
    } finally {
        QuestFood.name = original;
    }
});

test('Shilo restocks seven Shrimps after running out of Swordfish during the first guardian fight', () => {
    const original = QuestFood.name;
    const pack = [new InvItem({ id: 373, name: 'Swordfish', slot: 0, count: 1, comId: 3214, ops: ['Eat'] })];
    const restore = stubProps(Inventory, { items: () => pack });
    try {
        const bot = new AIOQuester();
        const engine = new QuestEngine(bot);
        bot['engine'] = engine;
        const bank = new Map([['shrimps', 7], ['raw trout', 323], ['burnt lobster', 203]]);
        engine['lastBankCounts'] = bank;
        bot.noteState([], 'zombiequeen', 'search the tomb dolmen', 0, 0);
        expect(QuestFood.name).toBe('Swordfish');
        pack.pop();
        bot.noteState([], 'zombiequeen', 'leave the tomb chamber', 0, 0);
        const next = (shrimps: number) => shilo.decide({
            journal: 'inProgress', stage: 12, progress: { stage: 12, flags: new Set(['found-door', 'bones-placed:3', 'naza:1']) },
            tile: shrimps ? { x: 2615, z: 3332, level: 0 } : { x: 2916, z: 3093, level: 0 },
            inv: new Map([['coins', 3802], ['shrimps', shrimps]]), invIds: new Map([[995, 3802], [315, shrimps]]),
            worn: new Set(['beads of the dead']), wornIds: new Set([616]),
            freeSlots: 16 - shrimps, noProgress: 0, bankKnown: true, bankCoins: 2160945,
            bank: new Map(bank).set('shrimps', 7 - shrimps), bankIds: new Map([[315, 7 - shrimps], [335, 323], [381, 203]])
        });
        expect(next(0)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 7 }] });
        expect(bot.sustainPolicy().foods).toContain('shrimps');
        expect(next(7)).toMatchObject({ kind: 'custom', name: "enter Rashiliyia's tomb" });
    } finally {
        restore();
        QuestFood.name = original;
    }
});

test('Heroes Quest uses the stocked sharks throughout the trip', () => {
    const original = QuestFood.name;
    const items = Inventory.items;
    const fish = (id: number, name: string, slot: number) => new InvItem({ id, slot, name, count: 1, comId: 3214, ops: ['Eat'] });
    try {
        const pack = Array.from({ length: 8 }, (_, slot) => fish(385, 'Shark', slot));
        Inventory.items = () => pack;
        const bot = new AIOQuester();
        bot.noteState([], 'hero', 'resuming', 0, 0);
        expect(QuestFood.name).toBe('Shark');
        pack.splice(1);
        expect(bot.foodItem()).toBe('Shark');
        expect(bot.sustainPolicy().foods).toContain('shark');
    } finally {
        QuestFood.name = original;
        Inventory.items = items;
    }
});

test('Death Plateau reserves ten of the configured delivery food for Tenzing', () => {
    const originalFood = QuestFood.name;
    const countById = Inventory.countById;
    try {
        const bot = new AIOQuester();
        bot.noteState([], 'death', 'collecting supplies', 0, 0);
        for (const [name, id] of [['Trout', 333], ['Bread', 2309]] as const) {
            bot.foodItem = () => name;
            Inventory.countById = item => item === id ? 10 : 0;
            expect(bot.sustainPolicy().foods).not.toContain(name.toLowerCase());
            Inventory.countById = item => item === id ? 11 : 0;
            expect(bot.sustainPolicy().foods).toContain(name.toLowerCase());
        }
    } finally {
        Inventory.countById = countById;
        QuestFood.name = originalFood;
    }
});

function food(
    name: string,
    onInteract: (action: string) => void
): InvItem {
    return {
        name,
        actions: () => ['Eat'],
        interact: async (action: string) => {
            onInteract(action);
            return true;
        }
    } as unknown as InvItem;
}

test('AIOQuester reselects the fitting mixed-pack food at execution time', async () => {
    const original = {
        items: Inventory.items,
        effective: Skills.effective,
        level: Skills.level,
        delayUntil: Execution.delayUntil
    };
    let hp = 6;
    let inventory: InvItem[] = [];
    const interactions: string[] = [];
    const lobster = food('Lobster', action => interactions.push(`Lobster:${action}`));
    const cake = food('Cake', action => {
        interactions.push(`Cake:${action}`);
        hp = 10;
    });

    try {
        Inventory.items = () => inventory;
        Skills.effective = name => name === 'hitpoints' ? hp : 0;
        Skills.level = name => name === 'hitpoints' ? 10 : 0;
        Execution.delayUntil = async cond => cond();

        const bot = new AIOQuester();
        bot.sustainPolicy = () => ({ foods: ['lobster'] });
        inventory = [lobster, cake];

        expect(bot.shouldEat()).toBe(true);
        await bot.eatOnce();

        expect(interactions).toEqual(['Cake:Eat']);
    } finally {
        Inventory.items = original.items;
        Skills.effective = original.effective;
        Skills.level = original.level;
        Execution.delayUntil = original.delayUntil;
    }
});

test('AIOQuester does not consume a stale selection after inventory changes', async () => {
    const original = {
        items: Inventory.items,
        effective: Skills.effective,
        level: Skills.level,
        delayUntil: Execution.delayUntil
    };
    let inventory: InvItem[] = [];
    const interactions: string[] = [];
    const lobster = food('Lobster', action => interactions.push(`Lobster:${action}`));
    const cake = food('Cake', action => interactions.push(`Cake:${action}`));

    try {
        Inventory.items = () => inventory;
        Skills.effective = name => name === 'hitpoints' ? 6 : 0;
        Skills.level = name => name === 'hitpoints' ? 10 : 0;
        Execution.delayUntil = async cond => cond();

        const bot = new AIOQuester();
        bot.sustainPolicy = () => ({ foods: ['lobster'] });
        inventory = [lobster, cake];

        expect(bot.shouldEat()).toBe(true);
        inventory = [lobster];
        await bot.eatOnce();

        expect(interactions).toEqual([]);
    } finally {
        Inventory.items = original.items;
        Skills.effective = original.effective;
        Skills.level = original.level;
        Execution.delayUntil = original.delayUntil;
    }
});

test.each([
    { x: 2862, z: 3663 },
    { x: 2840, z: 3690 }
])('keeps the last Shrimps at ($x, $z) between the General step and the 55 damage return', async ({ x, z }) => {
    const bot = new AIOQuester();
    const stage = TROLL_STAGE.DEFEATED_DAD;
    bot['runningId'] = 'troll';
    bot['engine'] = new QuestEngine(bot);
    bot['engine']['coordination'].set('troll', { stage });
    const previous = QuestFood.name;
    const tile = { x, z, level: 0 };
    const pack = [{ name: 'Shrimps', id: 315, slot: 0, count: 1, comId: 3214, ops: ['Eat'] }];
    let hp = 49;
    let combat = false;
    const restore = [
        stubProps(reader, { worldTile: () => tile, inventory: () => pack, npcs: () => [] }),
        stubProps(Game, { inCombat: () => combat, energy: () => 100, runEnabled: () => true }),
        stubProps(Skills, { level: skill => skill === 'hitpoints' ? 55 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
        stubProps(Input, { heldOp: () => { pack.pop(); hp += 3; return true; } }),
        stubProps(Execution, { delayUntil: async done => { hp++; return done(); }, delayUntilTicks: async done => done() }),
        stubProps(Sustain, { hook: () => bot.eatOnce() }),
        stubProps(Traversal, { walkResilient: async dest => {
            if (dest.z === 3654) {
                combat = true;
                for (const [tick, px, pz, damage] of [
                    [27634, 2878, 3694, 1], [27636, 2879, 3695, 5], [27639, 2882, 3699, 7],
                    [27641, 2885, 3701, 9], [27644, 2890, 3702, 5], [27645, 2891, 3702, 1],
                    [27648, 2893, 3702, 13], [27655, 2903, 3700, 12], [27663, 2911, 3688, 2]
                ] as const) {
                    Object.assign(tile, { x: px, z: pz });
                    hp -= damage;
                    expect(hp, `tick ${tick}`).toBeGreaterThan(0);
                    await Sustain.run();
                }
                combat = false;
            }
            Object.assign(tile, dest);
            return true;
        } })
    ];
    try {
        QuestFood.name = bot.foodItem();
        combat = true;
        expect(bot.shouldEat()).toBe(true);
        combat = false;
        if (bot.shouldEat()) await bot.eatOnce();
        const step = decide({
            journal: 'inProgress', stage, progress: { stage, flags: new Set(['boots', 'entered-stronghold']) },
            tile, hitpoints: 55, prayer: 0, noProgress: 0, bankCoins: 0, bankKnown: true, bank: new Map(),
            inv: new Map([['shrimps', pack.length]]), worn: new Set(['climbing boots', 'mithril scimitar'])
        });
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(await step.run(() => {})).toBe(true);
        expect(tile.z).toBe(10035);
    } finally {
        QuestFood.name = previous;
        restore.reverse().forEach(reset => reset());
    }
});

async function replayTrollFight(start: {
    tick: number; hp: number; maxHp: number; name: string; id: number; count: number;
    hits: Record<number, number>; firstItem?: { id: number; name: string };
    stage?: number; eaten?: number; generalInReach?: boolean;
    retreat?: { from: WorldTile; until: number; damageFirst?: boolean };
} & ({ nextBite: number; gap: number } | { biteTicks: number[] })) {
    const bot = new AIOQuester();
    bot['runningId'] = 'troll';
    const { name, id, count, maxHp, hits } = start;
    const end = start.retreat?.until ?? Math.max(...Object.keys(hits).map(Number));
    const stage = start.stage ?? TROLL_STAGE.DEFEATED_DAD;
    const arena = stage === TROLL_STAGE.STARTED;
    const tile = start.retreat?.from ?? (arena ? { x: 2912, z: 3613, level: 0 } : { x: start.generalInReach ? 2829 : 2830, z: 10086, level: 2 });
    const dad = {
        id: 1125, name: 'Dad', tile, distance: 1, ops: ['Attack'], index: 1, anim: -1,
        size: 1, level: 0, inCombat: true, health: 120, totalHealth: 120, faceEntity: -1
    };
    const general = {
        ...dad, id: 1115, name: 'Troll General', tile: { ...tile, x: 2830 }, size: 2, level: 113, health: 40, totalHealth: 140
    };
    const pack = Array.from({ length: count - (start.eaten ?? 0) }, (_, slot) => ({ slot, id, name, count: 1, comId: 3214, ops: ['Eat'] }));
    if (start.firstItem) Object.assign(pack[0]!, start.firstItem);
    const step = decide({
        journal: 'inProgress', stage, tile, noProgress: 0, bankCoins: 0,
        inv: new Map([[name.toLowerCase(), count], ['coins', 488]]), worn: new Set(['climbing boots', arena ? 'mithril scimitar' : 'iron scimitar'])
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    let { tick, hp } = start;
    let nextBite = 'nextBite' in start ? start.nextBite : start.biteTicks[0];
    let eating = false;
    const bites: number[] = [];
    const wait = async (done: () => boolean, ticks: number) => {
        for (let i = 0; i < ticks && tick < end && !done(); i++) {
            tick++;
            if (start.retreat?.damageFirst) hp = Math.max(0, hp - (hits[tick] ?? 0));
            if (eating && tick >= nextBite && hp > 0) {
                bites.push(tick);
                const meal = pack[0]!;
                hp += foodHealAmount(meal.name);
                if (meal.id === 1891) Object.assign(meal, { id: 1893, name: '2/3 cake' });
                else if (meal.id === 1893) Object.assign(meal, { id: 1895, name: 'Slice of cake' });
                else pack.shift();
                nextBite = 'gap' in start ? tick + start.gap : start.biteTicks[bites.length] ?? Infinity;
            }
            eating = false;
            if (!start.retreat?.damageFirst) hp = Math.max(0, hp - (hits[tick] ?? 0));
        }
        return done();
    };
    let exit: WorldTile | undefined;
    let retaliate = true;
    const restore = [
        stubProps(reader, {
            worldTile: () => tile, inventory: () => pack, groundItems: () => [],
            npcs: () => arena ? [dad] : start.generalInReach ? [general] : []
        }),
        stubProps(Game, {
            tick: () => tick, inCombat: () => true, autoRetaliateOn: () => retaliate,
            setAutoRetaliate: on => { retaliate = on; return true; }
        }),
        stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 1, effective: skill => skill === 'hitpoints' ? hp : 1 }),
        stubProps(EventSignal, { pending: () => tick >= end || hp === 0 }),
        stubProps(Input, { interactNpc: () => true, heldOp: () => { eating = true; return true; } }),
        stubProps(Sustain, { hook: () => bot.eatOnce() }),
        stubProps(Execution, {
            delayUntil: async (done, ms = 6000) => {
                await Promise.resolve();
                return wait(done, Math.ceil(ms / 600));
            },
            delayUntilTicks: wait,
            delayTicks: async n => { await wait(() => false, n); }
        })
    ];
    if (!start.retreat) restore.push(stubProps(Traversal, { walkResilient: async dest => { exit = dest; return true; } }));
    try {
        await step.run(() => {});
        if (exit) return { hp, food: pack.length, bites, tick, exit, retaliate };
        expect(tick).toBe(end);
        return { hp, food: pack.length, bites };
    } finally {
        restore.reverse().forEach(reset => reset());
    }
}

test.each([13, foeMaxHit(foeByNpc(1125)!)])('Dad preparation covers a final hit of %i after running through eight Trout', async lastHit => {
    const plan = decide({
        journal: 'inProgress', stage: TROLL_STAGE.STARTED, tile: { x: 2896, z: 3528, level: 0 }, noProgress: 0,
        inv: new Map([['coins', 488], ['trout', 8]]), freeSlots: 19,
        worn: new Set(['climbing boots', 'mithril scimitar', 'mithril platebody', 'adamant platelegs', 'adamant full helm']),
        bankKnown: true, bankCoins: 2170240, bank: new Map([['trout', 8]])
    });
    if (plan.kind !== 'withdraw' && plan.kind !== 'custom') throw new Error(plan.kind);
    const extra = plan.kind === 'withdraw' ? plan.items.find(item => item.name === 'Trout')?.qty ?? 0 : 0;
    const result = await replayTrollFight({
        stage: TROLL_STAGE.STARTED, tick: 35452, hp: 50, maxHp: 59, name: 'Trout', id: 333, count: 8 + extra, eaten: 7,
        nextBite: 35454, gap: 2, hits: { 35475: 17, 35484: 27, 35507: lastHit }
    });
    expect(result.hp).toBeGreaterThan(0);
});

test('moves away from the General at 25 HP before resuming Cake bites', async () => {
    let firstWalk = Infinity;
    const restore = [
        stubProps(QuestFood, { name: 'Cake' }),
        stubProps(reader, { toLocal: (x, z) => ({ lx: x - 2780, lz: z - 10032 }), collisionFlags: () => 0 }),
        stubProps(Navigator, { findPath: async (from, to) => to.level === 0 && to.x === 2840 ? {
            ok: true, cost: 12, expanded: 12, hops: [],
            waypoints: [from, { x: 2829, z: 10086, level: 2 }, { x: 2826, z: 10086, level: 2 }, { x: 2826, z: 10081, level: 2 }]
        } : { ok: false, reason: 'unreachable', expanded: 0 } }),
        stubProps(Input, { walk: () => { firstWalk = Math.min(firstWalk, Game.tick()); return true; } })
    ];
    try {
        const result = await replayTrollFight({
            tick: 63564, hp: 58, maxHp: 58, name: 'Cake', id: 1891, count: 6, generalInReach: true,
            retreat: { from: { x: 2831, z: 10084, level: 2 }, until: 63572 },
            firstItem: { id: 1895, name: 'Slice of cake' }, nextBite: 63566, gap: 4,
            hits: { 63565: 12, 63568: 25 }
        });
        expect(firstWalk).toBe(63569);
        expect(result).toEqual({ hp: 29, food: 5, bites: [63566, 63571] });
    } finally {
        restore.reverse().forEach(reset => reset());
    }
});

test.each([
    { name: 'Trout', id: 333, remainingHp: 7 },
    { name: 'Shrimps', id: 315, remainingHp: 3 }
])('eats $name while retreating at 21 HP before the General swings again four ticks later', async ({ name, id, remainingHp }) => {
    let firstWalk = Infinity;
    const restore = [
        stubProps(QuestFood, { name }),
        stubProps(reader, { toLocal: (x, z) => ({ lx: x - 2780, lz: z - 10032 }), collisionFlags: () => 0 }),
        stubProps(Navigator, { findPath: async from => ({
            ok: true, cost: 7, expanded: 7, hops: [],
            waypoints: [from, { x: 2826, z: 10086, level: 2 }, { x: 2826, z: 10081, level: 2 }]
        }) }),
        stubProps(Input, { walk: () => { firstWalk = Math.min(firstWalk, Game.tick()); return true; } })
    ];
    try {
        const result = await replayTrollFight({
            tick: 65079, hp: 57, maxHp: 59, name, id, count: 6, generalInReach: true,
            retreat: { from: { x: 2828, z: 10086, level: 2 }, until: 65084, damageFirst: true },
            nextBite: 65081, gap: 3, hits: { 65080: 36, 65084: 21 }
        });
        expect(firstWalk).toBe(65081);
        expect(result).toEqual({ hp: remainingHp, food: 5, bites: [65083] });
    } finally {
        restore.reverse().forEach(reset => reset());
    }
});

test('leaves the General at 19 HP after a second hit outpaces Cake bites', async () => {
    const restore = stubProps(QuestFood, { name: 'Cake' });
    try {
        const result = await replayTrollFight({
            tick: 5342, hp: 57, maxHp: 57, name: 'Cake', id: 1891, count: 16, generalInReach: true,
            nextBite: 5345, gap: 2, hits: { 5343: 26, 5347: 20, 5351: 27 }
        });
        expect(result).toEqual({
            hp: 19, tick: 5348, food: 16, bites: [5345, 5347], retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('retreats at 24 HP when the General hits again after Cake heals from 32 to 52', async () => {
    const restore = stubProps(QuestFood, { name: 'Cake' });
    try {
        const result = await replayTrollFight({
            tick: 12340, hp: 55, maxHp: 57, name: 'Cake', id: 1891, count: 8, generalInReach: true,
            firstItem: { id: 1893, name: '2/3 cake' }, biteTicks: [12342, 12344, 12346, 12349, 12351, 12356],
            hits: { 12341: 23, 12353: 28, 12357: 28 }
        });
        expect(result).toEqual({
            hp: 24, tick: 12354, food: 6, bites: [12342, 12344, 12346, 12349, 12351],
            retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('retreats at 21 HP after the General hits during recovery from 41 to 53 HP', async () => {
    const restore = stubProps(QuestFood, { name: 'Cake' });
    try {
        const result = await replayTrollFight({
            tick: 13901, hp: 54, maxHp: 57, name: 'Cake', id: 1891, count: 10, generalInReach: true,
            firstItem: { id: 1895, name: 'Slice of cake' }, biteTicks: [13905, 13918, 13919, 13921, 13926],
            hits: { 13904: 1, 13916: 16, 13925: 32, 13928: 23, 13932: 2 }
        });
        expect(result).toEqual({
            hp: 21, tick: 13926, food: 8, bites: [13905, 13918, 13919, 13921],
            retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('a fresh hit to 24 HP after a full heal sends the bot to safety before the next swing', async () => {
    const restore = stubProps(QuestFood, { name: 'Cake' });
    try {
        const result = await replayTrollFight({
            tick: 0, hp: 57, maxHp: 57, name: 'Cake', id: 1891, count: 8, generalInReach: true,
            nextBite: 3, gap: 2, hits: { 1: 24, 17: 33, 21: 30 }
        });
        expect(result).toEqual({
            hp: 24, tick: 18, food: 6, bites: [3, 5, 7, 9, 11, 13],
            retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('stays at 31 HP after another General hit when two Cake bites cover a max hit', async () => {
    const restore = stubProps(QuestFood, { name: 'Cake' });
    try {
        const result = await replayTrollFight({
            tick: 5342, hp: 57, maxHp: 57, name: 'Cake', id: 1891, count: 16, generalInReach: true,
            nextBite: 5345, gap: 2, hits: { 5343: 26, 5347: 8, 5351: foeMaxHit(foeByNpc(1115)!) }
        });
        expect(result).toEqual({ hp: 1, food: 15, bites: [5345, 5347, 5349, 5351] });
    } finally {
        restore();
    }
});

test('starts retreating from the General at 10 HP with five Lobsters still above the restock floor', async () => {
    const restore = stubProps(QuestFood, { name: 'Lobster' });
    try {
        const lethalAfterOneBite = 10 + 12;
        const result = await replayTrollFight({
            tick: 54039, hp: 49, maxHp: 57, name: 'Lobster', id: 379, count: 5, generalInReach: true,
            biteTicks: [54048], hits: { 54040: 1, 54044: 38, 54048: lethalAfterOneBite }
        });
        expect(result).toMatchObject({
            hp: 10, food: 5, bites: [], retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
        expect(result.tick).toBeLessThanOrEqual(54045);
    } finally {
        restore();
    }
});

test('retreats at 22 HP with three Lobsters before the next General hit', async () => {
    const restore = stubProps(QuestFood, { name: 'Lobster' });
    try {
        const result = await replayTrollFight({
            tick: 24947, hp: 53, maxHp: 56, name: 'Lobster', id: 379, count: 8, eaten: 4, generalInReach: true,
            biteTicks: [24949, 24954], hits: { 24948: 17, 24952: 26, 24957: 34 }
        });
        expect(result).toEqual({
            hp: 22, tick: 24953, food: 3, bites: [24949], retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('leaves the General when two Shrimps cannot cover the next hit', async () => {
    const restore = stubProps(QuestFood, { name: 'Shrimps' });
    try {
        const result = await replayTrollFight({
            tick: 7524, hp: 59, maxHp: 59, name: 'Shrimps', id: 315, count: 22, generalInReach: true,
            nextBite: 7579, gap: 2, hits: { 7570: 2, 7577: 30, 7581: 33 }
        });
        expect(result).toMatchObject({
            hp: 27, tick: 7578, food: 22, retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
        });
    } finally {
        restore();
    }
});

test('stays at 33 HP when two Shrimps can cover a maximum General hit', async () => {
    const restore = stubProps(QuestFood, { name: 'Shrimps' });
    try {
        const result = await replayTrollFight({
            tick: 7576, hp: 57, maxHp: 59, name: 'Shrimps', id: 315, count: 22, generalInReach: true,
            nextBite: 7579, gap: 2, hits: { 7577: 24, 7581: 38 }
        });
        expect(result).toEqual({ hp: 1, food: 20, bites: [7579, 7581] });
    } finally {
        restore();
    }
});

test('an overlapping Troll General hit and Bread heal leave time to eat before the next swing', async () => {
    const result = await replayTrollFight({
        tick: 10523, hp: 25, maxHp: 49, name: 'Bread', id: 2309, count: 10,
        nextBite: 0, gap: 3, hits: { 10524: 24, 10528: 5 }
    });
    expect(result).toEqual({ hp: 4, food: 8, bites: [10524, 10527] });
});

test('a refused Trout bite leaves both remaining chances to eat before the lethal General hit', async () => {
    const result = await replayTrollFight({
        tick: 25113, hp: 17, maxHp: 51, name: 'Trout', id: 333, count: 4,
        nextBite: 25115, gap: 2, hits: { 25118: 24 }
    });
    expect(result).toEqual({ hp: 7, food: 2, bites: [25115, 25117] });
});

test('eating the last Trout triggers a retreat that survives a maximum final General hit', async () => {
    const result = await replayTrollFight({
        tick: 25105, hp: 40, maxHp: 51, name: 'Trout', id: 333, count: 6,
        nextBite: 25107, gap: 2, hits: { 25106: 22, 25111: 15, 25118: foeMaxHit(foeByNpc(1115)!) }
    });
    expect(result).toEqual({
        hp: 7, tick: 25118, food: 0, bites: [25107, 25109, 25111, 25113, 25115, 25117],
        retaliate: false, exit: { x: 2840, z: 3690, level: 0 }
    });
});

test('quest evidence retains health changes before the respawn', () => {
    const bot = new AIOQuester();
    bot['runningId'] = 'regicide';
    let hp = 35;
    const restores = [
        stubProps(Game, { tile: () => ({ x: 2200, z: 3200, level: 0 }), inCombat: () => true }),
        stubProps(Skills, { effective: () => hp }),
        stubProps(Inventory, { items: () => [] })
    ];
    try {
        bot['observeHealth'](1);
        bot['observeHealth'](2);
        hp = 7;
        bot['observeHealth'](3);
        bot['died'] = true;
        hp = 35;
        bot['observeHealth'](4);
        expect(bot.failureEvidence().health).toMatchObject([
            { tick: 1, hp: 35, food: 0 }, { tick: 3, hp: 7, combat: true, tile: { x: 2200, z: 3200 } }
        ]);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});
