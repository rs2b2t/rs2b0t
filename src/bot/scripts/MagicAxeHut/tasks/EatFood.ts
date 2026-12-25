import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Skills } from '../../../api/skills/Skills.js';
import { swingStartedThisTick } from '../../../api/combat/fightUpkeep.js';
import { eatOne, foodCount } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Why: eating costs attack ticks, so it waits for a non-swing tick like the potion sips do. */
export class EatFood implements Task {
    readonly label = 'Eat food';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        if (this.bot.foodName === 'Off' || swingStartedThisTick()) {
            return false;
        }
        return Skills.hpFraction() * 100 <= this.bot.eatAtHp && foodCount(this.bot.foodName) > 0;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('eating');
        await eatOne(this.bot.foodName, message => this.bot.log(message));
    }
}
