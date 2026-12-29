import type { SellIntent } from '../../api/market/appraise.js';
import { displayName, resolveByName, type Catalog } from '../../api/market/catalog.js';
import type { Candidate } from '../../api/market/chatProtocol.js';
import type { PriceBook, PriceRow } from '../../api/market/priceBook.js';
import { resolvePrices, rowValid, tradeRow } from '../../api/market/prices.js';
import { resolveSet, setVariants, type MarketSet } from '../../api/market/sets.js';
import { salePrice, saleQuantity, saleStock } from '../../api/market/saleIntent.js';

/** A chat request naming what the customer wants to buy. Carries no price and no reservation. */
export type Intent = SellIntent & {
    customer: string;
    askedAtMs: number;
    /** Set once the clock has been restarted, so a request cannot be kept alive for ever. */
    renewed?: boolean;
    /** Bank trips that came back with none of it. */
    misses?: number;
}

/** The window in flight. Everything here dies with the window. */
export interface Window {
    customer: string;
    openedAtMs: number;
    /** Consecutive beats where the customer's side has not moved. */
    stillBeats: number;
    /** How many times the bot has changed its own side. */
    reOffers: number;
    /** Signature of the customer's side last beat. */
    lastSig: string;
    /** True once the modal has been seen open on this client. */
    sawOpen: boolean;
    /** Set the moment the bot accepts, and checked again on the confirm screen. */
    accepted: { give: Map<number, number>; get: Map<number, number> } | null;
    expectedReceipt?: { id: number; expected: number }[];
    /** Consecutive beats spent waiting on the customer to put their side up. */
    waited: number;
}

/** Bank once free slots drop this low, so a purchase always has room to land. */
export const FREE_SLOT_FLOOR = 4;

function key(name: string): string {
    return name.trim().toLowerCase();
}

/** Chat intents, cooldowns, and the one open window. */
// Why: the server permits one trade window per player, so the window is the transaction lock.
export class Desk {
    private intents = new Map<string, Intent>();
    private cooldowns = new Map<string, number>();
    private window: Window | null = null;

    constructor(private readonly intentCap: number) {}

    // Intents.

    remember(intent: Intent): void {
        const k = key(intent.customer);
        this.intents.delete(k);
        this.intents.set(k, intent);
        while (this.intents.size > this.intentCap) {
            const oldest = this.intents.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            this.intents.delete(oldest);
        }
    }

    intentFor(customer: string, nowMs: number, ttlMs: number): Intent | null {
        const i = this.intents.get(key(customer));
        if (!i || nowMs - i.askedAtMs > ttlMs) {
            return null;
        }
        return i;
    }

    forget(customer: string): void {
        this.intents.delete(key(customer));
    }

    /** Restart an intent's clock, for the moment the customer is told the goods are ready. */
    // Why: do not charge bank and window wait time against the customer's intent.
    renew(customer: string, nowMs: number): void {
        const i = this.intents.get(key(customer));
        // Restart once; repeated shop announcements must not keep an intent alive forever.
        if (i && i.renewed !== true) {
            i.askedAtMs = nowMs;
            i.renewed = true;
        }
    }

    pruneIntents(nowMs: number, ttlMs: number, present?: ReadonlySet<string>): void {
        for (const [k, i] of this.intents) {
            if (nowMs - i.askedAtMs > ttlMs || (present && !present.has(k))) {
                this.intents.delete(k);
            }
        }
    }

    /** Cut an order down to what the shop managed to get, so it stops trying to top it up. */
    // Why: cap the order to available stock so Restock can leave the bank.
    limitTo(customer: string, qty: number): void {
        const i = this.intents.get(key(customer));
        if (i && qty > 0 && qty < i.maxQty) {
            i.maxQty = qty;
        }
    }

    /** Count a bank trip that fetched none of it, and say whether to give up on the order. */
    // Why: drop an unfillable oldest intent so later customers can advance.
    missedStock(customer: string, limit: number): boolean {
        const i = this.intents.get(key(customer));
        if (!i) {
            return false;
        }
        i.misses = (i.misses ?? 0) + 1;
        return i.misses >= limit;
    }

    /** The oldest live intent, which is whose goods the bot fetches next. */
    nextIntent(nowMs: number, ttlMs: number): Intent | null {
        for (const i of this.intents.values()) {
            if (nowMs - i.askedAtMs <= ttlMs) {
                return i;
            }
        }
        return null;
    }

    intentCount(): number {
        return this.intents.size;
    }

