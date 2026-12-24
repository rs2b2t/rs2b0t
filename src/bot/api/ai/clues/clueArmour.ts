import { ITEM_BONUS_DB } from '../../../data/itembonusdb.js';
import { ITEMS_BY_ID } from '../../../data/itemIndex.js';
import { Bank } from '../../bank/Bank.js';
import { Equipment } from '../../equipment/Equipment.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Execution } from '../../execution/Execution.js';
import { Inventory } from '../../inventory/Inventory.js';
import type { Slot } from '../../loadout/types.js';
import { openClueBank } from './bankAccess.js';

const armourSlots: Slot[] = ['hat', 'torso', 'legs', 'lefthand', 'hands', 'feet', 'back'];

function protection(id: number): number {
    const b = ITEM_BONUS_DB[id];
    return b ? b.stabDefence + b.slashDefence + b.crushDefence + b.rangeDefence + b.magicDefence : 0;
}

export async function wearClueArmour(keep: (name: string) => boolean, log: (message: string) => void): Promise<boolean> {
    if (!await Bank.waitReady()) return false;
    const worn = Equipment.items();
    const twoHanded = worn.some(i => ITEMS_BY_ID.get(i.id)?.twoHanded);
    const stock = [...new Set([...Inventory.items(), ...Bank.items()].filter(i => i.count > 0 && !i.noted).map(i => i.id))]
        .sort((a, b) => protection(b) - protection(a));
    for (const slot of armourSlots) {
        if (slot === 'lefthand' && twoHanded) continue;
        const previous = worn.find(i => ITEMS_BY_ID.get(i.id)?.slot === slot);
        const score = previous ? protection(previous.id) : 0;
        for (const id of stock) {
            const item = ITEMS_BY_ID.get(id);
            if (item?.slot !== slot || protection(id) <= score) continue;
            if (EventSignal.pending()) return false;
            if (!Inventory.countById(id) && (!await Bank.withdrawById(id) || !await Execution.delayUntil(() => Inventory.countById(id) > 0, 2500))) return false;
            const equipped = await Equipment.equipById(id);
            if (EventSignal.pending() || !await openClueBank() || !await Bank.waitReady() || !await Bank.backpackReady()) return false;
            const leftover = equipped ? previous : item;
            if (leftover?.name && !keep(leftover.name) && Inventory.countById(leftover.id) && !await Bank.depositXById(leftover.id, 1)) return false;
            if (equipped) {
                log(`[clue] wearing ${item.name}`);
                break;
            }
            log(`[clue] could not wear ${item.name}, trying the next piece`);
        }
    }
    return true;
}
