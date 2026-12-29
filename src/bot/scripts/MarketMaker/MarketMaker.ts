import { actions, reader } from '../../adapter/ClientAdapter.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { Bank } from '../../api/bank/Bank.js';
import { Banking } from '../../api/bank/Banking.js';
import { nearestBank } from '../../api/bank/BankLocations.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Trade } from '../../api/trade/Trade.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { PriceBooks } from '../../api/market/bookStore.js';
import { clientName, displayName, liveCatalog, notedId, resolveByName, unnotedId, type Catalog } from '../../api/market/catalog.js';
import {
    CHAT_LIMIT,
    formatAmbiguous,
    formatGp,
    formatPriceList,
    HELP_LINES,
    parseCommand,
    truncateChat
} from '../../api/market/chatProtocol.js';
import { Ledger } from '../../api/market/ledger.js';
import type { PriceBook } from '../../api/market/priceBook.js';
import { resolvePrices, rowValid } from '../../api/market/prices.js';
import { normaliseOffer, offerCovers, offersMatch } from '../../api/market/driveMarketTrade.js';
import { appraise, describeAppraisal, type Appraisal, type DeskState } from '../../api/market/appraise.js';
import { saleItems, saleName, salePrice, saleQuantity, saleStock, type SellIntent } from '../../api/market/saleIntent.js';
import type { OfferItem } from '../../api/market/quote.js';
import { sortBank } from '../../api/bank/bankSort.js';
import Tile from '../../geometry/Tile.js';
import { Paint, type PaintFrame } from '../../paint/Paint.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { boxKey } from '../../runtime/box.js';
import { discoverPrices, learnedBook, SIGNAL_KEY, STALE_MS, type MarketSignals } from './discovery.js';
import { Supervisor } from '../../runtime/Supervisor.js';
import { SettingsStore, type SettingsSchema } from '../../runtime/Settings.js';
import {
    advertisedRows,
    advertiseDue,
    decideBeat,
    Desk,
    clockOf,
    clearOpportunities,
    CLEAR_QUOTE_TTL_MS,
    dealLine,
    dealOf,
    dealTotals,
    floatShortfall,
    bankBeforeServing,
    buyOwesSettle,
    windowCandidates,
    settleDue,
    settleRuns,
    freshChatLines,
    listedRows,
    netWorth,
    parseTradingAdvertisement,
    RateLimiter,
    resolveQuote,
    tradeIsStalled,
    sideSignature,
    worthChangePerHour,
    type ClearOpportunity,
    type CompetitorQuote,
    type Deal,
    type Window } from './marketMakerLogic.js';

const BOOTH = { name: 'Bank booth', op: 'Use-quickly' };
const COIN_NAME = 'Coins';
// Why: fake_coins shares the "Coins" name and stackability, so pin real currency to obj 995.
const COIN_ID = 995;
/** Chat types the client uses for player speech (Client.ts addChat). */
const PUBLIC_CHAT_TYPES = new Set([1, 2]);
/** Chat type 4 is "<name> wishes to trade with you." */
const TRADE_REQUEST_TYPE = 4;
const CHAT_LINES_PER_READ = 20;
/** One line per this many ms, so a busy shop does not read as spam. */
const CHAT_GAP_MS = 2_000;
const CHAT_REPEAT_MS = 15_000;
/** Outbound lines held at once; the oldest is dropped so a flood cannot build a backlog. */
const CHAT_BACKLOG_CAP = 6;
/** Bank trips that come back empty before the shop gives up on an order and lets the queue move on. */
/** Deals kept for the paint. Newest first, and bounded so a long shift cannot grow without limit. */
const DEAL_LOG_CAP = 250;
/** Panel pixels held back for the control buttons under a filled list. */
const FOOTER_H = 26;
const STOCK_TRIES = 2;
const COMMANDS_PER_WINDOW = 3;
const COMMAND_WINDOW_MS = 10_000;
const COMMAND_PENALTY_MS = 30_000;
/** Ticks before a stuck customer resets; one tick is 600ms. */
const RESET_EVERY_TICKS = 1000;
const RESET_EVERY_MS = RESET_EVERY_TICKS * 600;

/** Live chat requests held at once. */
const INTENT_CAP = 24;
/** How far the stand tile may sit from the bank it is meant to use. */
const BANK_REACH = 12;
// Why: Recover walks back with radius 1, so a leash under that never reads as arrived and the shop paces for ever.
const SPOT_LEASH = 1;
const ADVERTISE_ITEMS = 4;
/** Beats a customer's side must sit still before the bot touches its own. */
const STILL_BEATS = 3;
/** Times the bot will re-derive its side in one window before giving up. */
const REOFFER_CAP = 12;
/** Customer wait in one-tick beats, roughly 15 seconds. */
const WAIT_BEATS = 25;
const FAILED_TRADE_LIMIT = 5;
// Why: the engine shuts the offer screen a tick before it opens the confirm screen, so a bare "not open" read drops a trade that is completing normally.
const TRADE_GONE_MS = 3_000;
/** How long to wait for a window we asked for to appear on this client. */
const OPEN_WAIT_MS = 10_000;
/** Backoff after a failed bank trip to prevent immediate revalidation. */
const BANK_BACKOFF_MS = 30_000;
/** Time to wait for another MarketMaker to answer a clearing request before moving on. */
const CLEAR_REPLY_MS = 45_000;
/** Time allowed for a clearing trade window to appear after the request. */
const CLEAR_OPEN_MS = 30_000;
/** Cooldown after one clearing attempt with a seller and item. */
const CLEAR_COOLDOWN_MS = 60_000;

export const MARKET_MAKER_SETTINGS: SettingsSchema = {
    priceBook: {
        type: 'string',
        default: '',
        options: [],
        optionsFrom: 'priceBooks',
        label: 'Order book',
        help: 'edit the prices with the button beside this field'
    },
    discoverPrices: {
        type: 'boolean',
        default: false,
        label: 'Dynamic pricing',
        help: 'Adjust quotes using recent trades, stock and demand. Turn off to use only your saved order book prices.'
    },
    spot: {
        type: 'tile',
        default: new Tile(2725, 3491, 0),
        label: 'Stand tile (x,z)',
        help: 'where the shop stands between trades; defaults to the middle of the Seers bank floor'
    },
    advertiseSeconds: {
        type: 'number',
        default: 60,
        min: 0,
        max: 600,
        label: 'Advertise every (s)',
        help: '0 turns advertising off; under 30 reads as spam'
    },
    engagementTimeoutSeconds: {
        type: 'number',
        default: 90,
        min: 15,
        max: 600,
        label: 'Transaction window (s)',
        help: 'a trade that runs past this is declined and the customer is cooled off'
    },
    intentSeconds: {
        type: 'number',
        default: 90,
        min: 15,
        max: 600,
        label: 'Buy request lifetime (s)',
        help: 'how long "buy 100 iron ore" stays live before the bot forgets it'
    },
    cooldownSeconds: {
        type: 'number',
        default: 15,
        min: 0,
        max: 3600,
        label: 'Cooldown after a failed trade (s)',
        help: 'a customer who opens a trade and does not finish it is ignored for this long'
    },
    coinFloat: {
        type: 'number',
        default: 200_000,
        min: 0,
        max: 100_000_000,
        label: 'Coins to carry (float)',
        help: 'the most the shop can pay in one trade, since only coins in the pack can be offered'
    },
    blacklist: {
        type: 'string[]',
        default: [],
        label: 'Refuse these names'
    }
};

interface PendingLine {
    text: string;
    atMs: number;
}

type Accepted = { give: Map<number, number>; get: Map<number, number> };

interface ClearOrder extends ClearOpportunity {
    stage: 'prepare' | 'ask' | 'request' | 'window' | 'confirm' | 'settle';
    startedAt: number;
    askedAt: number;
    requestedAt: number;
    ready: boolean;
    failed?: string;
    offeredQty: number;
    stillBeats: number;
    lastSig: string;
    accepted: Accepted | null;
    expectedReceipt?: { id: number; expected: number }[];
    closedAt?: number;
}

export default class MarketMaker extends TaskBot {
    override loopDelay = 600;

    private book: PriceBook | null = null;
    private baseBook?: PriceBook;
    private priceCheckAt = 0;
    private priceAsOf = 0;
    private feedWarning = false;
    private cat: Catalog = { byId: new Map(), notedOf: new Map(), unnotedOf: new Map(), items: [], aliases: new Map() };
    private readonly coinId = COIN_ID;
    private spot = new Tile(2725, 3491, 0);
    private windowMs = 90_000;
    private intentTtlMs = 90_000;
    private cooldownMs = 15_000;
    private advertiseSeconds = 60;
    private coinFloat = 200_000;
    private blacklist: string[] = [];
    private readonly failedTrades = new Map<string, number>();

    private readonly ledger = new Ledger();
    private readonly desk = new Desk(INTENT_CAP);
    private readonly deals: Deal[] = [];
    private readonly limiter = new RateLimiter(COMMANDS_PER_WINDOW, COMMAND_WINDOW_MS, COMMAND_PENALTY_MS);

    private pending: PendingLine[] = [];
    private lastSaidAt = 0;
    private readonly saidRecently = new Map<string, number>();
    private lastChat: string[] = [];
    private readonly tradeRequests = new Set<string>();
    private tradeClosedAt: number | null = null;
    private lastTold = '';
    private bankBackoffUntil = 0;
    private lastStrayLog = 0;

