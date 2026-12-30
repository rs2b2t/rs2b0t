import type Tile from '../../../geometry/Tile.js';
import { Bank } from '../../bank/Bank.js';
import { depositAllExcept } from '../../bank/Banking.js';
import { withdrawTo } from '../../bank/withdrawTo.js';
import { Equipment } from '../../equipment/Equipment.js';
import { Execution } from '../../execution/Execution.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Traversal } from '../../walking/Traversal.js';
import { runeWithdrawList } from '../CombatStyleLogic.js';
import type { GiantHost } from './GiantBot.js';
import { wieldedNames } from '../CombatSupplies.js';
import type { GiantKit } from './GiantKit.js';

export async function depositLoot(bot: GiantHost, bank: Tile, keepNames: () => string[]): Promise<boolean> {
    const log = (m: string) => bot.log(`  ${m}`);
    if (!(await Traversal.walkResilient(bank, { radius: 3, attempts: 6, timeoutMs: 240_000, log }))) {
        bot.log('walk to the bank failed — will retry');
        return false;
    }
    if (!(await Bank.openNearest('Bank booth', 'Use-quickly', log))) {
        bot.log('could not open the bank — will retry');
        return false;
    }
    await Bank.depositAllMatching(depositAllExcept(keepNames()), log);
    return true;
}

export async function topUpFood(bot: GiantHost, kit: GiantKit): Promise<void> {
    bot.setStatus(`withdrawing ${kit.foodName}`);
    for (let guard = 0; guard < 12 && !Inventory.isFull(); guard++) {
        const before = kit.foodCount();
        const need = kit.foodWithdraw - before;
        if (need <= 0) break;
        await Bank.withdraw(kit.foodName, need >= 10 ? 'Withdraw-10' : need >= 5 ? 'Withdraw-5' : 'Withdraw-1');
        if (!(await Execution.delayUntil(() => kit.foodCount() > before, 2500))) break;
    }
}

export async function withdrawFoodTo(bot: GiantHost, kit: GiantKit): Promise<void> {
    await topUpFood(bot, kit);
    const empty = !kit.hasFood();
    bot.noteBankEmpty(empty);
    if (empty) bot.log(`WARNING: no '${kit.foodName}' in the bank — carrying on without food. Deposit food (or fix the name) to resume eating.`);
}

interface RestockOptions {
    equip: 'now' | 'later';
    runeBuffer?: number;
    weaponKey?: (name: string) => string | number;
}

export async function withdrawStyleSupplies(bot: GiantHost, kit: GiantKit, options: RestockOptions): Promise<void> {
    const { weapon, style, spell, projectile } = kit;
    const key = options.weaponKey?.(weapon) ?? weapon;
    if (kit.needsWeapon() && Inventory.first(key, options.weaponKey ? 'unnoted' : undefined) === null) {
        bot.setStatus(`withdrawing ${weapon}`);
        if ((await withdrawTo(key, 1)) <= 0) {
            bot.log(`WARNING: no '${weapon}' in the bank — carrying on with current gear.`);
        } else if (options.equip === 'now') {
            await Equipment.equip(weapon);
            bot.log(`withdrew and wielded ${weapon}`);
        } else {
            bot.log(`withdrew ${weapon}`);
        }
    }
    if (style === 'mage') {
        bot.setStatus('withdrawing runes');
        for (const { rune, count } of runeWithdrawList(spell, wieldedNames(), kit.runesWithdraw)) {
            const target = count + (options.runeBuffer ?? 0);
            if (Inventory.count(rune) >= target) continue;
            const got = await withdrawTo(rune, target);
            bot.log(`withdrew ${got} ${rune} (${Inventory.count(rune)}/${target})`);
        }
        const empty = kit.castsLeft() < 1;
        bot.noteSupplyEmpty(empty);
        if (empty) bot.log(`WARNING: bank can't supply a single '${spell}' cast — deposit runes to resume.`);
    } else if (style === 'range') {
        bot.setStatus(`withdrawing ${projectile}`);
        const got = await withdrawTo(projectile, kit.ammoWithdraw);
        if (got > 0) {
            if (options.equip === 'now') {
                if (!(await Bank.close()) || !(await kit.equipProjectiles('refill'))) {
                    bot.log(`WARNING: withdrew ${projectile}, but could not equip the stack — will retry from the pack`);
                }
                bot.log(`withdrew ${got} ${projectile} — ${kit.equippedCount()} equipped`);
            } else {
                bot.log(`withdrew ${got} ${projectile}`);
            }
            bot.noteSupplyEmpty(false);
        } else if (kit.ammoLeft() === 0) {
            bot.noteSupplyEmpty(true);
            bot.log(`WARNING: no '${projectile}' in the bank — deposit ${options.equip === 'now' ? 'projectiles' : 'ammo'} to resume.`);
        }
    }
}
