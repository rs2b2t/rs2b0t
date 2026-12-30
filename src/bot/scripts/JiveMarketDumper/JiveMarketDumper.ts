import { reader } from '../../adapter/ClientAdapter.js';
import { Bank } from '../../api/bank/Bank.js';
import { openBankAccess } from '../../api/bank/Banking.js';
import { BANK_LOCATIONS, nearestBank, type BankLocation } from '../../api/bank/BankLocations.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { offersMatch } from '../../api/market/driveMarketTrade.js';
import { liveCatalog, type Catalog } from '../../api/market/catalog.js';
import { Players } from '../../api/players/Players.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { namesMatch } from '../../api/trade/PartnerTrade.js';
import { Trade } from '../../api/trade/Trade.js';
import { Modals } from '../../api/ui/widgets/Modals.js';
import { Traversal } from '../../api/walking/Traversal.js';
import Tile from '../../geometry/Tile.js';
import { jiveFrame } from '../../paint/jive.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { offerPile } from './offering.js';
import { withdrawPile } from './withdrawal.js';
import { COINS, PACK, TRADE_SLOTS, acceptAction, decide, dumpables, heldWithOffer, itemCounts, planPile, type Dumpable, type Step } from './logic.js';

const BOOTH = { name: 'Bank booth', op: 'Use-quickly' };
const CATALOG_WAIT_MS = 15_000;
const WALK_MS = 120_000;
const WINDOW_WAIT_MS = 40_000;
const MAX_UNANSWERED_REQUESTS = 3;
const BUSY_PAUSE_MS = 3_000;
/** Past the maker's own give-up on a pile it will not pay for. */
const OFFER_WAIT_MS = 20_000;
const OFFER_STATUS_COMPONENT = 3431;
const STABLE_POLLS = 3;
const POLL_MS = 500;
/** Ticks with neither screen up that still count as the handover between them. */
const HANDOVER_TICKS = 3;
const ACCEPT_STEPS = 30;
const ACCEPT_STEP_MS = 900;
const COINS_LAND_MS = 5_000;
const MAKER_MISSES = 10;
const TOP_LINES = 3;

/** The option that leaves the bank to the walker. */
export const NEAREST_BANK = 'Nearest';

// Why: the maker stands at a bank of its own choosing and the nearest one to wherever the dumper started is not always that bank, so the operator names it and the run walks there.
/** The bank a setting names, or null for the nearest one. */
export function bankChoice(name: string): BankLocation | null {
    const want = name.trim().toLowerCase();
    if (want === '' || want === NEAREST_BANK.toLowerCase()) {
        return null;
    }
    return BANK_LOCATIONS.find(b => b.name.toLowerCase() === want) ?? null;
}

export const SETTINGS: SettingsSchema = {
    maker: { type: 'string', default: '', label: 'Maker name', help: 'the player running MarketMaker; start this script standing beside it, at its bank' },
    bank: {
        type: 'string',
        default: NEAREST_BANK,
        options: [NEAREST_BANK, ...BANK_LOCATIONS.map(b => b.name)],
        label: 'Bank',
        help: 'where the takings go between trips. Pick the maker\'s own bank, since the nearest one to where this starts is not always the one it stands at'
    }
};

export default class JiveMarketDumper extends TaskBot {
    override loopDelay = 600;

    private status = 'starting';
    private startedAt = Date.now();
    private cat: Catalog | null = null;
    private bank: BankLocation | null = null;
    private bankTile: Tile | null = null;
    private bankName = 'the bank';
    private soldByName = new Map<string, number>();
    private lastBank: Dumpable[] = [];

