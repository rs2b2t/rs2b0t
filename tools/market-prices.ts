import { homedir } from 'node:os';
import { join } from 'node:path';
import { sharedStorage } from '../desktop/shared-storage.cjs';
import { parseBooks, type PriceBook } from '../src/bot/api/market/priceBook.js';
import { resolvePrices, rowValid } from '../src/bot/api/market/prices.js';
import { learnedBook, type Baseline, MAX_OUTSIDE_RAISE, outsideAskLimit, SIGNAL_KEY, STALE_MS, type Activity, type MarketSignals } from '../src/bot/scripts/MarketMaker/discovery.js';

interface Overview {
    generatedAt: string;
    accounts: { id: number; name: string }[];
    selection: { accountCount: number; items: { id: number; slug: string }[] };
}

interface Fill {
    id: number;
    units: number;
    time: number;
    maker: number;
    customer: string;
    item: number;
    buy: boolean;
    price: number;
}

interface LocalTrade {
    id: number;
    time: number;
    item: number;
    customer: string;
    buy: boolean;
    units: number;
    gp: number;
}

interface Snapshot extends MarketSignals {
    version: 6;
    history: Fill[];
    cursor: number;
    fills: Fill[];
    local: LocalTrade[];
}

const normalize = (name: string) => name.toLowerCase().replace(/[_\s]+/g, ' ').trim();
const number = (text: string) => Number(text.replaceAll(',', ''));
const DAY = 86_400_000;

function activity(trades: LocalTrade[], at: number): Activity[] {
    const groups = new Map<number, LocalTrade[]>();
    for (const trade of trades) {
        if (!groups.has(trade.item)) groups.set(trade.item, []);
        groups.get(trade.item)!.push(trade);
    }
    return [...groups].map(([item, rows]) => {
        function side(buy: boolean) {
            const customers = new Map<string, number>();
            let units = 0;
            let total = 0;
            for (const trade of rows) {
                if (trade.buy !== buy) continue;
                const weight = at - trade.time < DAY / 4 ? 2.5 : 0.5;
                units += trade.units * weight;
                total += trade.gp * weight;
                customers.set(trade.customer, (customers.get(trade.customer) ?? 0) + trade.units * weight);
            }
            const participants = [...customers.values()].some(q => q > units * 0.9) ? 1 : customers.size;
            return { units, price: units ? total / units : 0, participants };
        }
        const supply = side(true);
        const demand = side(false);
        return { item, bought: supply.units, sold: demand.units, cost: supply.price, realized: demand.price,
            sellers: supply.participants, buyers: demand.participants };
    });
}

const STEP_PERCENT = 10;
const TEN_MINUTES = 10 * 60_000;

function quickResale(fill: Fill, local: LocalTrade[]): boolean {
    return local.some(t => !t.buy && t.item === fill.item && t.customer === fill.customer &&
        t.id < fill.id && t.time <= fill.time && fill.time - t.time <= TEN_MINUTES &&
        t.units === fill.units && t.gp < fill.price * fill.units);
}

function supportedBid(buys: Fill[], makers: Map<number, string>, sell: number, local: LocalTrade[]) {
    buys.sort((a, b) => a.time - b.time || a.id - b.id);
    let bid = 0;
    let raisePercent = 0;
    for (const floor of buys) {
        if (floor.price <= sell) continue;
        const used = new Set<string>();
        let last = -Infinity;
        let pairs = 0;
        for (const { maker, customer, time, price } of buys) {
            const market = makers.get(maker)!;
            if (price < floor.price || price > floor.price * 1.25 ||
                time - last < TEN_MINUTES || used.has(market) || used.has(customer)) continue;
            used.add(market);
            used.add(customer);
            last = time;
            pairs++;
        }
        const steps = Math.max(pairs - 1, quickResale(floor, local) ? 1 : 0);
        if (!steps) continue;
        const percent = Math.min(MAX_OUTSIDE_RAISE, steps * STEP_PERCENT);
        // Why: running clients add a 2% buffer to the published bid.
        const limit = Math.floor(outsideAskLimit(sell, percent) * 100 / 102);
        const supported = Math.min(limit, floor.price);
        if (supported > bid) {
            bid = supported;
            raisePercent = percent;
        }
    }
    return { bid, raisePercent };
}