    private lastAdvertiseAt = 0;
    private lastResetAt = 0;
    /** A reset owes a bank trip that empties the pack, cleared once the trip has run. */
    private settleOwed = false;
    /** A bank sort owed on the next trip, at startup and after every reset. */
    private sortOwed = false;
    private advertiseCursor = 0;
    private advertCycle = 0;
    private readonly competitorQuotes = new Map<string, CompetitorQuote>();
    private readonly clearCool = new Map<string, number>();
    private readonly clearFailedPairs = new Set<string>();
    private clearing: ClearOrder | null = null;
    private startWorth = 0;

    private status = 'starting';
    private startedAt = Date.now();
    private bought = 0;
    private sold = 0;
    private refused = 0;
    private gpIn = 0;
    private gpOut = 0;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        // Why: the obj config unpacks after login, and reading the catalog before it lands reports the coin as missing, which is the same symptom as a genuine cache mismatch.
        await Execution.delayUntil(() => liveCatalog().items.length > 0, 15_000);
        this.cat = liveCatalog();
        const coin = this.cat.byId.get(COIN_ID);
        if (coin?.name !== COIN_NAME || !coin.stackable) {
            this.log(`obj ${COIN_ID} is '${coin?.name ?? 'missing'}', not stackable ${COIN_NAME} — the cache does not match this build, stopping`);
            ScriptRunner.fail('coin id does not match the cache');
            return;
        }

        this.spot = this.settings.tile('spot', this.spot);
        this.windowMs = this.settings.num('engagementTimeoutSeconds', 90) * 1000;
        this.intentTtlMs = this.settings.num('intentSeconds', 90) * 1000;
        this.cooldownMs = this.settings.num('cooldownSeconds', 15) * 1000;
        this.advertiseSeconds = this.settings.num('advertiseSeconds', 60);
        this.coinFloat = this.settings.num('coinFloat', 200_000);
        this.blacklist = this.settings.list('blacklist').map(n => n.trim().toLowerCase()).filter(Boolean);

        const bookName = this.settings.str('priceBook');
        this.book = PriceBooks.byName(bookName);
        if (!this.book || this.book.rows.length === 0) {
            this.log(`order book '${bookName}' is missing or empty, stopping`);
            ScriptRunner.fail('no order book');
            return;
        }
        this.sortOwed = true;

        const bank = nearestBank(this.spot);
        const reach = bank ? this.spot.distanceTo(Tile.from(bank.tile)) : Infinity;
        if (!bank || reach > BANK_REACH) {
            this.log(`stand tile (${this.spot.x},${this.spot.z}) is ${Number.isFinite(reach) ? `${reach} tiles` : 'nowhere'} from a bank (nearest: ${bank?.name ?? 'none'}) — stopping`);
            ScriptRunner.fail('stand tile is not at a bank');
            return;
        }

        this.startedAt = Date.now();
        this.lastAdvertiseAt = Date.now();
        this.log(`MarketMaker — book '${this.book.name}', ${this.book.rows.length} items, ${this.book.margin}% spread, at ${bank.name}`);

        if (!(await this.refreshLedger())) {
            this.log('could not read the bank at startup — stopping rather than trade stock I cannot prove');
            ScriptRunner.fail('bank unreadable');
            return;
        }
        this.startWorth = this.currentWorth();
        if (this.settings.bool('discoverPrices')) {
            this.baseBook = this.book;
            this.refreshPrices(true);
        }

