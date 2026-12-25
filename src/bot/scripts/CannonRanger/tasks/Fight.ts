import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { actions, reader } from '../../../adapter/ClientAdapter.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Inventory } from '../../../api/inventory/Inventory.js';
import { Npcs, type Npc } from '../../../api/npcs/Npcs.js';
import { BotHost } from '../../../runtime/BotHost.js';
import { atStand, ensureFiring, fireCannon, loadCannon, pickUpCannon } from '../cannon.js';
import {
    ammoCount,
    cannonFull,
    needsBank,
    nearestOgre,
    shouldRebuildStalledCannon
} from '../logic.js';
import { TARGET } from '../data.js';
import type { CannonContext } from '../types.js';

const RELOAD_MS = 5_000;
const ATTACK_TICKS = 4;

function dead(npc: Npc): boolean {
    return npc.health === 0 && npc.totalHealth > 0;
}

/** Attack ogres with rapid while keeping the cannon loaded and firing. */
export class Fight implements Task {
    readonly label = 'Fight ogres';
    private lastClick = -10;
    private currentIndex = -1;
    private lastRescueAt = 0;
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        const ctx = this.bot;
        return cannonFull(ctx.cannonCenter)
            && atStand(ctx)
            && !ctx.bankTripActive
            && !needsBank(ctx)
            && !(ctx.placedAt > 0 && Date.now() - ctx.placedAt >= ctx.rebuildMs);
    }

    private facingOgre(): Npc | null {
        const face = reader.selfFaceEntity();
        if (face < 0 || face >= 32768) {
            return null;
        }
        const npc = Npcs.all().find(candidate => candidate.index === face);
        if (!npc || (npc.name ?? '').toLowerCase() !== TARGET.toLowerCase() || dead(npc)) {
            return null;
        }
        return npc;
    }

    async execute(): Promise<void> {
        const ctx = this.bot;
        ctx.setStatus('fighting ogres');
        while (!ctx.died) {
            ctx.noteConsumption();
            if (needsBank(ctx) || !cannonFull(ctx.cannonCenter) || !atStand(ctx)) {
                return;
            }
            if (ctx.placedAt > 0 && Date.now() - ctx.placedAt >= ctx.rebuildMs) {
                return;
            }

            if (Date.now() - ctx.lastReloadAt >= RELOAD_MS) {
                ctx.lastReloadAt = Date.now();
                // Why: the top-up only takes the balls the cannon fired since the last one, so the amount moved is a direct shot count.
                const shots = await loadCannon(ctx);
                if (shots > 0) {
                    ctx.lastShotsAt = Date.now();
                    ctx.cannonFiring = true;
                    ctx.log(`cannon: ${shots} shots since the last top-up (${Inventory.count('Cannonball')} balls left)`);
                }
                if (ctx.needsFire && shots > 0) {
                    // Why: the "out of ammo" notice means the rotation timer is gone, so the fresh load needs a Fire press right away instead of waiting out the quiet window.
                    ctx.needsFire = false;
                    ctx.lastShotsAt = Date.now();
                    ctx.lastFireAt = Date.now();
                    if (await fireCannon(ctx)) {
                        ctx.log('cannon: reloaded after running dry — re-fired');
                    }
                } else {
                    await ensureFiring(ctx);
                }
            }

            // Why: Fire clicks can be silently dropped while the timer is gone; once a stalled cannon has ignored the heartbeat long enough, pick it up so the rebuild resets the server state.
            if (Date.now() - this.lastRescueAt >= 30_000 && shouldRebuildStalledCannon(ctx.lastShotsAt, nearestOgre(ctx.cannonCenter, 8) !== null, Date.now())) {
                this.lastRescueAt = Date.now();
                ctx.log('cannon: no shots for 45s beside a live ogre — picking it up to reset the firing state');
                if (await pickUpCannon(ctx)) {
                    ctx.lastShotsAt = Date.now();
                    return;
                }
            }

            let target = this.facingOgre();
            if (!target) {
                this.currentIndex = -1;
                target = nearestOgre(ctx.cannonCenter, 15);
                if (target) {
                    this.currentIndex = target.index;
                    target.interact('Attack');
                    actions.flushOut();
                    this.lastClick = BotHost.tickCount;
                }
            } else if (target.index !== this.currentIndex) {
                this.currentIndex = target.index;
                this.lastClick = -10;
            }

            if (target && BotHost.tickCount - this.lastClick >= ATTACK_TICKS) {
                target.interact('Attack');
                actions.flushOut();
                this.lastClick = BotHost.tickCount;
            }

            if (!target && ammoCount(ctx.ammo) <= 0) {
                return;
            }
            await Execution.delayTicks(1);
        }
        ctx.requestFinish('died');
    }
}