function outsidePrices(fills: Fill[], makers: Map<number, string>, local: LocalTrade[], book?: PriceBook): MarketSignals['prices'] {
    const groups = new Map<number, { buys: Fill[]; ask: number }>();
    for (const fill of fills) {
        const group = groups.get(fill.item) ?? { buys: [], ask: 0 };
        if (fill.buy) group.buys.push(fill);
        else group.ask = Math.min(group.ask || Infinity, fill.price);
        groups.set(fill.item, group);
    }
    const saved = new Map(book?.rows.map(row => [row.id, resolvePrices(book, row).sell]));
    const prices: MarketSignals['prices'] = [];
    for (const [item, { buys, ask }] of groups) {
        const sell = saved.get(item);
        const { bid, raisePercent } = sell ? supportedBid(buys, makers, sell, local) : { bid: 0, raisePercent: 0 };
        if (bid) prices.push([item, bid, ask, raisePercent]);
        else if (ask) prices.push([item, 0, ask]);
    }
    return prices;
}

function confirmedPrice(rows: Fill[], reference: number, makers: Map<number, string>, self: number, at: number): number | undefined {
    if (rows.length < 3 || rows[0].time < at - DAY) return;
    const latest = rows[0].price;
    const direction = Math.sign(latest - reference);
    if (!direction) return;
    const used = new Set<string>();
    const prices: number[] = [];
    let last = Infinity;
    let low = latest;
    let high = latest;
    for (const trade of rows) {
        if (Math.sign(trade.price - reference) !== direction) continue;
        const market = makers.get(trade.maker)!;
        if (last - trade.time < DAY / 4 || used.has(trade.customer) || used.has(market)) continue;
        if (trade.maker !== self) {
            if (Math.max(high, trade.price) > Math.min(low, trade.price) * 1.25) continue;
            low = Math.min(low, trade.price);
            high = Math.max(high, trade.price);
            used.add(market);
        }
        used.add(trade.customer);
        prices.push(trade.price);
        last = trade.time;
    }
    if (prices.length < 3 || rows[0].time - last < DAY) return;
    prices.sort((a, b) => a - b);
    const median = (prices[Math.floor((prices.length - 1) / 2)] + prices[Math.floor(prices.length / 2)]) / 2;
    return direction > 0 ? Math.min(latest, median) : Math.max(latest, median);
}

function toward(price: number, target: number): number {
    const step = Math.max(1, Math.floor(price / 10));
    return Math.max(1, price - step, Math.min(2147483647, price + step, Math.round(target)));
}

