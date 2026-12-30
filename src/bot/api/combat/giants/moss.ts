import type Tile from '../../../geometry/Tile.js';
import type { AbstractBot } from '../../bot/Bot.js';
import { Execution } from '../../execution/Execution.js';
import type { GroundItem } from '../../grounditems/GroundItems.js';
import { Inventory, type InvItem } from '../../inventory/Inventory.js';
import { Skills } from '../../skills/Skills.js';
import { DeathRecovery } from '../../tasks/DeathRecovery.js';
import type { GiantHost } from './GiantBot.js';
import type { GiantKit } from './GiantKit.js';

export function mossRecovery(bot: AbstractBot & GiantHost & { died: boolean }, anchor: Tile): DeathRecovery {
    return new DeathRecovery(bot, {
        anchor,
        radius: 6,
        onDeath: () => {
            bot.died = true;
            bot.setStatus('died — recovering');
            bot.log('died! recovering');
        },
        onRecovered: () => { bot.died = false; }
    });
}

export function describeStyle(kit: GiantKit): string {
    if (kit.style === 'mage') return `mage w/ ${kit.weapon} (${kit.spell})`;
    if (kit.style === 'melee') return `melee (${kit.meleeStyle})`;
    const { thrown, weapon, projectile } = kit.ranged;
    return thrown ? `range darts '${projectile}'` : `range bow '${weapon}' + '${projectile}'`;
}

export async function eatForHealthOrSpace(bot: GiantHost, food: InvItem | undefined, forLoot: boolean): Promise<boolean> {
    if (!food) return false;
    const reason = forLoot ? 'for a free slot' : `(${Math.round(Skills.hpFraction() * 100)}% hp)`;
    bot.setStatus(`eating ${food.name} ${reason}`);
    const beforeHp = Skills.effective('hitpoints');
    const beforeUsed = Inventory.used();
    await food.interact('Eat');
    return Execution.delayUntil(() => Skills.effective('hitpoints') > beforeHp || Inventory.used() < beforeUsed, 3000);
}

export async function takeLoot(bot: GiantHost, drop: GroundItem | null): Promise<boolean> {
    if (!drop) return false;
    bot.setStatus(`looting ${drop.name}`);
    const before = Inventory.used();
    await drop.interact('Take');
    if (!(await Execution.delayUntil(() => Inventory.used() > before, 4000))) return false;
    bot.countLoot(drop.name);
    bot.log(`looted ${drop.name}`);
    return true;
}