    maker = '';
    trades = 0;
    gp = 0;
    /** Rows the maker would not take at any price, so the next pile is a different one. */
    refused = new Set<number>();

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        this.maker = this.settings.str('maker', '').trim();
        if (this.maker === '') {
            this.requestFinish('[dumper] no maker named in the settings');
            return;
        }
        this.startedAt = Date.now();
        if (!(await Execution.delayUntil(() => liveCatalog().items.length > 0, CATALOG_WAIT_MS))) {
            this.requestFinish('[dumper] the item catalogue never loaded');
            return;
        }
        this.cat = liveCatalog();
        if (!(await this.resolveBank())) {
            return;
        }
        if (!(await this.bankThePack())) {
            return;
        }
        this.log(`[dumper] selling stock to ${this.maker}, whatever it pays, banking at ${this.bankName}`);
        this.add(new ContinueDialog(), new Sell(this), new Restock(this), new Approach(this));
    }

    private async resolveBank(): Promise<boolean> {
        const here = Game.tile();
        if (!here) {
            return false;
        }
        const named = this.settings.str('bank', NEAREST_BANK);
        const bank = bankChoice(named) ?? nearestBank(here);
        if (!bank) {
            this.requestFinish('[dumper] no reachable bank');
            return false;
        }
        this.bank = bank;
        this.bankTile = bank.tile;
        this.bankName = bank.name;
        if (bank.tile.level === here.level && bank.tile.distanceTo(here) <= 6) {
            return true;
        }
        this.setStatus(`walking to ${bank.name}`);
        if (!(await Traversal.walkResilient(bank.tile, { radius: 3, attempts: 4, timeoutMs: WALK_MS, log: m => this.log(`  ${m}`) }))) {
            this.requestFinish(`[dumper] the walk to ${bank.name} failed`);
            return false;
        }
        return true;
    }

    // Why: a pack the run starts with is the operator's own goods rather than a planned pile, and `decide` reads any loaded pack as one and walks it to the maker; banking it first also means the first pile is planned off everything banked.
    async bankThePack(): Promise<boolean> {
        if (Inventory.used() === 0) {
            return true;
        }
        const had = Inventory.used();
        this.setStatus('banking the pack');
        if (!(await this.openBank())) {
            this.requestFinish(`[dumper] could not open ${this.bankName} to bank the ${had} occupied slot(s)`);
            return false;
        }
        await Bank.depositAllMatching(() => true);
        if (!(await Execution.delayUntil(() => Inventory.used() === 0, 5000))) {
            this.requestFinish(`[dumper] ${Inventory.used()} slot(s) of the pack would not go into the bank`);
            return false;
        }
        this.log(`[dumper] banked the ${had} occupied slot(s)`);
        await Bank.close();
        return true;
    }

    override recoveryAnchor(): Tile | null {
        return this.bankTile;
    }

    setStatus(s: string): void {
        this.status = s;
    }

    async openBank(): Promise<boolean> {
        if (Bank.isOpen()) {
            return true;
        }
        this.setStatus('opening the bank');
        const log = (m: string) => this.log(`  ${m}`);
        const opened = await openBankAccess(this.bank, BOOTH, log);
        if (opened) {
            return true;
        }
        this.log('[dumper] could not open the bank, will retry');
        return false;
    }

    /** What a trade window could carry among these, less the rows the maker has already turned down. */
    dumpable(items: readonly { id: number; count: number }[], _banked = false): Dumpable[] {
        return this.cat === null ? [] : dumpables(items, this.cat).filter(d => !this.refused.has(d.id));
    }

    tradingWithMaker(): boolean {
        return namesMatch(Trade.partner() ?? '', this.maker);
    }

    saleGoods(_pile: readonly Dumpable[]): ReadonlyMap<number, number> {
        return itemCounts(Trade.myOffer());
    }

    // Why: an offered item leaves the pack view, so mid-window the pile has to count what is already staked or it reads as empty and a good trade gets declined for nothing.
    packPile(): Dumpable[] {
        if (Trade.onOfferScreen()) {
            const pack = reader.tradeSidePack();
            const offered = Trade.myOffer();
            if (pack.length || offered.length) return this.dumpable(heldWithOffer(pack, offered));
        }
        return this.dumpable(Inventory.items());
    }

    step(): Step {
        return decide({ tradeActive: Trade.active(), pile: this.packPile().length });
    }

    makerNear(): { tile: Tile; distance: number } | null {
        const here = Game.tile();
        const player = Players.query().where(p => namesMatch(p.name ?? '', this.maker)).nearest();
        if (!here || !player) {
            return null;
        }
        const tile = player.tile();
        return { tile, distance: Math.max(Math.abs(tile.x - here.x), Math.abs(tile.z - here.z)) };
    }

    busyLines(): number {
        return reader.chat(20).filter(l => l.type === 0 && /busy at the moment/i.test(l.text)).length;
    }

    refuse(lines: readonly Dumpable[]): void {
        for (const line of lines) {
            this.refused.add(line.id);
        }
        this.log(`[dumper] ${this.maker} would not take ${lines.map(l => l.displayName).join(', ')}, leaving ${lines.length === 1 ? 'it' : 'them'} banked`);
    }

    noteBank(list: Dumpable[]): void {
        this.lastBank = list;
    }

    noteSale(lines: readonly Dumpable[], gp: number): void {
        this.trades++;
        this.gp += gp;
        for (const l of lines) {
            this.soldByName.set(l.displayName, (this.soldByName.get(l.displayName) ?? 0) + l.count);
        }
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const { frame: p, page, section } = jiveFrame(ctx, {
            script: 'JiveMarketDumper',
            status: this.status,
            pages: ['Statistics', 'Options'],
            sections: ['Overview', 'Stock']
        });
        const mins = (Date.now() - this.startedAt) / 60_000;

        if (page === 'Options') {
            p.statGrid([
                [{ text: `Maker: ${this.maker || 'unset'}` }, { text: `Bank: ${this.bankName}` }]
            ]);
        } else if (section === 'Overview') {
            p.statGrid([
                [{ text: `Runtime: ${fmtDuration(mins)}` }, { text: `Taken: ${this.gp.toLocaleString()}gp` }],
                [{ text: `Trades: ${this.trades}` }, { text: `Gp/hr: ${mins > 0.5 ? Math.round((this.gp / mins) * 60).toLocaleString() : 'n/a'}` }],
                [{ text: `Pile: ${this.packPile().length} kinds` }, { text: `Refused: ${this.refused.size}` }]
            ]);
            p.bar('Pack', Inventory.used() / PACK);
        } else {
            const rows = this.lastBank.slice(0, TOP_LINES).map(d => [{ text: `${d.count}x ${d.displayName}` }]);
            p.statGrid([
                ...rows,
                [{ text: `Banked kinds: ${this.lastBank.length}` }, { text: `Sold kinds: ${this.soldByName.size}` }]
            ]);
        }

        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }
}