function learn(book: PriceBook, previous: Baseline | undefined, history: Fill[], makers: Map<number, string>,
    self: number, at: number, cursor: number): Baseline {
    const switched = previous !== undefined && previous.book !== book.name;
    const anchors = new Map(previous?.rows.map(row => [row.item, row]));
    const groups = new Map<number, Fill[]>();
    for (const trade of history) {
        if (!groups.has(trade.item)) groups.set(trade.item, []);
        groups.get(trade.item)!.push(trade);
    }
    const rows: Baseline['rows'] = [];
    for (const row of book.rows) {
        const item = row.id;
        const prior = switched ? undefined : anchors.get(item);
        const trades = groups.get(item) ?? [];
        if ((!prior && !trades.length) || !rowValid(book, row)) continue;
        const { buy: savedBuy, sell: savedSell } = resolvePrices(book, row);
        const reset = switched || (prior && (prior.savedBuy !== savedBuy || prior.savedSell !== savedSell));
        const anchor = !reset && prior ? prior : { item, savedBuy, savedSell, buy: savedBuy, sell: savedSell, through: reset ? cursor : 0 };
        const fresh = trades.filter(t => t.id > anchor.through);
        if (fresh.length < 3) {
            rows.push(anchor);
            continue;
        }
        const local = fresh.filter(t => t.maker === self);
        const outside = fresh.filter(t => t.maker !== self);
        const sales = confirmedPrice(local.filter(t => !t.buy), anchor.sell, makers, self, at);
        const cost = confirmedPrice(local.filter(t => t.buy), anchor.buy, makers, self, at);
        const bid = confirmedPrice(outside.filter(t => t.buy), anchor.sell, makers, self, at);
        const ask = confirmedPrice(outside.filter(t => !t.buy), anchor.buy, makers, self, at);

        let sellTarget = sales ?? anchor.sell;
        if (bid !== undefined) sellTarget = Math.max(sellTarget, bid);
        let buyTarget = sales && sales > anchor.sell
            ? Math.max(anchor.buy, Math.min(sales * savedBuy / savedSell, sales * 0.9))
            : anchor.buy;
        if (cost !== undefined) buyTarget = Math.min(buyTarget, cost);
        if (ask !== undefined) buyTarget = Math.min(buyTarget, Math.floor(ask * 0.98));

        let sell = row.selling ? toward(anchor.sell, sellTarget) : savedSell;
        if (sell < anchor.sell) {
            const supply = trades.filter(t => t.maker === self && t.buy);
            const units = supply.reduce((n, t) => n + t.units, 0);
            const average = supply.reduce((n, t) => n + t.units * t.price, 0) / Math.max(1, units);
            sell = Math.max(sell, Math.min(anchor.sell, Math.ceil(Math.max(anchor.buy, average) * 1.05)));
        }
        let buy = row.buying ? toward(anchor.buy, buyTarget) : savedBuy;
        if (buy > anchor.buy) buy = Math.max(anchor.buy, Math.min(buy, Math.floor(sell * 0.9)));
        if (buy !== anchor.buy || sell !== anchor.sell) rows.push({ ...anchor, buy, sell, through: cursor });
        else rows.push(anchor);
    }
    return { book: book.name, rows };
}

