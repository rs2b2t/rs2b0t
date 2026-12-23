import { blowOrb } from '../../api/ai/quests/defs/legends/gather.js';
import { cookSeaweed, smeltGlassRun } from '../../api/ai/quests/defs/observatory/supplies.js';
import { LoopingBot } from '../../api/bot/Bot.js';
import type { ScriptMeta } from '../../runtime/ScriptRegistry.js';

export const glassSupplyActivity: ScriptMeta = {
    name: 'QuestGlassSupply', description: 'Make quest glass and unpowered orbs',
    create: () => new class extends LoopingBot {
        async loop() {
            const item = this.settings.str('item').toLowerCase();
            if (item === 'soda ash') {
                await cookSeaweed(message => this.log(message));
            } else if (item === 'molten glass') {
                await smeltGlassRun(message => this.log(message));
            } else if (item === 'unpowered orb') {
                await blowOrb();
            }
        }
    }()
};
