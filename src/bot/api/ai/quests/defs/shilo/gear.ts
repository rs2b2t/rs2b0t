import { waitStep } from '../../engine/questSteps.js';
import { ITEM_DB } from '../../../../../data/itemdb.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { QuestLoadout, questWornGear } from '../../gear.js';
import { bankedName, hasName } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { foodNames, scanBank, withdrawFrom } from './supplies.js';
import { SV_ITEM, SV_TILE } from './areas.js';

const TIERS = ['Rune', 'Adamant', 'Mithril', 'Black', 'Steel', 'Iron', 'Bronze'];
const SLOTS = [
    { slot: 'righthand', kinds: ['scimitar', 'longsword', 'sword', 'mace', 'battleaxe', 'warhammer'] },
    { slot: 'torso', kinds: ['chainbody', 'platebody'] },
    { slot: 'legs', kinds: ['platelegs', 'plateskirt'] },
    { slot: 'hat', kinds: ['full helm', 'med helm'] },
    { slot: 'lefthand', kinds: ['kiteshield', 'sq shield'] }
] as const;
const rejected = new Set<string>();

export function resetCombatGear(): void {
    rejected.clear();
}

const RANGED = /(?:bow|\bdarts?|\bknife|\bjavelin|\bthrownaxe)(?:\s*\(p\))?$/i;

export function isRangedWeapon(name: string): boolean {
    return RANGED.test(name.trim());
}

// Why: the forms are fought hand to hand, and a bow left worn from another trip runs out of arrows on the second Nazastarool.

/** A worn ranged weapon the quest should swap for melee, unless the quest's declared loadout asks for it. */
export function wornRanged(snap: QuestSnapshot): string | null {
    const declared = questWornGear(snap).righthand;
    if (declared && isRangedWeapon(declared)) return null;
    return ITEM_DB.find(item => item.slot === 'righthand' && snap.worn.has(item.name.toLowerCase()) && isRangedWeapon(item.name))?.name ?? null;
}

function candidates(snap: QuestSnapshot): string[][] {
    const bow = wornRanged(snap)?.toLowerCase();
    const worn = ITEM_DB.filter(item => snap.worn.has(item.name.toLowerCase()));
    const wornSlots = new Set(worn.filter(item => item.name.toLowerCase() !== bow).map(item => item.slot));
    const declared = questWornGear(snap);
    const twoHanded = worn.some(item => item.twoHanded)
        || ITEM_DB.some(item => item.twoHanded && item.name.toLowerCase() === declared.righthand?.toLowerCase());
    return SLOTS.flatMap(({ slot, kinds }) => {
        if (wornSlots.has(slot) || (slot === 'lefthand' && twoHanded)) return [];
        const names = declared[slot] ? [declared[slot]] : TIERS.flatMap(tier => kinds.map(kind => `${tier} ${kind}`));
        const usable = names.filter(name => !rejected.has(name.toLowerCase()));
        return usable.length > 0 ? [usable] : [];
    });
}

export function combatGear(snap: QuestSnapshot): QuestStep | null {
    const missing = candidates(snap);
    if (missing.length === 0) return null;
    const names = missing.flatMap(usable => {
        const pick = usable.find(name => hasName(snap, name))
            ?? usable.find(name => bankedName(snap, name) > 0);
        return pick ? [pick] : [];
    });
    const carried = names.filter(name => hasName(snap, name));
    if (carried.length > 0) {
        return {
            kind: 'custom',
            name: `wear ${carried.join(', ')}`,
            run: async log => {
                for (const name of carried) {
                    if (!Equipment.contains(name) && !(await Equipment.equip(name))) {
                        rejected.add(name.toLowerCase());
                        log(`could not wear ${name}; trying other combat gear`);
                    }
                }
                return true;
            }
        };
    }
    if (!snap.bankKnown) return scanBank();
    const bow = wornRanged(snap);
    if (bow && !names.some(name => ITEM_DB.some(item => item.slot === 'righthand' && item.name === name))) {
        return takeOff(bow);
    }
    if (names.length === 0) return null;
    if (snap.freeSlots === 0) {
        const protectedNames = new Set([
            ...Object.values(SV_ITEM).map(item => item.name.toLowerCase()),
            ...(QuestLoadout.current?.carry ?? []).map(item => item.item.toLowerCase())
        ]);
        const food = new Set(foodNames().map(name => name.toLowerCase()));
        const stored = [...snap.inv.keys()].find(name => rejected.has(name) || food.has(name) || !protectedNames.has(name));
        return stored
            ? { kind: 'deposit', exactKeep: true, keep: [...snap.inv.keys()].filter(name => name !== stored), bank: SV_TILE.ARDOUGNE_BANK }
            : waitStep('need a free inventory slot for combat gear');
    }
    return withdrawFrom(names.slice(0, snap.freeSlots ?? names.length).map(name => ({ name, qty: 1 })));
}

/** No melee weapon anywhere: fight bare-handed rather than with a bow, eating a bite first when the pack has no room for it. */
function takeOff(bow: string): QuestStep {
    return {
        kind: 'custom',
        name: `take off ${bow}`,
        run: async log => {
            if (Inventory.isFull()) {
                const food = new Set(foodNames().map(name => name.toLowerCase()));
                const bite = Inventory.items().find(item => item.name !== null && food.has(item.name.toLowerCase()));
                if (!bite || !(await bite.interact('Eat'))) {
                    log(`no room in the pack to take off ${bow}`);
                    return false;
                }
                await Execution.delayTicks(2);
            }
            return Equipment.unequip(bow);
        }
    };
}
