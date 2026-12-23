import { reader, type WorldTile } from '../adapter/ClientAdapter.js';
import type { AbstractBot } from '../api/bot/Bot.js';
import { Execution } from '../api/execution/Execution.js';
import { RandomEvents } from './randomevents/RandomEvents.js';
import { Traversal } from '../api/walking/Traversal.js';
import { bus } from '../api/events/EventBus.js';
import { WalkExecutor } from '../event/webwalk/WalkExecutor.js';
import { Scheduler } from './Scheduler.js';
import { ScriptAborted, type ScriptContext } from './ScriptContext.js';
import { StallGuard } from './StallGuard.js';

const WEDGE_MS = 10 * 60_000;
const RETRY_MS = 15 * 60_000;

interface SupervisorIteration {
    label: string;
    run: () => Promise<void>;
}

class SupervisorImpl {
    private lastProgressAt = performance.now();
    private lastTile: WorldTile | null = null;
    private lastRecoveryAt = 0;

    constructor() {
        bus.on('skill.xp', () => (this.lastProgressAt = performance.now()));
        bus.on('script.loopResumed', ({ heldMs }) => {
            const progress = Math.max(this.lastProgressAt, Scheduler.active?.lastReportedProgressAt ?? 0);
            this.lastProgressAt = Math.min(performance.now(), progress + heldMs);
        });
    }

    resetProgress(): void {
        this.lastProgressAt = performance.now();
        this.lastTile = null;
        this.lastRecoveryAt = 0;
    }

    /** Work the wedge check cannot see, reported by the script doing it. */
    // Why: the only progress read here is an xp drop or a change of tile, so a script that stands on one tile and trades makes neither and a quiet hour reads as a wedge.
    noteProgress(): void {
        this.lastProgressAt = performance.now();
    }

    private sampleProgress(ctx: ScriptContext): void {
        if (ctx.lastReportedProgressAt > this.lastProgressAt) {
            this.lastProgressAt = ctx.lastReportedProgressAt;
        }

        const t = reader.worldTile();
        if (t && (!this.lastTile || t.x !== this.lastTile.x || t.z !== this.lastTile.z || t.level !== this.lastTile.level)) {
            this.lastTile = t;
            this.lastProgressAt = performance.now();
        }
    }

    intercept(ctx: ScriptContext, bot: AbstractBot): SupervisorIteration | null {
        // Why: RandomEventGuardian runs the solver whenever sceneState===2, script or not, so the script loop yields while an event is active or being handled and bots do not walk or bank through it.
        // Why: handle() must not be double-entered (single-flight).
        const event = RandomEvents.detect();
        if (event || RandomEvents.handling) {
            ctx.loopHeldAt ??= performance.now();
            const label = event ? `${event.kind}: ${event.name}` : (ctx.activeEvent ?? 'random event');
            if (ctx.activeEvent === null && event) {
                ctx.addLog('warn', `⚡ random event: ${event.name} — script paused`);
            }
            ctx.activeEvent = label;
            return {
                label,
                run: async () => {
                    try {
                        if (!RandomEvents.handling) {
                            await RandomEvents.handle(msg => ctx.addLog('info', msg));
                        }
                        // Wait out guardian/handle so we do not resume mid-evade.
                        await Execution.delayUntil(
                            () => !RandomEvents.handling && RandomEvents.detect() === null,
                            180_000
                        );
                    } catch (err) {
                        if (err instanceof ScriptAborted) {
                            throw err;
                        }
                        ctx.addLog(
                            'error',
                            `event handler (${label}) threw: ${err instanceof Error ? err.message : String(err)} — ignoring; attempt/cooldown backstop applies`
                        );
                    }
                }
            };
        }

        if (ctx.loopHeldAt !== null) {
            const now = performance.now();
            const heldMs = now - ctx.loopHeldAt;
            ctx.loopHeldAt = null;
            bus.emit('script.loopResumed', { heldMs, event: ctx.activeEvent });
        }
        if (ctx.activeEvent !== null) {
            ctx.activeEvent = null;
            ctx.addLog('info', 'random event cleared — resuming script');
        }

        this.sampleProgress(ctx);
        const now = performance.now();
        if (now - this.lastProgressAt > WEDGE_MS && now - this.lastRecoveryAt > RETRY_MS) {
            this.lastRecoveryAt = now;
            return {
                label: 'watchdog recovery',
                run: async () => {
                    const anchor = bot.recoveryAnchor?.() ?? null;
                    const me = reader.worldTile();
                    const where = me ? `(${me.x},${me.z},${me.level})` : 'unknown tile';
                    const details = bot.stallDetails?.();
                    const reason = `watchdog: no progress for ${Math.floor((now - this.lastProgressAt) / 60000)}min at ${where}${details ? `, ${details}` : ''}`;
                    ctx.addLog('warn', reason);
                    if (anchor && me && Math.max(Math.abs(anchor.x - me.x), Math.abs(anchor.z - me.z)) > 8) {
                        ctx.addLog('info', 'watchdog: walking back to the anchor');
                        const ok = await Traversal.walkResilient(anchor, { radius: 3, attempts: 3, log: msg => ctx.addLog('info', msg) });
                        if (ok) {
                            this.lastProgressAt = performance.now();
                            return;
                        }
                        if (WalkExecutor.lastOutcome === 'interrupted') {
                            ctx.addLog('info', 'watchdog: walk home interrupted by a random event — deferring');
                            return;
                        }
                        ctx.addLog('warn', 'watchdog: walk home failed — requesting script restart');
                    } else {
                        ctx.addLog('warn', 'watchdog: wedged near anchor (or no anchor) — requesting script restart');
                    }
                    StallGuard.requestRestart(reason);
                }
            };
        }
        return null;
    }
}

export const Supervisor = new SupervisorImpl();
