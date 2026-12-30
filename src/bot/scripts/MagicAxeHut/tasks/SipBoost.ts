import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { swingStartedThisTick } from '../../../api/combat/fightUpkeep.js';
import { nextPotion, sipBoost } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Sip between swings when the super attack/strength boost has faded. */
export class SipBoost implements Task {
    readonly label = 'Sip boost';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        return this.bot.usePotions
            && !swingStartedThisTick()
            && nextPotion(this.bot.potions) !== null;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('drinking a boost');
        await sipBoost(this.bot.potions, message => this.bot.log(message));
    }
}
