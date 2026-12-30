import { actions, reader } from '../../adapter/ClientAdapter.js';
import { Banking } from '../../api/bank/Banking.js';
import { LoopingBot } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Game } from '../../api/game/Game.js';
import { Bank, withdrawOp } from '../../api/bank/Bank.js';
import { opIndex } from '../../api/model/Interactable.js';
import { Input } from '../../input/Input.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Paint } from '../../paint/Paint.js';
import { Skills } from '../../api/skills/Skills.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';

export const BONE_BURIER_SETTINGS: SettingsSchema = {
    boneName: {
        type: 'string',
        default: 'Bones',
        label: 'Bone name (exact)',
        help: 'the exact bank item to withdraw and bury, e.g. Bones, Big bones, or Dragon bones'
    },
    fastBank: {
        type: 'boolean',
        default: true,
        label: 'Instant bank leg',
        help: 'deposit, withdraw a full load of bones and close in one bank pass; a miss falls back to the confirmed route'
    }
};

export default class BoneBurier extends LoopingBot {
    override loopDelay = 600;

    private boneName = 'Bones';
    private burials = 0;
    private trips = 0;
    private status = 'starting';
    private startedAt = Date.now();
    private xpStart = 0;
    private bankExhausted = false;
    private fastBank = true;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(
            () => Game.ingame() && Game.tile() !== null && reader.inventorySize() > 0 && Skills.index('prayer') !== -1,
            0
        );