        this.add(
            new Recover(this),
            new ServeWindow(this),
            new OpenWindow(this),
            new Restock(this),
            new Settle(this),
            new Advertise(this),
            new ClearMarket(this),
            new Listen(this)
        );
    }

    /** Listening and talking are not tasks. */
    // Why: doing either in the lowest-priority task means the shop goes deaf and mute for the length of any bank trip, and chat scrolls out of the client's 20-line buffer while it is away.
    override async loop(): Promise<number | void> {
        this.refreshPrices();
        this.pumpChat();
        this.pruneDepartedCustomers();
        this.drainChat();
        if (this.onStation() && !this.tradeStalled()) {
            Supervisor.noteProgress();
        }
        return super.loop();
    }

    private refreshPrices(startup = false): void {
        if (!this.baseBook || this.desk.current() || Date.now() < this.priceCheckAt || Trade.active()) return;
        const now = Date.now();
        this.priceCheckAt = now + 5_000;
        try {
            const raw = localStorage.getItem(boxKey(SIGNAL_KEY));
            if (!raw) throw new Error('no market feed');
            const signals: MarketSignals = JSON.parse(raw);
            if (now - signals.at > STALE_MS) {
                if (startup && signals.baseline && Number.isSafeInteger(signals.at) && signals.at > 0) {
                    this.book = learnedBook(this.baseBook, signals.baseline);
                    this.priceAsOf = signals.at;
                }
                throw new Error('stale market feed');
            }
            if (signals.at > now + 60_000) throw new Error('future market feed');
            if (signals.at <= this.priceAsOf) return;
            const before = this.activeBook();
            const next = discoverPrices(this.baseBook, signals, id => this.stocked(id));
            const changed = next.rows.filter((row, i) => row.buy !== before.rows[i].buy || row.sell !== before.rows[i].sell);
            if (changed.length || !this.priceAsOf || this.feedWarning) {
                const learned = signals.baseline?.rows.filter(r => r.buy !== r.savedBuy || r.sell !== r.savedSell).length ?? 0;
                this.log(`Price discovery: ${learned} learned prices, ${signals.prices.length} outside prices, ${signals.activity?.length ?? 0} items traded here, ${changed.length} rows updated`);
            }
            for (const customer of this.desk.discardRepriced(before, next)) {
                this.tradeRequests.delete(customer);
                this.say(`Price changed, ${customer}. Please ask again.`);
            }
            this.book = next;
            this.priceAsOf = signals.at;
            this.feedWarning = false;
        } catch (error) {
            if (!this.feedWarning) this.log(`Price discovery: keeping current prices (${error})`);
            this.feedWarning = true;
        }
    }

    private pruneDepartedCustomers(): void {
        const window = this.desk.current();
        if (!window && !this.tradeRequests.size && !this.desk.intentCount()) return;
        if (window?.sawOpen || Trade.active() || !Game.sceneReady()) return;
        const here = Game.tile();
        const atStand = here !== null && this.spot.distanceTo(here) <= SPOT_LEASH;
        if (!atStand && !window) return;

        const present = new Set(reader.players().map(player => (player.name ?? '').trim().toLowerCase()));
        if (window && !present.has(window.customer.trim().toLowerCase())) {
            this.desk.forget(window.customer);
            this.release(window.customer, 'customer left before the trade opened');
        }
        if (!atStand) return;
        this.desk.pruneIntents(Date.now(), this.intentTtlMs, present);
        for (const name of this.tradeRequests) {
            if (!present.has(name.trim().toLowerCase())) this.tradeRequests.delete(name);
        }
    }

    /** Read what has been said and act on it. */
    pumpChat(): void {
        const me = reader.localPlayerName() ?? '';
        const now = Date.now();
        for (const line of this.freshChat()) {
            const from = bareName(line.username);
            if (from.length === 0 || sameName(from, me)) {
                continue;
            }
            if (PUBLIC_CHAT_TYPES.has(line.type)) {
                this.noteCompetitorAd(from, line.text, now);
                this.noteClearingReply(from, line.text);
            }
            if (this.blocked(from)) {
                continue;
            }
            if (line.type === TRADE_REQUEST_TYPE) {
                this.tradeRequests.add(from);
                continue;
            }
            if (!PUBLIC_CHAT_TYPES.has(line.type)) {
                continue;
            }
            // Why: the cooldown and the budget are checked before the parse, so a flood costs the flooder nothing to send and the bot nothing to answer.
            if (this.desk.onCooldown(from, now) || !this.spend(from, now)) {
                continue;
            }
            this.handleCommand(from, line.text);
        }
    }

    private noteCompetitorAd(seller: string, text: string, now: number): void {
        const rows = parseTradingAdvertisement(text, this.cat);
        if (rows.length === 0) return;
        this.competitorQuotes.set(seller.trim().toLowerCase(), { seller, atMs: now, rows });
    }

    private noteClearingReply(seller: string, text: string): void {
        const order = this.clearing;
        if (!order || !sameName(seller, order.seller)) return;
        if (/trade me/i.test(text)) {
            order.ready = true;
            return;
        }
        if (/could not get your|i have no /i.test(text)) {
            order.failed = text;
        }
    }

    /** Clear the aged quotes and return the best crossed price another MarketMaker is advertising. */
    nextClear(now = Date.now()): ClearOpportunity | null {
        for (const [key, quote] of this.competitorQuotes) {
            if (now - quote.atMs > CLEAR_QUOTE_TTL_MS) this.competitorQuotes.delete(key);
        }
        const opportunities = clearOpportunities({
            book: this.activeBook(),
            quotes: this.competitorQuotes.values(),
            nowMs: now,
            ttlMs: CLEAR_QUOTE_TTL_MS,
            held: id => this.stocked(id),
            coins: Math.min(this.coinFloat, this.packCoins() + this.ledger.held(this.coinId)),
            maxTradeValue: this.activeBook().maxTradeValue,
            self: reader.localPlayerName() ?? '',
            blocked: name => this.blocked(name)
        });
        return opportunities.find(opp => {
            const key = this.clearKey(opp.seller, opp.itemId, opp.side);
            return !this.clearFailedPairs.has(this.clearPairKey(opp.seller, opp.itemId)) && (this.clearCool.get(key) ?? 0) <= now;
        }) ?? null;
    }

    clearKey(seller: string, itemId: number, side: 'buy' | 'sell'): string {
        return `${seller.trim().toLowerCase()}|${itemId}|${side}`;
    }

    clearPairKey(seller: string, itemId: number): string {
        return `${seller.trim().toLowerCase()}|${itemId}`;
    }

    clearPairsBlocked(): ReadonlySet<string> {
        return this.clearFailedPairs;
    }

    cooldownClear(order: Pick<ClearOrder, 'seller' | 'itemId' | 'side'>, now = Date.now()): void {
        this.clearCool.set(this.clearKey(order.seller, order.itemId, order.side), now + CLEAR_COOLDOWN_MS);
    }

    hasClearing(): boolean {
        return this.clearing !== null;
    }

    clearingOrder(): ClearOrder | null {
        return this.clearing;
    }

    startClearing(opp: ClearOpportunity): void {
        this.clearing = {
            ...opp,
            stage: 'prepare',
            startedAt: Date.now(),
            askedAt: 0,
            requestedAt: 0,
            ready: false,
            offeredQty: 0,
            stillBeats: 0,
            lastSig: '',
            accepted: null,
            expectedReceipt: undefined,
            closedAt: undefined
        };
        this.log(`clearing market: ${opp.side === 'buy' ? 'buy' : 'sell'} ${opp.qty} ${displayName(this.cat, opp.itemId)} ${opp.side === 'buy' ? 'from' : 'to'} ${opp.seller} at ${formatGp(opp.price)}`);
        this.setStatus(`clearing ${displayName(this.cat, opp.itemId)} with ${opp.seller}`);
    }

    async abortClearing(reason: string): Promise<void> {
        const order = this.clearing;
        if (!order) return;
        if (Trade.active()) await Trade.decline();
        this.cooldownClear(order);
        this.clearFailedPairs.add(this.clearPairKey(order.seller, order.itemId));
        this.log(`clearing market ${order.seller} ${displayName(this.cat, order.itemId)} stopped: ${reason}; blocking that account and item`);
        this.clearing = null;
        this.desk.close();
        this.tradeClosedAt = null;
    }

    // Shared task state.

    activeBook(): PriceBook {
        return this.book!;
    }

    catalog(): Catalog {
        return this.cat;
    }

    coins(): number {
        return this.coinId;
    }

    standTile(): Tile {
        return this.spot;
    }

    /** Where the shop belongs: on its stand tile, with nothing in the way. */
    // Why: standing open is the work, and it makes no xp drop and no change of tile, so the supervisor's wedge check restarts a healthy shop every ten minutes unless this says otherwise.
    onStation(): boolean {
        // Why: the offer screen shuts a tick before the confirm screen opens, and a shop that stepped off its leash to send its own request read that tick as off-station and walked out of its own trade.
        if (Trade.active() || this.desk.current() !== null) {
            return true;
        }
        const here = Game.tile();
        return reader.modals().main === -1 && (here === null || Tile.from(here).distanceTo(this.spot) <= SPOT_LEASH);
    }

    /** A window nobody is advancing, which must not read as the shop doing its job. */
    tradeStalled(): boolean {
        return tradeIsStalled(Trade.active(), this.desk.current() !== null, this.desk.expired(Date.now(), this.windowMs));
    }

    counter(): Desk {
        return this.desk;
    }

    setStatus(s: string): void {
        this.status = s;
    }

    windowLimitMs(): number {
        return this.windowMs;
    }

    intentTtl(): number {
        return this.intentTtlMs;
    }

    float(): number {
        return this.coinFloat;
    }

    /** Coins the shop is short of its float that the bank can supply. */
    // Why: the bank coin count only moves on a settle trip, and refreshLedger runs at the end of each one with the bank still open, so this is accurate at the moment Settle asks.
    floatShort(): number {
        return floatShortfall(this.packCoins(), this.ledger.held(this.coinId), this.coinFloat);
    }

    /** A modal the bot did not mean to have open is worth saying out loud, once in a while. */
    noteStray(comId: number): void {
        const now = Date.now();
        if (now - this.lastStrayLog > 5_000) {
            this.lastStrayLog = now;
            this.log(`stray modal ${comId} open, closing it`);
        }
    }

    /** How long a dropped customer waits, in words. */
    // Why: hardcoding "a minute" goes wrong the moment the setting is tuned, and the customer is the one who has to believe it.
    coolNote(): string {
        return this.cooldownMs <= 0 ? 'Try again.' : `Ask again in ${Math.round(this.cooldownMs / 1000)}s.`;
    }

    // Why: the sort rides the same forced trip a reset owes, so the shop sorts before it serves at startup and straight after a reset; the flag outlives a trip that never opened the bank.
    settleForced(): boolean {
        return this.settleOwed || this.sortOwed;
    }

    setSettleOwed(owed: boolean): void {
        this.settleOwed = owed;
    }

    sortDue(): boolean {
        return this.sortOwed;
    }

    /** Sort the open bank with the bank sorter's rules, once per owed sort. */
    async sortBankNow(): Promise<void> {
        this.setStatus('sorting the bank');
        const result = await sortBank({ log: m => this.log(m) });
        this.sortOwed = false;
        this.log(result.sorted
            ? `bank sorted, ${result.moves} move(s)${result.unmatched.length > 0 ? `, ${result.unmatched.length} item(s) the rules do not place` : ''}`
            : `bank sort stopped: ${result.reason} after ${result.moves} move(s)`);
    }

    bankReady(nowMs: number): boolean {
        return nowMs >= this.bankBackoffUntil;
    }

    backOffBank(reason: string): void {
        this.bankBackoffUntil = Date.now() + BANK_BACKOFF_MS;
        this.log(`bank trip fell short (${reason}) — backing off ${BANK_BACKOFF_MS / 1000}s`);
    }

    requests(): Set<string> {
        return this.tradeRequests;
    }

    // Chat.

    spend(name: string, nowMs: number): boolean {
        return this.limiter.allow(name, nowMs);
    }

    /** Queue a line. Draining is rate limited so a busy shop does not read as spam. */
    // Why: the backlog is capped and drops oldest, so no flood can push the bot minutes behind answering questions nobody remembers asking.
    say(text: string): void {
        const line = truncateChat(text);
        if (line.length === 0 || this.pending.some(p => p.text === line)) {
            return;
        }
        this.pending.push({ text: line, atMs: Date.now() });
        while (this.pending.length > CHAT_BACKLOG_CAP) {
            this.pending.shift();
        }
    }

    drainChat(): void {
        const now = Date.now();
        if (this.pending.length === 0 || now - this.lastSaidAt < CHAT_GAP_MS) {
            return;
        }
        const next = this.pending.shift()!;
        const saidAt = this.saidRecently.get(next.text);
        if (saidAt !== undefined && now - saidAt < CHAT_REPEAT_MS) {
            return;
        }
        if (actions.sayPublic(next.text)) {
            this.lastSaidAt = now;
            this.saidRecently.set(next.text, now);
        }
    }

    /** Chat since the last read, oldest-first. */
    freshChat(): { type: number; username: string | null; text: string }[] {
        const lines = reader.chat(CHAT_LINES_PER_READ);
        const sig = (l: { type: number; username: string | null; text: string }) =>
            `${l.type}|${l.username ?? ''}|${l.text}`;
        const now = lines.map(sig);
        const fresh = freshChatLines(this.lastChat, now);
        this.lastChat = now;

        const byText = new Map(lines.map(l => [sig(l), l]));
        return fresh.flatMap(s => {
            const line = byText.get(s);
            return line ? [line] : [];
        });
    }

    blocked(name: string): boolean {
        return this.blacklist.includes(name.trim().toLowerCase());
    }

    // Inventory and bank.

    /** Units of one row in the pack, noted and unnoted together. */
    packCount(id: number): number {
        const noted = notedId(this.cat, id);
        return Inventory.countById(id) + (noted === null ? 0 : Inventory.countById(noted));
    }

    saleReady(): boolean {
        const want = this.desk.nextIntent(Date.now(), this.intentTtlMs);
        return want !== null && saleStock(want, id => this.packCount(id)) >= want.maxQty;
    }

    /** Everything the shop could put on the table, whether it is carrying it or would fetch it. */
    // Why: this is the number wantToBuy sizes a quote against, so anything the list advertises can be sold.
    stocked(id: number): number {
        return this.ledger.held(id) + this.packCount(id);
    }

    packCoins(): number {
        return Inventory.countById(this.coinId);
    }

    currentWorth(): number {
        const book = this.activeBook();
        const cash = this.packCoins() + this.ledger.held(this.coinId);
        return netWorth(book, cash, id => id === this.coinId ? 0 : this.ledger.held(id) + this.packCount(id));
    }

    startNetWorth(): number {
        return this.startWorth;
    }

    /** What the bot can hand over and pay with now: the pack, plus whatever is already on our own side. */
    // Why: an item in the offer has left the pack view, so counting the pack alone makes the bot appraise itself as empty the moment it puts something up, owe nothing, and wait out the window.
    deskState(): DeskState {
        const mine = Trade.active()
            ? normaliseOffer(this.cat, Trade.myOffer() as OfferItem[])
            : new Map<number, number>();
        return {
            available: id => this.packCount(id) + (mine.get(id) ?? 0),
            held: id => this.ledger.held(id) + this.packCount(id) + (mine.get(id) ?? 0),
            purse: this.packCoins() + (mine.get(this.coinId) ?? 0)
        };
    }

    async refreshLedger(): Promise<boolean> {
        if (!Bank.isOpen() && !(await Banking.open({ stand: this.spot, boothName: BOOTH.name, boothOp: BOOTH.op, log: m => this.log(m) }))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => Bank.snapshotReady(), 6000))) {
            return false;
        }

        const units = new Map<number, number>();
        for (const item of Bank.items()) {
            const id = unnotedId(this.cat, item.id);
            units.set(id, (units.get(id) ?? 0) + item.count);
        }
        this.ledger.setStock([...units].map(([id, count]) => ({ id, count })));
        return true;
    }

    // Chat requests.

    handleCommand(from: string, text: string): void {
        const cmd = parseCommand(text);
        switch (cmd.kind) {
            case 'prices':
                this.listPrices('both');
                return;
            case 'buying':
                this.listPrices('buy');
                return;
            case 'selling':
                this.listPrices('sell');
                return;
            case 'priceCheck':
                this.priceCheck(cmd.query);
                return;
            case 'help':
                this.explain();
                return;
            case 'reset':
                void this.resetState();
                return;
            case 'quoteSell':
                this.wantToBuy(from, cmd.qty, cmd.query, cmd.qtyImplied);
                return;
            case 'quoteBuy':
                // Why: selling to the bot needs no words at all, so the command is answered with the shorter path.
                if (resolveQuote({ cat: this.cat, book: this.activeBook(), query: cmd.query, side: 'buying', qtyImplied: cmd.qtyImplied }).kind !== 'miss' || !cmd.qtyImplied) {
                    this.say('Just trade me and put it up. I price what I see.');
                }
                return;
            case 'none':
        }
    }

    /** First thing a customer hears when their window opens. */
    // Why: the shop's interface is invisible, and the moment someone opens a trade is the one moment they are certain to be looking.
    greet(customer: string): void {
        const want = this.desk.intentFor(customer, Date.now(), this.intentTtlMs);
        if (want === null) {
            this.say('Put items in and I price them as you go. To buy, say what you want first.');
            return;
        }
        const name = saleName(this.cat, want);
        const each = salePrice(this.activeBook(), want) ?? 0;
        this.say(`${formatGp(want.maxQty)} x ${name} = ${formatGp(want.maxQty * each)}gp. Put that up.`);
    }

    /** Back to an empty desk: no window, nothing owed, nobody cooling off. Rate limited, it discards work. */
    // Why: the shop can tie itself up past talking to, and the alternative is an operator restarting the script.
    private async resetState(): Promise<void> {
        const now = Date.now();
        const since = now - this.lastResetAt;
        if (this.lastResetAt > 0 && since < RESET_EVERY_MS) {
            const mins = Math.ceil((RESET_EVERY_MS - since) / 60_000);
            this.say(`Already reset. Ask again in ${mins}m.`);
            return;
        }

        this.lastResetAt = now;
        this.log('reset asked for in chat, clearing the desk');
        this.say('Resetting. Trade me again in a moment.');

        if (Trade.active()) {
            await Trade.decline();
        }
        this.desk.clear();
        this.tradeRequests.clear();
        this.tradeClosedAt = null;
        this.lastTold = '';
        this.settleOwed = true;
        this.sortOwed = true;
        this.setStatus('reset, banking the pack');
    }

    /** Say how the shop works. */
    explain(): void {
        for (const line of HELP_LINES) {
            this.say(line);
        }
    }

    /** The book, cut to what the shop is holding. */
    private listPrices(side: 'both' | 'buy' | 'sell'): void {
        const book = this.activeBook();
        const { rows, empty } = listedRows({ book, side, stocked: id => this.stocked(id) });
        if (empty !== null) {
            this.say(empty === 'no-book' ? 'Nothing listed right now.' : 'I am out of stock right now.');
            return;
        }
        const advertised = new Map(advertisedRows({ book, stocked: id => this.stocked(id) }).map(r => [r.id, r]));
        const entries = rows.flatMap(r => {
            const shown = advertised.get(r.id);
            if (!shown) return [];
            const { buy, sell } = resolvePrices(book, r);
            return [{
                name: displayName(this.cat, r.id),
                buy: shown.buy !== undefined ? buy : null,
                sell: shown.sell !== undefined ? sell : null
            }];
        });
        for (const line of formatPriceList(entries, side)) {
            this.say(line);
        }
    }

    private priceCheck(query: string): void {
        const book = this.activeBook();
        const matches = resolveByName(this.cat, query).filter(item => {
            const row = book.rows.find(entry => entry.id === item.id);
            return row !== undefined && rowValid(book, row) && (row.buying || row.selling);
        });
        if (matches.length === 0) {
            this.say(`I don't trade '${query}'.`);
            return;
        }
        if (matches.length > 1) {
            this.say(formatAmbiguous(matches.map(item => ({
                id: item.id,
                name: displayName(this.cat, item.id, item.name),
                base: item.name,
                word: this.cat.aliases.get(item.id)?.words[0] ?? null
            }))));
            return;
        }
        const item = matches[0]!;
        const row = book.rows.find(entry => entry.id === item.id)!;
        const { buy, sell } = resolvePrices(book, row);
        const [quote] = formatPriceList([{
            name: displayName(this.cat, item.id, item.name),
            buy: row.buying ? buy : null,
            sell: row.selling ? sell : null
        }], 'both');
        if (quote === undefined) return;
        this.say(`${quote} stock: ${formatGp(this.stocked(item.id))} stock cap: ${formatGp(row.cap)}`);
    }

    private wantToBuy(from: string, want: number | 'all', query: string, qtyImplied: boolean): void {
        const book = this.activeBook();
        const { held } = this.deskState();
        const requested = want === 'all' ? Infinity : want;
        const target = resolveQuote({ cat: this.cat, book, query, side: 'selling', qtyImplied, held, requested });
        if (target.kind === 'miss') {
            if (target.answer) {
                this.say(`I don't sell '${query}'.`);
            }
            return;
        }
        if (target.kind === 'ambiguous') {
            this.say(formatAmbiguous(target.candidates));
            return;
        }

        const order: SellIntent = target.kind === 'set' ? { set: target.set, maxQty: requested } : { itemId: target.id, maxQty: requested };
        const name = saleName(this.cat, order);
        const sell = salePrice(book, order)!;
        // Why: the bank is the shop's stock and the pack is only what it happens to be carrying, so the quote is sized against both and the difference is a bank trip, not a refusal.
        const maxQty = saleQuantity(order.maxQty, saleStock(order, held), sell, book.maxTradeValue);
        if (maxQty <= 0) {
            this.say(`I have no ${name} right now.`);
            return;
        }

        this.desk.remember({ ...order, customer: from, maxQty, askedAtMs: Date.now() });
        const carried = saleStock(order, id => this.packCount(id)) >= maxQty;
        const price = `${formatGp(maxQty)} x ${name} = ${formatGp(maxQty * sell)}gp (${formatGp(sell)}ea).`;
        this.say(`${price} ${carried ? 'Trade me.' : 'Give me a moment.'}`);
    }

    // Trade window.

    /** What the bot should have on its own side, given what the customer has on theirs. */
    appraiseNow(customer: string): Appraisal {
        const theirOffer = Trade.theirOffer() as OfferItem[];
        let intent = this.desk.intentFor(customer, Date.now(), this.intentTtlMs);
        if (intent !== null && theirOffer.some(o => o.id !== this.coinId)) {
            // Why: once the shop has staked the goods it asked to be paid for, it stays a sale and names the
            // Why: items it will not count. Flipping then would ignore the coins and leave its own side stranded.
            const mine = normaliseOffer(this.cat, Trade.myOffer() as OfferItem[]);
            if (!saleItems(intent).some(id => (mine.get(id) ?? 0) > 0)) {
                // Why: nothing staked means the request was never acted on, so the goods in front of the shop win.
                this.desk.forget(customer);
                intent = null;
            }
        }
        return appraise({
            book: this.activeBook(),
            cat: this.cat,
            desk: this.deskState(),
            coinId: this.coinId,
            theirOffer,
            intent
        });
    }

    /** Tell the customer what their side is worth, once per distinct valuation. */
    tellAppraisal(a: Appraisal): void {
        const line = describeAppraisal(a);
        if (line !== this.lastTold) {
            this.lastTold = line;
            this.say(line);
        }
    }

    /** Clear our side and rebuild it from what we owe. */
    // Why: two operations that cannot drift, where nudging item by item has to reason about what is already up.
    async putUp(owe: ReadonlyMap<number, number>): Promise<boolean> {
        await Trade.removeAll();
        for (const [id, want] of owe) {
            // Why: this name aims a click at the pack, so it is the client's own, never the shop's label.
            const name = clientName(this.cat, id);
            if (name === undefined) {
                return false;
            }
            let left = want;
            const noted = notedId(this.cat, id);
            for (const candidate of noted === null ? [id] : [noted, id]) {
                if (left <= 0) {
                    break;
                }
                const have = Inventory.countById(candidate);
                if (have <= 0) {
                    continue;
                }
                const take = Math.min(left, have);
                if (!(await Trade.offer(name, take, i => i.id === candidate))) {
                    return false;
                }
                const expected = want - left + take;
                if (!(await Execution.delayUntil(() => (normaliseOffer(this.cat, Trade.myOffer()).get(id) ?? 0) >= expected, 4_000))) {
                    return false;
                }
                left -= take;
            }
            if (left > 0) {
                return false;
            }
        }
        return true;
    }

    /** null until the confirm screen has filled. */
    confirmMatches(accepted: Accepted): boolean | null {
        if (!reader.tradeConfirmReady()) {
            return null;
        }
        const shown = reader.tradeConfirmOffers();
        return offersMatch(normaliseOffer(this.cat, shown.mine as OfferItem[]), accepted.give)
            && offersMatch(normaliseOffer(this.cat, shown.theirs as OfferItem[]), accepted.get);
    }

    completed(accepted: Accepted, customer: string, clearing = false): void {
        this.failedTrades.delete(customer.trim().toLowerCase());
        this.gpOut += accepted.give.get(this.coinId) ?? 0;
        this.gpIn += accepted.get.get(this.coinId) ?? 0;
        if (buyOwesSettle(accepted.give, this.coinId)) {
            this.bought++;
            // Why: what was bought goes to the bank before anyone else is served, so the forced settle a reset uses is owed here too.
            this.settleOwed = true;
        } else {
            this.sold++;
        }
        const deal = dealOf({ give: accepted.give, get: accepted.get, coinId: this.coinId, customer, atMs: Date.now() });
        if (deal !== null) {
            this.deals.unshift(deal);
            this.deals.length = Math.min(this.deals.length, DEAL_LOG_CAP);
        }
        this.desk.forget(customer);
        this.desk.close();
        this.tradeClosedAt = null;
        this.lastTold = '';
        if (clearing) {
            this.log(`cleared market with ${customer}${deal ? `: ${deal.kind} ${formatGp(deal.count)} ${displayName(this.cat, deal.itemId)} for ${formatGp(deal.gp)}gp` : ''}`);
        } else {
            this.log(`trade complete with ${customer}`);
            this.say(`Thanks ${customer}. Pleasure doing business.`);
        }
    }

    /** Let a customer go without a cooldown, for a failure that was not theirs. */
    release(customer: string, reason: string): void {
        this.desk.close();
        this.tradeClosedAt = null;
        this.lastTold = '';
        this.log(`released ${customer}: ${reason}`);
    }

    /** Drop the window in flight and ignore the customer for a while. */
    // Why: a stall and a probe of the refusal rules look identical from here, so the cost lands on whoever failed the trade rather than on everyone behind them.
    abandon(customer: string, reason: string): void {
        const window = this.desk.current();
        if (window?.sawOpen && sameName(window.customer, customer) && !this.blocked(customer)) {
            const name = customer.trim().toLowerCase();
            const failures = (this.failedTrades.get(name) ?? 0) + 1;
            if (failures >= FAILED_TRADE_LIMIT) {
                this.blacklist.push(name);
                this.failedTrades.delete(name);
                SettingsStore.save('MarketMaker', 'blacklist', this.blacklist.join(','));
                this.log(`blacklisted ${customer} after ${failures} consecutive failed trades`);
            } else {
                this.failedTrades.set(name, failures);
            }
        }
        this.refused++;
        this.desk.forget(customer);
        this.desk.close();
        this.tradeClosedAt = null;
        this.lastTold = '';
        if (this.cooldownMs > 0) {
            this.desk.cool(customer, Date.now() + this.cooldownMs);
        }
        this.log(`dropped ${customer}: ${reason}`);
    }

    /** One line, since the live harness surfaces a bounded number of log lines per poll. */
    describeWindow(a: Appraisal): string {
        const show = (m: ReadonlyMap<number, number>): string =>
            [...m].map(([id, n]) => `${displayName(this.cat, id)}(${id})x${n}`).join('+') || 'nothing';
        const mine = normaliseOffer(this.cat, Trade.myOffer() as OfferItem[]);
        const theirs = normaliseOffer(this.cat, Trade.theirOffer() as OfferItem[]);
        return `window: owe=${show(a.owe)}; mine=${show(mine)} theirs=${show(theirs)}`;
    }

    /** Age out the window deadline and an abandoned window. */
    dropExpired(): void {
        const now = Date.now();
        const open = this.desk.current();

        if (open && this.desk.expired(now, this.windowMs)) {
            this.say(`Trade declined. ${this.coolNote()}`);
            this.abandon(open.customer, 'ran past the transaction window');
            return;
        }

        // Why: a request sent as a modal closes can open the window on their client alone, leaving the bot holding one it cannot see until the deadline.
        if (open && !open.sawOpen && now - open.openedAtMs > OPEN_WAIT_MS) {
            this.say('That did not open. Trade me again.');
            this.release(open.customer, 'the window never opened on my side');
            return;
        }

        if (open && open.sawOpen && !Trade.active()) {
            if (this.tradeClosedAt === null) {
                this.tradeClosedAt = now;
            } else if (now - this.tradeClosedAt >= TRADE_GONE_MS) {
                this.say(`Trade closed. ${this.coolNote()}`);
                this.abandon(open.customer, 'customer closed the window');
            }
        } else {
            this.tradeClosedAt = null;
        }

        this.desk.pruneIntents(now, this.intentTtlMs);
    }

    // Market clearing.

    private canStartClearing(now: number): boolean {
        if (Trade.active() || this.desk.current() !== null || this.tradeRequests.size > 0) return false;
        if (this.desk.nextIntent(now, this.intentTtlMs) !== null) return false;
        if (!this.onStation() || !this.bankReady(now)) return false;
        if (settleDue(Inventory.free(), this.packCoins(), this.float(), this.settleForced(), this.saleReady())) return false;
        return this.nextClear(now) !== null;
    }

    async runClearing(): Promise<void> {
        let order = this.clearing;
        if (!order) {
            if (!this.canStartClearing(Date.now())) return;
            const opp = this.nextClear();
            if (!opp) return;
            this.startClearing(opp);
            order = this.clearing;
        }
        if (!order) return;
        if (order.failed !== undefined) {
            await this.abortClearing(order.failed);
            return;
        }
        if (order.stage === 'prepare') {
            await this.prepareClearing(order);
            return;
        }
        const now = Date.now();
        if (order.stage === 'ask') {
            if (order.ready) {
                order.stage = 'request';
                order.requestedAt = 0;
            } else if (now - order.askedAt > CLEAR_REPLY_MS) {
                await this.abortClearing('no reply from seller');
                return;
            } else {
                return;
            }
        }
        if (order.stage === 'request') {
            if (Trade.active()) {
                order.stage = 'window';
            } else {
                if (order.requestedAt > 0 && now - order.requestedAt > CLEAR_OPEN_MS) {
                    await this.abortClearing('trade window never opened');
                    return;
                }
                if (order.requestedAt === 0 || now - order.requestedAt >= 4_000) {
                    if (!(await Trade.request(order.seller))) {
                        await this.abortClearing(`${order.seller} is not in range to trade`);
                        return;
                    }
                    order.requestedAt = now;
                }
                return;
            }
        }
        if (order.expectedReceipt !== undefined && order.accepted !== null && !Trade.active()) {
            await this.settleClearing(order);
            return;
        }
        if (!Trade.active()) {
            // Why: the engine shuts the offer screen a tick before the confirm screen opens, so an accepted
            // trade must wait out that gap instead of treating it as a closed window.
            if (order.accepted !== null && order.expectedReceipt === undefined) {
                order.closedAt ??= now;
                if (now - order.closedAt < TRADE_GONE_MS) return;
                await this.abortClearing('trade closed before the confirm screen');
                return;
            }
            await this.abortClearing('trade window closed');
            return;
        }
        order.closedAt = undefined;
        if (order.requestedAt > 0 && now - order.requestedAt > this.windowMs && order.stage === 'window') {
            await this.abortClearing('ran past the transaction window');
            return;
        }
        const partner = Trade.partner();
        if (partner === null) return;
        if (!sameName(partner, order.seller)) {
            await this.abortClearing(`trade opened with ${partner}`);
            return;
        }
        if (Trade.onConfirmScreen()) {
            order.stage = 'confirm';
            if (!order.accepted) {
                await this.abortClearing('confirm screen without acceptance');
                return;
            }
            const ok = this.confirmMatches(order.accepted);
            if (ok === null) return;
            if (!ok) {
                await this.abortClearing('confirm screen changed');
                return;
            }
            order.expectedReceipt ??= [...order.accepted.get]
                .filter(([id]) => !order.accepted!.give.has(id))
                .map(([id, count]) => ({ id, expected: this.packCount(id) + count }));
            await Trade.accept();
            await Execution.delayUntil(() => !Trade.active(), 8_000);
            if (!Trade.active()) await this.settleClearing(order);
            return;
        }
        order.stage = 'window';
        await this.clearOffer(order);
    }

    private async settleClearing(order: ClearOrder): Promise<void> {
        const received = order.expectedReceipt ?? [];
        const settled = await Execution.delayUntil(
            () => received.length > 0 && received.every(({ id, expected }) => this.packCount(id) >= expected),
            TRADE_GONE_MS
        );
        if (settled && order.accepted) {
            const accepted = order.accepted;
            this.completed(accepted, order.seller, true);
            this.cooldownClear(order);
            this.clearing = null;
            return;
        }
        await this.abortClearing('trade closed without receiving the agreed items');
    }

    private async prepareClearing(order: ClearOrder): Promise<void> {
        const name = displayName(this.cat, order.itemId);
        const cost = order.qty * order.price;
        const needCoins = order.side === 'buy' ? Math.max(0, cost - this.packCoins()) : 0;
        const needGoods = order.side === 'sell' ? Math.max(0, order.qty - this.packCount(order.itemId)) : 0;
        if (needCoins <= 0 && needGoods <= 0) {
            this.finishClearingPrep(order);
            return;
        }
        if (!(await Banking.open({ stand: this.standTile(), boothName: BOOTH.name, boothOp: BOOTH.op, log: m => this.log(m) }))) {
            await this.abortClearing('could not open the bank to prepare');
            return;
        }
        let failure = '';
        try {
            if (needCoins > 0) {
                await Bank.setNoteMode(false);
                const before = this.packCoins();
                const take = Math.min(cost - before, Bank.countById(this.coinId));
                if (take > 0) {
                    await Bank.withdrawXById(this.coinId, take);
                    await Execution.delayUntil(() => this.packCoins() >= before + take || !Bank.isOpen(), 5_000);
                }
                if (this.packCoins() < cost) {
                    order.qty = Math.min(order.qty, Math.floor(this.packCoins() / order.price));
                    if (order.qty <= 0) failure = 'not enough coins to clear';
                }
            }
            if (!failure && needGoods > 0) {
                await Bank.setNoteMode(true);
                const before = this.packCount(order.itemId);
                const take = Math.max(0, order.qty - before);
                if (take > 0) {
                    await Bank.withdrawXById(order.itemId, take, notedId(this.cat, order.itemId) ?? order.itemId);
                    await Execution.delayUntil(() => this.packCount(order.itemId) > before || !Bank.isOpen(), 5_000);
                }
                if (this.packCount(order.itemId) < order.qty) {
                    order.qty = this.packCount(order.itemId);
                    if (order.qty <= 0) failure = `no ${name} in the bank`;
                }
            }
            if (!failure) await this.refreshLedger();
        } finally {
            if (Bank.isOpen()) await Bank.close();
            if (!failure) await Execution.delayTicks(2);
        }
        if (failure) {
            await this.abortClearing(failure);
            return;
        }
        this.finishClearingPrep(order);
    }

    private finishClearingPrep(order: ClearOrder): void {
        const name = displayName(this.cat, order.itemId);
        if (order.side === 'buy') {
            this.say(`buying ${order.qty} ${name}`);
            order.askedAt = Date.now();
            order.stage = 'ask';
        } else {
            order.stage = 'request';
            order.requestedAt = 0;
        }
    }

    private async clearOffer(order: ClearOrder): Promise<void> {
        const cat = this.cat;
        const coinId = this.coinId;
        const book = this.activeBook();
        const row = book.rows.find(entry => entry.id === order.itemId);
        if (!row || !rowValid(book, row)) {
            await this.abortClearing('price row is no longer valid');
            return;
        }
        const { buy: ourBuy, sell: ourSell } = resolvePrices(book, row);
        const mine = normaliseOffer(cat, Trade.myOffer() as OfferItem[]);
        const theirs = normaliseOffer(cat, Trade.theirOffer() as OfferItem[]);
        if (order.side === 'buy') {
            if (!row.buying || order.price >= ourBuy) {
                await this.abortClearing('buy price no longer crossed');
                return;
            }
            const goods = [...theirs].filter(([id]) => id !== coinId);
            if (goods.length === 0) return;
            if (goods.length !== 1 || goods[0]![0] !== order.itemId) {
                await this.abortClearing('unexpected items in their offer');
                return;
            }
            const qty = goods[0]![1];
            if (qty > order.qty || this.stocked(order.itemId) + qty > row.cap) {
                await this.abortClearing('their quantity exceeds our cap room');
                return;
            }
            const pay = qty * order.price;
            if (pay <= 0 || pay > book.maxTradeValue || pay > this.packCoins()) {
                await this.abortClearing('not enough coins for their offer');
                return;
            }
            const desired: Accepted = { give: new Map([[coinId, pay]]), get: new Map([[order.itemId, qty]]) };
            if (!offersMatch(mine, desired.give)) {
                if (!(await this.putUp(desired.give))) await this.abortClearing('could not put coins up');
                return;
            }
            const sig = sideSignature(theirs);
            if (sig === order.lastSig) order.stillBeats++;
            else {
                order.lastSig = sig;
                order.stillBeats = 0;
            }
            if (order.stillBeats < STILL_BEATS) return;
            order.accepted = desired;
            if (!(await Trade.accept())) await this.abortClearing('could not accept');
            return;
        }
        if (!row.selling || order.price <= ourSell) {
            await this.abortClearing('sell price no longer crossed');
            return;
        }
        if ([...theirs.keys()].some(id => id !== coinId)) {
            await this.abortClearing('unexpected items in their offer');
            return;
        }
        const coins = theirs.get(coinId) ?? 0;
        let qty = order.qty;
        if (coins > 0) {
            if (coins % order.price !== 0) {
                await this.abortClearing('their coin offer does not match their advertised price');
                return;
            }
            const acceptedQty = coins / order.price;
            if (acceptedQty <= 0 || acceptedQty > order.qty) {
                await this.abortClearing('their coin offer is out of range');
                return;
            }
            qty = acceptedQty;
        }
        const desired: Accepted = { give: new Map([[order.itemId, qty]]), get: new Map([[coinId, coins]]) };
        if (!offersMatch(mine, desired.give)) {
            if (!(await this.putUp(desired.give))) await this.abortClearing('could not put goods up');
            return;
        }
        if (coins <= 0) return;
        const sig = `${sideSignature(theirs)}|${qty}`;
        if (sig === order.lastSig) order.stillBeats++;
        else {
            order.lastSig = sig;
            order.stillBeats = 0;
        }
        if (order.stillBeats < STILL_BEATS) return;
        order.accepted = desired;
        if (!(await Trade.accept())) await this.abortClearing('could not accept');
    }

    // Advertising.

    advertiseNow(): void {
        const book = this.activeBook();
        const rows = advertisedRows({ book, stocked: id => this.stocked(id) });
        if (rows.length === 0) {
            return;
        }
        const slice: typeof rows = [];
        for (let i = 0; i < Math.min(ADVERTISE_ITEMS, rows.length); i++) {
            slice.push(rows[(this.advertiseCursor + i) % rows.length]!);
        }
        this.advertiseCursor = (this.advertiseCursor + slice.length) % rows.length;

        const entries = slice.map(r => {
            const row = book.rows.find(entry => entry.id === r.id)!;
            const { buy, sell } = resolvePrices(book, row);
            return {
                name: displayName(this.cat, r.id),
                buy: r.buy !== undefined ? buy : null,
                sell: r.sell !== undefined ? sell : null
            };
        });
        // Why: a price list alone never tells a passer-by how to trade at all, so every other line is the how-to.
        this.advertCycle++;
        if (this.advertCycle % 2 === 0) {
            this.say(HELP_LINES[0]);
            this.say(HELP_LINES[1]);
        } else {
            const [first] = formatPriceList(entries, 'both');
            if (first !== undefined) {
                this.say(truncateChat(`Trading: ${first}`.slice(0, CHAT_LIMIT)));
            }
        }
        this.lastAdvertiseAt = Date.now();
    }

    advertiseIsDue(): boolean {
        return advertiseDue(this.lastAdvertiseAt, Date.now(), this.advertiseSeconds);
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#7fb3ff' });
        p.title(`MarketMaker — ${this.status}`);
        switch (p.tabs('marketmaker', ['Deals', 'Summary', 'Stock', 'Book'])) {
            case 'Summary':
                this.paintSummary(p);
                break;
            case 'Stock':
                this.paintStock(p);
                break;
            case 'Book':
                this.paintBook(p);
                break;
            default:
                this.paintDeals(p);
        }
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    private paintDeals(p: PaintFrame): void {
        const lines = this.deals.map(d =>
            dealLine({
                clock: clockOf(d.atMs),
                customer: d.customer,
                kind: d.kind,
                count: d.count,
                item: displayName(this.cat, d.itemId),
                gp: d.gp,
                mixed: d.mixed
            })
        );
        const t = dealTotals(this.deals);
        p.fill('mm-deals', lines, {
            reserve: FOOTER_H,
            footer: `net ${t.net >= 0 ? '+' : ''}${formatGp(t.net)} · float ${formatGp(this.packCoins())}`
        });
    }

    private paintSummary(p: PaintFrame): void {
        const mins = (Date.now() - this.startedAt) / 60_000;
        const t = dealTotals(this.deals);
        const w = this.desk.current();
        p.row(`Runtime: ${fmtDuration(mins)}`, `Book: ${this.book?.name ?? '-'}`, `Spread: ${this.book?.margin ?? 0}%`);
        p.row(`Sold: ${this.sold}`, `Bought: ${this.bought}`, `Refused: ${this.refused}`);
        p.row(`GP in: ${formatGp(this.gpIn)}`, `GP out: ${formatGp(this.gpOut)}`, `Net: ${t.net >= 0 ? '+' : ''}${formatGp(t.net)}`);
        const worth = this.currentWorth();
        const change = worthChangePerHour(this.startWorth, worth, Date.now() - this.startedAt);
        const signed = (value: number): string => `${value >= 0 ? '+' : '-'}${formatGp(Math.abs(value))}`;
        p.row(`Net worth: ${formatGp(worth)}`, `Change/hr: ${change === null ? '-' : signed(change)}`, `Deals: ${t.count}`);
        p.row(
            `Per hour: ${mins > 1 ? signed(Math.round(t.net / (mins / 60))) : '-'}`,
            `Serving: ${w?.customer ?? 'nobody'}`,
            `Market: ${this.clearing ? 'clearing' : 'open'}`
        );
        p.gap(2);
        p.bar('Float', this.float() > 0 ? this.packCoins() / this.float() : 0);
        p.bar('Pack', Inventory.used() / 28);
        const rows = this.activeBook().rows.filter(r => rowValid(this.activeBook(), r));
        const stocked = rows.filter(r => this.stocked(r.id) > 0).length;
        p.bar('Stock', rows.length > 0 ? stocked / rows.length : 0);
    }

    private paintStock(p: PaintFrame): void {
        const book = this.activeBook();
        const lines = book.rows
            .map(r => {
                const held = this.stocked(r.id);
                const full = r.cap > 0 ? Math.min(1, held / r.cap) : 0;
                const filled = Math.round(full * 5);
                const name = displayName(this.cat, r.id);
                return { held, text: `${name.padEnd(20).slice(0, 20)} ${'#'.repeat(filled)}${'.'.repeat(5 - filled)} ${formatGp(held)} / ${formatGp(r.cap)}` };
            })
            .sort((a, b) => a.held - b.held)
            .map(r => (r.held === 0 ? { text: r.text, color: '#e05b5b' } : r.text));
        p.fill('mm-stock', lines, { reserve: FOOTER_H, footer: 'empty rows first' });
    }

    private paintBook(p: PaintFrame): void {
        const book = this.activeBook();
        const lines = book.rows.map(r => {
            const { buy, sell } = resolvePrices(book, r);
            const name = displayName(this.cat, r.id);
            const sides = `${r.buying ? 'B' : '-'}${r.selling ? 'S' : '-'}`;
            const text = `${name.padEnd(20).slice(0, 20)} ${formatGp(buy).padStart(8)} ${formatGp(sell).padStart(8)} ${formatGp(r.cap).padStart(7)}  ${sides}`;
            return rowValid(book, r) ? text : { text, color: '#e05b5b' };
        });
        p.fill('mm-book', lines, {
            reserve: FOOTER_H,
            footer: `${book.name} · spread ${book.margin}% · max ${formatGp(book.maxTradeValue)}`
        });
    }
}

