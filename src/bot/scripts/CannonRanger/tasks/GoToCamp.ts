import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { atStand, goToStand } from '../cannon.js';
import type { CannonContext } from '../types.js';

/** Get to the safe spot outside the ogre cage. */
export class GoToCamp implements Task {
    readonly label = 'Go to camp';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        return !atStand(this.bot);
    }

    async execute(): Promise<void> {
        this.bot.setStatus('walking to the safespot');
        await goToStand(this.bot);
    }
}
