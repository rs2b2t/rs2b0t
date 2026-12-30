import { gemByCutId } from './GemCutterLogic.js';
import { CRUSHED_GEMSTONE_ID } from './GemCutterLogic.js';
import { withdrawOp } from '../../api/bank/Bank.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { actions, reader } from '../../adapter/ClientAdapter.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Input } from '../../input/Input.js';
import { Inventory, type InvItem } from '../../api/inventory/Inventory.js';
import { Bank, selectNoteMode } from '../../api/bank/Bank.js';
import { openBankAccess } from '../../api/bank/Banking.js';
import { nearestBank, type BankLocation } from '../../api/bank/BankLocations.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { CHISEL_ID, EMPTY_CONFIRMATIONS, EmptyConfirmations, GEM_OPTIONS, eligibleGems, gemByUncutId, opIndex, type GemDef } from './GemCutterLogic.js';

const BOOTH = { name: 'Bank booth', op: 'Use-quickly' };


export const GEM_CUTTER_SETTINGS: SettingsSchema = {
    gems: {
        type: 'string[]',
        default: [],
        options: GEM_OPTIONS,
        label: 'Gems to cut',
        help: 'check specific gems to restrict the run; leave all unchecked to cut every gem your Crafting level allows — the bot deposits everything from your pack into the bank each cycle, including non-gems, so start with nothing valuable carried'
    },
    fastBank: {
        type: 'boolean',
        default: true,
        label: 'Instant bank leg',
        help: 'deposit the pack, withdraw a full load of uncut gems and close in one bank pass; a miss falls back to the confirmed route for that trip'
    }
};

export default class GemCutter extends TaskBot {
    override loopDelay = 100;

    private eligible: GemDef[] = [];
    private deniedKeys = new Set<string>();
    private readonly empty = new EmptyConfirmations(); // gems confirmed empty after 3 settled bank checks
    private plannedLevel = -1;
    private trips = 0;
    private status = 'starting';
    private startedAt = Date.now();
    private xpAtStart = 0;
    private refused = false;
    private fastBank = true;
    private bank: BankLocation | null = null;
    private bankAccess: { name: string; op: string } = BOOTH;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(
            () => Game.ingame() && Game.tile() !== null && Skills.level('crafting') > 0,
            8000
        );
        this.refreshEligible();

        if (this.eligible.length === 0) {
            this.log(`No gems to cut — Crafting ${Skills.level('crafting')} with no selectable gem at or above level. Stopping.`);
            this.requestFinish('no selectable gems at the player\'s Crafting level');
            return;
        }

        this.startedAt = Date.now();
        this.xpAtStart = Skills.xp('crafting');
        this.fastBank = this.settings.bool('fastBank', true);

        this.on('chat.message', e => {
            if (e.text.includes('You need a Crafting level of') && e.text.includes('to cut')) {
                this.refused = true;
            }
        });

