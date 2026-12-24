import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { actions, reader, type InvItemSnapshot } from '../../adapter/ClientAdapter.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Input } from '../../input/Input.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Bank } from '../../api/bank/Bank.js';
import { openBankAccess, openNearestBank } from '../../api/bank/Banking.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import {
    BATCH,
    CUSTOM,
    HERB_OPTIONS,
    SECONDARY_OPTIONS,
    VIAL_OF_WATER_ID,
    herbByName,
    secondaryByName,
    type HerbDef,
    type SecondaryDef
} from './PotionMakerLogic.js';

const BOOTH = { name: 'Bank booth', op: 'Use-quickly' };
const MIXES_PER_TICK = 5;

export const POTION_MAKER_SETTINGS: SettingsSchema = {
    herb: {
        type: 'string',
        default: CUSTOM,
        options: [...HERB_OPTIONS, CUSTOM],
        label: 'Herb',
        help: 'Which herb to turn into unfinished potions. Choose Custom to reveal a free-text field.'
    },
    herbCustom: {
        type: 'string',
        default: 'Guam leaf',
        label: 'Custom herb',
        showIf: { key: 'herb', anyOf: [CUSTOM] },
        help: 'Shown when Herb is Custom — a clean herb name like "guam leaf" or "ranarr".'
    },
    secondary: {
        type: 'string',
        default: CUSTOM,
        options: [...SECONDARY_OPTIONS, CUSTOM],
        label: 'Secondary',
        help: 'Which secondary to finish the potions with. Choose Custom to reveal a free-text field.'
    },
    secondaryCustom: {
        type: 'string',
        default: 'Eye of newt',
        label: 'Custom secondary',
        showIf: { key: 'secondary', anyOf: [CUSTOM] },
        help: 'Shown when Secondary is Custom — a secondary name like "eye of newt" or "snape".'
    },
    fastBank: {
        type: 'boolean',
        default: true,
        label: 'Instant bank leg',
        help: 'deposit the pack and take the next batch in one bank pass; a miss falls back to the confirmed route for that trip'
    }
};

export default class PotionMaker extends TaskBot {
    override loopDelay = 100;

    private herb: HerbDef | null = null;
    private secondary: SecondaryDef | null = null;

    herbDef(): HerbDef | null {
        return this.herb;
    }
    secondaryDef(): SecondaryDef | null {
        return this.secondary;
    }

    batchSize(): number {
        const id = this.settings.num('outputId', 0);
        const target = this.settings.num('outputCount', 0);
        return id > 0 && target > 0 ? Math.max(0, Math.min(BATCH, target - Bank.countById(id) - Inventory.countById(id))) : BATCH;
    }
    private batches = 0;
    private status = 'starting';
    private startedAt = Date.now();
    private xpAtStart = 0;
    private pendingBankGeneration: number | null = null;
    private fastBank = true;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(
            () => Game.ingame() && Game.tile() !== null && Skills.level('herblore') > 0,
            8000
        );

        const herbChoice = this.settings.str('herb', CUSTOM);
        const herbRaw = herbChoice === CUSTOM ? this.settings.str('herbCustom', '') : herbChoice;
        this.herb = herbByName(herbRaw);
        if (!this.herb) {
            this.log(`Unknown herb "${herbRaw}" — stopping`);
            this.requestFinish('unknown herb');
            return;
        }

        const secondaryChoice = this.settings.str('secondary', CUSTOM);
        const secondaryRaw = secondaryChoice === CUSTOM ? this.settings.str('secondaryCustom', '') : secondaryChoice;
        this.secondary = secondaryByName(secondaryRaw);
        if (!this.secondary) {
            this.log(`Unknown secondary "${secondaryRaw}" — stopping`);
            this.requestFinish('unknown secondary');
            return;
        }

        this.startedAt = Date.now();
        this.xpAtStart = Skills.xp('herblore');
        this.fastBank = this.settings.bool('fastBank', true);

