import { expect, test } from 'bun:test';
import { marketSignals as readSignals } from '../../../tools/market-prices.js';
import { discoverPrices } from '#/bot/scripts/MarketMaker/discovery.js';
import type { PriceBook } from '#/bot/api/market/priceBook.js';

const book: PriceBook = {
    name: 'Seers', margin: 10, maxTradeValue: 50_000_000,
    rows: [
        { id: 314, mid: 50, buy: 60, sell: 100, buying: true, selling: true, cap: 500 },
        { id: 1436, mid: 100, buy: 210, sell: 320, buying: true, selling: true, cap: 5000 },
        { id: 995, mid: 100, buying: false, selling: false, cap: 0 }
    ]
};

const marketSignals = (data: ReturnType<typeof overview>, profile: string, time: number, page: (n: number) => Promise<string>,
    previous?: Awaited<ReturnType<typeof readSignals>>, own?: Set<string>) => readSignals(data, profile, time, page, previous, own, book);

const now = Date.UTC(2026, 11, 27);
function overview() {
    return { generatedAt: new Date(now).toISOString(),
        accounts: [{ id: 795, name: 'Seers Market' }, { id: 3233, name: 'S15' }, { id: 123, name: 'Jerry' }],
        selection: { accountCount: 3, items: [{ id: 314, slug: 'feather' }, { id: 1436, slug: 'blankrune' }] } };
}

function trade(id: number, gp: number, buy = true, maker = 3233, other = '', customer = 'Person') {
    return `<tr data-id="${id}" data-maker="${maker}" data-other-market="${other}">
        <a href="/market/item/${buy ? 'feather' : 'blankrune'}"></a>
        <span class="mk-badge-${buy ? 'buy' : 'sell'}" title="S15 ${buy ? 'bought 1,000 from' : 'sold 1,000 to'} Person"></span>
        <span title="10 coins"></span><span title="${gp},000 coins"></span>
        <a href="/market/user/${customer}">Customer</a>
        <span title="2026-12-26 23:59 UTC"></span></tr>`;
}

test('ignores unsupported outside purchases and protects bids without changing the saved book, switches or caps', async () => {
    const rows = [trade(5, 285), trade(4, 150, true, 123), trade(3, 189, false), trade(2, 200, false, 123), trade(1, 1000)];
    const data = await marketSignals(overview(), 'seers_market', now, async () => rows.join(''));
    const updated = discoverPrices(book, data);
    expect(updated.rows[0]).toEqual(book.rows[0]);
    expect(updated.rows[1]).toEqual({ ...book.rows[1], buy: 185 });
    expect(updated.rows[2]).toEqual(book.rows[2]);
    expect(book.rows[0].sell).toBe(100);
    expect(book.rows[1].buy).toBe(210);
    expect(updated.maxTradeValue).toBe(book.maxTradeValue);
});

test('excludes both sides of Seers trades, bundles and old transactions', async () => {
    const rows = [trade(4, 500, true, 795), trade(3, 1, false, 3233, '795'),
        trade(2, 500).replace('mk-badge-buy', 'mk-offer-items'), trade(1, 500).replace('12-26', '12-24')];
    const snapshot = await marketSignals(overview(), 'Seers Market', now, async () => rows.join(''));
    expect(snapshot.prices).toEqual([]);
});

test('carries forward unmodified trades, updates both external sides, and ages them out after 24h', async () => {
    const first = await marketSignals(overview(), 'Seers Market', now, async () => trade(1, 285, true, 3233, '123'));
    expect(first.prices).toEqual([[314, 0, 285]]);
    const second = await marketSignals(overview(), 'Seers Market', now, async () => trade(2, 60) + trade(1, 285), first);
    expect(second.prices).toEqual([[314, 0, 285]]);
    expect(discoverPrices(book, second)).toEqual(book);
    const later = now + 86_400_000;
    const aged = await marketSignals({ ...overview(), generatedAt: new Date(later).toISOString() }, 'Seers Market', later, async () => trade(2, 60), second);
    expect(aged.prices).toEqual([]);
});

test('rejects stale or broken market data', async () => {
    await expect(marketSignals(overview(), 'Seers Market', now + 600_000, async () => trade(1, 60))).rejects.toThrow();
    await expect(marketSignals(overview(), 'Unknown', now, async () => trade(1, 60))).rejects.toThrow();
    await expect(marketSignals(overview(), 'Seers Market', now, async () => 'unavailable')).rejects.toThrow();
    expect(() => discoverPrices(book, { at: now, prices: [[314, -1, 999]] })).toThrow();
});

