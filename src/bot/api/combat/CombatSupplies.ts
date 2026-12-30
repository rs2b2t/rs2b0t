import { Equipment } from '../equipment/Equipment.js';
import { Inventory } from '../inventory/Inventory.js';
import { castsAvailable } from './CombatStyleLogic.js';
import { eatSelectedFood, shouldEatNow } from './eating.js';
import { foodCount, isEdibleFood } from './food.js';

export function wieldedNames(): string[] {
    return Equipment.items().map(i => i.name ?? '');
}

export class CombatSupplies {
    foodName = 'Lobster';
    spell = 'Fire Strike';
    ammo = 'Iron arrow';

    get projectile(): string {
        return this.ammo;
    }

    foodCount(): number {
        return foodCount(Inventory.items(), this.foodName);
    }

    hasFood(): boolean {
        return this.foodCount() > 0;
    }

    needEat(): boolean {
        return shouldEatNow(this.foodName, this.foodCount());
    }

    castsLeft(): number {
        return castsAvailable(this.spell, wieldedNames(), rune => Inventory.count(rune));
    }

    equippedCount(): number {
        const projectile = this.projectile.toLowerCase();
        return Equipment.items().find(i => (i.name ?? '').toLowerCase() === projectile)?.count ?? 0;
    }

    ammoLeft(): number {
        return this.equippedCount() + Inventory.count(this.projectile);
    }

    eatOnce(bot: { setStatus(s: string): void }, confirm: 'bite' | 'heal'): Promise<boolean> {
        const food = Inventory.items().find(i => isEdibleFood(i, this.foodName));
        return eatSelectedFood(bot, food, confirm);
    }
}