        this.log(`PotionMaker — ${this.herb.name} + ${this.secondary.name} at the nearest bank`);
        this.add(
            new RestockIngredients(this),
            new MakeUnfinished(this),
            new FinishPotions(this)
        );
    }

    setStatus(s: string): void {
        this.status = s;
    }
    countBatch(): void {
        this.batches++;
    }

    async mixBatch(ingredientId: number, solventId: number, description: string): Promise<boolean> {
        let failures = 0;
        let mixed = 0;
        for (;;) {
            const items = Inventory.items();
            const ingredients = items.filter(item => item.id === ingredientId);
            const solvents = items.filter(item => item.id === solventId);
            const pairs = Math.min(MIXES_PER_TICK, ingredients.length, solvents.length);
            if (!pairs) {
                if (mixed) this.log(`Mixed ${mixed} pairs of ${description}`);
                return true;
            }

            let sent = 0;
            for (let i = 0; i < pairs; i++) {
                if (await ingredients[i].useOn(solvents[i])) sent++;
            }
            if (sent) await Execution.delayUntil(() => Inventory.countById(ingredientId) <= ingredients.length - sent, 3000);
            else await Execution.delayTicks(1);
            const made = ingredients.length - Inventory.countById(ingredientId);
            if (made > 0) {
                Execution.noteProgress();
                mixed += made;
                failures = 0;
                continue;
            }
            this.log(`No progress mixing ${description} (${++failures}/3)`);
            if (failures === 3) {
                this.requestFinish(`could not mix ${description}`);
                return false;
            }
        }
    }

    async waitForDeposit(): Promise<boolean> {
        if (this.pendingBankGeneration === null) {
            return true;
        }
        if (!(await Bank.waitSnapshotAfter(this.pendingBankGeneration))) {
            await Bank.close();
            return false;
        }
        this.pendingBankGeneration = null;
        return true;
    }

    async depositInventory(): Promise<boolean> {
        if (!(await this.waitForDeposit())) {
            return false;
        }
        if (Inventory.used() > 0) {
            this.pendingBankGeneration = Bank.snapshotGeneration();
            await Bank.depositAllMatching(() => true);
        }
        return this.waitForDeposit();
    }

    fastBankEnabled(): boolean {
        return this.fastBank;
    }

    private opOf(ops: readonly (string | null)[], re: RegExp): number {
        const index = ops.findIndex(op => op !== null && re.test(op));
        return index === -1 ? -1 : index + 1;
    }

    private async fastWithdraw(item: InvItemSnapshot, count: number): Promise<boolean> {
        const before = Inventory.countById(item.id);
        if (before >= count) {
            return true;
        }
        const take = Math.min(count - before, item.count);
        if (take <= 0) {
            return false;
        }
        const fixed = take === 1 || take === 5 || take === 10
            ? this.opOf(item.ops, new RegExp(`withdraw[\\s-]*${take}\\b`, 'i'))
            : -1;
        const op = fixed !== -1 ? fixed : this.opOf(item.ops, /withdraw[\s-]*x/i);
        if (op === -1 || !Input.invButton(item.id, item.slot, item.comId, op)) {
            return false;
        }
        if (fixed === -1) {
            if (!(await Execution.delayUntil(() => reader.countDialogOpen(), 3000))) {
                return false;
            }
            if (!actions.answerCountDialog(take)) {
                return false;
            }
        }
        return Execution.delayUntil(
            () => Inventory.countById(item.id) >= before + take || Inventory.free() === 0,
            3000
        );
    }

    /** Why: the pack deposit and the next batch withdrawal are handled in send order, so they can go in one bank pass instead of a wait per stack and a separate trip back to the booth. */
    async fastRestock(): Promise<boolean> {
        const herb = this.herb;
        if (!this.fastBank || !herb || !Bank.isOpen() || !Bank.ready()) {
            return false;
        }
        const batch = this.batchSize();
        if (batch <= 0) {
            return false;
        }

        const seen = new Set<number>();
        const deposits: { id: number; slot: number; comId: number; op: number }[] = [];
        for (const item of reader.bankSideItems()) {
            if (seen.has(item.id)) {
                continue;
            }
            const op = this.opOf(item.ops, /deposit[\s-]*all/i);
            if (op === -1) {
                return false;
            }
            seen.add(item.id);
            deposits.push({ id: item.id, slot: item.slot, comId: item.comId, op });
        }

        const generation = Bank.snapshotGeneration();
        for (const deposit of deposits) {
            Input.invButton(deposit.id, deposit.slot, deposit.comId, deposit.op);
        }
        if (deposits.length > 0 && !(await Bank.waitSnapshotAfter(generation))) {
            return false;
        }
        if (!Bank.isOpen() || !Bank.ready()) {
            return false;
        }

        // Why: a half-made batch leaves unfinished potions in the bank, and taking those back is one draw instead of a vial and a herb.
        const bank = Bank.items();
        const unfinished = bank.find(i => i.id === herb.unfId && i.count > 0);
        if (unfinished) {
            if (!(await this.fastWithdraw(unfinished, batch))) {
                return false;
            }
            actions.closeModal();
            this.countBatch();
            this.log(`instant bank: took ${Inventory.countById(herb.unfId)} unfinished ${herb.name}`);
            return true;
        }

        const vials = bank.find(i => i.id === VIAL_OF_WATER_ID && i.count > 0);
        const herbRow = bank.find(i => i.id === herb.id && i.count > 0);
        if (!vials || !herbRow) {
            return false;
        }
        const pairs = Math.min(batch, vials.count, herbRow.count);
        if (pairs <= 0) {
            return false;
        }
        if (!(await this.fastWithdraw(vials, pairs)) || !(await this.fastWithdraw(herbRow, pairs))) {
            return false;
        }
        actions.closeModal();
        if (!(await Execution.delayUntil(
            () => Inventory.countById(VIAL_OF_WATER_ID) >= pairs && Inventory.countById(herb.id) >= pairs,
            2000
        ))) {
            this.log('instant bank missed: the withdrawal did not land — using the confirmed route');
            return false;
        }
        this.countBatch();
        this.log(`instant bank: took ${Inventory.countById(VIAL_OF_WATER_ID)} vials of water + ${Inventory.countById(herb.id)} ${herb.name}`);
        return true;
    }

    /** Why: the secondary draw needs one Withdraw-X, so the close can go straight after it with a single confirmation. */
    async fastSecondary(): Promise<boolean> {
        const herb = this.herb;
        const secondary = this.secondary;
        if (!this.fastBank || !herb || !secondary || !Bank.isOpen() || !Bank.ready()) {
            return false;
        }
        const unfinished = Inventory.countById(herb.unfId);
        if (unfinished <= 0) {
            return false;
        }
        const needed = Math.min(BATCH, unfinished) - Inventory.countById(secondary.id);
        if (needed <= 0) {
            actions.closeModal();
            return true;
        }
        const row = Bank.items().find(i => i.id === secondary.id && i.count > 0);
        if (!row || !(await this.fastWithdraw(row, needed))) {
            return false;
        }
        actions.closeModal();
        this.log(`instant bank: took ${Inventory.countById(secondary.id)} ${secondary.name}`);
        return true;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#6aa84f' });
        p.title(`PotionMaker — ${this.status}`);
        const mins = (Date.now() - this.startedAt) / 60_000;
        const xpGained = Skills.xp('herblore') - this.xpAtStart;
        p.row(`Runtime: ${fmtDuration(mins)}`, `XP gained: ${xpGained.toLocaleString()}`, `Batches: ${this.batches}`);
        p.row(`Herblore: ${Skills.level('herblore')}`, `Pack: ${Inventory.used()}`, `XP/hr: ${this.xpPerHour()}`);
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
        const xp = Skills.xp('herblore') - this.xpAtStart;
        return `${((xp / mins) * 60 / 1000).toFixed(1)}k`;
    }
}

