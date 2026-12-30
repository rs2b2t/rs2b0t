import type { Task } from '../bot/Bot.js';
import { foodHealAmount } from '../combat/food.js';
import { EventSignal } from '../execution/EventSignal.js';
import { Execution } from '../execution/Execution.js';
import { Inventory } from '../inventory/Inventory.js';
import { matchesAny, shouldEat } from '../inventory/packRules.js';
import { Skills } from '../skills/Skills.js';
import { ChatDialog } from '../ui/dialogue/ChatDialog.js';
import { carriedCakes } from './CakeStall.js';
import { CAKE_ITEMS } from './cakeStallData.js';

interface Eater {
    died: boolean;
    stunned?(): boolean;
    setStatus(status: string): void;
    countEat(): void;
}

function stallFood() {
    return Inventory.items().find(i => matchesAny(i.name, CAKE_ITEMS));
}

export function needEat(): boolean {
    const food = stallFood();
    return !!food && shouldEat(Skills.effective('hitpoints'), Skills.level('hitpoints'), foodHealAmount(food.name ?? 'Cake'), carriedCakes());
}

export class EatFood implements Task {
    constructor(private bot: Eater, readonly validate = needEat) {}

    async sustain(): Promise<void> {
        if (!this.validate()) return;
        const food = stallFood();
        const before = Skills.effective('hitpoints');
        if (food && await food.interact('Eat')) {
            await Execution.delayUntil(() => Skills.effective('hitpoints') > before, 3000);
        }
    }

    async execute(): Promise<void> {
        for (let bite = 0; bite < 28; bite++) {
            if (this.bot.died || ChatDialog.canContinue() || EventSignal.pending() || !this.validate()) return;
            const food = stallFood();
            if (!food) return;
            const stun = this.bot.stunned?.() ? ' while stunned' : '';
            this.bot.setStatus(`eating ${food.name}${stun} (${Math.round(Skills.hpFraction() * 100)}% hp)`);
            const before = Skills.effective('hitpoints');
            if (!await food.interact('Eat')) return;
            await Execution.delayUntil(() => Skills.effective('hitpoints') > before || carriedCakes() === 0, 3000);
            if (Skills.effective('hitpoints') > before) this.bot.countEat();
        }
    }
}