test('scans past a full page and stops at the previous cursor on refresh', async () => {
    const firstPage = Array.from({ length: 40 }, (_, i) => trade(41 - i, 285)).join('');
    const first = await marketSignals(overview(), 'Seers Market', now, async n => n === 1 ? firstPage : trade(1, 189, false));
    expect(first.prices).toEqual([[1436, 0, 189]]);
    const next = await marketSignals(overview(), 'Seers Market', now, async n => {
        expect(n).toBe(1);
        return trade(42, 300) + firstPage;
    }, first);
    expect(next.prices).toEqual([[1436, 0, 189]]);
    expect(next.fills).toHaveLength(2);
});

const flow = { item: 314, bought: 0, sold: 100, cost: 0, realized: 100, buyers: 2, sellers: 0 };

function quote(stock: number, activity = flow, prices: [number, number, number][] = []) {
    return discoverPrices(book, { at: now, prices, activity: [activity] }, () => stock).rows[0];
}

test('low stock increases bids and asks only with real sales and keeps outside resale protection', () => {
    expect(quote(0)).toMatchObject({ buy: 69, sell: 130 });
    expect(quote(100)).toMatchObject({ buy: 64, sell: 115 });
    expect(quote(200)).toEqual(book.rows[0]);
    expect(quote(0, { ...flow, buyers: 1 })).toMatchObject({ buy: 60, sell: 110 });
    expect(quote(0, { ...flow, realized: 65 })).toEqual(book.rows[0]);
    expect(quote(0, flow, [[314, 285, 50]])).toMatchObject({ buy: 49, sell: 130 });
});

test('excess supply eases prices without discounting below recent cost or raising a protected bid', () => {
    const surplus = { ...flow, bought: 400, sold: 0, buyers: 0, sellers: 2, cost: 60, realized: 0 };
    expect(quote(500, surplus)).toMatchObject({ buy: 45, sell: 85 });
    expect(quote(500, { ...surplus, cost: 95 })).toMatchObject({ buy: 45, sell: 100 });
    expect(quote(500, surplus, [[314, 110, 49]])).toMatchObject({ buy: 45, sell: 85 });
    expect(quote(0, surplus)).toEqual(book.rows[0]);
    expect(quote(500, { ...surplus, bought: 1, sellers: 1 })).toEqual(book.rows[0]);
});

test('keeps a spread on tight books, honors switches and recalculates from the baseline', () => {
    const base = { ...book, rows: [{ ...book.rows[0], buy: 99, selling: false }] };
    const signals = { at: now, prices: [], activity: [{ ...flow, realized: 120 }] };
    expect(discoverPrices(base, signals, () => 0)).toEqual(base);
    const first = discoverPrices(book, signals, () => 0);
    expect(first.rows[0]).toMatchObject({ buy: 69, sell: 130 });
    expect(discoverPrices(book, { ...signals, at: now + 60_000 }, () => 0)).toEqual(first);
    expect(discoverPrices(book, signals)).toEqual(book);
});

function localTrade(id: number, name: string, buy = false, units = 1000) {
    return trade(id, units / 10, buy, 795, '', name)
        .replace('1,000', String(units))
        .replace('blankrune', 'feather');
}

test('uses a blend of 6h and 24h rates and counts real outside customers once', async () => {
    const page = [localTrade(7, 'House_Bot'), localTrade(6, 'Alice'), localTrade(5, 'alice'), localTrade(4, 'Bob'),
        localTrade(3, 'Bob', true).replace('23:59', '16:00'), trade(2, 500, true, 3233, '795'),
        localTrade(1, 'Bob').replace('mk-badge-sell', 'mk-offer-items')].join('');
    const first = await marketSignals(overview(), 'Seers Market', now, async () => page, undefined, new Set(['house bot']));
    expect(first.activity).toEqual([{ item: 314, bought: 500, sold: 7500, cost: 100, realized: 100, sellers: 1, buyers: 2 }]);
    expect(first.prices).toEqual([]);
    const later = now + 7 * 3600_000;
    const next = await marketSignals({ ...overview(), generatedAt: new Date(later).toISOString() }, 'Seers Market', later, async () => page, first);
    expect(next.activity?.[0]).toMatchObject({ sold: 1500, bought: 500 });
    const tomorrow = now + 86400_000;
    const aged = await marketSignals({ ...overview(), generatedAt: new Date(tomorrow).toISOString() }, 'Seers Market', tomorrow, async () => page, next);
    expect(aged.activity).toEqual([]);
});