class RestockIngredients implements Task {
    private failedWithdraws = 0;

    constructor(private bot: PotionMaker) {}

    validate(): boolean {
        const herb = this.bot.herbDef();
        if (!herb) {
            return false;
        }
        if (Inventory.countById(herb.id) > 0) return Inventory.countById(VIAL_OF_WATER_ID) === 0;
        return Inventory.countById(herb.unfId) === 0;
    }

    async execute(): Promise<void> {
        const herb = this.bot.herbDef();
        if (!herb) {
            return;
        }

        if (!Bank.isOpen() && !(await openNearestBank(this.bot))) return;

        if (await this.bot.fastRestock()) {
            return;
        }

        if (!(await this.bot.depositInventory())) {
            this.bot.log('bank stock did not reload after the deposit, retrying');
            return;
        }

        // Why: Bank.open* already waits for ready(), so one count is the server's answer, an empty bank and a still-loading one included.
        if (!Bank.ready()) {
            return;
        }
        const batch = this.bot.batchSize();
        if (batch === 0) { this.bot.requestFinish('Potion target reached'); return; }
        if (this.bot.secondaryDef() && Bank.countById(herb.unfId) > 0) {
            if (!(await Bank.withdrawXById(herb.unfId, batch))) {
                if (++this.failedWithdraws >= 3) this.bot.requestFinish('could not withdraw unfinished potions');
                return;
            }
            this.failedWithdraws = 0;
            await Bank.close();
            return;
        }
        const vialCount = Bank.countById(VIAL_OF_WATER_ID);
        const herbCount = Bank.countById(herb.id);
        if (vialCount === 0 || herbCount === 0) {
            const missing = vialCount === 0 ? 'vials of water' : herb.name;
            this.bot.log(`no ${missing} in the bank — stopping`);
            this.bot.requestFinish(`no ${missing} in the bank`);
            return;
        }
        const pairs = Math.min(batch, vialCount, herbCount);
        if (!(await Bank.withdrawXById(VIAL_OF_WATER_ID, pairs))) {
            this.bot.log(`ingredient withdrawal failed (${++this.failedWithdraws}/3)`);
            if (this.failedWithdraws >= 3) {
                this.bot.log('withdrawing vials of water failed three times — stopping');
                this.bot.requestFinish('could not withdraw vials of water');
            }
            return;
        }
        if (!(await Bank.withdrawXById(herb.id, pairs))) {
            this.bot.log(`ingredient withdrawal failed (${++this.failedWithdraws}/3)`);
            if (this.failedWithdraws >= 3) {
                this.bot.log(`withdrawing ${herb.name} failed three times — stopping`);
                this.bot.requestFinish(`could not withdraw ${herb.name}`);
            }
            return;
        }
        this.failedWithdraws = 0;

        if (!(await Bank.close())) {
            this.bot.log('bank would not close — retrying the trip');
            return;
        }

        this.bot.countBatch();
        this.bot.log(`withdrew ${Inventory.countById(VIAL_OF_WATER_ID)} vials of water + ${Inventory.countById(herb.id)} ${herb.name}`);
    }
}

