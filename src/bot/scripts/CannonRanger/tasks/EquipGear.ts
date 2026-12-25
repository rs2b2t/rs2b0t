import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Equipment } from '../../../api/equipment/Equipment.js';
import { Inventory } from '../../../api/inventory/Inventory.js';
import { wieldAmmo } from '../logic.js';
import type { CannonContext } from '../types.js';

/** Equip the chosen bow and arrows from the pack. */
export class EquipGear implements Task {
    readonly label = 'Equip bow';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    private needsBow(): boolean {
        return this.bot.bow !== '' && !Equipment.contains(this.bot.bow) && Inventory.count(this.bot.bow) > 0;
    }

    /** Why: a worn quiver does not make the pack stack redundant: the withdrawn arrows still have to be wielded into it. */
    private needsAmmo(): boolean {
        return this.bot.ammo !== '' && Inventory.count(this.bot.ammo) > 0;
    }

    validate(): boolean {
        return this.needsBow() || this.needsAmmo();
    }

    async execute(): Promise<void> {
        this.bot.setStatus('equipping ranged gear');
        if (this.needsBow() && await Equipment.equip(this.bot.bow)) {
            this.bot.log(`equipped ${this.bot.bow}`);
        }
        if (this.needsAmmo()) {
            if (await wieldAmmo(this.bot.ammo)) {
                this.bot.log(`wielded ${this.bot.ammo} from the pack`);
            } else {
                this.bot.log(`could not wield ${this.bot.ammo} — retrying`);
            }
        }
    }
}