test('a tiny second purchase does not make demand look broad, and many equal buyers do', async () => {
    const concentrated = await marketSignals(overview(), 'Seers Market', now, async () => localTrade(2, 'Alice') + localTrade(1, 'Bob', false, 10));
    expect(concentrated.activity?.[0].buyers).toBe(1);
    const many = Array.from({ length: 12 }, (_, i) => localTrade(12 - i, 'buyer' + i)).join('');
    const broad = await marketSignals(overview(), 'Seers Market', now, async () => many);
    expect(broad.activity?.[0].buyers).toBe(12);
});

test('rejects malformed volume without changing quotes', () => {
    expect(() => quote(0, { ...flow, bought: -50 })).toThrow();
    expect(() => quote(0, { ...flow, realized: NaN })).toThrow();
});

function purchase(id: number, maker: number, customer: string, time: string, price = 120) {
    return trade(id, price, true, maker, '', customer).replace('23:59', time);
}

test('self trades, local profiles and anonymous fills cannot corroborate an outside price', async () => {
    const rows = [
        purchase(8, 123, 'Jerry', '23:50'), purchase(7, 123, 'Seers__Market', '23:45'),
        purchase(6, 123, 'House%20Bot', '23:40'), purchase(5, 123, 'Alice', '23:35').replace('/market/user/', '/unknown/'),
        purchase(4, 3233, 'Bob', '23:00'), localTrade(3, 'Seers_Market'), trade(2, 120, true, 123, '123')
    ];
    const signals = await marketSignals(overview(), 'Seers Market', now, async () => rows.join(''), undefined, new Set(['house bot']));
    expect(signals.fills).toHaveLength(1);
    expect(signals.local).toEqual([]);
    expect(discoverPrices(book, signals)).toEqual(book);
});

test('repeated accounts, bursts and extreme prints cannot raise the ask', async () => {
    const first = purchase(1, 3233, 'Bob_Smith', '22:00');
    for (const second of [
        purchase(2, 123, 'bob%20smith', '23:00'), purchase(2, 3233, 'Alice', '23:00'),
        purchase(2, 123, 'Alice', '22:09'), purchase(2, 123, 'Alice', '23:00', 1000000),
        purchase(2, 123, 'Alice', '23:00', 90), purchase(2, 123, 'S15', '23:00')
    ]) {
        const signals = await marketSignals(overview(), 'Seers Market', now, async () => second + first);
        expect(discoverPrices(book, signals)).toEqual(book);
    }
    expect(discoverPrices(book, { at: now, prices: [[314, 2000000000, 0]] })).toEqual(book);
});

test('independent pairs raise asks in 10% steps without compounding on refresh or changing bids', async () => {
    const data = overview();
    data.accounts.push({ id: 456, name: 'Third' });
    data.selection.accountCount++;
    const rows = purchase(2, 123, 'Alice', '22:15') + purchase(1, 3233, 'Bob', '22:00');
    const first = await marketSignals(data, 'Seers Market', now, async () => rows);
    expect(discoverPrices(book, first).rows[0]).toMatchObject({ buy: 60, sell: 110 });
    const refreshed = await marketSignals(data, 'Seers Market', now, async () => rows, first);
    expect(discoverPrices(book, refreshed)).toEqual(discoverPrices(book, first));
    const more = purchase(3, 456, 'Charlie', '23:00') + rows;
    const next = await marketSignals(data, 'Seers Market', now, async () => more, refreshed);
    expect(discoverPrices(book, next).rows[0]).toMatchObject({ buy: 60, sell: 120 });
    expect(discoverPrices(book, await marketSignals(data, 'Seers Market', now, async () => more))).toEqual(discoverPrices(book, next));
    const later = now + 86400_000;
    const aged = await marketSignals({ ...data, generatedAt: new Date(later).toISOString() }, 'Seers Market', later, async () => more, next);
    expect(discoverPrices(book, aged)).toEqual(book);
});

test('a high resale cannot erase a cheaper outside sale before it expires', async () => {
    const low = trade(1, 100, false).replace('23:59', '22:00');
    const high = trade(2, 1000000, false);
    const first = await marketSignals(overview(), 'Seers Market', now, async () => low);
    const second = await marketSignals(overview(), 'Seers Market', now, async () => high + low, first);
    expect(discoverPrices(book, second).rows[1].buy).toBe(98);
    const later = now + 23 * 3600_000;
    const aged = await marketSignals({ ...overview(), generatedAt: new Date(later).toISOString() }, 'Seers Market', later, async () => high + low, second);
    expect(discoverPrices(book, aged).rows[1].buy).toBe(210);
});

