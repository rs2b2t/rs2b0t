import { expect, test } from 'bun:test';
import { methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills, planNext, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import { nextMilestone } from '#/bot/scripts/AccountLeveler/catalog.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import '#/bot/scripts/index.js';

const snapshot = (): LevelerSnapshot => ({
    levels: Object.fromEntries(enabledSkills.map(skill => [skill, 60])),
    stock: { coins: 1000000, lobster: 100, 'air talisman': 1, 'fire talisman': 1, 'rune pickaxe': 1, 'rune axe': 1,
        'fly fishing rod': 1, feather: 200, knife: 1, logs: 100, 'maple logs': 100, 'yew logs': 100,
        'raw swordfish': 100, 'hard leather': 100, 'steel bar': 100, 'dragon bones': 100,
        kwuarm: 100, 'limpwurt root': 100, 'vial of water': 100 },
    quests: { 'Druidic Ritual': true, 'Rune Mysteries Quest': true, 'Dragon Slayer': true, 'Lost City': true },
    bankReady: true, target: 70, wilderness: true, now: 1000
});
const planFor = (s: LevelerSnapshot, skill: string) => methodFor(s, skill, emptyMemory(), () => 0)!;

test.each(enabledSkills)('%s remains trainable through 69 and completes at 70', skill => {
    const s = snapshot();
    s.levels = Object.fromEntries(enabledSkills.map(name => [name, name === skill ? 69 : 70]));
    const decision = planNext(s, emptyMemory(), () => 0);
    expect(decision.kind).toBe('activity');
    if (decision.kind === 'activity') expect(decision.plan.objective).toBe(skill);
    s.levels[skill] = 70;
    expect(planNext(s, emptyMemory()).kind).toBe('complete');
});

const methodCases: [string, string, Record<string, unknown>][] = [
    ['fishing', 'Fisher', { bank: true, fishMethod: 'Lobster cage — lobster' }],
    ['mining', 'Miner', { bank: true, rocks: ['Iron'], tickManip: 'Off' }],
    ['woodcutting', 'Woodcutter', { bank: true, treeName: 'Willow' }],
    ['fletching', 'BankFletcher', { material: 'Maple logs', product: 'Long bow' }],
    ['firemaking', 'Firemaker', { logType: 'Yew logs' }],
    ['cooking', 'CookBot', { fish: 'Raw swordfish' }],
    ['crafting', 'LeatherCrafter', { leatherType: 'Hard leather' }],
    ['smithing', 'SmithingBot', { bar: 'Steel', product: 'Platebody' }],
    ['herblore', 'PotionMaker', { potion: 'Super strength' }],
    ['prayer', 'BoneBurier', { boneName: 'Dragon bones' }],
    ['thieving', 'ArdyThiever', { thieveTarget: 'Knight of Ardougne' }],
    ['agility', 'EdgevilleMonkeyBars', {}],
    ['runecraft', 'JiveRC', { rune: 'Law runes', mode: 'Solo' }]
];

test.each(methodCases)('60+ %s selects an executable training method', (skill, script, settings) => {
    const s = snapshot();
    const plan = planFor(s, String(skill));
    expect(plan.script).toBe(String(script));
    expect(plan.settings).toMatchObject(settings as object);
    const schema = ScriptRegistry.get(plan.script)?.settingsSchema;
    expect(schema).toBeDefined();
    for (const [name, value] of Object.entries(plan.settings)) {
        if (schema?.[name]?.options?.length && typeof value === 'string') expect(schema[name].options).toContain(value);
    }
    expect(resolveActivity(s, plan, emptyMemory(), () => 0).kind).toBe('activity');
});

test('level 60 melee rotates among eligible NPCs and keeps burying big bones', () => {
    const targets = new Set();
    for (const roll of [0, 0.25, 0.5, 0.75, 0.99]) {
        const plan = methodFor(snapshot(), 'attack', emptyMemory(), () => roll)!;
        expect(plan.settings.buryBigBones).toBe(true);
        targets.add(plan.settings.target);
    }
    expect(targets.size).toBeGreaterThan(1);
});

test('green bodies unlock at 63 and consume the available tanned leather', () => {
    const s = snapshot(); s.stock['green dragon leather'] = 100;
    expect(planFor(s, 'crafting').settings.leatherType).toBe('Hard leather');
    s.levels.crafting = 63;
    expect(planFor(s, 'crafting').settings.leatherType).toBe('Green dragon leather');
});

test('stocked gold and gauntlets do not replace steel platebodies', () => {
    const s = snapshot(); s.stock['gold ore'] = 100; s.stock['goldsmith gauntlet'] = 1;
    const plan = planFor(s, 'smithing');
    expect(plan.settings).toMatchObject({ bar: 'Steel', product: 'Platebody' });
    expect(plan.needs).toContainEqual({ item: 'Steel bar', count: 25, minimum: 5 });
});

test('crafting 29 falls back to spinning flax when the last skill cannot source gold bars', () => {
    const s = snapshot();
    s.target = 30;
    Object.assign(s.levels, { crafting: 29, smithing: 30, mining: 30 });
    delete s.stock['hard leather'];
    Object.assign(s.stock, { sapphire: 1, 'amulet mould': 1 });
    const memory = emptyMemory();
    expect(planNext(s, memory, () => 0)).toMatchObject({ kind: 'activity', queue: [{
        script: 'FlaxAIO', objective: 'crafting', settings: { picking: true, spinning: true },
        travel: { x: 2725, z: 3493 }, needs: [{ item: 'Coins', count: 200, carry: 200 }]
    }] });
    s.marketItem = need => need.item === 'Gold bar' ? 2357 : undefined;
    expect(planNext(s, memory, () => 0)).toMatchObject({ plan: { script: 'SeersMarket', output: { item: 'Gold bar' } } });
    s.stock['gold bar'] = 1;
    expect(planNext(s, memory, () => 0)).toMatchObject({ plan: { script: 'JiveCrafting', settings: { product: 'Sapphire amulet' } } });
});

test('combat 109 with crafting 56 sources gold after the leather market misses', () => {
    const s = snapshot();
    Object.assign(s.levels, { attack: 90, strength: 90, defence: 85, hitpoints: 90, prayer: 56, crafting: 56 });
    delete s.stock['hard leather'];
    const resolve = () => resolveActivity(s, planFor(s, 'crafting'), emptyMemory(), () => 0);
    s.marketItem = need => need.item === 'Hard leather' ? 1743 : undefined;
    expect(resolve()).toMatchObject({ plan: { script: 'SeersMarket', output: { item: 'Hard leather' } } });
    s.marketItem = () => undefined;
    expect(resolve()).toMatchObject({ kind: 'activity', queue: [
        { script: 'Miner', settings: { rocks: ['Gold'], location: 'North Brimhaven Mine', withdrawCoins: 200 }, output: { item: 'Gold ore', count: 27 } },
        { script: 'SmelterBot', settings: { bar: 'Gold' } },
        { script: 'JiveCrafting', settings: { product: 'Gold amulet' } }
    ] });
    s.stock['gold ore'] = 8;
    s.marketItem = need => need.item === 'Gold bar' ? 2357 : undefined;
    expect(resolve()).toMatchObject({ plan: { script: 'SmelterBot', output: { item: 'Gold bar', count: 8 } } });
    delete s.stock['gold ore'];
    expect(resolve()).toMatchObject({ plan: { script: 'SeersMarket', output: { item: 'Gold bar' } } });
    s.stock['cowhide'] = 26;
    expect(resolve()).toMatchObject({ plan: { script: 'TannerBot', settings: { hideType: 'Hard leather' } } });
});

test.each([
    { emeralds: 0, count: 27 },
    { emeralds: 13, count: 13 }
])('crafting skips a crowded gold mine but can still smelt $count banked ore', ({ emeralds, count }) => {
    const s = snapshot();
    for (const skill of enabledSkills) s.levels[skill] = 70;
    s.levels.crafting = 56;
    s.levels.agility = 60;
    s.stock.emerald = emeralds;
    delete s.stock['hard leather'];
    const memory = emptyMemory();
    memory.objective = 'crafting';
    memory.cooldowns['crowd:2733,3224,0'] = s.now + 30 * 60000;
    expect(planNext(s, memory, () => 0)).toMatchObject({ kind: 'activity', plan: { objective: 'agility' } });
    memory.cooldowns['crowd:3121,9964,0'] = s.now + 30 * 60000;
    expect(planNext(s, memory, () => 0)).toMatchObject({ kind: 'blocked', reason: expect.stringContaining('crowd cooldown at North Brimhaven Mine') });
    s.stock['gold ore'] = count;
    expect(planNext(s, memory, () => 0)).toMatchObject({ plan: { script: 'SmelterBot', settings: { bar: 'Gold' } } });
});

test.each(['emerald', 'ruby'])('crafting %s amulets resumes mining when the North Brimhaven cooldown expires', gem => {
    const s = snapshot();
    for (const skill of enabledSkills) s.levels[skill] = 70;
    s.levels.crafting = 56;
    s.stock = { coins: 100000, 'rune pickaxe': 1, [gem]: 13 };
    const memory = emptyMemory();
    memory.cooldowns['crowd:2733,3224,0'] = s.now + 30 * 60000;
    expect(planNext(s, memory, () => 0).kind).toBe('blocked');
    s.now += 30 * 60000;
    expect(planNext(s, memory, () => 0)).toMatchObject({ kind: 'activity', queue: [
        { id: 'mine-gold-north-brimhaven-mine', output: { item: 'Gold ore', count: 13 } },
        { script: 'SmelterBot', label: 'smelt gold at Al Kharid' },
        { id: `craft-${gem}-amulet`, script: 'JiveCrafting', objective: 'crafting' }
    ] });
});

test('combat 60 can finish early crafting after Seers runs out of cowhides', () => {
    const s = snapshot();
    s.target = 30;
    Object.assign(s.levels, { attack: 49, strength: 49, defence: 49, hitpoints: 49, prayer: 30, crafting: 1, mining: 30, smithing: 30 });
    const memory = emptyMemory();
    const next = () => planNext(s, memory, () => 0);
    s.marketItem = need => need.item === 'Cowhide' ? 1739 : undefined;
    expect(next()).toMatchObject({ plan: { id: 'seers-market-1739', objective: 'crafting' } });
    s.marketItem = () => undefined;
    expect(next()).toMatchObject({ kind: 'activity', queue: [
        { script: 'AutoFighter', settings: { target: 'Cow' }, output: { item: 'Cowhide', count: 26 } },
        { script: 'TannerBot', settings: { hideType: 'Soft leather' } },
        { script: 'LeatherCrafter', prerequisiteLevels: { crafting: 10 } }
    ] });
    s.levels.crafting = 9;
    expect(next()).toMatchObject({ plan: { output: { item: 'Cowhide', count: 26 } } });
    expect(producer(s, 'economy', { item: 'Cowhide', count: 1000 }, memory, () => 0)).toBeNull();
    s.levels.crafting = 10;
    expect(next()).toMatchObject({ plan: { script: 'FlaxAIO' } });
    expect(producer(s, 'crafting', { item: 'Cowhide', count: 26 }, memory, () => 0)).toBeNull();
});

test('cowhide collection stops at combat 60 even when gold cannot be sourced', () => {
    const s = snapshot();
    Object.assign(s.levels, { attack: 50, strength: 50, defence: 50, hitpoints: 50, prayer: 20, mining: 39, smithing: 39 });
    delete s.stock['hard leather'];
    const hides = () => producer(s, 'crafting', { item: 'Cowhide', count: 26 }, emptyMemory(), () => 0);
    expect(hides()).toBeNull();
    expect(resolveActivity(s, planFor(s, 'crafting'), emptyMemory(), () => 0).kind).toBe('blocked');
    s.levels.defence = 49;
    expect(hides()).toMatchObject({ script: 'AutoFighter', settings: { target: 'Cow' } });
});

test('gathering dependencies bank the requested resource', () => {
    const s = snapshot();
    for (const item of ['Maple logs', 'Yew logs', 'Iron ore', 'Coal', 'Raw lobster']) {
        const plan = producer(s, 'fletching', { item, count: 100 }, emptyMemory(), () => 0)!;
        expect(plan).not.toBeNull();
        expect(plan.settings.bank).toBe(true);
        expect(plan.output).toEqual({ item, count: item === 'Raw lobster' ? 100 : 1000 });
    }
});

test('60+ recipe milestones replan before the target', () => {
    const s = snapshot();
    expect(nextMilestone(s, 'crafting')).toBe(63);
    expect(nextMilestone(s, 'herblore')).toBe(66);
    s.levels.herblore = 66;
    expect(nextMilestone(s, 'herblore')).toBe(69);
});

test('stocked super potions boost melee without adding missing potion purchases', () => {
    const s = snapshot(); s.stock['super attack(3)'] = 3; s.stock['super strength(2)'] = 1;
    const plan = planFor(s, 'strength');
    expect(plan.settings).toMatchObject({ useSuperAttack: true, useSuperStrength: true, buryBones: false });
    expect(plan.settings.useSuperDefence).not.toBe(true);
    expect(plan.needs).toContainEqual({ item: 'Super attack(3)', count: 1, carry: 1 });
});

test('banked blast runes unlock Fire Blast', () => {
    const s = snapshot();
    s.stock['death rune'] = 200; s.stock['fire rune'] = 1000; s.stock['staff of air'] = 1;
    expect(planFor(s, 'magic').settings.spell).toBe('Fire Blast');
});

test('hard clue potion ingredients and shop-entry diamond have actual producer chains', () => {
    const s = snapshot();
    for (const item of ['Superantipoison(3)', 'Irit leaf', '#209', 'Unicorn horn', 'Unicorn horn dust', 'Diamond', 'Uncut diamond']) {
        const plan = producer(s, 'hard-clues', { item, count: 1 }, emptyMemory(), () => 0);
        expect(plan).not.toBeNull();
        expect(plan?.output).toEqual({ item, count: 1 });
        if (plan) {
            const result = resolveActivity(s, plan, emptyMemory(), () => 0);
            if (result.kind !== 'activity') throw new Error(`${item}: ${JSON.stringify(result)}`);
        }
    }
});


test('steel platebodies resolve through banked iron, coal and steel bars', () => {
    const s = snapshot();
    delete s.stock['steel bar'];
    const plan = planFor(s, 'smithing');
    const next = () => {
        const decision = resolveActivity(s, plan, emptyMemory(), () => 0);
        if (decision.kind !== 'activity') throw new Error(JSON.stringify(decision));
        return decision;
    };
    expect(next().plan.settings).toMatchObject({ rocks: ['Iron'], bank: true });
    s.stock['iron ore'] = 9;
    expect(next().plan.settings).toMatchObject({ rocks: ['Coal'], bank: true, location: 'Mining Guild' });
    s.stock.coal = 18;
    expect(next().plan).toMatchObject({ script: 'SmelterBot', settings: { bar: 'Steel' }, output: { item: 'Steel bar', count: 25 } });
    s.stock['steel bar'] = 25;
    expect(next().plan).toBe(plan);
});

test.each([30, 59, 60])('coal supplies at Mining %i use an accessible coal mine', level => {
    const s = snapshot(); s.levels.mining = level;
    const plan = producer(s, 'smithing', { item: 'Coal', count: 18 }, emptyMemory(), () => 0)!;
    expect(plan?.settings).toMatchObject({ rocks: ['Coal'], bank: true, location: level >= 60 ? 'Mining Guild' : 'Barbarian Village' });
});

test('coal gathering and steel smelting enforce their level requirements', () => {
    const s = snapshot(); s.levels.mining = 29;
    expect(producer(s, 'smithing', { item: 'Coal', count: 18 }, emptyMemory(), () => 0)).toBeNull();
    s.levels.smithing = 29;
    expect(producer(s, 'smithing', { item: 'Steel bar', count: 25 }, emptyMemory(), () => 0)).toBeNull();
});

test('stocked High Alchemy takes priority over combat at 55 Magic', () => {
    const s = snapshot();
    Object.assign(s.stock, { '#851': 27, 'maple longbow': 27, 'nature rune': 27, 'staff of fire': 1 });
    s.levels.magic = 54;
    expect(planFor(s, 'magic').script).toBe('AutoFighter');
    s.levels.magic = 55;
    expect(methodFor(s, 'magic', emptyMemory(), () => 0)?.script).toBe('Alcher');
    expect(methodFor(s, 'magic', emptyMemory(), () => 0.9)?.script).toBe('Alcher');
});
