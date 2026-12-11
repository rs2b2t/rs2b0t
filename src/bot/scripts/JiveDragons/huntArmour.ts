import { Bank } from '../../api/bank/Bank.js';
import { isFoodItem } from '../../api/combat/food.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { redArmourGroupFor, redArmourGroups, requiresDragonSlayer, type RedArmourGroup } from './redArmour.js';
import { pickOwnedArmour } from './redArmourShop.js';

type ArmourResult = { status: 'ready'; changed: boolean } | { status: 'missing'; groups: RedArmourGroup[] } | { status: 'failed'; reason?: string };

export function wearingHuntArmour(): boolean {
    const worn = new Set(Equipment.items().map(item => redArmourGroupFor(item.id)));
    return worn.has('hat') && worn.has('torso') && worn.has('legs');
}

export async function huntArmourChoices(): Promise<RedArmourGroup[]> {
    const defence = Skills.level('defence');
    const wearingPlate = Equipment.items().some(item => requiresDragonSlayer(item.id));
    if (defence >= 40 && !wearingPlate && Quests.status('Dragon Slayer') === 'unknown') {
        await Execution.delayUntil(() => Quests.status('Dragon Slayer') !== 'unknown', 5000);
    }
    return redArmourGroups(defence, wearingPlate || Quests.status('Dragon Slayer') === 'complete');
}

export async function prepareHuntArmour(foodName: string, log: (message: string) => void): Promise<ArmourResult> {
    if (!await Bank.waitReady() || !await Bank.backpackReady(undefined, log)) return { status: 'failed' };
    const groups = await huntArmourChoices();
    if (groups.some(group => !group.candidates.length)) {
        return { status: 'failed', reason: 'The dragon armour kit requires at least 30 Defence for adamant.' };
    }
    const kit = [];
    try {
        for (const group of groups) {
            const piece = await pickOwnedArmour(group.candidates);
            if (piece) kit.push(piece);
        }
    } catch (error) {
        if (error instanceof ScriptAborted) throw error;
        return { status: 'failed', reason: String(error) };
    }
    if (kit.length !== groups.length) return { status: 'missing', groups };
    const worn = new Set(Equipment.items().map(item => item.id));
    const changes = kit.filter(piece => !worn.has(piece.id));
    const withdraw = changes.filter(piece => Inventory.countById(piece.id) === 0);
    if (Inventory.free() < withdraw.length) {
        await Bank.depositAllMatching(name => isFoodItem(name, foodName), log);
    }
    for (const piece of withdraw) {
        if (!await Bank.withdrawById(piece.id, 'Withdraw-1') || !await Execution.delayUntil(() => Inventory.countById(piece.id) > 0, 3000)) {
            return { status: 'failed', reason: `Could not withdraw ${piece.name} for the dragon hunt. Check bank stock and pack space.` };
        }
    }
    for (const piece of changes) {
        if (!await Equipment.equipById(piece.id) || !Equipment.items().some(item => item.id === piece.id)) {
            return { status: 'failed', reason: `Could not equip ${piece.name} for the dragon hunt.` };
        }
        log(`Equipped ${piece.name} for the dragon hunt.`);
    }
    if (changes.length && (!await Bank.openNearest('Bank booth', 'Use-quickly', log) || !await Bank.waitReady())) {
        return { status: 'failed' };
    }
    return { status: 'ready', changed: changes.length > 0 };
}