    discardRepriced(before: PriceBook, after: PriceBook): string[] {
        const customers: string[] = [];
        for (const [name, intent] of this.intents) {
            if (salePrice(before, intent) === salePrice(after, intent)) continue;
            this.intents.delete(name);
            customers.push(intent.customer);
        }
        return customers;
    }

    /** Drop everything the desk is holding: what was asked for, who is waiting out a cooldown, and the window. */
    // Reset every desk state to recover from an unusable trade flow.
    clear(): void {
        this.intents.clear();
        this.cooldowns.clear();
        this.window = null;
    }

    // Trade window.

    open(customer: string, nowMs: number): Window {
        this.window = { customer, openedAtMs: nowMs, stillBeats: 0, reOffers: 0, lastSig: '', sawOpen: false, accepted: null, waited: 0 };
        return this.window;
    }

    current(): Window | null {
        return this.window;
    }

    close(): void {
        this.window = null;
    }

    /** True once the window has run past its deadline. */
    expired(nowMs: number, windowMs: number): boolean {
        return this.window !== null && nowMs - this.window.openedAtMs > windowMs;
    }

    // Cooldowns.

    cool(customer: string, untilMs: number): void {
        this.cooldowns.set(key(customer), untilMs);
    }

    onCooldown(customer: string, nowMs: number): boolean {
        const until = this.cooldowns.get(key(customer));
        if (until === undefined) {
            return false;
        }
        if (nowMs > until) {
            this.cooldowns.delete(key(customer));
            return false;
        }
        return true;
    }
}

/** How the beat should move, given what the window looks like now. */
export type Beat =
    | { do: 'offer'; reason: string }
    | { do: 'wait'; reason: string }
    | { do: 'accept' }
    | { do: 'give-up'; reason: string };

/** One beat of an open window, as a pure decision. */
// Why: wait for a stable customer side because any change resets both accepts.
export function decideBeat(input: {
    theirSig: string;
    window: Window;
    oweMatched: boolean;
    wantMatched: boolean;
    oweAnything: boolean;
    /** The owed side comes from what they asked for rather than from their side of the window. */
    oweFixed: boolean;
    stillBeatsNeeded: number;
    reOfferCap: number;
    /** Beats of waiting on them before the window is given back. */
    waitCap: number;
}): Beat {
    const beat = beatFor(input);
    // Why: cap idle customer time because one open window blocks every customer behind it.
    if (beat.do === 'wait' && input.window.waited >= input.waitCap) {
        return { do: 'give-up', reason: 'you left your side up too long' };
    }
    return beat;
}

function beatFor(input: {
    theirSig: string;
    window: Window;
    oweMatched: boolean;
    wantMatched: boolean;
    oweAnything: boolean;
    oweFixed: boolean;
    stillBeatsNeeded: number;
    reOfferCap: number;
}): Beat {
    // Why: a sale owes what the customer asked for, which nothing on their side changes, so the goods go up the beat the window opens rather than after their coins have settled; the money is still what the accept is judged on.
    if (input.oweFixed && input.oweAnything && !input.oweMatched) {
        return input.window.reOffers >= input.reOfferCap
            ? { do: 'give-up', reason: 'too many changes in one trade' }
            : { do: 'offer', reason: 'the goods asked for do not depend on their side' };
    }
    if (input.theirSig !== input.window.lastSig) {
        return { do: 'wait', reason: 'their side moved' };
    }
    if (input.window.stillBeats < input.stillBeatsNeeded) {
        return { do: 'wait', reason: 'settling' };
    }
    if (!input.oweAnything) {
        return { do: 'wait', reason: 'nothing to trade yet' };
    }
    if (!input.oweMatched) {
        return input.window.reOffers >= input.reOfferCap
            ? { do: 'give-up', reason: 'too many changes in one trade' }
            : { do: 'offer', reason: 'my side does not match what I owe' };
    }
    // Why: a sale is x * y = z, so short money is not a smaller deal, it is not the deal.
    if (!input.wantMatched) {
        return { do: 'wait', reason: 'their side is not the deal yet' };
    }
    return { do: 'accept' };
}

/** Stable signature of a trade side, so "unchanged" is decidable. */
export function sideSignature(side: ReadonlyMap<number, number>): string {
    return [...side].sort((a, b) => a[0] - b[0]).map(([id, n]) => `${id}x${n}`).join(',');
}

export function advertiseDue(lastMs: number, nowMs: number, everySeconds: number): boolean {
    return everySeconds > 0 && nowMs - lastMs >= everySeconds * 1000;
}

