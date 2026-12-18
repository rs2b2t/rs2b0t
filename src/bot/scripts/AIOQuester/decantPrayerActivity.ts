import { LoopingBot } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { PRAYER_POTION_IDS } from '../../api/ai/quests/prayer.js';
import { stockOf, type ActivityPlan, type LevelerSnapshot, type Requirement } from '../AccountLeveler/types.js';
import type { ScriptMeta } from '../../runtime/ScriptRegistry.js';

const partialIds = PRAYER_POTION_IDS.slice(1).reverse();

export function decantPrayerPlan(s: LevelerSnapshot, need: Requirement, reserved: readonly Requirement[]): ActivityPlan {
    const full = stockOf(s, need.item);
    const partials = partialIds.map((id, index) => {
        const dose = index + 1;
        const item = `Prayer potion(${dose})`;
        const keep = Math.max(0, ...reserved.filter(n => n.id === id || n.item.toLowerCase() === item.toLowerCase() || n.item === `#${id}`).map(n => n.count));
        const stock = stockOf(s, item);
        return { item, dose, keep, available: Math.max(0, stock - keep) };
    });
    const doses = partials.reduce((sum, pot) => sum + pot.dose * pot.available, 0);
    const brew = doses < 4 ? Math.ceil(((need.count - full) * 4 - doses) / 3) : 0;
    const needs: Requirement[] = [];
    let remaining = 4;
    for (const pot of partials) {
        const extra = pot.dose === 3 ? brew : 0;
        const carry = Math.min(pot.available + extra, Math.ceil(remaining / pot.dose));
        if (!carry) continue;
        needs.push({ item: pot.item, count: extra ? pot.keep + pot.available + extra : carry, carry });
        remaining = Math.max(0, remaining - carry * pot.dose);
    }
    return { id: 'quest-decant-prayer', label: 'Combine prayer potion doses', objective: 'supplies', script: 'QuestDecantPrayer',
        needs, settings: {}, output: { item: need.item, count: full + 1 } };
}

export const decantPrayerActivity: ScriptMeta = {
    name: 'QuestDecantPrayer', description: 'Combine partial prayer potions into full bottles',
    create: () => new class extends LoopingBot {
        async loop() {
            const [first, second] = Inventory.items().filter(item => !item.noted && partialIds.includes(item.id));
            if (!first || !second) {
                this.requestFinish('Need two partial prayer potions to combine');
                return;
            }
            if (await first.useOn(second)) {
                await Execution.delayUntil(() => Inventory.items().some(item => item.slot === first.slot && item.id !== first.id), 4000);
            }
        }
    }()
};