export async function marketSignals(data: Overview, profile: string, now: number, page: (n: number) => Promise<string>, previous?: Snapshot, own = new Set<string>(), book?: PriceBook): Promise<Snapshot> {
    const at = Date.parse(data.generatedAt);
    const self = data.accounts.find(a => normalize(a.name) === normalize(profile))?.id;
    if (!Number.isFinite(at) || at > now + 60_000 || now - at > STALE_MS || !self ||
        data.selection.accountCount !== data.accounts.length || !data.selection.items.length) throw new Error('Missing or stale market overview');
    const items = new Map(data.selection.items.map(item => [item.slug, item.id]));
    const makers = new Map(data.accounts.map(a => [a.id, normalize(a.name)]));
    const excluded = new Set([...own, profile].map(normalize));
    if (previous?.version !== 6) previous = undefined;
    const week = new Map<string, Fill>();
    function add(fill: Fill) {
        const market = makers.get(fill.maker);
        if (!market || !fill.customer || market === fill.customer || excluded.has(fill.customer) ||
            (fill.maker !== self && excluded.has(market)) || fill.time < at - 7 * DAY) return;
        week.set(fill.id + '/' + fill.maker, fill);
    }
    let cursor = 0;
    for (let n = 1; ; n++) {
        if (n > 100) throw new Error('Trade history incomplete');
        const html = await page(n);
        const rows = [...html.matchAll(/<tr data-id="(\d+)" data-maker="(\d+)" data-other-market="(\d*)">([\s\S]*?)<\/tr>/g)];
        if (!rows.length || rows.length !== html.split('<tr data-id=').length - 1) throw new Error('Invalid trades page');
        let done = false;
        for (const [, id, seller, other, row] of rows) {
            const time = Date.parse((/title="([\d-]+ [\d:]+) UTC"/.exec(row)?.[1] ?? '').replace(' ', 'T') + 'Z');
            if (!Number.isFinite(time) || time > now + 60_000) throw new Error('Invalid trade time');
            cursor = Math.max(cursor, Number(id));
            if (Number(id) <= (previous?.cursor ?? 0) || time < at - 7 * DAY) { done = true; break; }
            const maker = Number(seller);
            const otherMarket = Number(other);
            if (otherMarket === self || (maker === self && otherMarket) || row.includes('mk-offer-items')) continue;
            const slug = /href="\/market\/item\/([^"]+)"/.exec(row)?.[1];
            const badge = /mk-badge-(buy|sell)" title="[^"]+? (?:bought|sold) ([\d,]+) (?:from|to) /.exec(row);
            const gp = [...row.matchAll(/title="([\d,]+) coins"/g)].at(-1);
            if (!slug || !badge || !gp) throw new Error('Unrecognized market trade');
            const item = items.get(slug);
            if (item === undefined) continue;
            const units = number(badge[2]);
            const coins = number(gp[1]);
            const price = coins / units;
            if (!Number.isFinite(price) || price <= 0 || price > 2147483647) throw new Error('Invalid trade price');
            const buy = badge[1] === 'buy';
            const user = /href="\/market\/user\/([^"]+)"/.exec(row)?.[1];
            const customer = otherMarket ? makers.get(otherMarket) : user && normalize(decodeURIComponent(user));
            const market = makers.get(maker);
            if (!customer || !market || excluded.has(customer) || market === customer) continue;
            add({ id: Number(id), units, time, maker, customer, item, buy, price });
            if (otherMarket) add({ id: Number(id), units, time, maker: otherMarket, customer: market, item, buy: !buy, price });
        }
        if (done || rows.length < 40) break;
    }
    if (previous && cursor < previous.cursor) throw new Error('Market history moved backwards');
    for (const fill of previous?.history ?? []) add(fill);
    const history = [...week.values()].sort((a, b) => b.time - a.time || b.id - a.id);
    const latest = new Map<string, Fill>();
    const local: LocalTrade[] = [];
    for (const fill of history) {
        if (fill.time < at - DAY) break;
        if (fill.maker === self) {
            const { id, time, item, customer, buy, units, price } = fill;
            local.push({ id, time, item, customer, buy, units, gp: Math.round(price * units) });
        } else {
            const key = [fill.maker, fill.item, fill.buy ? 'buy/' + fill.customer : fill.price].join('/');
            if (!latest.has(key)) latest.set(key, fill);
        }
    }
    const fills = [...latest.values()];
    const baseline = book ? learn(book, previous?.baseline, history, makers, self, at, cursor) : previous?.baseline;
    const prices = outsidePrices(fills, makers, local, book && learnedBook(book, baseline));
    return { version: 6, at, cursor, history, baseline, fills, local, activity: activity(local, at), prices };
}

async function load(path: string) {
    const response = await fetch('https://rs2b2t.com/market/' + path, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new Error(`Market feed HTTP ${response.status}`);
    return response;
}

if (import.meta.main) {
    const profile = process.argv[2];
    if (!profile || profile.includes(':')) throw new Error('Expected a market profile name');
    const dir = process.env.B0T_PROFILE_DIR ?? join(homedir(), 'Library/Application Support/rs2b0t-desktop');
    const store = sharedStorage(join(dir, 'Shared Storage'));
    const prefix = `rs2b0t:${profile}:`;
    const preview = process.argv.includes('--preview');
    if (!preview && store.getItem(prefix + 'set:MarketMaker:discoverPrices') !== 'true') process.exit(0);
    const key = prefix + SIGNAL_KEY;
    const previous = store.getItem(key);
    const own = new Set<string>();
    for (const key of store.keys()) {
        const name = /^rs2b0t:([^:]+):(?:set:|selectedScript$|creds$)/.exec(key)?.[1];
        if (name) own.add(normalize(name));
    }
    const bookName = store.getItem(prefix + 'set:MarketMaker:priceBook')?.trim().toLowerCase();
    const book = parseBooks(store.getItem(prefix + 'set:PriceBooks:books') ?? '[]').find(b => b.name.toLowerCase() === bookName);
    const overview = await (await load('overview.json')).json();
    const signals = await marketSignals(overview, profile, Date.now(), async n => (await load('trades?page=' + n)).text(),
        previous ? JSON.parse(previous) : undefined, own, book);
    if (preview) console.log(JSON.stringify(signals));
    else if (!previous || JSON.parse(previous).at < signals.at) store.compareAndSet(key, previous, JSON.stringify(signals));
}