/** A trade window that is not advancing: gone from the desk, or past the engagement timeout. */
// Why: ServeWindow outranks Listen and only Listen calls dropExpired, so the engagement timeout cannot fire while the window is open. A customer who opens the confirm screen and walks away holds Trade.active() forever, and without this the shop would report that as progress and never be rescued.
export function tradeIsStalled(tradeActive: boolean, hasWindow: boolean, windowExpired: boolean): boolean {
    return tradeActive && (!hasWindow || windowExpired);
}

export function shouldSettle(freeSlots: number, packCoins: number, coinFloor: number, saleReady = false): boolean {
    return (!saleReady && freeSlots <= FREE_SLOT_FLOOR) || packCoins > coinFloor;
}

// Why: a reset is what an operator reaches for when the shop is wedged, so it owes a trip whatever the pack looks like and Settle's deposit takes everything.
/** Whether a bank trip is owed: no room, takings over the float, or a reset asked for one. */
export function settleDue(freeSlots: number, packCoins: number, coinFloor: number, forced: boolean, saleReady = false): boolean {
    return forced || shouldSettle(freeSlots, packCoins, coinFloor, saleReady);
}

// Why: OpenWindow holds every window while a trip is due, so an order that held Settle back waited on a window that could not open: the customer who bought the cap and asked again had the goods fetched and no window, with the takings still in the pack. A live order now delays only a float top-up.
/** Whether Settle takes the tick: a due trip always, a float top-up only while no order is live. */
export function settleRuns(input: { due: boolean; floatShort: boolean; orderLive: boolean }): boolean {
    return input.due || (input.floatShort && !input.orderLive);
}

// Why: a sale in progress has its goods fetched for one customer, and a window opened with anyone else meanwhile takes their stock into the same pack; the sale's customer is the only request answered until it settles or lapses.
/** The requests a window may open with: the sale's customer alone while a sale is live, every request otherwise. */
export function windowCandidates(requests: readonly string[], saleCustomer: string | null): string[] {
    if (saleCustomer === null) {
        return [...requests];
    }
    return requests.filter(name => key(name) === key(saleCustomer));
}

// Why: goods bought sit in the pack until a trip, and the operator wants them in the bank before the next customer, whatever room is left; a buy is the side where the shop's coins went out.
/** Whether a completed trade owes a bank trip: the shop bought something. */
export function buyOwesSettle(give: ReadonlyMap<number, number>, coinId: number): boolean {
    return give.has(coinId);
}

// Why: OpenWindow runs above Settle, so a queue of customers dumping goods kept it opening windows on a pack with no room to take any and the shop never reached the bank; it yields the tick once a trip is due, though a bank it cannot reach must not shut the shop, so a backed-off bank leaves it serving.
/** Whether the next window should wait for a bank trip. */
export function bankBeforeServing(freeSlots: number, packCoins: number, coinFloor: number, bankReady: boolean, forced = false, saleReady = false): boolean {
    return bankReady && settleDue(freeSlots, packCoins, coinFloor, forced, saleReady);
}

/** Coins worth going to the bank for: the gap up to the float, capped at what the bank holds. */
export function floatShortfall(packCoins: number, bankCoins: number, coinFloor: number): number {
    return Math.max(0, Math.min(coinFloor, packCoins + bankCoins) - packCoins);
}

/** New chat lines since the last read, oldest-first. Both arrays are signatures, newest-first. */
// Why: marking the place with only the newest signature loses a verbatim repeat, since the mark and the new line look identical, so a customer who says the same thing twice is heard once.
export function freshChatLines(prev: readonly string[], now: readonly string[]): string[] {
    if (prev.length === 0 || now.length === 0) {
        return [];
    }

    for (let shift = 0; shift < now.length; shift++) {
        let aligned = true;
        for (let i = 0; i < prev.length && shift + i < now.length; i++) {
            if (now[shift + i] !== prev[i]) {
                aligned = false;
                break;
            }
        }
        if (aligned) {
            return now.slice(0, shift).reverse();
        }
    }

    return [...now].reverse();
}

/** Per-player command budget. */
// Why: without one, fifty distinct item queries build a fifty-line outbound backlog and the shop visibly lags for everyone, at no cost to the flooder.
export class RateLimiter {
    private hits = new Map<string, number[]>();
    private penalised = new Map<string, number>();

    constructor(
        private readonly max: number,
        private readonly windowMs: number,
        private readonly penaltyMs: number
    ) {}