        this.log(`GemCutter — cut ${this.eligible.map(g => g.name).join(', ')} (Crafting ${Skills.level('crafting')})`);
        this.add(
            new Cut(this),
            new BankTrip(this)
        );
    }

    override async loop(): Promise<number | void> {
        const level = Skills.level('crafting');
        if (level !== this.plannedLevel) {
            this.plannedLevel = level;
            this.refreshEligible();
        }
        // Stop after the bank confirms every eligible gem is empty (three settled checks each).
        const remaining = this.eligible.filter(g => !this.empty.isConfirmed(g.key));
        if (remaining.length === 0) {
            this.log(`All selected gems confirmed empty in bank (${EMPTY_CONFIRMATIONS} checks each) — no eligible gems left, stopping`);
            this.requestFinish('all gems confirmed empty in bank');
            return;
        }
        return super.loop();
    }

    private refreshEligible(): void {
        this.eligible = eligibleGems(
            Skills.level('crafting'),
            this.settings.list('gems', [])
        ).filter(g => !this.deniedKeys.has(g.key));
    }

    setStatus(s: string): void {
        this.status = s;
    }
    targets(): GemDef[] {
        return this.eligible.filter(g => !this.empty.isConfirmed(g.key));
    }
    emptyStreak(gem: GemDef): number {
        return this.empty.streak(gem.key);
    }
    countTrip(): void {
        this.trips++;
    }
    deny(gem: GemDef): void {
        this.deniedKeys.add(gem.key);
        this.eligible = this.eligible.filter(g => g.key !== gem.key);
        this.log(`Crafting ${gem.level} required for ${gem.name} — skipping it`);
        if (this.eligible.length === 0) {
            this.log('no cuttable gems remain — stopping');
            this.requestFinish('no cuttable gems remain');
        }
    }
    takeRefusal(): boolean {
        const r = this.refused;
        this.refused = false;
        return r;
    }
    /** Why: a single missing read can be a stale bank list, so only three consecutive settled misses retire the gem. */
    noteMissing(gem: GemDef, why: string): void {
        if (this.empty.isConfirmed(gem.key)) {
            return;
        }
        const streak = this.empty.miss(gem.key);
        if (streak >= EMPTY_CONFIRMATIONS) {
            this.log(`${gem.name} confirmed empty in bank (${streak}/${EMPTY_CONFIRMATIONS} checks) — skipping on future trips`);
        } else {
            this.log(`${gem.name} ${why} (${streak}/${EMPTY_CONFIRMATIONS}) — checking again next trip`);
        }
    }
    notePresent(gem: GemDef): void {
        this.empty.present(gem.key);
    }

    /** Why: bank requests are handled in send order, so the deposit-alls, the Withdraw-Alls and the close can all go without a wait between them. */
    fastBankEnabled(): boolean {
        return this.fastBank;
    }

    async fastBankTrip(): Promise<boolean> {
        if (!this.fastBank || !Bank.ready() || !await selectNoteMode(false)) {
            return false;
        }
        const side = reader.bankSideItems();
        if (side.length === 0) {
            return false;
        }
        const deposits = new Map<number, { id: number; slot: number; comId: number; op: number }>();
        for (const item of side) {
            if (item.id === CHISEL_ID) {
                continue;
            }
            const op = opIndex(item.ops, /deposit[\s-]*all/i);
            if (op === -1) {
                return false;
            }
            if (!deposits.has(item.id)) {
                deposits.set(item.id, { id: item.id, slot: item.slot, comId: item.comId, op });
            }
        }

        const bank = Bank.items();
        let chisel: { id: number; slot: number; comId: number; op: number } | null = null;
        if (Inventory.countById(CHISEL_ID) === 0) {
            const row = bank.find(i => i.id === CHISEL_ID && i.count > 0);
            if (!row) {
                return false;
            }
            const op = opIndex(row.ops, /withdraw[\s-]*1\b/i);
            if (op === -1) {
                return false;
            }
            chisel = { id: row.id, slot: row.slot, comId: row.comId, op };
        }
        const draws: { id: number; slot: number; comId: number; op: number; gem: GemDef }[] = [];
        const missing: GemDef[] = [];
        for (const gem of this.targets()) {
            const item = bank.find(i => i.id === gem.uncutId && i.count > 0);
            if (!item) {
                missing.push(gem);
                continue;
            }
            const op = opIndex(item.ops, /withdraw[\s-]*all/i);
            if (op === -1) {
                return false;
            }
            draws.push({ id: item.id, slot: item.slot, comId: item.comId, op, gem });
        }
        // Why: with nothing drawn the confirmed route runs the same trip and records the misses, so they are not counted twice.
        if (draws.length === 0) {
            return false;
        }

        const beforeUsed = Inventory.used();
        for (const deposit of deposits.values()) {
            Input.invButton(deposit.id, deposit.slot, deposit.comId, deposit.op);
        }
        if (chisel) {
            Input.invButton(chisel.id, chisel.slot, chisel.comId, chisel.op);
        }
        for (const draw of draws) {
            Input.invButton(draw.id, draw.slot, draw.comId, draw.op);
        }
        actions.closeModal();

        if (!(await Execution.delayUntil(() => this.countEligibleUncuts() > 0, 1500))) {
            this.log('instant bank missed: the withdrawal did not land — using the confirmed route');
            return false;
        }
        if (Bank.isOpen()) {
            await Execution.delayUntil(() => !Bank.isOpen(), 1000);
            if (Bank.isOpen()) {
                await Bank.close();
            }
        }

        const withdrew = this.countEligibleUncuts();
        for (const draw of draws) {
            this.notePresent(draw.gem);
        }
        for (const gem of missing) {
            this.noteMissing(gem, 'not in the bank list');
        }
        const names = [...new Set(draws.map(d => d.gem.name))].join(', ');
        this.log(`instant bank: banked ${beforeUsed - (Inventory.used() - withdrew)} items, took ${withdrew} uncut (${names})`);
        return true;
    }

    /** Why: resolve the bank once and reuse it each trip, like Superheater, so repeated trips neither re-rank banks nor re-walk. */
    bankForTrip(here: { x: number; z: number; level: number }): BankLocation | null {
        if (!this.bank) {
            this.bank = nearestBank(here);
            if (this.bank) {
                this.bankAccess = this.bank.access ?? BOOTH;
            }
        }
        return this.bank;
    }
    /** Why: a failed walk/open must re-rank from the player's current tile instead of reusing an unreachable cached bank. */
    invalidateBank(): void {
        this.bank = null;
        this.bankAccess = BOOTH;
    }
    cachedBankAccess(): { name: string; op: string } {
        return this.bankAccess;
    }
    /** The first eligible uncut gem in the pack, lowest level first. */
    peekCuttable(): { item: InvItem; gem: GemDef } | null {
        for (const gem of this.eligible) {
            for (const item of Inventory.items()) {
                if (item.id === gem.uncutId) {
                    return { item, gem };
                }
            }
        }
        return null;
    }
    /** How many eligible uncut gems sit in the pack. */
    countEligibleUncuts(): number {
        return Inventory.items().filter(i => gemByUncutId(i.id) !== null && this.eligible.some(g => g.uncutId === i.id)).length;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#8a6de9' });
        p.title(`GemCutter — ${this.status}`);
        const mins = (Date.now() - this.startedAt) / 60_000;
        const xpGained = Skills.xp('crafting') - this.xpAtStart;
        p.row(`Runtime: ${fmtDuration(mins)}`, `XP gained: ${xpGained.toLocaleString()}`, `Trips: ${this.trips}`);
        p.row(`Crafting: ${Skills.level('crafting')}`, `Pack: ${Inventory.used()}`, `XP/hr: ${this.xpPerHour()}`);
        p.bar('Pack', Inventory.used() / 28);
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    private xpPerHour(): string {
        const mins = (Date.now() - this.startedAt) / 60_000;
        if (mins < 0.5) {
            return '—';
        }
        const xp = Skills.xp('crafting') - this.xpAtStart;
        return `${((xp / mins) * 60 / 1000).toFixed(1)}k`;
    }
}

