import type { PriceBook } from '../../api/market/priceBook.js';
import { resolvePrices, rowValid } from '../../api/market/prices.js';

export interface Activity {
    item: number;
    bought: number;
    sold: number;
    cost: number;
    realized: number;
    buyers: number;
    sellers: number;
}

export interface Baseline {
    book: string;
    rows: { item: number; savedBuy: number; savedSell: number; buy: number; sell: number; through: number }[];
}

export interface MarketSignals {
    at: number;
    prices: [id: number, supportedBuy: number, lowestSell: number, raisePercent?: number][];
    activity?: Activity[];
    baseline?: Baseline;
}

export const SIGNAL_KEY = 'market-signals-v1';
export const STALE_MS = 5 * 60_000;
export const MAX_OUTSIDE_RAISE = 60;

export function outsideAskLimit(sell: number, raisePercent: number): number {
    return Math.floor(sell * (100 + Math.min(raisePercent, MAX_OUTSIDE_RAISE)) / 100);
}

function localPrices(buy: number, sell: number, stock: number, cap: number, flow: Activity) {
    const { bought, sold, cost, realized, buyers, sellers } = flow;
    if (sold > bought && stock < 2 * sold) {
        const demand = (sold - bought) / (sold + bought) * (1 - stock / (2 * sold));
        const raise = buyers >= 2 ? 0.30 : 0.10;
        const bid = buyers >= 2 ? Math.floor(Math.min(buy * (1 + 0.15 * demand), Math.min(realized, sell) * 0.9)) : buy;
        const ask = Math.round(Math.min(sell * (1 + raise * demand), realized * (1 + raise)));
        return { buy: Math.max(buy, bid), sell: Math.max(sell, ask) };
    }
    if (bought > sold && stock > 3 * sold && bought >= stock * 0.05) {
        const excess = (bought - sold) / (bought + sold) * Math.min(1, 2 * stock / Math.max(1, cap), 1 - 3 * sold / stock);
        const bid = Math.round(buy * (1 - 0.25 * excess));
        const floor = Math.ceil(Math.max(cost, buy) * 1.05);
        const ask = sellers >= 2 || stock >= cap ? Math.max(floor, Math.round(sell * (1 - 0.15 * excess))) : sell;
        return { buy: Math.max(1, bid), sell: Math.min(sell, ask) };
    }
    return { buy, sell };
}

export function learnedBook(base: PriceBook, baseline?: Baseline): PriceBook {
    if (!baseline || baseline.book !== base.name) return base;
    const learned = new Map(baseline.rows.map(row => [row.item, row]));
    return { ...base, rows: base.rows.map(row => {
        const anchor = learned.get(row.id);
        if (!anchor || !rowValid(base, row)) return row;
        const saved = resolvePrices(base, row);
        if (saved.buy !== anchor.savedBuy || saved.sell !== anchor.savedSell) return row;
        const buy = row.buying ? anchor.buy : saved.buy;
        const sell = row.selling ? anchor.sell : saved.sell;
        if (!Number.isSafeInteger(buy) || !Number.isSafeInteger(sell) || buy < 1 || sell <= buy || sell > 2147483647) return row;
        return buy === saved.buy && sell === saved.sell ? row : { ...row, buy, sell };
    }) };
}

export function discoverPrices(saved: PriceBook, signals: MarketSignals, held?: (id: number) => number): PriceBook {
    if (!Number.isSafeInteger(signals.at) || signals.at <= 0 || !Array.isArray(signals.prices)) throw new Error('Invalid market update');
    const base = learnedBook(saved, signals.baseline);
    const prices = new Map<number, [number, number, number]>();
    for (const [id, bid, ask, raisePercent = 0] of signals.prices) {
        if (!Number.isInteger(id) || id < 0 || prices.has(id) || !Number.isSafeInteger(raisePercent) || raisePercent < 0 ||
            ![bid, ask].every(p => Number.isFinite(p) && p >= 0 && p <= 2147483647)) {
            throw new Error('Invalid market price');
        }
        prices.set(id, [bid, ask, raisePercent]);
    }
    const activity = new Map<number, Activity>();
    for (const flow of signals.activity ?? []) {
        const { item, bought, sold, cost, realized, buyers, sellers } = flow;
        if (![item, buyers, sellers].every(n => Number.isSafeInteger(n) && n >= 0) ||
            ![bought, sold, cost, realized].every(n => Number.isFinite(n) && n >= 0) || activity.has(item) ||
            (bought && !cost) || (sold && !realized)) throw new Error('Invalid market activity');
        activity.set(item, flow);
    }
    const rows = base.rows.map(row => {
        const ref = prices.get(row.id);
        const flow = activity.get(row.id);
        if ((!ref && !flow) || !rowValid(base, row)) return row;
        const [bid, ask, raisePercent] = ref ?? [0, 0, 0];
        const { buy, sell } = resolvePrices(base, row);
        const local = flow && held ? localPrices(buy, sell, held(row.id), row.cap, flow) : { buy, sell };
        const nextBuy = row.buying ? Math.max(1, Math.min(local.buy, ask ? Math.floor(ask * 98 / 100) : Infinity)) : buy;
        const outside = raisePercent ? Math.min(outsideAskLimit(sell, raisePercent), Math.ceil(bid * 102 / 100)) : 0;
        const nextSell = row.selling ? Math.max(local.sell, outside) : sell;
        if (buy === nextBuy && sell === nextSell) return row;
        return { ...row, buy: nextBuy, sell: Math.min(2147483647, nextSell) };
    });
    return { ...base, rows };
}