function sameName(a: string, b: string): boolean {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Client.ts prefixes a moderator's chat username with @cr1@ / @cr2@ for the crown icon. */
function bareName(username: string | null): string {
    const raw = (username ?? '').trim();
    return /^@cr\d@/.test(raw) ? raw.slice(5) : raw;
}

/** Close stray modals and return to the stand tile. */
class Recover implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        return !this.bot.onStation();
    }

    async execute(): Promise<void> {
        const main = reader.modals().main;
        if (main !== -1) {
            this.bot.setStatus('closing a stray window');
            this.bot.noteStray(main);
            actions.closeModal();
            await Execution.delayTicks(1);
            return;
        }
        this.bot.setStatus('walking back to the stand');
        await Traversal.walkResilient(this.bot.standTile(), { radius: 1, timeoutMs: 60_000, log: m => this.bot.log(m) });
    }
}

/** Opportunistically trade against another MarketMaker's crossed advertisement. */
class ClearMarket implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        if (this.bot.hasClearing()) return true;
        if (Trade.active() || this.bot.counter().current() !== null) return false;
        if (this.bot.requests().size > 0 || this.bot.counter().nextIntent(Date.now(), this.bot.intentTtl()) !== null) return false;
        if (!this.bot.onStation() || !this.bot.bankReady(Date.now())) return false;
        if (settleDue(Inventory.free(), this.bot.packCoins(), this.bot.float(), this.bot.settleForced(), this.bot.saleReady())) return false;
        return this.bot.nextClear() !== null;
    }

    async execute(): Promise<void> {
        await this.bot.runClearing();
    }
}