    allow(name: string, nowMs: number): boolean {
        const k = key(name);
        const until = this.penalised.get(k);
        if (until !== undefined) {
            if (nowMs <= until) {
                return false;
            }
            this.penalised.delete(k);
            this.hits.delete(k);
        }

        const recent = (this.hits.get(k) ?? []).filter(t => nowMs - t < this.windowMs);
        if (recent.length >= this.max) {
            this.penalised.set(k, nowMs + this.penaltyMs);
            this.hits.delete(k);
            return false;
        }

        recent.push(nowMs);
        this.hits.set(k, recent);
        return true;
    }
}

/** What a quote request names, before any reply is composed. */
export type QuoteTarget =
    | { kind: 'miss'; answer: boolean }
    | { kind: 'ambiguous'; candidates: Candidate[] }
    | { kind: 'hit'; id: number; name: string }
    | { kind: 'set'; set: MarketSet };

/** Resolve a customer's words against the side of the book they are asking about. */
// Why: an implied count means the line may be ordinary chat opening with "buy", so it has to name an item outright, and a miss goes unanswered instead of quoting back at every passing sentence.
export function resolveQuote(input: {
    cat: Catalog;
    book: PriceBook;
    query: string;
    side: 'buying' | 'selling';
    qtyImplied: boolean;
    held?: (id: number) => number;
    requested?: number;
}): QuoteTarget {
    const { cat, book, query, side, qtyImplied } = input;
    const requestedSet = side === 'selling' ? resolveSet(query) : null;
    if (requestedSet) {
        let best: MarketSet | undefined;
        let bestQty = -1;
        for (const set of setVariants(requestedSet)) {
            const intent = { set, maxQty: input.requested ?? Infinity };
            const price = salePrice(book, intent);
            if (price === null || !set.itemIds.every(id => cat.byId.has(id))) continue;
            const stock = input.held ? saleStock(intent, input.held) : Infinity;
            const qty = saleQuantity(intent.maxQty, stock, price, book.maxTradeValue);
            if (qty > bestQty) {
                best = set;
                bestQty = qty;
            }
        }
        return best ? { kind: 'set', set: best } : { kind: 'miss', answer: !qtyImplied };
    }
    const candidates = resolveByName(cat, query, { exactOnly: qtyImplied }).filter(r => tradeRow(book, r.id, side) !== null);
    if (candidates.length === 0) {
        return { kind: 'miss', answer: !qtyImplied };
    }
    if (candidates.length > 1) {
        return {
            kind: 'ambiguous',
            candidates: candidates.map(c => ({
                id: c.id,
                name: displayName(cat, c.id),
                base: c.name,
                word: cat.aliases.get(c.id)?.words[0] ?? null
            }))
        };
    }
    return { kind: 'hit', id: candidates[0].id, name: displayName(cat, candidates[0].id) };
}


/** Which rows a listing command reads out, and why the answer came back empty. */
// Why: a row the shop holds none of is not a quote worth sending a customer to, and an empty book is a different problem from an empty shelf, since only one of them fixes itself.
export function listedRows(input: {
    book: PriceBook;
    side: 'both' | 'buy' | 'sell';
    stocked: (id: number) => number;
}): { rows: PriceRow[]; empty: 'no-book' | 'no-stock' | null } {
    const { book, side, stocked } = input;
    const listed = book.rows.filter(
        r => rowValid(book, r) && (side === 'buy' ? r.buying : side === 'sell' ? r.selling : r.buying || r.selling)
    );
    const rows = listed.filter(r => {
        const held = stocked(r.id);
        if (side === 'buy') return r.buying && held < r.cap;
        if (side === 'sell') return r.selling && held > 0;
        return (r.buying && held < r.cap) || (r.selling && held > 0);
    });
    if (rows.length > 0) {
        return { rows, empty: null };
    }
    return { rows, empty: listed.length === 0 ? 'no-book' : 'no-stock' };
}

/** Prices a row advertises, after applying the stock/cap gates for each side. */
export function advertisedRows(input: {
    book: PriceBook;
    stocked: (id: number) => number;
}): { id: number; buy?: number; sell?: number }[] {
    const out: { id: number; buy?: number; sell?: number }[] = [];
    for (const row of input.book.rows) {
        if (!rowValid(input.book, row)) continue;
        const held = input.stocked(row.id);
        const { buy, sell } = resolvePrices(input.book, row);
        const entry: { id: number; buy?: number; sell?: number } = { id: row.id };
        if (row.buying && held < row.cap) entry.buy = buy;
        if (row.selling && held > 0) entry.sell = sell;
        if (entry.buy !== undefined || entry.sell !== undefined) out.push(entry);
    }
    return out;
}