        this.boneName = this.settings.str('boneName', 'Bones').trim() || 'Bones';
        this.fastBank = this.settings.bool('fastBank', true);
        this.startedAt = Date.now();
        this.xpStart = Skills.xp('prayer');
        this.log(`BoneBurier — withdrawing and burying exact item '${this.boneName}'`);
    }

    override async loop(): Promise<void> {
        if (Inventory.count(this.boneName) > 0) {
            await this.buryLoad();
            return;
        }
        await this.restock();
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#f3e6a2' });
        const mins = (Date.now() - this.startedAt) / 60_000;
        const xp = Skills.xp('prayer') - this.xpStart;
        const perHour = mins > 0.5 ? Math.round((this.burials / mins) * 60) : 0;

        p.title(`BoneBurier — ${this.status}`);
        p.row(`Runtime: ${fmtDuration(mins)}`, `Buried: ${this.burials}`, `Trips: ${this.trips}`);
        p.row(`Prayer xp: +${xp}`, `Bones/hr: ${perHour}`, `Pack: ${Inventory.count(this.boneName)}`);
        p.row(`Type: ${this.boneName}`);
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    /**
     * Why: a bury is a single action with a delay, so clicking a batch does not bury a batch; keep the next bone clicked while the current one is in flight so the next bury starts on the first free tick.
     * Why: each pass re-reads the pack, so a click the server ignored is retried on a later tick instead of stalling the load.
     */
    private async buryLoad(): Promise<void> {
        if (Bank.isOpen()) {
            actions.closeModal();
            if (!(await Execution.delayUntil(() => !Bank.isOpen(), 3000))) {
                this.log('bank did not close — retrying');
                return;
            }
        }

        const wanted = this.boneName.toLowerCase();
        this.status = `burying ${this.boneName}`;
        let inFlight = -1;
        let lastCount = Inventory.count(this.boneName);
        let lastProgressAt = performance.now();
        const deadline = performance.now() + 60_000;
        // Why: spam the next bone while the current bury is in its action delay, so the server has a fresh click queued the moment it frees.
        // Why: 100ms is faster than the tick, so the server's per-tick budget always has a click to read; a duplicate on a buried slot is ignored.
        while (performance.now() < deadline) {
            // Why: yield to a pending random event before sending another bury click.
            if (EventSignal.pending()) {
                return;
            }
            const remaining = Inventory.count(this.boneName);
            if (remaining <= 0) {
                return;
            }
            const bones = Inventory.items().filter(item => item.name?.toLowerCase() === wanted);
            const buryable = bones.filter(item => item.actions().some(op => op.toLowerCase() === 'bury'));
            if (buryable.length === 0) {
                ScriptRunner.stop(`'${this.boneName}' has no Bury action (ops: [${bones[0]?.actions().join(', ')}])`);
                return;
            }
            const next = buryable.find(item => item.slot !== inFlight) ?? buryable[0];
            await next.interact('Bury');
            inFlight = next.slot;
            await Execution.delay(100);
            const now = Inventory.count(this.boneName);
            if (now < lastCount) {
                this.burials += lastCount - now;
                lastCount = now;
                inFlight = -1;
                lastProgressAt = performance.now();
            } else if (performance.now() - lastProgressAt > 10_000) {
                this.log(`burying '${this.boneName}' made no progress — retrying`);
                return;
            }
        }
    }

    private async restock(): Promise<void> {
        if (this.bankExhausted) {
            this.finishComplete();
            return;
        }

        this.status = 'opening nearest bank';
        const opened = await Banking.bankNearest({
            deposit: () => true,
            commonJunk: false,
            log: message => this.log(`  ${message}`)
        });
        if (!opened) {
            this.log('could not open a bank — retrying');
            return;
        }
        if (!(await Bank.waitReady(3000))) {
            this.log('bank contents are not ready — retrying');
            return;
        }

        if (await this.fastRestock()) {
            return;
        }
        // Why: a missed instant pass may have closed the bank, so the confirmed route needs it open again.
        if (!Bank.isOpen() && !(await Banking.bankNearest({
            deposit: () => true,
            commonJunk: false,
            log: message => this.log(`  ${message}`)
        }))) {
            this.log('could not reopen the bank — retrying');
            return;
        }

        const wanted = this.boneName.toLowerCase();
        const bankItem = Bank.items().find(item => item.name?.toLowerCase() === wanted);
        if (!bankItem?.name) {
            this.finishComplete();
            return;
        }

        await Bank.setNoteMode(false);
        const op = withdrawOp(bankItem.ops, 'all') ?? withdrawOp(bankItem.ops, '10') ?? withdrawOp(bankItem.ops, '1');
        if (!op) {
            this.status = 'withdraw failed';
            ScriptRunner.stop(`'${bankItem.name}' has no usable Withdraw action`);
            return;
        }

        this.status = `withdrawing ${bankItem.name}`;
        const before = Inventory.count(this.boneName);
        const bankedBefore = Bank.count(bankItem.name);
        if (!(await Bank.withdraw(bankItem.name, op))) {
            this.log(`could not ${op} '${bankItem.name}' — retrying`);
            return;
        }
        if (await Execution.delayUntil(() => Inventory.count(this.boneName) > before, 4000)) {
            const withdrawn = Inventory.count(this.boneName) - before;
            this.bankExhausted = withdrawn >= bankedBefore;
            this.trips++;
            this.log(`bank trip ${this.trips}: withdrew ${withdrawn} ${bankItem.name}`);
        } else {
            this.log(`withdrawal of '${bankItem.name}' made no progress — retrying`);
        }
    }

    /** Why: the bank answers in send order, so the withdraw-all and close can go without a per-step wait. */
    private async fastRestock(): Promise<boolean> {
        if (!this.fastBank || !Bank.isOpen() || !Bank.loaded()) {
            return false;
        }
        const wanted = this.boneName.toLowerCase();
        const item = Bank.items().find(row => row.name?.toLowerCase() === wanted);
        if (!item?.name) {
            return false;
        }
        const opName = withdrawOp(item.ops, 'all');
        const op = opName === null ? -1 : opIndex(item.ops, opName);
        if (!opName || op < 0) {
            return false;
        }
        const bankedBefore = Bank.count(item.name);
        const before = Inventory.count(this.boneName);
        // Why: like the other instant bank legs, requests are handled in send order, so the withdraw and close go together.
        Input.invButton(item.id, item.slot, item.comId, op);
        actions.closeModal();
        if (!(await Execution.delayUntil(() => Inventory.count(this.boneName) > before, 1500))) {
            this.log('instant bank missed: the withdrawal did not land — using the confirmed route');
            return false;
        }
        const landed = Inventory.items().find(row => row.name?.toLowerCase() === wanted && row.actions().some(action => action.toLowerCase() === 'bury'));
        if (!landed) {
            this.log('instant bank withdrew bones without a Bury action — using the confirmed route');
            return false;
        }
        if (Bank.isOpen()) {
            await Execution.delayUntil(() => !Bank.isOpen(), 1000);
            if (Bank.isOpen()) {
                await Bank.close();
            }
        }
        const withdrawn = Inventory.count(this.boneName) - before;
        this.bankExhausted = withdrawn >= bankedBefore;
        this.trips++;
        this.log(`instant bank trip ${this.trips}: withdrew ${withdrawn} ${item.name}`);
        return true;
    }

    private finishComplete(): void {
        this.status = 'complete';
        if (Bank.isOpen()) {
            actions.closeModal();
        }
        const reason = `bank is out of exact item '${this.boneName}' — complete.`;
        if (this.delegated) this.requestFinish(reason);
        else ScriptRunner.stop(reason);
    }
}
