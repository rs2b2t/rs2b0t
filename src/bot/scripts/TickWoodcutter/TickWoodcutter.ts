import { findChopTree, inChopReach, observeWoodcutTicks, sendWoodcutBatch } from './chopping.js';
import { reader } from '../../adapter/ClientAdapter.js';
import { LoopingBot } from '../../api/bot/Bot.js';
import { Bank } from '../../api/bank/Bank.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Traversal } from '../../api/walking/Traversal.js';
import Tile from '../../geometry/Tile.js';
import { XpTracker } from '../../paint/jive.js';
import { carrierName, countLogs, dropExtraLogs, findCarrier } from './carrier.js';
import { restockKit } from './banking.js';
import { paintTickWoodcutter, type HudState } from './hud.js';
import { hasAxe, hasKnife, kitReady } from './kit.js';
import { ensureKit, type ProvisionContext } from './provision.js';
import { resolveTravel, awayFromAnchor } from './travel.js';
import { TickManipController, type TickManipHost } from './tickmanipcontroller.js';
import type { Observation, Tree } from './types.js';

/** Standalone 3-tick woodcutter. Orchestrates controller + services; owns no cycle logic. */
export default class TickWoodcutter extends LoopingBot implements TickManipHost {
    override loopDelay = 0;

    private treeName = 'Willow';
    private locationName = 'Seers Willows';
    private anchor = new Tile(2711, 3500, 0);
    private bankStand: Tile | null = null;
    private radius = 24;
    private bankMode = false;
    private toolAcquire = 'Off';
    private carrierLogName = 'Logs';
    private activeCarrier = '';
    private status = 'starting';
    private startXp = 0;
    private startedAt = Date.now();
    private logsCut = 0;
    private obs: Observation | null = null;
    private stopTick: (() => void) | null = null;
    private readonly controller = new TickManipController(this);
    private readonly xp = new XpTracker(['woodcutting'], Skills);

    override async onStart(): Promise<void> {
        await Execution.delayUntil(() => Game.ingame() && Game.tile() !== null, 0);
        this.treeName = this.settings.str('treeName', 'Willow');
        this.locationName = this.settings.str('location', 'Seers Willows');
        this.bankMode = this.settings.bool('bank', false);
        this.toolAcquire = this.settings.str('toolAcquire', 'Off');
        const here = Game.tile();
        const start = here ? Tile.from(here) : new Tile(3200, 3200, 0);
        const custom = this.settings.tile('customLocation', start);
        const plan = resolveTravel(this.locationName, start, new Tile(custom.x, custom.z, custom.level));
        this.anchor = plan.anchor;
        this.bankStand = plan.bankStand;
        this.radius = this.settings.num('radius', 24);
        this.carrierLogName = carrierName(this.treeName, Skills.level('fletching'));
        const carrier = Inventory.first(this.carrierLogName) ?? findCarrier();
        this.activeCarrier = carrier?.name ?? this.carrierLogName;
        this.log(
            `kit: axe=${hasAxe()} knife=${hasKnife()} carrier=${this.activeCarrier} (preferred ${this.carrierLogName})`
        );
        this.startXp = Skills.xp('woodcutting');
        this.startedAt = Date.now();
        this.xp.begin();
        this.stopTick = observeWoodcutTicks(obs => {
            this.obs = obs;
            this.controller.ackFromTick(obs);
        });
        this.log(`TickWoodcutter: ${this.treeName} @ ${this.anchor.x},${this.anchor.z} | ${this.bankMode ? 'bank' : 'drop'}`);
    }

    override onStop(): void {
        this.stopTick?.();
        this.stopTick = null;
    }

