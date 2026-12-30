import { expect, test } from 'bun:test';
import { methodFor } from '#/bot/scripts/AccountLeveler/methods.js';
import { enabledSkills, emptyMemory, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import { auditSupplies } from '#/bot/scripts/AccountLeveler/shopping.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

function snapshot(magic: number, smithing: number, stock: Record<string, number>): LevelerSnapshot {
    return { levels: { ...Object.fromEntries(enabledSkills.map(skill => [skill, 60])), magic, smithing },
        stock: { coins: 10000, 'staff of fire': 1, 'nature rune': 3, ...stock }, bankReady: true,
        quests: {}, allowQuests: false, target: 70, wilderness: false, now: 1 };
}

const select = (s: LevelerSnapshot, objective = 'magic') => methodFor(s, objective, emptyMemory(), () => 0.99)!;

test.each(['magic', 'smithing'])('%s superheats one complete steel recipe ahead of combat or furnace work', objective => {
    const s = snapshot(43, 30, { 'iron ore': 4, coal: 3, 'mithril ore': 25, 'chaos rune': 200 });
    const plan = select(s, objective);
    expect(plan).toMatchObject({ script: 'Superheater', objective, settings: { bar: 'Steel' } });
    expect(plan.needs).toContainEqual({ item: 'Coal', count: 2 });
    expect(resolveActivity(s, plan, emptyMemory(), Math.random)).toMatchObject({ kind: 'activity', plan: { script: 'Superheater' } });
});

test('recipe eligibility includes Smithing, Magic and the stocked fire staff', () => {
    const s = snapshot(42, 40, { 'gold ore': 2 });
    expect(select(s).script).not.toBe('Superheater');
    s.levels.magic = 43;
    expect(select(s)).toMatchObject({ script: 'Superheater', settings: { bar: 'Gold', goldsmithGauntlets: false } });
    s.levels.smithing = 39;
    expect(select(s).script).not.toBe('Superheater');
});

test('automatic Magic training also leaves black dragonhide alone', () => {
    const s = snapshot(55, 30, { '#2503': 20, '#2497': 5, '#855': 1 });
    expect(select(s)).toMatchObject({ script: 'Alcher', settings: { items: ['yew_longbow'] } });
});

test('casts one banked blue hide by id and skips the combat rune shopping trip', () => {
    const s = snapshot(55, 30, { '#2499': 1, 'dragonhide body': 40, 'staff of fire': 0, 'fire battlestaff': 1 });
    expect(select(s)).toMatchObject({ script: 'Alcher', settings: { items: ['blue_dragonhide_body'], alchs: 1 } });
    expect(auditSupplies(s).needs.some(n => / rune$/.test(n.item))).toBe(false);
    s.levels.magic = 54;
    expect(select(s).script).not.toBe('Alcher');
});

test('buys a full alchemy lot regardless of casts and skips an unfundable lot', () => {
    const s = snapshot(55, 30, { '#66': 5, 'yew longbow': 5 });
    s.marketItem = need => need.id === 855 ? need.id : undefined;
    const plan = select(s);
    expect(plan).toMatchObject({ script: 'SeersMarket', output: { id: 855, count: 1000 }, settings: { reserve: 1000 } });
    expect(plan.settings).not.toHaveProperty('maxUnitPrice');
    s.stock.coins = 500;
    expect(select(s).script).not.toBe('SeersMarket');
    s.stock.coins = 200;
    expect(select(s).script).not.toBe('SeersMarket');
    s.stock.coins = 10000;
    s.stock['nature rune'] = 0;
    expect(select(s).script).not.toBe('SeersMarket');
});

test('uses stocked fire runes to limit casts without limiting unit price', () => {
    const s = snapshot(55, 30, { 'staff of fire': 0, 'fire rune': 9, 'iron ore': 6, coal: 5 });
    expect(select(s)).toMatchObject({ script: 'Superheater', settings: { useFireRunes: true } });
    expect(select(s).needs).toContainEqual({ item: 'Fire rune', count: 8 });
    s.stock['#855'] = 2;
    expect(select(s)).toMatchObject({ script: 'Alcher', settings: { useFireRunes: true, alchs: 1 } });
    expect(select(s).needs).toContainEqual({ item: 'Fire rune', count: 5 });
    Object.assign(s.stock, { '#855': 0, 'iron ore': 0 });
    s.marketItem = need => need.id === 855 ? need.id : undefined;
    const order = select(s);
    expect(order).toMatchObject({ script: 'SeersMarket', output: { count: 1000 } });
    expect(order.settings).toEqual({ reserve: 1000 });
});

test('budgets a usable basic staff from Zaff when the bank has ores and no fire source', () => {
    const s = snapshot(43, 30, { 'staff of fire': 0, 'iron ore': 2 });
    s.target = 55;
    expect(select(s)).toMatchObject({ script: 'Superheater' });
    expect(select(s).needs).toContainEqual({ item: 'Staff of fire', count: 1, carry: 1, equip: true });
    expect(auditSupplies(s).needs).toContainEqual({ item: 'Staff of fire', count: 1 });
    s.stock.coins = 200;
    expect(select(s).script).not.toBe('Superheater');
});

test.each(['magic', 'smithing'])('%s buys full lots of iron and coal, then superheats available stock', objective => {
    const s = snapshot(43, 30, { 'nature rune': 150, coins: 500000 });
    s.marketItem = need => ({ 'Iron ore': 440, Coal: 453 })[need.item];
    const order = select(s, objective);
    expect(order).toMatchObject({ script: 'SeersMarket', objective, output: { item: 'Iron ore', id: 440, count: 1000 },
        settings: { reserve: 50000 } });
    s.stock['iron ore'] = 7;
    expect(select(s, objective)).toMatchObject({ script: 'SeersMarket', output: { item: 'Coal', id: 453, count: 1000 } });
    s.stock.coal = 5;
    const heat = select(s, objective);
    expect(heat).toMatchObject({ script: 'Superheater', objective, settings: { bar: 'Steel' } });
    expect(heat.needs).toContainEqual({ item: 'Iron ore', count: 2 });
    expect(heat.needs).toContainEqual({ item: 'Coal', count: 4 });
    expect(heat.needs).toContainEqual({ item: 'Nature rune', count: 2 });
    expect(resolveActivity(s, heat, emptyMemory(), Math.random)).toMatchObject({ kind: 'activity', plan: { script: 'Superheater' } });
});

test('orders a full coal lot even when only two casts are funded', () => {
    const s = snapshot(43, 30, { 'iron ore': 12, coal: 1, 'staff of fire': 0, 'fire rune': 8 });
    s.marketItem = need => need.item === 'Coal' ? 453 : undefined;
    expect(select(s)).toMatchObject({ script: 'SeersMarket', output: { id: 453, count: 1000 }, settings: { reserve: 1000 } });
    s.marketItem = () => undefined;
    expect(select(s)).toMatchObject({ script: 'Superheater', settings: { bar: 'Iron' } });
});

test('low coal still triggers a full iron order but existing steel supplies take priority', () => {
    const s = snapshot(43, 30, { coal: 5 });
    s.marketItem = need => need.item === 'Iron ore' ? 440 : undefined;
    expect(select(s, 'smithing')).toMatchObject({ script: 'SeersMarket', output: { id: 440, count: 1000 } });
    s.stock['iron ore'] = 1;
    expect(select(s, 'smithing')).toMatchObject({ script: 'Superheater', settings: { bar: 'Steel' } });
});

test('a steel run needs both ores, spell supplies, levels and spendable GP before ordering', () => {
    const s = snapshot(43, 30, { 'nature rune': 0 });
    s.marketItem = need => ({ 'Iron ore': 440, Coal: 453 })[need.item];
    expect(select(s, 'smithing').script).not.toBe('SeersMarket');
    s.marketItem = need => ({ 'Iron ore': 440, Coal: 453, 'Nature rune': 561 })[need.item];
    expect(select(s, 'smithing')).toMatchObject({ script: 'SeersMarket', output: { id: 561, count: 1000 } });
    s.stock['nature rune'] = 3;
    s.levels.magic = 42;
    expect(select(s, 'smithing').script).not.toBe('SeersMarket');
    s.levels.magic = 43;
    s.levels.smithing = 29;
    expect(select(s, 'smithing').script).not.toBe('SeersMarket');
    s.levels.smithing = 30;
    s.stock.coins = 200;
    expect(select(s, 'smithing').script).not.toBe('SeersMarket');
    s.stock.coins = 10000;
    s.marketItem = need => need.item === 'Iron ore' ? 440 : undefined;
    expect(select(s, 'smithing').script).not.toBe('SeersMarket');
});
