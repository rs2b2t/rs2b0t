import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Traversal } from '../../../api/walking/Traversal.js';
import { KEEP_LAND } from '../data.js';
import { enterCamp, inHutArea, leaveHut, swarmInScene, swarmNear } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Why: Protect from Melee hides the swarm from the client's damage-gated guard, so the hut leaves instead. */
export class FleeSwarm implements Task {
    readonly label = 'Flee swarm';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        return this.bot.fleeing || (this.bot.camp === 'Magic axe hut' && inHutArea() && swarmNear());
    }

    async execute(): Promise<void> {
        const ctx = this.bot;
        ctx.fleeing = true;
        ctx.flicker.idle();
        try {
            ctx.setStatus('running from the swarm');
            ctx.log('swarm in the hut — running out and waiting for it to despawn');
            if (!(await leaveHut(message => ctx.log(`  ${message}`)))) {
                ctx.log('swarm: could not get out of the hut');
                return;
            }
            if (!(await Traversal.walkResilient(KEEP_LAND, {
                radius: 3,
                attempts: 2,
                timeoutMs: 90_000,
                log: message => ctx.log(`  ${message}`)
            }))) {
                ctx.log('swarm: could not reach the ground by the Keep');
                return;
            }
            // Why: the guardian waits for the NPC to leave the scene, not just for it to be out of melee range.
            if (!(await Execution.delayUntil(() => !swarmInScene(), 45_000))) {
                ctx.log('swarm: still in the scene after 45s — returning anyway');
            }
            ctx.setStatus('walking back from the swarm');
            await enterCamp(ctx.spot, ctx.camp, message => ctx.log(`  ${message}`));
            ctx.log('swarm: clear — back at the axes');
        } finally {
            ctx.fleeing = false;
            ctx.flicker.resume();
        }
    }
}
