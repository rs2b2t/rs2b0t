import type { SettingsBag } from '../../../runtime/Settings.js';
import { configuredLootNames } from '../../bank/bankRules.js';
import { Bank } from '../../bank/Bank.js';
import { Equipment } from '../../equipment/Equipment.js';
import { Execution } from '../../execution/Execution.js';
import { Inventory } from '../../inventory/Inventory.js';
import { scriptFood } from '../../loadout/loadoutPlan.js';
import { parseCombatStyle, parseRangeStyle, type MeleeCombatStyle } from '../CombatStyle.js';
import { CombatSupplies } from '../CombatSupplies.js';
import { rangeLoadoutOf, rangeSupplyEmpty } from '../ranged.js';
import { rangedItem } from '../rangedSettings.js';

export class GiantKit extends CombatSupplies {
    style: 'melee' | 'mage' | 'range' = 'melee';
    meleeStyle: MeleeCombatStyle = 'strength';
    rangeMode = 1;
    weapon = '';
    override spell = 'Wind Strike';
    panicHp = 0.25;
    runesWithdraw = 150;
    ammoWithdraw = 500;
    foodWithdraw = 20;
    lootSet = new Set<string>();
    bankCommon = true;
    buryBones = false;

    configure(settings: SettingsBag, defaultLoot: string[], food = scriptFood(settings, 'Lobster')): void {
        this.style = settings.str('combatStyle', 'melee') as GiantKit['style'];
        this.meleeStyle = parseCombatStyle(settings.str('meleeStyle', 'strength'));
        this.rangeMode = parseRangeStyle(settings.str('rangeStyle', 'rapid'));
        this.spell = settings.str('spell', 'Wind Strike');
        this.ammo = this.style === 'range' ? rangedItem(settings, 'ammo', 'Iron arrow') : '';
        this.weapon = this.style === 'mage' ? settings.str('staff', 'Staff of air')
            : this.style === 'range' ? rangedItem(settings, 'bow', 'Maple shortbow') : '';
        this.foodName = food;
        this.panicHp = settings.num('panicHp', 25) / 100;
        this.runesWithdraw = settings.num('runesWithdraw', 150);
        this.ammoWithdraw = settings.num('ammoWithdraw', 500);
        this.foodWithdraw = settings.num('foodWithdraw', 20);
        this.lootSet = new Set(configuredLootNames(settings.list('loot', defaultLoot)));
        this.bankCommon = settings.bool('bankCommonJunk', true);
        this.buryBones = settings.bool('buryBones', false);
        if (this.buryBones) this.lootSet.add('big bones');
    }

    get ranged() {
        return rangeLoadoutOf(this.weapon, this.ammo);
    }

    override get projectile(): string {
        return this.ranged.projectile;
    }

    needsWeapon(): boolean {
        return this.style !== 'melee' && this.weapon !== '' && !(this.style === 'range' && this.ranged.thrown)
            && !Equipment.contains(this.weapon);
    }

    needStyleSupplies(): boolean {
        if (this.style === 'mage') return this.castsLeft() < 1;
        return this.style === 'range' && rangeSupplyEmpty(this.equippedCount(), Inventory.count(this.projectile), 0);
    }

    async equipProjectiles(mode: 'merge' | 'refill'): Promise<boolean> {
        if (mode === 'merge' && Bank.isOpen() && !(await Bank.close())) return false;
        const projectile = this.projectile;
        const item = Inventory.first(projectile);
        if (!item) return mode === 'refill';
        const op = item.actions().find(o => /wield|wear|equip/i.test(o));
        if (!op) return false;
        if (mode === 'merge') {
            const before = this.equippedCount();
            if (!(await item.interact(op))) return false;
            return Execution.delayUntil(() => this.equippedCount() > before, 3000);
        }
        const before = Inventory.count(projectile);
        await item.interact(op);
        return Execution.delayUntil(() => Inventory.count(projectile) < before, 3000);
    }
}
