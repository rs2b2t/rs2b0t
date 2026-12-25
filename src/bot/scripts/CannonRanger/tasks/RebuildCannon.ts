import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { cannonAt } from '../logic.js';
import { pickUpCannon } from '../cannon.js';
import type { CannonContext } from '../types.js';

const PICKUP_ATTEMPTS = 3;
const RETRY_TICKS = 2;

/** Pick the cannon up on the rebuild timer so it never reaches the 2500-tick decay. */
export class RebuildCannon implements Task {
    readonly label = 'Rebuild cannon';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        const ctx = this.bot;
        return ctx.placedAt > 0
            && Date.now() - ctx.placedAt >= ctx.rebuildMs
            && cannonAt(ctx.cannonCenter) !== null;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('rebuilding the cannon');
        this.bot.log('cannon: rebuild timer reached — picking it up');
        for (let attempt = 1; attempt <= PICKUP_ATTEMPTS; attempt++) {
            if (await pickUpCannon(this.bot)) {
                return;
            }
            this.bot.log(`cannon: pick-up attempt ${attempt}/${PICKUP_ATTEMPTS} did not land — retrying in ${RETRY_TICKS} ticks`);
            await Execution.delayTicks(RETRY_TICKS);
        }
        this.bot.requestFinish('cannon: could not pick it up for the rebuild');
    }
}