class MakeUnfinished implements Task {
    constructor(private bot: PotionMaker) {}

    validate(): boolean {
        const herb = this.bot.herbDef();
        if (!herb) {
            return false;
        }
        return Inventory.countById(herb.id) > 0 && Inventory.countById(VIAL_OF_WATER_ID) > 0;
    }

    async execute(): Promise<void> {
        const herb = this.bot.herbDef();
        if (!herb) {
            return;
        }
        if (Bank.isOpen() && !(await Bank.close())) {
            this.bot.log('bank would not close, retrying');
            return;
        }
        this.bot.setStatus(`making ${herb.name} unfinished potions`);

        await this.bot.mixBatch(herb.id, VIAL_OF_WATER_ID, `${herb.name} with vials of water`);
    }
}

class FinishPotions implements Task {
    private failedSecondaryWithdraws = 0;

    constructor(private bot: PotionMaker) {}

    validate(): boolean {
        if (!this.bot.herbDef() || !this.bot.secondaryDef()) {
            return false;
        }
        const herb = this.bot.herbDef()!;
        return Inventory.countById(herb.id) === 0 && Inventory.countById(herb.unfId) > 0;
    }

    async execute(): Promise<void> {
        const herb = this.bot.herbDef();
        const secondary = this.bot.secondaryDef();
        if (!herb || !secondary) {
            return;
        }
        // Why: the banker is resolved through openNearestBank even when no secondary draw is needed, so NPC banks (Legends Guild) and the walk to them stay on the shared path.
        const bank = await openNearestBank(this.bot, `withdrawing ${secondary.name}`);
        if (!bank) {
            return;
        }
        const needed = Math.max(0, Math.min(BATCH, Inventory.countById(herb.unfId)) - Inventory.countById(secondary.id));
        if (needed > 0) {
            if (this.bot.fastBankEnabled() && (await this.bot.fastSecondary())) {
                // fastSecondary closes the booth itself, so fall straight through to the mixing.
            } else {
                if (!(await this.bot.waitForDeposit())) {
                    return;
                }
                if (!Bank.ready()) {
                    await Bank.close();
                    return;
                }
                if (Bank.countById(secondary.id) === 0) {
                    this.bot.log(`no ${secondary.name} in the bank — stopping at the booth holding the batch`);
                    await Bank.close();
                    this.bot.requestFinish(`no ${secondary.name} in the bank`);
                    return;
                }
                if (!(await Bank.withdrawXById(secondary.id, needed))) {
                    await Bank.close();
                    this.bot.log(`could not withdraw ${secondary.name} (${++this.failedSecondaryWithdraws}/3)`);
                    if (this.failedSecondaryWithdraws >= 3) {
                        this.bot.log(`withdrawing ${secondary.name} failed three times — stopping`);
                        this.bot.requestFinish(`could not withdraw ${secondary.name}`);
                    }
                    return;
                }
                this.failedSecondaryWithdraws = 0;
                if (!(await Bank.close())) {
                    this.bot.log('bank would not close — retrying the trip');
                    return;
                }
            }
        } else if (Bank.isOpen() && !(await Bank.close())) {
            // Why: a failed close from the previous trip can leave the booth up with the secondary already held, and mixing needs it shut.
            this.bot.log('bank would not close — retrying the trip');
            return;
        }

        this.bot.setStatus(`finishing ${herb.name} potions`);
        if (!(await this.bot.mixBatch(secondary.id, herb.unfId, `${secondary.name} with unfinished potions`))) {
            return;
        }

        // Why: the next fused restock deposits the finished batch as part of its own bank pass, so the extra booth visit is skipped.
        if (this.bot.fastBankEnabled()) {
            this.bot.setStatus(`finished the batch — ${Inventory.countById(herb.unfId)} unfinished left`);
            return;
        }

        this.bot.setStatus('banking finished potions');
        const tailBank = bank ?? (await openNearestBank(this.bot, 'banking finished potions'));
        if (!tailBank) {
            return;
        }
        if (!(await openBankAccess(tailBank, BOOTH, m => this.bot.log(`  ${m}`)))) {
            this.bot.log('could not open the bank — retrying');
            return;
        }
        await this.bot.depositInventory();
    }
}
