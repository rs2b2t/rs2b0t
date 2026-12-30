import { BuryBones as BuryTask } from '../../api/combat/giants/tasks.js';
import { takeLoot } from '../../api/combat/giants/moss.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { cfg } from './config.js';
import { eatOnce, findLoot, hasFood, needEatForLoot, shouldEatNow } from './shared.js';
import { Phase, getPhase } from './phase.js';
import type { Task } from '../../api/bot/Bot.js';
import type BrimhavenMossGiants from './BrimhavenMossGiants.js';

/** Grab a single ground drop when there's room. Returns true if something was taken. */
export function lootOnce(bot: BrimhavenMossGiants): Promise<boolean> {
    return takeLoot(bot, findLoot());
}

/** Eat to survive (FIGHT) or to free a slot for loot (LOOT). */
export class Eat implements Task {
    constructor(private bot: BrimhavenMossGiants) {}
    validate(): boolean {
        return (getPhase() === Phase.Fight || getPhase() === Phase.Loot) && shouldEatNow();
    }
    async execute(): Promise<void> {
        await eatOnce(this.bot, needEatForLoot() && !hasFood());
    }
}

/** Clear ground drops, the LOOT phase. */
export class LootCorpse implements Task {
    constructor(private bot: BrimhavenMossGiants) {}
    validate(): boolean {
        return getPhase() === Phase.Loot && !Inventory.isFull() && findLoot() !== null;
    }
    async execute(): Promise<void> {
        await lootOnce(this.bot);
    }
}

export class BuryBones extends BuryTask {
    constructor(bot: BrimhavenMossGiants) {
        super(bot, cfg);
    }

    override validate(): boolean {
        return getPhase() === Phase.Bury && super.validate();
    }
}
