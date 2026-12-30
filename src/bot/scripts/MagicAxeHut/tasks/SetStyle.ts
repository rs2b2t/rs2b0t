import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Skills } from '../../../api/skills/Skills.js';
import { setStyle, styleSet } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Why: the combat-mode varp is not persisted, so the style is re-asserted whenever it disagrees. */
export class SetStyle implements Task {
    readonly label = 'Set combat style';
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    private resolved(): 'attack' | 'strength' | 'defence' | 'controlled' {
        if (this.bot.style !== 'minimum') {
            return this.bot.style;
        }
        const attack = Skills.level('attack');
        const strength = Skills.level('strength');
        const defence = Skills.level('defence');
        if (attack <= strength && attack <= defence) return 'attack';
        if (strength <= defence) return 'strength';
        return 'defence';
    }

    validate(): boolean {
        return !styleSet(this.resolved());
    }

    async execute(): Promise<void> {
        this.bot.setStatus('setting combat style');
        const style = this.resolved();
        setStyle(style);
        await Execution.delayUntil(() => styleSet(style), 3000);
    }
}
