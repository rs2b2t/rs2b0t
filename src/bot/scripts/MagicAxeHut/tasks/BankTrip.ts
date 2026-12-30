import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Bank } from '../../../api/bank/Bank.js';
import { BANK_LOCATIONS, bankUnlocked, nearestBankReachable, type BankLocation } from '../../../api/bank/BankLocations.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Navigator } from '../../../event/webwalk/Navigator.js';
import { Traversal } from '../../../api/walking/Traversal.js';
import { Game } from '../../../api/game/Game.js';
import {
    ARDOUGNE_BANK,
    ARDOUGNE_LAND,
    ARDOUGNE_LEVER,
    KEEP_LAND,
    KEEP_LEVER
} from '../data.js';
import {
    decantPotions,
    enterCamp,
    foodCount,
    lowestDose,
    near,
    potionVials,
    prayerVials,
    pullLever,
    supplyTargets,
    targetProblem
} from '../logic.js';
import { LOCKPICK, PRAYER_POTION_RE } from '../data.js';
import { Inventory, type InvItem } from '../../../api/inventory/Inventory.js';
import type { AxeHutContext } from '../types.js';

const PRAYER_DOSES = ['Prayer potion(4)', 'Prayer potion(3)', 'Prayer potion(2)', 'Prayer potion(1)'];

