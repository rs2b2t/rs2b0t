import { cookSeaweed, smeltGlassRun } from '../../api/ai/quests/defs/observatory/supplies.js';
import { LoopingBot } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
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
                const pipe = Inventory.first('Glassblowing pipe');
                const glass = Inventory.first('Molten glass');
                if (!pipe || !glass) return;
                const before = Inventory.count('Unpowered orb');
                if (!ChatDialog.isMakeMenu() && !(await pipe.useOn(glass))) return;
                if (await Execution.delayUntil(() => ChatDialog.isMakeMenu(), 5000) && await ChatDialog.makeOne('Orb')) {
                    await Execution.delayUntil(() => Inventory.count('Unpowered orb') > before, 8000);
                }
            }
        }
    }()
};