export interface AdvertisedRow {
    id: number;
    buy: number | null;
    sell: number | null;
}

/** Parse a `Trading: Iron ore 18-22, Yew logs 18-x` style public advert. */
export function parseTradingAdvertisement(text: string, cat: Catalog): AdvertisedRow[] {
    const matched = /^trading:\s*(.+)$/i.exec(text.trim());
    if (!matched) return [];
    const out: AdvertisedRow[] = [];
    const seen = new Set<number>();
    // Why: chat displays grouped prices like 1,000-1,200; only commas between digit groups are part of a number.
    const body = matched[1]!.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '');
    for (const raw of body.split(',')) {
        const entry = raw.trim();
        if (entry.length === 0) continue;
        let name = '';
        let buy: number | null = null;
        let sell: number | null = null;
        let m = /^(.+?)\s+([\d,]+)\s*-\s*x$/i.exec(entry);
        if (m) {
            name = m[1]!;
            buy = Number(m[2]!.replace(/,/g, ''));
        } else if ((m = /^(.+?)\s+x\s*-\s*([\d,]+)$/i.exec(entry))) {
            name = m[1]!;
            sell = Number(m[2]!.replace(/,/g, ''));
        } else if ((m = /^(.+?)\s+([\d,]+)\s*-\s*([\d,]+)$/i.exec(entry))) {
            name = m[1]!;
            buy = Number(m[2]!.replace(/,/g, ''));
            sell = Number(m[3]!.replace(/,/g, ''));
        } else {
            continue;
        }
        if (!Number.isSafeInteger(buy ?? 1) || !Number.isSafeInteger(sell ?? 1)) continue;
        if ((buy !== null && buy <= 0) || (sell !== null && sell <= 0)) continue;
        if (buy !== null && sell !== null && sell <= buy) continue;
        const hits = resolveByName(cat, name, { exactOnly: true });
        if (hits.length !== 1) continue;
        const id = hits[0]!.id;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, buy, sell });
    }
    return out;
}

export interface CompetitorQuote {
    seller: string;
    atMs: number;
    rows: AdvertisedRow[];
}

export interface ClearOpportunity {
    seller: string;
    side: 'buy' | 'sell';
    itemId: number;
    qty: number;
    price: number;
}

export const CLEAR_QUOTE_TTL_MS = 5 * 60_000;

/** Crossed quotes where another marketmaker is cheaper to buy from or pays more to sell to. */
export function clearOpportunities(input: {
    book: PriceBook;
    quotes: Iterable<CompetitorQuote>;
    nowMs: number;
    ttlMs: number;
    held: (id: number) => number;
    coins: number;
    maxTradeValue: number;
    self?: string;
    blocked?: (seller: string) => boolean;
}): ClearOpportunity[] {
    const rows = new Map(input.book.rows.map(row => [row.id, row]));
    const self = (input.self ?? '').trim().toLowerCase();
    const out: { opp: ClearOpportunity; edge: number }[] = [];
    const seen = new Set<string>();
    for (const quote of input.quotes) {
        const seller = quote.seller.trim();
        const keySeller = seller.toLowerCase();
        if (seller.length === 0 || keySeller === self || input.blocked?.(seller)) continue;
        if (!Number.isSafeInteger(quote.atMs) || quote.atMs <= 0 || input.nowMs - quote.atMs > input.ttlMs) continue;
        for (const advertised of quote.rows) {
            const row = rows.get(advertised.id);
            if (!row || !rowValid(input.book, row)) continue;
            const held = Math.max(0, input.held(row.id));
            const { buy: ourBuy, sell: ourSell } = resolvePrices(input.book, row);
            const key = `${keySeller}|${advertised.id}`;
            if (advertised.sell !== null && row.buying && held < row.cap && advertised.sell < ourBuy) {
                const qty = Math.min(
                    row.cap - held,
                    Math.floor(input.maxTradeValue / advertised.sell),
                    Math.floor(Math.max(0, input.coins) / advertised.sell)
                );
                if (qty > 0 && !seen.has(`${key}|buy`)) {
                    seen.add(`${key}|buy`);
                    out.push({
                        opp: { seller, side: 'buy', itemId: row.id, qty, price: advertised.sell },
                        edge: (ourBuy - advertised.sell) * qty
                    });
                }
            }
            if (advertised.buy !== null && row.selling && held > 0 && advertised.buy > ourSell) {
                const qty = Math.min(held, Math.floor(input.maxTradeValue / advertised.buy));
                if (qty > 0 && !seen.has(`${key}|sell`)) {
                    seen.add(`${key}|sell`);
                    out.push({
                        opp: { seller, side: 'sell', itemId: row.id, qty, price: advertised.buy },
                        edge: (advertised.buy - ourSell) * qty
                    });
                }
            }
        }
    }
    return out
        .sort((a, b) => b.edge - a.edge || a.opp.seller.localeCompare(b.opp.seller) || a.opp.itemId - b.opp.itemId)
        .map(entry => entry.opp);
}