test('a large group of distinct accounts still cannot raise the saved ask by more than 60%', async () => {
    const data = overview();
    const rows: string[] = [];
    for (let i = 0; i < 9; i++) {
        data.accounts.push({ id: 500 + i, name: 'Shop' + i });
        data.selection.accountCount++;
        rows.unshift(purchase(i + 1, 500 + i, 'Player' + i, (10 + i) + ':00', 300));
    }
    const signals = await marketSignals(data, 'Seers Market', now, async () => rows.join(''));
    const [[, bid]] = signals.prices;
    expect(Math.ceil(bid * 102 / 100)).toBe(160);
    expect(discoverPrices(book, signals).rows[0]).toMatchObject({ buy: 60, sell: 160 });
    const invalid: typeof signals = { ...signals, prices: [[314, 2000000000, 0, 900]] };
    expect(discoverPrices(book, invalid).rows[0].sell).toBe(160);
});

test('two markets can confirm a new price far above the saved ask or a smaller move', async () => {
    for (const [low, high, expected] of [[200, 230, 110], [102, 111, 105], [200, 500, 100]]) {
        const rows = purchase(2, 123, 'Alice', '22:10', high) + purchase(1, 3233, 'Bob', '22:00', low);
        const signals = await marketSignals(overview(), 'Seers Market', now, async () => rows);
        expect(discoverPrices(book, signals).rows[0]).toMatchObject({ buy: 60, sell: expected });
    }
});

test('one quick resale can protect the ask once, even on a thin market', async () => {
    const sale = localTrade(1, 'Bob_Smith').replace('23:59', '23:45');
    const first = await marketSignals(overview(), 'Seers Market', now, async () => sale);
    const resale = purchase(2, 123, 'bob%20smith', '23:45', 900);
    const next = await marketSignals(overview(), 'Seers Market', now, async () => resale + sale, first);
    expect(discoverPrices(book, next).rows[0]).toMatchObject({ buy: 60, sell: 110 });
    expect(discoverPrices(book, next, () => 0).rows[0]).toMatchObject({ buy: 60, sell: 110 });
    const repeat = purchase(3, 123, 'Bob_Smith', '23:48', 800);
    const replay = await marketSignals(overview(), 'Seers Market', now, async () => repeat + resale + sale, next);
    expect(discoverPrices(book, replay)).toEqual(discoverPrices(book, next));
    const unrelated = purchase(4, 123, 'Dave', '23:52', 120);
    const after = await marketSignals(overview(), 'Seers Market', now, async () => unrelated + repeat, replay);
    expect(discoverPrices(book, after)).toEqual(discoverPrices(book, next));
    for (const other of [
        resale.replace('23:45', '23:44'), resale.replace('23:45', '23:56'), resale.replace('bob%20smith', 'Alice'),
        resale.replace('1,000 from', '2,000 from'), resale.replace('900,000 coins', '90,000 coins')
    ]) {
        const signals = await marketSignals(overview(), 'Seers Market', now, async () => other + sale);
        expect(discoverPrices(book, signals)).toEqual(book);
    }
});

function datedTrade(id: number, price: number, name: string, date: string, buy = false, maker = 795) {
    return trade(id, price, buy, maker, '', name).replace('blankrune', 'feather').replace('12-26 23:59', date);
}

function trend(price: number, buy = false, makers = [795, 795, 795]) {
    return datedTrade(3, price, 'Carol', '12-26 23:00', buy, makers[2]) +
        datedTrade(2, price, 'Bob', '12-26 09:00', buy, makers[1]) +
        datedTrade(1, price, 'Alice', '12-25 21:00', buy, makers[0]);
}

type Feed = Awaited<ReturnType<typeof readSignals>>;
function refresh(html: string, previous?: Feed, time = now, base = book) {
    return readSignals({ ...overview(), generatedAt: new Date(time).toISOString() }, 'Seers Market', time, async () => html,
        previous && JSON.parse(JSON.stringify(previous)), new Set(), base);
}