class Cut implements Task {
    constructor(private bot: GemCutter) {}

    validate(): boolean {
        if (Bank.isOpen()) {
            return false;
        }
        return Inventory.countById(CHISEL_ID) > 0 && this.bot.peekCuttable() !== null;
    }

    async execute(): Promise<void> {
        const chisel = Inventory.items().find(i => i.id === CHISEL_ID);
        if (!chisel) {
            return;
        }

        // Use the highest slot so the game processes backward through the stack.
        let targetItem: InvItem | null = null;
        let targetGem: GemDef | null = null;
        for (const gem of this.bot.targets()) {
            const items = Inventory.items().filter(i => i.id === gem.uncutId);
            if (items.length > 0) {
                targetItem = items[items.length - 1]; // highest slot
                targetGem = gem;
                break;
            }
        }

        if (!targetItem || !targetGem) {
            return;
        }

        this.bot.setStatus(`cutting ${targetGem.name}s`);

        // Queue chisel actions against the highest uncut slot.
        const startXp = Skills.xp('crafting');
        // Why: each click consumes one gem, so clamping the burst to the held count drops the rejected clicks a 60-click cap queued once the pack was already converting.
        const maxSpam = Math.min(60, Inventory.countById(targetGem.uncutId));

        for (let i = 0; i < maxSpam; i++) {
            if (Inventory.countById(CHISEL_ID) === 0) break; // chisel broke
            chisel.useOn(targetItem); // queue without waiting
        }

        await Execution.delayUntil(
            () => Skills.xp('crafting') > startXp || Inventory.countById(targetGem.uncutId) === 0,
            3000
        );

        if (this.bot.takeRefusal()) {
            this.bot.deny(targetGem);
        }
        // Why: nothing left to cut, so skip the settle tick and hand straight over to the bank trip.
        if (this.bot.countEligibleUncuts() === 0) {
            return;
        }
        if (this.bot.countEligibleUncuts()) await Execution.delayTicks(1);
    }
}

class BankTrip implements Task {
    constructor(private bot: GemCutter) {}

    validate(): boolean {
        return Bank.isOpen() || !Inventory.countById(CHISEL_ID) || !this.bot.countEligibleUncuts();
    }