/** The window is the transaction. Owns the loop while it is open, since movement cancels it. */
// Why: the bot's side is re-derived from the customer's every beat, so nothing here outlives the window.
class ServeWindow implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        return !this.bot.hasClearing() && (Trade.active() || this.bot.counter().current()?.expectedReceipt !== undefined);
    }

    async execute(): Promise<void> {
        const w = this.bot.counter().current();
        if (!w) {
            await Trade.decline();
            return;
        }
        if (!Trade.active() && w.expectedReceipt !== undefined) {
            await this.settle(w);
            return;
        }
        if (!w.sawOpen) {
            this.bot.log(`window with ${w.customer} is open on my side`);
            this.bot.greet(w.customer);
        }
        w.sawOpen = true;
        const partner = Trade.partner();
        if (partner !== null && !sameName(partner, w.customer)) {
            this.bot.log(`window opened with ${partner}, not ${w.customer} — declining`);
            await Trade.decline();
            this.bot.release(w.customer, 'someone else opened the window');
            return;
        }

        if (this.bot.tradeStalled()) {
            await Trade.decline();
            this.bot.abandon(w.customer, 'ran past the transaction window');
            return;
        }

        if (Trade.onConfirmScreen()) {
            await this.confirm(w);
            return;
        }

        const a = this.bot.appraiseNow(w.customer);
        const cat = this.bot.catalog();
        const theirSig = sideSignature(normaliseOffer(cat, Trade.theirOffer() as OfferItem[]));
        const mine = normaliseOffer(cat, Trade.myOffer() as OfferItem[]);

        const theirs = normaliseOffer(cat, Trade.theirOffer() as OfferItem[]);
        const beat = decideBeat({
            theirSig,
            window: w,
            oweMatched: offersMatch(mine, a.owe),
            wantMatched: offerCovers(theirs, a.want),
            oweAnything: a.owe.size > 0,
            oweFixed: a.kind === 'sell',
            stillBeatsNeeded: STILL_BEATS,
            reOfferCap: REOFFER_CAP,
            waitCap: WAIT_BEATS
        });
        w.waited = beat.do === 'wait' ? w.waited + 1 : 0;

        if (theirSig === w.lastSig) {
            w.stillBeats++;
        } else {
            w.stillBeats = 0;
            w.lastSig = theirSig;
            this.bot.tellAppraisal(a);
        }

        this.bot.setStatus(`${w.customer}: ${beat.do}`);

        switch (beat.do) {
            case 'offer':
                w.reOffers++;
                if (!(await this.bot.putUp(a.owe))) {
                    this.bot.log(this.bot.describeWindow(a));
                    await Trade.decline();
                    this.bot.abandon(w.customer, 'could not put up what I owe');
                }
                return;
            case 'accept':
                w.accepted = { give: new Map(a.owe), get: normaliseOffer(cat, Trade.theirOffer() as OfferItem[]) };
                await Trade.accept();
                return;
            case 'give-up':
                this.bot.say(`Trade declined: ${beat.reason}. ${this.bot.coolNote()}`);
                await Trade.decline();
                this.bot.abandon(w.customer, beat.reason);
                return;
            case 'wait':
                await Execution.delayTicks(1);
        }
    }

    /** The screen the accept lands on, re-read from its own components. */
    private async confirm(w: Window): Promise<void> {
        const { customer, accepted } = w;
        if (!accepted) {
            await Trade.decline();
            this.bot.abandon(customer, 'confirm screen with nothing agreed');
            return;
        }
        const ok = this.bot.confirmMatches(accepted);
        if (ok === null) {
            await Execution.delayTicks(1);
            return;
        }
        if (!ok) {
            this.bot.say(`Trade declined: the confirm screen changed. ${this.bot.coolNote()}`);
            await Trade.decline();
            this.bot.abandon(customer, 'confirm screen does not match what was accepted');
            return;
        }
        w.expectedReceipt ??= [...accepted.get]
            .filter(([id]) => !accepted.give.has(id))
            .map(([id, count]) => ({ id, expected: this.bot.packCount(id) + count }));
        await Trade.accept();
        await Execution.delayUntil(() => !Trade.active(), 8_000);
        if (!Trade.active()) {
            await this.settle(w);
        }
    }

    private async settle(w: Window): Promise<void> {
        const received = w.expectedReceipt ?? [];
        const settled = await Execution.delayUntil(
            () => received.length > 0 && received.every(({ id, expected }) => this.bot.packCount(id) >= expected),
            TRADE_GONE_MS
        );
        if (settled && w.accepted) {
            this.bot.completed(w.accepted, w.customer);
        } else {
            this.bot.abandon(w.customer, 'trade closed without receiving the agreed items');
        }
    }
}