/** Supply trips: the Deserted Keep lever at the Wilderness hut, nearest/forced bank elsewhere. */
export class BankTrip implements Task {
    readonly label = 'Bank run';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        return this.bot.bankReason() !== null;
    }

    async execute(): Promise<void> {
        const ctx = this.bot;
        const reason = ctx.bankReason();
        if (reason === null) {
            return;
        }
        ctx.bankTripActive = true;
        ctx.flicker.idle();
        try {
            ctx.setStatus(`banking — ${reason}`);
            ctx.log(`bank trip: ${reason}`);
            const hut = ctx.camp === 'Magic axe hut' || ctx.bankMode === 'Ardougne';
            const ok = hut ? await this.leverTrip(ctx) : await this.nearestTrip(ctx);
            if (!ok) {
                return;
            }
            ctx.log(`bank trip done: ${this.supplies()}`);
        } finally {
            ctx.bankTripActive = false;
        }
    }

    /** Keep lever out, bank in East Ardougne, Ardougne lever back. */
    private async leverTrip(ctx: TaskBot & AxeHutContext): Promise<boolean> {
        // Why: a run started at the Ardougne bank is already on the right side; do not pull the Keep lever from there.
        if (!near(ARDOUGNE_LEVER, 80) && !near(ARDOUGNE_BANK, 20) && !(await this.out(ctx))) {
            ctx.log('bank: the Keep lever trip did not land in Ardougne');
            return false;
        }
        if (!(await this.bankAt(ctx, ARDOUGNE_BANK))) {
            return false;
        }
        if (!(await this.back(ctx))) {
            ctx.log('bank: could not get back to the hut — the next task will walk from here');
            return false;
        }
        return true;
    }

    /** Nearest or forced bank for the non-Wilderness camps. */
    private async nearestTrip(ctx: TaskBot & AxeHutContext): Promise<boolean> {
        const here = Game.tile();
        const bank = await this.pickBank(ctx, here);
        if (!bank) {
            ctx.log('bank: no reachable bank');
            return false;
        }
        ctx.log(`banking at the ${bank.name} bank (${bank.tile})`);
        if (!(await Traversal.walkResilient(bank.tile, {
            radius: 3,
            attempts: 4,
            timeoutMs: 300_000,
            log: message => ctx.log(`  ${message}`)
        }))) {
            ctx.log('bank: could not reach the bank');
            return false;
        }
        if (!(await this.provisionAtBank(ctx, () => this.openBank(bank, ctx)))) {
            return false;
        }
        ctx.noteBankDone();
        return enterCamp(ctx.spot, ctx.camp, message => ctx.log(`  ${message}`));
    }

    private async pickBank(ctx: AxeHutContext, here: ReturnType<typeof Game.tile>): Promise<BankLocation | null> {
        const forced = ctx.bankLocation === 'Nearest'
            ? null
            : (BANK_LOCATIONS.find(bank => bank.name === ctx.bankLocation) ?? null);
        if (forced && bankUnlocked(forced)) {
            return forced;
        }
        return here ? nearestBankReachable(here, Navigator) : null;
    }

    private async openBank(bank: BankLocation, ctx: AxeHutContext): Promise<boolean> {
        if (bank.npcAccess) {
            return Bank.openNpcAccess(bank.npcAccess, message => ctx.log(`  ${message}`));
        }
        if (bank.access) {
            return Bank.openNearestAccess(bank.access, message => ctx.log(`  ${message}`));
        }
        return Bank.openNearest('Bank booth', 'Use-quickly', message => ctx.log(`  ${message}`));
    }

    private async out(ctx: AxeHutContext): Promise<boolean> {
        if (!(await pullLever(KEEP_LEVER, null, message => ctx.log(`  ${message}`)))) {
            return false;
        }
        return Execution.delayUntil(() => near(ARDOUGNE_LAND, 8), 12_000);
    }

    private async back(ctx: AxeHutContext): Promise<boolean> {
        if (!(await Traversal.walkResilient(ARDOUGNE_LEVER, {
            radius: 0,
            attempts: 3,
            timeoutMs: 120_000,
            log: message => ctx.log(`  ${message}`)
        }))) {
            return false;
        }
        if (!(await pullLever(ARDOUGNE_LEVER, 'brave', message => ctx.log(`  ${message}`)))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => near(KEEP_LAND, 8), 12_000))) {
            return false;
        }
        return enterCamp(ctx.spot, ctx.camp, message => ctx.log(`  ${message}`));
    }

    private async bankAt(ctx: AxeHutContext, stand: typeof ARDOUGNE_BANK): Promise<boolean> {
        if (!(await Traversal.walkResilient(stand, {
            radius: 3,
            attempts: 4,
            timeoutMs: 180_000,
            log: message => ctx.log(`  ${message}`)
        }))) {
            ctx.log('bank: could not reach the bank');
            return false;
        }
        if (!(await this.provisionAtBank(ctx, () =>
            Bank.openNearest('Bank booth', 'Use-quickly', message => ctx.log(`  ${message}`))))) {
            return false;
        }
        ctx.noteBankDone();
        return true;
    }

    /**
     * Why: the target is an item count, so adjust it exactly, close, decant the partials, then adjust again.
     * The first pass may leave extra vials; the second pass deposits those and tops the counts back up.
     */
    private async provisionAtBank(ctx: AxeHutContext, open: () => Promise<boolean>): Promise<boolean> {
        if (!(await open()) || !(await Bank.waitReady())) {
            ctx.log('bank: opened but the item list never arrived');
            return false;
        }
        await this.depositJunk(ctx);
        await this.adjustTargets(ctx);
        await Bank.close().catch(() => false);
        if (Bank.isOpen()) {
            ctx.log('bank: could not close before decanting');
            return false;
        }

        await decantPotions(message => ctx.log(`  ${message}`));

        if (!(await open()) || !(await Bank.waitReady())) {
            ctx.log('bank: could not reopen after decanting');
            return false;
        }
        await this.depositJunk(ctx);
        await this.adjustTargets(ctx);
        const ok = this.verifyTargets(ctx);
        await Bank.close().catch(() => false);
        return ok;
    }

    /** Deposit everything that is not gear, coins or one of the configured supply families. */
    private async depositJunk(ctx: AxeHutContext): Promise<void> {
        const superNames = new Set<string>();
        if (ctx.usePotions && ctx.superQuantity > 0) {
            for (const plan of ctx.potions) {
                for (const name of plan.potion.doses) {
                    superNames.add(name.toLowerCase());
                }
            }
        }
        const keep = (name: string): boolean => {
            const wanted = name.toLowerCase();
            return wanted === 'coins'
                || ctx.gear.some(gear => gear.toLowerCase() === wanted)
                || (ctx.foodName !== 'Off' && ctx.foodQuantity > 0 && wanted === ctx.foodName.toLowerCase())
                || superNames.has(wanted)
                || (ctx.prayerQuantity > 0 && PRAYER_POTION_RE.test(name))
                || (ctx.camp === 'Magic axe hut' && wanted === LOCKPICK.toLowerCase());
        };
        await Bank.depositAllMatching((name) => !keep(name), message => ctx.log(`  ${message}`));
    }

    private async adjustTargets(ctx: AxeHutContext): Promise<void> {
        await this.adjustFood(ctx);
        if (ctx.usePotions) {
            for (const plan of ctx.potions) {
                await this.adjustPotionVials(
                    ctx.superQuantity,
                    () => potionVials(plan),
                    () => plan.potion.doses.find(name => Bank.count(name) > 0) ?? null
                );
            }
        }
        await this.adjustPotionVials(
            ctx.prayerQuantity,
            () => prayerVials(),
            () => PRAYER_DOSES.find(name => Bank.count(name) > 0) ?? null
        );
        await this.adjustLockpick(ctx);
    }

    private async adjustFood(ctx: AxeHutContext): Promise<void> {
        if (ctx.foodName === 'Off') {
            return;
        }
        for (let guard = 0; guard < 32 && foodCount(ctx.foodName) > ctx.foodQuantity; guard++) {
            const before = foodCount(ctx.foodName);
            if (!(await this.depositOne(ctx.foodName, () => foodCount(ctx.foodName) < before))) {
                break;
            }
        }
        for (let guard = 0; guard < 32 && foodCount(ctx.foodName) < ctx.foodQuantity && !Inventory.isFull(); guard++) {
            const before = foodCount(ctx.foodName);
            if (!(await Bank.withdraw(ctx.foodName, 'Withdraw-1'))) {
                break;
            }
            if (!(await Execution.delayUntil(() => foodCount(ctx.foodName) > before, 2500))) {
                break;
            }
        }
    }

    /** Keep the strongest vials, so deposit the lowest-dose one first. */
    private async adjustPotionVials(
        target: number,
        vials: () => InvItem[],
        nextBankDose: () => string | null
    ): Promise<void> {
        for (let guard = 0; guard < 32 && vials().length > target; guard++) {
            const vial = lowestDose(vials());
            if (!vial?.name) {
                break;
            }
            const before = vials().length;
            if (!(await this.depositOne(vial.name, () => vials().length < before))) {
                break;
            }
        }
        for (let guard = 0; guard < 32 && vials().length < target && !Inventory.isFull(); guard++) {
            const dose = nextBankDose();
            if (!dose) {
                break;
            }
            const before = vials().length;
            if (!(await Bank.withdraw(dose, 'Withdraw-1'))) {
                break;
            }
            if (!(await Execution.delayUntil(() => vials().length > before, 2500))) {
                break;
            }
        }
    }

    private async adjustLockpick(ctx: AxeHutContext): Promise<void> {
        const target = ctx.camp === 'Magic axe hut' ? 1 : 0;
        for (let guard = 0; guard < 8 && Inventory.count(LOCKPICK) > target; guard++) {
            const before = Inventory.count(LOCKPICK);
            if (!(await this.depositOne(LOCKPICK, () => Inventory.count(LOCKPICK) < before))) {
                break;
            }
        }
        for (let guard = 0; guard < 8 && Inventory.count(LOCKPICK) < target; guard++) {
            const before = Inventory.count(LOCKPICK);
            if (!(await Bank.withdraw(LOCKPICK, 'Withdraw-1'))) {
                break;
            }
            if (!(await Execution.delayUntil(() => Inventory.count(LOCKPICK) > before, 2500))) {
                break;
            }
        }
    }

    private async depositOne(name: string, done: () => boolean): Promise<boolean> {
        if (!(await Bank.deposit(name, 'Deposit-1'))) {
            return false;
        }
        return Execution.delayUntil(done, 2000);
    }

    private verifyTargets(ctx: AxeHutContext): boolean {
        const targets = supplyTargets(ctx);
        const problem = targetProblem(targets, true);
        if (problem !== null) {
            this.bot.requestFinish(problem);
            return false;
        }
        const off = targets.find(target => target.inv !== target.target);
        if (off !== undefined) {
            this.bot.requestFinish(`bank: ${off.label} ${off.inv}/${off.target}`);
            return false;
        }
        return true;
    }

    private supplies(): string {
        const ctx = this.bot;
        const supers = ctx.potions.map(plan => `${plan.potion.short} ${potionVials(plan).length} vials`).join(', ');
        return `${supers}, prayer ${prayerVials().length} vials, ${ctx.foodName}, gear ${ctx.gear.length}`;
    }
}