    async execute(): Promise<void> {
        const here = Game.tile();
        const bank = here ? this.bot.bankForTrip(here) : null;
        if (!bank) {
            this.bot.log('no reachable bank');
            return;
        }

        this.bot.setStatus(`banking at ${bank.name}`);
        const near = here !== null && bank.tile.level === here.level && bank.tile.distanceTo(here) <= 4;
        if (!near) {
            if (!(await Traversal.walkResilient(bank.tile, {
                radius: 3,
                attempts: 4,
                timeoutMs: 180_000,
                log: m => this.bot.log(`  ${m}`)
            }))) {
                this.bot.invalidateBank();
                this.bot.log('walk to the bank failed — retrying');
                return;
            }
        }

        // Why: openBankAccess already awaits the bank item list (openedReady -> waitReady), and the fast pass falls back to the confirmed route when the side backpack snapshot is not up yet, so no extra per-trip readiness waits.
        const access = this.bot.cachedBankAccess();
        if (!(await openBankAccess(bank, access, m => this.bot.log(`  ${m}`)))) {
            this.bot.invalidateBank();
            this.bot.log('could not open the bank — retrying');
            return;
        }

        const chisels = Inventory.countById(CHISEL_ID);
        if (chisels && this.bot.countEligibleUncuts()) {
            await Bank.close();
            return;
        }
        const fast = !this.confirmNext;
        this.confirmNext = false;
        if (fast && Inventory.used() === 28 && chisels === 1 && this.bot.fastBankEnabled() && await this.exchangeLoad()) return;
        if (fast && await this.bot.fastBankTrip()) {
            this.bot.countTrip();
            this.bot.log(`banked @ ${bank.name} (instant)`);
            return;
        }
        // Why: a missed instant pass may have closed the bank, so the confirmed route needs it open again.
        if (!Bank.isOpen() && !(await openBankAccess(bank, access, m => this.bot.log(`  ${m}`)))) {
            this.bot.invalidateBank();
            this.bot.log('could not reopen the bank — retrying');
            return;
        }

        this.bot.log('bank opened, starting withdraw/deposit cycle');

        // 1. Deposit everything EXCEPT chisel
        this.bot.log('depositing inventory (keeping chisel)');
        const occupied = Inventory.used();
        await Bank.depositAllMatching((_name, id) => id !== CHISEL_ID, undefined, 5);
        const deposited = occupied - Inventory.used();

        if (Inventory.countById(CHISEL_ID) === 0) {
            this.bot.log('withdrawing chisel');
            if (Bank.countById(CHISEL_ID) === 0) {
                this.bot.requestFinish('no chisel in bank');
                return;
            }
            if (!(await Bank.withdrawXById(CHISEL_ID, 1))) return;
            this.bot.log('got chisel');
        }

        let withdrew = 0;
        for (const gem of this.bot.targets()) {
            if (!Bank.ready() || Inventory.free() <= 0) break;
            if (Bank.countById(gem.uncutId) === 0) {
                this.bot.noteMissing(gem, 'not in the bank');
                continue;
            }
            const want = Inventory.free();
            const before = Inventory.countById(gem.uncutId);
            this.bot.log(`trying to withdraw ${want} ${gem.name} (have ${before})`);
            if (!(await Bank.withdrawLoad(gem.uncutId))) {
                this.bot.log(`withdraw ${gem.name} did not complete, retrying next trip`);
                // Why: stock is visible, so a rejected withdraw is not evidence the gem is empty.
                this.bot.notePresent(gem);
                break;
            }
            const got = Inventory.countById(gem.uncutId) - before;
            withdrew += got;
            this.bot.notePresent(gem);
            this.bot.log(`withdrew ${got} ${gem.name}`);
        }

        if (!(await Bank.close())) {
            this.bot.log('bank would not close — retrying the trip');
            return;
        }

        if (withdrew > 0 || deposited > 0) {
            this.bot.countTrip();
            this.bot.log(`banked @ ${bank.name}: gave ${deposited} items, took ${withdrew} uncut gems`);
        } else if (this.bot.targets().length === 0) {
            this.bot.log('nothing to deposit and the bank has no eligible gems — stopping');
            this.bot.requestFinish('bank has no eligible gems');
        } else {
            const pending = this.bot.targets().map(g => `${g.name} ${this.bot.emptyStreak(g)}/${EMPTY_CONFIRMATIONS}`).join(', ');
            this.bot.log(`bank had no eligible uncut gems — rechecking before quitting (${pending})`);
        }
    }
    private confirmNext = false;
    private async exchangeLoad(): Promise<boolean> {
        const pack = Inventory.items();
        const finished = pack.find(item => item.id !== CHISEL_ID);
        if (!finished || !gemByCutId(finished.id) && finished.id !== CRUSHED_GEMSTONE_ID) return false;
        if (pack.some(item => item.id !== CHISEL_ID && item.id !== finished.id)) return false;
        const deposit = finished.actions().find(op => /^deposit[ -]*all$/i.test(op));
        const next = this.bot.targets().find(gem => Bank.countById(gem.uncutId) > 0);
        const row = next && Bank.items().find(item => item.id === next.uncutId);
        const withdraw = row && withdrawOp(row.ops, 'all');
        if (!deposit || !row || !withdraw || row.count < 27 || !await selectNoteMode(false)) return false;

        // Why: the bank processes the deposit before Withdraw All, so both clicks can share the close acknowledgement.
        if (!await finished.interact(deposit)) return false;
        const sent = await Bank.withdrawById(row.id, withdraw);
        const closed = await Bank.close();
        this.confirmNext = !sent || !closed || !await Execution.delayUntil(
            () => Inventory.countById(row.id) === 27 && Inventory.countById(CHISEL_ID) === 1, 2000
        );
        if (this.confirmNext) this.bot.log('Gem exchange unconfirmed, checking the next trip one step at a time');
        else this.bot.countTrip();
        return true;
    }
}