/** Take whoever asked first. The engine turns the rest away while a window is open. */
class OpenWindow implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        // Why: requesting while the bank is still closing opens the window on their client and not on ours, and the bot then owns a window it cannot see.
        if (this.bot.hasClearing() || this.bot.counter().current() !== null || this.bot.requests().size === 0 || Trade.active() || reader.modals().main !== -1) {
            return false;
        }
        // Why: Settle sits below this task, so a pack with no room has to yield the tick or the queue keeps it opening windows it cannot take goods into.
        if (bankBeforeServing(Inventory.free(), this.bot.packCoins(), this.bot.float(), this.bot.bankReady(Date.now()), this.bot.settleForced(), this.bot.saleReady())) {
            return false;
        }
        // Why: this task runs ahead of Restock, so claiming the tick when every request is waiting on a bank trip starves the fetch that would let any of them open.
        const now = Date.now();
        return this.candidates(now).some(name => {
            if (this.bot.blocked(name) || this.bot.counter().onCooldown(name, now)) {
                return true;
            }
            const want = this.bot.counter().intentFor(name, now, this.bot.intentTtl());
            return want === null || saleStock(want, id => this.bot.packCount(id)) >= want.maxQty;
        });
    }

    // Why: a sale in progress is served before anyone else's window, or the goods fetched for it sit in a pack another customer is filling; the others keep their place in the queue and hear why once.
    /** Whose request may open a window now. */
    private candidates(now: number): string[] {
        const sale = this.bot.counter().nextIntent(now, this.bot.intentTtl());
        const names = [...this.bot.requests()];
        const picked = windowCandidates(names, sale?.customer ?? null);
        if (sale !== null) {
            for (const name of names) {
                if (!picked.includes(name) && this.toldWaiting.get(name) !== sale.customer) {
                    this.toldWaiting.set(name, sale.customer);
                    this.bot.say(`${name}, serving ${sale.customer} first. One moment.`);
                }
            }
        }
        return picked;
    }

    private readonly toldWaiting = new Map<string, string>();

    async execute(): Promise<void> {
        const now = Date.now();
        for (const name of this.candidates(now)) {
            if (this.bot.blocked(name) || this.bot.counter().onCooldown(name, now)) {
                this.bot.requests().delete(name);
                continue;
            }

            // Why: opening before the goods are in the pack strands the window, because Restock cannot run while one is open and the bot then owes nothing until the deadline.
            const want = this.bot.counter().intentFor(name, now, this.bot.intentTtl());
            if (want !== null && saleStock(want, id => this.bot.packCount(id)) < want.maxQty) {
                const what = saleName(this.bot.catalog(), want);
                this.bot.say(`Fetching your ${what}, one moment.`);
                continue;
            }

            this.bot.requests().delete(name);
            this.bot.setStatus(`opening a window with ${name}`);
            this.bot.log(`opening a window with ${name}`);
            if (!(await Trade.request(name))) {
                this.bot.log(`${name} is not in range to trade`);
                this.bot.say(`${name}, stand next to me.`);
                continue;
            }
            this.bot.counter().open(name, Date.now());
            return;
        }
        await Execution.delayTicks(1);
    }
}