// Why: everything goes in, coins included, so the payment lands in the bank and the withdrawal always starts from an empty pack; notes, since the maker keeps four slots free and its pack is also its coin float.
class Restock implements Task {
    private loading = false;
    constructor(private bot: JiveMarketDumper) {}

    validate(): boolean {
        return this.loading ? !Trade.active() : this.bot.step().kind === 'bank';
    }

    async execute(): Promise<void> {
        const bot = this.bot;
        if (!(await bot.openBank())) {
            return;
        }
        this.loading = true;
        bot.setStatus('banking the takings');
        if (!(await Bank.backpackReady())) return;
        if (Inventory.used() > 0) {
            await Bank.depositAllMatching(() => true);
            if (Inventory.used() > 0) return;
        }
        if (!(await Bank.waitReady(5000))) {
            bot.log(Bank.isOpen() ? '[dumper] the bank list has not filled in, retrying' : '[dumper] the bank window closed, retrying');
            return;
        }

        const list = bot.dumpable(Bank.items(), true);
        bot.noteBank(list);
        const pile = planPile(list, TRADE_SLOTS);
        if (pile.length === 0) {
            await Bank.close();
            bot.setStatus('stopped');
            bot.requestFinish(bot.refused.size === 0
                ? `[dumper] no more stock to sell; ${bot.trades} trade(s) took ${bot.gp.toLocaleString()}gp`
                : `[dumper] all that is left is ${bot.refused.size} kind(s) ${bot.maker} would not take; ${bot.trades} trade(s) took ${bot.gp.toLocaleString()}gp`);
            return;
        }
        bot.setStatus(`withdrawing ${describe(pile)}`);
        if (!(await withdrawPile(pile))) {
            bot.log('[dumper] the full withdrawal did not land, rechecking the pack');
            return;
        }
        if (!(await Bank.close())) {
            bot.log('[dumper] the bank would not close, retrying');
            return;
        }
        this.loading = false;
        bot.log(`[dumper] took ${describe(pile)}`);
    }
}

