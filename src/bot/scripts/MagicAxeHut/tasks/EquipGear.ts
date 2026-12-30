import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { equipMissingGear, missingGear } from '../logic.js';
import type { AxeHutContext } from '../types.js';

/** Wear the fixed set from the pack; banking is out of scope for this narrow script. */
export class EquipGear implements Task {
    readonly label = 'Wear gear';
    private warned = false;
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    validate(): boolean {
        return missingGear(this.bot.gear).length > 0;
    }

    async execute(): Promise<void> {
        this.bot.setStatus('wearing gear');
        const missing = await equipMissingGear(this.bot.gear, message => this.bot.log(message));
        if (missing.length > 0 && !this.warned) {
            this.warned = true;
            this.bot.log(`WARNING: missing gear ${missing.join(', ')} — fight anyway, or stop and equip it`);
        }
    }
}