/** Fetch the goods a chat request named, before its customer turns up. */
class Restock implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        if (this.bot.hasClearing() || Trade.active() || this.bot.counter().current() !== null) {
            return false;
        }
        // Why: a trip that is owed, after a buy, on a full pack or on takings over the float, runs before the fetch, or Settle's deposit takes the fetched goods back to the bank with the takings.
        if (!this.bot.bankReady(Date.now()) || settleDue(Inventory.free(), this.bot.packCoins(), this.bot.float(), this.bot.settleForced(), this.bot.saleReady())) {
            return false;
        }
        const want = this.bot.counter().nextIntent(Date.now(), this.bot.intentTtl());
        return want !== null && saleStock(want, id => this.bot.packCount(id)) < want.maxQty;
    }

    async execute(): Promise<void> {
        const want = this.bot.counter().nextIntent(Date.now(), this.bot.intentTtl())!;
        const name = saleName(this.bot.catalog(), want);
        this.bot.setStatus(`fetching ${name} for ${want.customer}`);

        if (!(await Banking.open({ stand: this.bot.standTile(), boothName: BOOTH.name, boothOp: BOOTH.op, log: m => this.bot.log(m) }))) {
            this.bot.log('could not open the bank to restock');
            return;
        }
        await Bank.setNoteMode(true);

        for (const id of saleItems(want)) {
            const short = want.maxQty - this.bot.packCount(id);
            if (short <= 0) continue;
            await Bank.withdrawXById(id, short, notedId(this.bot.catalog(), id) ?? id);
            if (!(await Execution.delayUntil(() => this.bot.packCount(id) >= want.maxQty, 5_000))) {
                this.bot.backOffBank(`${displayName(this.bot.catalog(), id)} ${this.bot.packCount(id)}/${want.maxQty}`);
            }
        }

        await this.bot.refreshLedger();
        await Bank.close();
        // Why: the modal reads closed a tick before the engine has settled it, and a trade request sent in that gap opens the window on the customer's client alone. Every purchase runs into it, since fetching the goods puts a bank trip directly in front of opening the window.
        await Execution.delayTicks(2);

        const got = saleStock(want, id => this.bot.packCount(id));
        if (got >= want.maxQty) {
            this.bot.counter().renew(want.customer, Date.now());
            // Why: the chat filter masks a name and the letters after it, and with the name mid-line it ate the T of Trade me; the name goes last.
            this.bot.say(`Got your ${name}. Trade me, ${want.customer}.`);
            return;
        }
        if (got > 0) {
            // Why: the order is cut to what arrived, or Restock keeps going back for the rest and never lets Settle run.
            this.bot.counter().limitTo(want.customer, got);
            this.bot.counter().renew(want.customer, Date.now());
            this.bot.say(`I could only get ${formatGp(got)} x ${name}. Trade me, ${want.customer}.`);
            return;
        }
        if (this.bot.counter().missedStock(want.customer, STOCK_TRIES)) {
            this.bot.say(`${want.customer}, I could not get your ${name}. Ask me again.`);
            this.bot.counter().forget(want.customer);
        }
    }
}