// Why: a "Trade with" click clears the pending action and shuts a window that opened the same tick.
class Approach implements Task {
    private misses = 0;
    private unanswered = 0;

    constructor(private bot: JiveMarketDumper) {}

    validate(): boolean {
        return this.bot.step().kind === 'approach';
    }

    private async finish(reason: string): Promise<void> {
        if (this.bot.delegated && !(await this.bot.bankThePack())) return;
        this.bot.setStatus('stopped');
        this.bot.requestFinish(reason);
    }

    async execute(): Promise<void> {
        const bot = this.bot;
        const near = bot.makerNear();
        if (!near) {
            this.misses++;
            if (this.misses >= MAKER_MISSES) {
                return this.finish(`[dumper] ${bot.maker} is not in sight; start this beside the maker`);
            }
            bot.setStatus(`looking for ${bot.maker}`);
            await Execution.delayTicks(2);
            return;
        }
        this.misses = 0;
        if (near.distance > 2) {
            bot.setStatus(`walking to ${bot.maker}`);
            await Traversal.walkResilient(near.tile, { radius: 1, attempts: 3, timeoutMs: WALK_MS, log: m => bot.log(`  ${m}`) });
            return;
        }
        const here = Game.tile();
        if (here && near.distance === 0) {
            await Traversal.walkResilient(new Tile(here.x + 1, here.z, here.level), { radius: 0, attempts: 2, timeoutMs: 20_000, log: m => bot.log(`  ${m}`) });
            return;
        }
        await Modals.closeIfOpen();

        const busyBefore = bot.busyLines();
        bot.setStatus(`asking ${bot.maker} to trade`);
        if (!(await Trade.request(bot.maker))) {
            bot.log(`[dumper] ${bot.maker} is not in the scene to click`);
            await Execution.delayTicks(2);
            return;
        }
        const answered = await Execution.delayUntil(() => Trade.onOfferScreen() || bot.busyLines() > busyBefore, WINDOW_WAIT_MS);
        if (Trade.onOfferScreen()) {
            this.unanswered = 0;
            return;
        }
        if (bot.delegated && !answered && ++this.unanswered >= MAX_UNANSWERED_REQUESTS) {
            return this.finish(`[dumper] ${bot.maker} did not open the trade window after ${this.unanswered} requests`);
        }
        bot.log(answered ? `[dumper] ${bot.maker} is busy at the bank, asking again shortly` : `[dumper] ${bot.maker} did not open the window, asking again`);
        await Execution.delay(BUSY_PAUSE_MS);
    }
}

function describe(lines: readonly Dumpable[]): string {
    return lines.map(l => `${l.count} ${l.displayName}`).join(' + ');
}

function coinsOn(offer: readonly { id: number; count: number }[]): number {
    return offer.filter(o => o.id === COINS).reduce((sum, o) => sum + Math.max(0, o.count), 0);
}

// Why: the maker prices what it sees and pays what it carries, so every line goes up and whatever it bids is taken; only a pile it will not pay for at all is pulled back, since it never completes a trade it owes nothing on.
class Sell implements Task {
    constructor(private bot: JiveMarketDumper) {}

    validate(): boolean {
        return this.bot.step().kind === 'trade';
    }