test('learns from sustained sales once, survives restart and keeps the baseline after all trades expire', async () => {
    const sales = trend(130);
    const first = await refresh(sales);
    expect(discoverPrices(book, first).rows[0]).toMatchObject({ buy: 66, sell: 110 });
    expect(first.activity?.[0].buyers).toBe(2);
    const replay = await refresh(sales, first);
    expect(discoverPrices(book, replay)).toEqual(discoverPrices(book, first));
    const later = await refresh(datedTrade(4, 500, 'Dan', '12-28 23:00') + sales, replay, now + 2 * 86400000);
    expect(discoverPrices(book, later)).toEqual(discoverPrices(book, first));
    const aged = await refresh(datedTrade(4, 500, 'Dan', '12-28 23:00'), later, now + 10 * 86400000);
    expect(aged.activity).toEqual([]);
    expect(discoverPrices(book, aged)).toEqual(discoverPrices(book, first));
    expect(book.rows[0]).toMatchObject({ buy: 60, sell: 100 });
});

test('requires independent sustained support and resists a lone extreme price', async () => {
    for (const html of [trend(130).replace('Alice', 'Carol'), trend(130).replace('12-25', '12-26'),
        trend(100).replace('100,000 coins', '900,000 coins'), trend(200, true, [123, 3233, 123])]) {
        const signals = await refresh(html);
        expect(discoverPrices(book, { ...signals, prices: [] })).toEqual(book);
    }
});

test('learns cheaper supply and lower sale prices while protecting cost and spread', async () => {
    expect(discoverPrices(book, await refresh(trend(40, true))).rows[0]).toMatchObject({ buy: 54, sell: 100 });
    expect(discoverPrices(book, await refresh(trend(80))).rows[0]).toMatchObject({ buy: 60, sell: 90 });
    const costly = datedTrade(4, 95, 'Dan', '12-26 23:40', true) + trend(70);
    expect(discoverPrices(book, await refresh(costly)).rows[0]).toMatchObject({ buy: 60, sell: 100 });
});

test('manual edits override learned prices and old fills cannot immediately undo them', async () => {
    const learned = await refresh(trend(130));
    const edited = { ...book, rows: [{ ...book.rows[0], sell: 105 }] };
    expect(discoverPrices(edited, learned)).toEqual(edited);
    const reloaded = await refresh(trend(130), learned, now, edited);
    expect(discoverPrices(edited, reloaded)).toEqual(edited);
    expect(discoverPrices({ ...book, name: 'Second' }, learned).rows).toEqual(book.rows);
});

test('the newest trade must confirm the direction of the longer trend', async () => {
    const rebound = datedTrade(4, 105, 'Dan', '12-26 23:30') + trend(80);
    expect(discoverPrices(book, await refresh(rebound))).toEqual(book);
    const stable = datedTrade(4, 100, 'Dan', '12-26 23:30') + trend(130);
    expect(discoverPrices(book, await refresh(stable))).toEqual(book);
});

test('only new evidence over another day can advance a second step', async () => {
    const first = await refresh(trend(150));
    const newer = datedTrade(6, 150, 'Dan', '12-28 12:00') + datedTrade(5, 150, 'Erin', '12-28 00:00') +
        datedTrade(4, 150, 'Fred', '12-27 09:00');
    const next = await refresh(newer, first, now + 2 * 86400000);
    expect(discoverPrices(book, next).rows[0]).toMatchObject({ buy: 72, sell: 121 });
});

test('independent outside purchases can raise the lasting ask but never the bid', async () => {
    const data = overview();
    data.accounts.push({ id: 456, name: 'Third' });
    data.selection.accountCount++;
    const signals = await readSignals(data, 'Seers Market', now, async () => trend(200, true, [123, 3233, 456]), undefined, undefined, book);
    expect(discoverPrices(book, { ...signals, prices: [] }).rows[0]).toMatchObject({ buy: 60, sell: 110 });
});

test('unrelated outside prices cannot confirm one another for a permanent move', async () => {
    const data = overview();
    data.accounts.push({ id: 456, name: 'Third' });
    data.selection.accountCount++;
    const history = trend(200, true, [123, 3233, 456]).replace('200,000 coins', '800,000 coins');
    const signals = await readSignals(data, 'Seers Market', now, async () => history, undefined, undefined, book);
    expect(discoverPrices(book, signals)).toEqual(book);
});

test('short-term changes are calculated from learned prices and respect disabled sides', async () => {
    const signals = await refresh(trend(130));
    expect(discoverPrices(book, signals, () => 0).rows[0]).toMatchObject({ buy: 75, sell: 143 });
    const locked = { ...book, rows: [{ ...book.rows[0], buying: false, selling: false }] };
    expect(discoverPrices(locked, signals, () => 0)).toEqual(locked);
});