/** Bank the takings and keep the coin float topped up. */
class Settle implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        if (this.bot.hasClearing() || Trade.active() || this.bot.counter().current() !== null || !this.bot.bankReady(Date.now())) {
            return false;
        }
        // Why: holding an order used to block banking outright, so a pack that filled up could never be emptied and takings over the float held every window shut with the order waiting on one.
        const due = settleDue(Inventory.free(), this.bot.packCoins(), this.bot.float(), this.bot.settleForced(), this.bot.saleReady());
        return settleRuns({ due, floatShort: this.bot.floatShort() > 0, orderLive: this.bot.counter().nextIntent(Date.now(), this.bot.intentTtl()) !== null });
    }

    async execute(): Promise<void> {
        this.bot.setSettleOwed(true);
        this.bot.setStatus('banking the takings');
        if (!(await Banking.open({ stand: this.bot.standTile(), boothName: BOOTH.name, boothOp: BOOTH.op, log: m => this.bot.log(m) }))) {
            this.bot.backOffBank('could not open the bank');
            return;
        }

        try {
            if (!(await Bank.backpackReady()) || !(await Bank.waitReady())) {
                this.bot.backOffBank('bank inventory did not load');
                return;
            }
            const coins = this.bot.coins();
            await Bank.depositAllMatching((_name, id) => id !== coins, m => this.bot.log(m), 5);
            if (!Bank.isOpen() || Inventory.items().some(item => item.id !== coins)) {
                if (Bank.isOpen()) await this.bot.refreshLedger();
                this.bot.backOffBank('goods still in the pack');
                return;
            }

            const purse = this.bot.packCoins();
            const target = Math.min(this.bot.float(), purse + Bank.countById(coins));
            if (purse > target) await Bank.depositXById(coins, purse - target);
            if (purse < target) await Bank.withdrawXById(coins, target - purse);
            if (!Bank.isOpen() || !(await this.bot.refreshLedger()) || this.bot.packCoins() !== target) {
                this.bot.backOffBank(`float ${this.bot.packCoins()}/${target}`);
                return;
            }
            this.bot.setSettleOwed(false);
            if (this.bot.sortDue()) {
                await this.bot.sortBankNow();
                await this.bot.refreshLedger();
            }
        } finally {
            if (!(await Bank.close())) await Execution.delayTicks(2);
        }
    }
}

class Advertise implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        return !Trade.active() && this.bot.advertiseIsDue();
    }

    async execute(): Promise<void> {
        this.bot.advertiseNow();
        await Execution.delayTicks(1);
    }
}

/** Always last: ages out the window. Chat is pumped from the loop, not from here. */
class Listen implements Task {
    constructor(private readonly bot: MarketMaker) {}

    validate(): boolean {
        return true;
    }

    async execute(): Promise<void> {
        const w = this.bot.counter().current();
        this.bot.setStatus(w ? `serving ${w.customer}` : 'open for business');
        this.bot.dropExpired();
        await Execution.delayTicks(1);
    }
}