/** Approximate liquidation value: carried and banked cash plus stock at book mid. */
export function netWorth(book: PriceBook, cash: number, quantity: (id: number) => number): number {
    let total = Math.max(0, Math.trunc(cash));
    for (const row of book.rows) {
        if (!Number.isSafeInteger(row.mid) || row.mid <= 0) continue;
        const qty = Math.max(0, Math.trunc(quantity(row.id)));
        if (qty > 0) total += row.mid * qty;
    }
    return total;
}

export function worthChangePerHour(start: number, current: number, elapsedMs: number): number | null {
    return elapsedMs > 0 ? Math.round((current - start) * 3_600_000 / elapsedMs) : null;
}

/** One settled trade, kept so the paint can show what the shop has been doing. */
export interface Deal {
    atMs: number;
    customer: string;
    /** Which way the goods went. */
    kind: 'sold' | 'bought';
    itemId: number;
    count: number;
    /** Coins the shop took in, or paid out as a negative. */
    gp: number;
    /** More than one kind of item changed hands, so the headline item is only part of it. */
    mixed: boolean;
}

/** Read a settled window back as one deal, keyed on which side the coins were on. */
// Why: the shop's own side carries the coins when it is buying, so the direction is decidable without tracking who opened the window.
export function dealOf(input: {
    give: ReadonlyMap<number, number>;
    get: ReadonlyMap<number, number>;
    coinId: number;
    customer: string;
    atMs: number;
}): Deal | null {
    const { give, get, coinId, customer, atMs } = input;
    const paid = give.get(coinId) ?? 0;
    const took = get.get(coinId) ?? 0;
    const goods = [...(paid > 0 ? get : give)].filter(([id]) => id !== coinId);
    if (goods.length === 0) {
        return null;
    }
    const headline = goods.reduce((big, one) => (one[1] > big[1] ? one : big));
    return {
        atMs,
        customer,
        kind: paid > 0 ? 'bought' : 'sold',
        itemId: headline[0],
        count: headline[1],
        gp: paid > 0 ? -paid : took,
        mixed: goods.length > 1
    };
}

/** What the deals add up to, for the line under the log. */
export function dealTotals(deals: readonly Deal[]): { count: number; net: number; sold: number; bought: number } {
    let net = 0;
    let sold = 0;
    let bought = 0;
    for (const d of deals) {
        net += d.gp;
        if (d.kind === 'sold') {
            sold++;
        } else {
            bought++;
        }
    }
    return { count: deals.length, net, sold, bought };
}

function pad(text: string, width: number): string {
    return text.length >= width ? text.slice(0, width) : text + ' '.repeat(width - text.length);
}

function padStart(text: string, width: number): string {
    return text.length >= width ? text : ' '.repeat(width - text.length) + text;
}

/** One line of the deal log, in columns that line up down the list. */
export function dealLine(input: {
    clock: string;
    customer: string;
    kind: 'sold' | 'bought';
    count: number;
    item: string;
    gp: number;
    mixed: boolean;
}): string {
    const { clock, customer, kind, count, item, gp, mixed } = input;
    const arrow = kind === 'sold' ? '+' : '-';
    const what = `${padStart(count.toLocaleString('en-US'), 5)} ${item}${mixed ? ' +more' : ''}`;
    const money = `${gp >= 0 ? '+' : ''}${gp.toLocaleString('en-US')}`;
    return `${clock}  ${pad(customer, 12)} ${arrow} ${kind === 'sold' ? 'sold' : 'bght'} ${pad(what, 20)} ${padStart(money, 9)}`;
}

/** hh:mm:ss in the operator's own clock. */
export function clockOf(atMs: number): string {
    const d = new Date(atMs);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}
