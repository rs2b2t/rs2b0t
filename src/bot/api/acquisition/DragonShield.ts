import type Tile from '../../geometry/Tile.js';
import { DS_ID, DS_NPC } from '../ai/quests/defs/dragonslayer/areas.js';
import { talkStrict } from '../ai/quests/exec/primitives.js';
import { Bank } from '../bank/Bank.js';
import { isEdibleFood } from '../combat/food.js';
import { Equipment } from '../equipment/Equipment.js';
import { EventSignal } from '../execution/EventSignal.js';
import { Execution } from '../execution/Execution.js';
import { Inventory } from '../inventory/Inventory.js';
import { Traversal } from '../walking/Traversal.js';

export function dragonShieldWorn(): boolean {
    return Equipment.items().some(item => item.slot === 5 && item.id === DS_ID.SHIELD);
}

export async function replaceMissingDragonShield(
    bank: Tile, food: string, log: (s: string) => void, stop: (s: string) => void,
    unlock?: (log: (s: string) => void) => Promise<boolean>
): Promise<boolean> {
    if (dragonShieldWorn() || Inventory.countById(DS_ID.SHIELD) > 0) return true;
    if (!await Bank.waitReady()) return false;
    if (Bank.countById(DS_ID.SHIELD) > 0) return true;
    if (!await Bank.backpackReady(undefined, log)) return false;
    if (Inventory.countById(DS_ID.SHIELD) > 0) return true;

    const pack = Inventory.items();
    const spare = Inventory.isFull() ? pack.find(i => isEdibleFood(i, food)) ?? pack.find(i => !i.noted) : undefined;
    if (spare && !await Bank.depositXById(spare.id, spare.count)) return false;
    if (Inventory.isFull()) {
        stop('The backpack needs a free slot to collect a Dragonfire shield.');
        return false;
    }
    if (!await Bank.close()) return false;
    if (unlock && !await unlock(log)) return false;
    log('Collecting a replacement Dragonfire shield from Duke Horacio in Lumbridge Castle.');
    const walk = (tile: Tile) => Traversal.walkResilient(tile, { radius: 2, attempts: 4, timeoutMs: 300_000, log });
    if (!await walk(DS_NPC.DUKE)) {
        if (!EventSignal.pending()) stop('Could not reach Duke Horacio for a Dragonfire shield.');
        return false;
    }
    await talkStrict('Duke Horacio', ["I seek a shield that will protect me from the dragon's breath."], log);
    if (!await Execution.delayUntil(() => Inventory.countById(DS_ID.SHIELD) > 0, 4000)) {
        if (!EventSignal.pending()) stop('Duke Horacio did not give a Dragonfire shield. Check that Oziach has told this character about the shield in Dragon Slayer.');
        return false;
    }
    if (!await Equipment.equipById(DS_ID.SHIELD) || !dragonShieldWorn()) {
        stop('Could not equip the Dragonfire shield from Duke Horacio.');
        return false;
    }
    Execution.noteProgress();
    if (!await walk(bank) || !await Bank.openNearest('Bank booth', 'Use-quickly', log) || !await Bank.waitReady()) {
        stop('Could not finish restocking at the bank after collecting the Dragonfire shield.');
        return false;
    }
    if (spare && !isEdibleFood(spare, food) && !await Bank.withdrawXById(spare.id, spare.count)) {
        stop(`Could not repack ${spare.name} after collecting the Dragonfire shield.`);
        return false;
    }
    return true;
}
