import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Bank } from '../../api/bank/Bank.js';
import { openBankAccess, openNearestBank } from '../../api/bank/Banking.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { POTION_RECIPES, legacyPotionRecipe, type PotionRecipe } from '../../data/potionRecipes.js';
import { BATCH, VIAL_OF_WATER_ID, type HerbDef, type SecondaryDef } from './PotionMakerLogic.js';

const BOOTH = { name: 'Bank booth', op: 'Use-quickly' };
const MIXES_PER_TICK = 5;
const MIX_ATTEMPTS = 12;
const WITHDRAW_ATTEMPTS = 6;

export const POTION_MAKER_SETTINGS: SettingsSchema = {
    potion: {
        type: 'string',
        default: POTION_RECIPES[0].name,
        options: POTION_RECIPES.map(r => r.name),
        optionLabels: Object.fromEntries(POTION_RECIPES.map(r => [r.name, `${r.name} (level ${r.level})`])),
        label: 'Potion',
        help: 'Uses banked unfinished potions first, then clean herbs and vials of water.'
    }
};

export default class PotionMaker extends TaskBot {
    override loopDelay = 100;

    private recipe?: PotionRecipe;

    herbDef(): HerbDef | null {
        return this.recipe?.herb ?? null;
    }
    secondaryDef(): SecondaryDef | null {
        return this.recipe?.secondary ?? null;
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
    private stalledMix?: { ingredientId: number; remaining: number; failures: number };
    private failedWithdraws = 0;
    private pendingBankGeneration: number | null = null;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(
            () => Game.ingame() && Game.tile() !== null && Skills.level('herblore') > 0,
            8000
        );

        const potion = this.settings.str('potion', POTION_RECIPES[0].name).trim().toLowerCase();
        this.recipe = this.settings.str('herb') || this.settings.str('secondary')
            ? legacyPotionRecipe(key => this.settings.str(key) || undefined)
            : POTION_RECIPES.find(r => r.name.toLowerCase() === potion);
        if (!this.recipe) {
            this.requestFinish('unknown potion recipe');
            return;
        }

        this.startedAt = Date.now();
        this.xpAtStart = Skills.xp('herblore');

        const { name, herb, secondary } = this.recipe;
        this.log(`Brewing ${name} with ${herb.name} and ${secondary.name} at the nearest bank`);
        this.add(
            new ContinueDialog(),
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
        const interrupted = () => !Game.sceneReady() || Bank.isOpen() || ChatDialog.canContinue() || EventSignal.pending();
        let mixed = 0;
        while (!interrupted()) {
            const items = Inventory.items();
            const ingredients = items.filter(item => item.id === ingredientId);
            const solvents = items.filter(item => item.id === solventId);
            const remaining = Math.min(ingredients.length, solvents.length);
            if (!remaining) {
                this.stalledMix = undefined;
                if (mixed) this.log(`Mixed ${mixed} pairs of ${description}`);
                return true;
            }

            const stalled = this.stalledMix;
            const failures = stalled?.ingredientId === ingredientId && stalled.remaining === remaining ? stalled.failures : 0;
            const pairs = failures ? 1 : Math.min(MIXES_PER_TICK, remaining);
            let sent = 0;
            for (let i = 0; i < pairs; i++) {
                const slot = (failures + i) % remaining;
                if (await ingredients[slot].useOn(solvents[slot])) sent++;
            }
            if (sent) await Execution.delayUntil(() => Inventory.countById(ingredientId) <= ingredients.length - sent || interrupted(), 3000);
            if (interrupted()) return false;
            const made = ingredients.length - Inventory.countById(ingredientId);
            if (made > 0) {
                Execution.noteProgress();
                this.stalledMix = undefined;
                mixed += made;
                continue;
            }

            const attempt = failures + 1;
            this.stalledMix = { ingredientId, remaining, failures: attempt };
            this.log(`No progress mixing ${description} (${attempt}/${MIX_ATTEMPTS}), ${remaining} pairs left`);
            if (attempt >= MIX_ATTEMPTS) {
                this.requestFinish(`could not mix ${description}`);
                return false;
            }
            this.setStatus(`retrying ${remaining} pairs of ${description}`);
            await Execution.delayTicks(Math.min(attempt, 8));
            if ((attempt === 3 || attempt === 8) && !interrupted() && Inventory.countById(ingredientId) === ingredients.length) {
                if (await openNearestBank(this, 'refreshing the backpack')) await Bank.close();
            }
            return false;
        }
        return false;
    }

    async withdraw(items: [id: number, name: string, count: number][]): Promise<boolean> {
        for (const [id, name, count] of items) {
            if (await Bank.withdrawXById(id, count)) continue;
            await Bank.close();
            if (!Game.sceneReady() || EventSignal.pending()) return false;
            this.log(`could not withdraw ${name} (${++this.failedWithdraws}/${WITHDRAW_ATTEMPTS})`);
            if (this.failedWithdraws >= WITHDRAW_ATTEMPTS) this.requestFinish(`could not withdraw ${name}`);
            else await Execution.delayTicks(this.failedWithdraws);
            return false;
        }
        this.failedWithdraws = 0;
        return true;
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

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#6aa84f' });
        p.title(`${this.recipe?.name ?? 'PotionMaker'} | ${this.status}`);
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
            if (!(await this.bot.withdraw([[herb.unfId, 'unfinished potions', batch]]))) return;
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
        if (!(await this.bot.withdraw([[VIAL_OF_WATER_ID, 'vials of water', pairs], [herb.id, herb.name, pairs]]))) return;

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
        let bank = null;
        if (!Inventory.countById(secondary.id)) {
            bank = await openNearestBank(this.bot, `withdrawing ${secondary.name}`);
            if (!bank || !(await this.bot.waitForDeposit())) return;
            if (!Bank.ready()) {
                await Bank.close();
                return;
            }
            const needed = Math.min(BATCH, Inventory.countById(herb.unfId));
            if (Bank.countById(secondary.id) === 0) {
                this.bot.log(`no ${secondary.name} in the bank — stopping at the booth holding the batch`);
                await Bank.close();
                this.bot.requestFinish(`no ${secondary.name} in the bank`);
                return;
            }
            if (!(await this.bot.withdraw([[secondary.id, secondary.name, needed]]))) return;
        }
        if (Bank.isOpen() && !(await Bank.close())) {
            this.bot.log('bank would not close — retrying the trip');
            return;
        }

        this.bot.setStatus(`finishing ${herb.name} potions`);
        if (!(await this.bot.mixBatch(secondary.id, herb.unfId, `${secondary.name} with unfinished potions`))) return;

        this.bot.setStatus('banking finished potions');
        if (!bank) {
            if (!(await openNearestBank(this.bot))) return;
        } else if (!(await openBankAccess(bank, BOOTH, m => this.bot.log(`  ${m}`)))) {
            this.bot.log('could not open the bank — retrying');
            return;
        }
        await this.bot.depositInventory();
    }
}