    override async loop(): Promise<number | void> {
        if (!Game.ingame() || !Game.sceneReady()) {
            return;
        }
        if (Bank.isOpen()) {
            await Bank.close();
            return;
        }
        if (ChatDialog.canContinue()) {
            await ChatDialog.continue();
            return;
        }
        if (ChatDialog.isOpen() || reader.modals().main !== -1) {
            // Reference waits for the interface to close; the batch's CLOSE_MODAL does it.
            return;
        }
        // The carrier is pinned for the run (reference uses one Logs); only re-choose when lost.
        if (!Inventory.first(this.activeCarrier)) {
            const fallback = findCarrier(this.carrierLogName);
            if (fallback) {
                this.activeCarrier = fallback.name ?? this.carrierLogName;
            } else {
                this.carrierLogName = carrierName(this.treeName, Skills.level('fletching'));
            }
        }
        if (this.bankMode && Inventory.isFull()) {
            await this.bankHaul();
            return;
        }
        if (!kitReady(this.activeCarrier)) {
            await ensureKit(this.provisionContext());
            return;
        }
        if (awayFromAnchor(this.anchor, this.radius)) {
            await Traversal.walkResilient(this.anchor, {
                radius: 3,
                attempts: 2,
                timeoutMs: 90_000,
                log: m => this.log(`  ${m}`)
            });
            return;
        }
        if (Inventory.isFull()) {
            this.dropExtra(5);
            return;
        }
        this.controller.tick(this.obs);
    }

    // TickManipHost -----------------------------------------------------------------

    nowMs(): number {
        return performance.now();
    }

    woodcuttingXp(): number {
        return Skills.xp('woodcutting');
    }

    findTree(current: Tree | null): Tree | null {
        return findChopTree(this.treeName, this.anchor, this.radius, current);
    }

    inReach(tree: Tree): boolean {
        return inChopReach(this.treeName, tree);
    }

    clickTree(tree: Tree): void {
        void tree.interact('Chop down');
    }

    dropExtra(limit = 1): void {
        if (!this.bankMode) dropExtraLogs(limit, this.activeCarrier);
    }

    sendBatch(tree: Tree, _tick: number): boolean {
        const carrier = Inventory.first(this.activeCarrier) ?? findCarrier(this.activeCarrier);
        if (carrier?.name) this.activeCarrier = carrier.name;
        const ok = sendWoodcutBatch(tree, carrier);
        if (ok) {
            this.logsCut++;
        }
        return ok;
    }

    setStatus(message: string): void {
        if (message !== this.status) {
            this.log(message);
        }
        this.status = message;
    }

    // Services ----------------------------------------------------------------------

    private provisionContext(): ProvisionContext {
        return {
            anchor: this.anchor,
            treeName: this.treeName,
            bankStand: this.bankStand,
            toolAcquire: this.toolAcquire,
            log: m => this.log(`  ${m}`),
            status: m => this.setStatus(m)
        };
    }

    private async bankHaul(): Promise<void> {
        if (!this.bankStand) {
            this.requestFinish('No bank found for this camp. Pack is full.');
            return;
        }
        if (countLogs() <= 1) {
            this.requestFinish('Pack is full and there are no surplus logs to bank.');
            return;
        }
        this.setStatus('banking');
        await restockKit(this.bankStand, m => this.log(`  ${m}`), this.activeCarrier);
    }

    private hudState(): HudState {
        const mins = (Date.now() - this.startedAt) / 60_000;
        const gains = this.xp.progress();
        const wood = gains.find(gain => gain.skill === 'woodcutting');
        const debug = this.controller.debug() as { batches: number; misses: number; gaps: number[] };
        return {
            status: this.status,
            treeName: this.treeName,
            locationName: this.locationName,
            bankMode: this.bankMode,
            toolAcquire: this.toolAcquire,
            mins,
            gained: wood?.gained ?? 0,
            logsCut: this.logsCut,
            batches: debug.batches,
            misses: debug.misses,
            gaps: debug.gaps,
            gains
        };
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        paintTickWoodcutter(ctx, this.hudState());
    }

    debug(): Record<string, unknown> {
        return { ...this.controller.debug(), status: this.status, bank: this.bankMode, location: this.locationName };
    }
}
