import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { carriedParts, cannonFull } from '../logic.js';
import { placeCannon } from '../cannon.js';
import type { CannonContext } from '../types.js';

const PLACE_ATTEMPTS = 4;
/** Why: a stage transition that times out below lag is transient, and placeCannon resumes at whichever stage is already down, so retrying a few seconds later finishes the build instead of stopping the run. */
const RETRY_TICKS = 5;

/** Build the multicannon from the parts in the pack. */
export class PlaceCannon implements Task {
    readonly label = 'Place cannon';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        return !cannonFull(this.bot.cannonCenter) && carriedParts().length > 0;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('placing the cannon');
        for (let attempt = 1; attempt <= PLACE_ATTEMPTS; attempt++) {
            if (await placeCannon(this.bot)) {
                this.bot.log(`cannon placed at ${this.bot.cannonCenter.x},${this.bot.cannonCenter.z}`);
                return;
            }
            if (this.bot.cannonUnrecoverable) {
                return;
            }
            this.bot.log(`cannon: placement attempt ${attempt}/${PLACE_ATTEMPTS} did not finish — retrying in ${RETRY_TICKS} ticks`);
            await Execution.delayTicks(RETRY_TICKS);
        }
        this.bot.requestFinish('cannon: placement failed after retries — check the cannon/stand tiles and parts');
    }
}
