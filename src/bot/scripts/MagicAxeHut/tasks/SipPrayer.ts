import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { prayerDose, prayerLow, sipPrayer } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Why: the flicker should spend nothing, so a sip only covers a leaked point; the pack is the failsafe, not the plan. */
export class SipPrayer implements Task {
    readonly label = 'Sip prayer';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        return this.bot.flicker.modeNow() !== 'off'
            && prayerLow()
            && prayerDose() !== null;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('drinking a prayer potion');
        await sipPrayer(message => this.bot.log(message));
    }
}
