import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Game } from '../../../api/game/Game.js';
import { RAPID_MODE } from '../data.js';
import type { CannonContext } from '../types.js';

/** Keep the combat tab on rapid. */
export class SetRangeStyle implements Task {
    readonly label = 'Rapid style';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        return Game.combatMode() !== RAPID_MODE;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('setting rapid');
        Game.setCombatMode(RAPID_MODE);
        if (await Execution.delayUntil(() => Game.combatMode() === RAPID_MODE, 3000)) {
            this.bot.log('ranged style: rapid');
        } else {
            this.bot.log('ranged style: rapid did not stick');
        }
    }
}