    async execute(): Promise<void> {
        const bot = this.bot;
        if (!Trade.onOfferScreen() || !bot.tradingWithMaker()) {
            await Trade.decline();
            return;
        }
        const coinsBefore = Inventory.countById(COINS);
        const pile = bot.packPile();
        if (pile.length === 0) {
            bot.log('[dumper] nothing left to offer, closing the window');
            await Trade.decline();
            return;
        }
        bot.setStatus(`offering ${describe(pile)}`);
        if (!(await offerPile(pile))) {
            if (Trade.onOfferScreen()) bot.log('[dumper] waiting for the full pile to appear in the offer');
            return;
        }
        const goods = bot.saleGoods(pile);
        bot.setStatus(`waiting on ${bot.maker}`);
        const offered = await this.awaitOffer();
        if (!Trade.active()) {
            bot.log(`[dumper] ${bot.maker} closed the window without paying`);
            bot.refuse(pile);
            return;
        }
        if (offered <= 0) {
            bot.log(`[dumper] ${bot.maker} put up nothing for ${describe(pile)}`);
            bot.refuse(pile);
            await Trade.decline();
            return;
        }
        await this.accept(pile, coinsBefore, offered, goods);
    }

    /** The coins the maker settles on, or zero when it puts up nothing for the pile. */
    private async awaitOffer(): Promise<number> {
        const deadline = Date.now() + OFFER_WAIT_MS;
        let coins = 0;
        let stable = 0;
        const makerAccepted = () => reader.ifText(OFFER_STATUS_COMPONENT) === 'Other player has accepted.';
        while (Trade.onOfferScreen() && Date.now() < deadline) {
            const now = coinsOn(Trade.theirOffer());
            stable = now > 0 && now === coins ? stable + 1 : 0;
            coins = now;
            if (stable >= STABLE_POLLS || (coins > 0 && makerAccepted())) {
                return coins;
            }
            await Execution.delayUntil(() => !Trade.onOfferScreen() || (coins > 0 && makerAccepted()) || coinsOn(Trade.theirOffer()) !== coins, POLL_MS);
        }
        return coins;
    }

    private async accept(pile: Dumpable[], coinsBefore: number, offered: number, goods: ReadonlyMap<number, number>): Promise<void> {
        const bot = this.bot;
        bot.setStatus(`accepting ${offered.toLocaleString()}gp`);
        let dead = 0;
        let confirmedPayment = 0;
        for (let step = 0; step < ACCEPT_STEPS; step++) {
            const view = { onOffer: Trade.onOfferScreen(), onConfirm: Trade.onConfirmScreen(), deadTicks: dead };
            const action = acceptAction(view, HANDOVER_TICKS);
            if (action === 'done' || (action === 'wait' && confirmedPayment > 0 && Inventory.countById(COINS) - coinsBefore >= confirmedPayment)) {
                break;
            }
            if (action === 'wait') {
                dead++;
                await Execution.delayTicks(1);
                continue;
            }
            dead = 0;
            if (!bot.tradingWithMaker() || (view.onOffer && confirmedPayment > 0)) {
                await Trade.decline();
                return;
            }
            if (view.onConfirm && !reader.tradeConfirmReady()) {
                await Execution.delayTicks(1);
                continue;
            }
            const shown = view.onConfirm ? reader.tradeConfirmOffers() : { mine: Trade.myOffer(), theirs: Trade.theirOffer() };
            const payment = coinsOn(shown.theirs);
            if (!offersMatch(itemCounts(shown.mine), goods) || payment < offered) {
                bot.log('[dumper] goods or payment changed, retrying the sale');
                await Trade.decline();
                return;
            }
            if (await Trade.accept() && view.onConfirm) confirmedPayment = payment;
            await Execution.delayUntil(() => view.onOffer ? !Trade.onOfferScreen() : !Trade.onConfirmScreen(), ACCEPT_STEP_MS);
        }
        if (Trade.active()) {
            bot.log('[dumper] the trade never closed, walking out of it');
            await Trade.decline();
            return;
        }
        // Why: the pack shows the payment only once the window is gone, so the coins are waited for rather than read on the next tick.
        if (!confirmedPayment) return;
        await Execution.delayUntil(() => Inventory.countById(COINS) - coinsBefore >= confirmedPayment, COINS_LAND_MS);
        const gp = Inventory.countById(COINS) - coinsBefore;
        if (gp < confirmedPayment) {
            bot.log(`[dumper] the expected payment of ${confirmedPayment}gp did not arrive`);
            return;
        }
        bot.noteSale(pile, gp);
        bot.log(`[dumper] dumped ${describe(pile)} for ${gp.toLocaleString()}gp`);
    }
}
