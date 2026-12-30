import { expect, test } from 'bun:test';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { enabledSkills, emptyMemory, planNext } from '#/bot/scripts/AccountLeveler/planner.js';
import { methodFor } from '#/bot/scripts/AccountLeveler/methods.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

function snapshot(stock: Record<string, number>, listings: number[] = []): LevelerSnapshot {
    return {
        levels: Object.fromEntries(enabledSkills.map(skill => [skill, 85])),
        stock: { coins: 500000, 'staff of fire': 1, 'nature rune': 40, knife: 1, ...stock },
        marketItem: need => listings.find(id => id === need.id),
        bankReady: true, quests: {}, target: 90, allowQuests: false, wilderness: false, now: 1
    };
}

const next = (s: LevelerSnapshot, skill = 'fletching') => methodFor(s, skill, emptyMemory(), () => 0)!;

test.each(['magic', 'fletching'])('%s buys bulk logs and strings but fletches only the available supplies', skill => {
    const s = snapshot({}, [1513, 1777]);
    expect(next(s, skill)).toMatchObject({ script: 'SeersMarket', output: { id: 1513, count: 1000 }, settings: { reserve: 50000 } });
    s.stock['magic logs'] = 7;
    expect(next(s, skill)).toMatchObject({ script: 'SeersMarket', output: { id: 1777, count: 1000 } });
    s.stock['bow string'] = 7;
    const cut = next(s, skill);
    expect(cut).toMatchObject({ script: 'BankFletcher', settings: { mode: 'cut', material: 'Magic logs', product: 'Long bow' }, output: { id: 70, count: 7 } });
    expect(cut.needs).toContainEqual({ item: 'Knife', count: 1, carry: 1 });
    Object.assign(s.stock, { 'magic logs': 0, '#70': 7, 'magic longbow': 7 });
    const string = next(s, skill);
    expect(string).toMatchObject({ script: 'BankFletcher', settings: { mode: 'string', material: 'Magic logs', product: 'Long bow' }, output: { id: 859, count: 7 } });
    expect(string.needs).toContainEqual({ item: 'Magic longbow (u)', id: 70, count: 7 });
    const bot = new AccountLeveler();
    expect(bot['reached'](string, s)).toBe(false);
    Object.assign(s.stock, { '#70': 0, '#859': 7, 'bow string': 0 });
    expect(bot['reached'](string, s)).toBe(true);
    expect(next(s, skill)).toMatchObject({ script: 'Alcher', settings: { items: ['magic_longbow'], spell: 'High', alchs: 7 } });
});

test('buys a full lot of unstrung bows even with only eight strings', () => {
    const s = snapshot({ 'bow string': 8, knife: 0 }, [70, 1513, 859]);
    expect(next(s)).toMatchObject({ script: 'SeersMarket', output: { id: 70, count: 1000 } });
    s.stock['#70'] = 4;
    expect(next(s).needs.map(n => n.item)).toEqual(['Magic longbow (u)', 'Bow string']);
});

test('uses a finished bow for Magic when strings are unavailable, never treats it as Fletching XP', () => {
    const s = snapshot({}, [70, 1513, 859]);
    expect(next(s, 'magic')).toMatchObject({ script: 'SeersMarket', output: { id: 859, count: 1000 } });
    expect(next(s).settings.material).not.toBe('Magic logs');
    s.stock['bow string'] = 4;
    s.levels.fletching = 84;
    expect(next(s, 'magic').output?.id).toBe(859);
    expect(next(s).settings.material).not.toBe('Magic logs');
});

test('uses available fire casts, respects the GP reserve and never alchs an unstrung bow', () => {
    const s = snapshot({ 'staff of fire': 0, 'fire rune': 13, 'bow string': 10 }, [70]);
    expect(next(s, 'magic').output).toMatchObject({ id: 70, count: 1000 });
    s.stock.coins = 200;
    expect(next(s).script).not.toBe('SeersMarket');
    s.stock['#70'] = 5;
    expect(next(s, 'magic').settings.mode).toBe('string');
    s.levels.magic = 54;
    expect(next(s, 'magic').script).not.toBe('Alcher');
});

test('finishes the last batch after reaching the Fletching target, then stops', () => {
    const s = snapshot({ '#859': 4 });
    s.target = 85;
    const memory = { ...emptyMemory(), objective: 'fletching', recent: ['string-magic-longbows'] };
    const decision = planNext(s, memory);
    expect(decision).toMatchObject({ kind: 'activity', plan: { script: 'Alcher', settings: { alchs: 4 } } });
    if (decision.kind === 'activity') expect(new AccountLeveler()['reached'](decision.plan, s)).toBe(false);
    s.stock['#859'] = 0;
    expect(planNext(s, memory)).toEqual({ kind: 'complete' });
});

test('restocks missing nature runes before committing to a batch', () => {
    const s = snapshot({ 'nature rune': 0, '#70': 5, 'bow string': 5 }, [561]);
    expect(next(s)).toMatchObject({ script: 'SeersMarket', output: { id: 561, count: 1000 } });
    s.marketItem = undefined;
    expect(next(s).settings.material).not.toBe('Magic logs');
});

test('Magic prefers a finished Seers longbow over other market alchemy items when inputs sell out', () => {
    const s = snapshot({}, [859, 2499, 855]);
    expect(next(s, 'magic').output?.id).toBe(859);
    Object.assign(s.stock, { '#859': 2, '#2499': 20 });
    expect(next(s, 'magic').settings.items).toEqual(['magic_longbow']);
});

test('cutting rechecks the recipe at 85 and the final batch continues through stringing', () => {
    const s = snapshot({ '#70': 2, 'bow string': 2 });
    s.levels.fletching = 84;
    expect(next(s).prerequisiteLevels).toEqual({ fletching: 85 });
    s.levels.fletching = s.target = 85;
    const memory = { ...emptyMemory(), objective: 'fletching', recent: ['cut-magic-longbows'] };
    expect(planNext(s, memory)).toMatchObject({ kind: 'activity', plan: { script: 'BankFletcher', settings: { mode: 'string' } } });
});
