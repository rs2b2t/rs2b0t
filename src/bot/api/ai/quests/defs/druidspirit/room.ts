import { itemName } from '#/bot/data/itemName.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory, type InvItem } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { dropProtected } from '../../engine/dropGuard.js';
import { customStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import { inGrotto, inSwamp, NS_ID, NS_STAGE } from './areas.js';
import { POUCH_ITEMS } from './ghasts.js';
import { leaveGrotto } from './grotto.js';
import { NS_FLAG } from './journal.js';
import { heldId, NS_TOOLS } from './supplies.js';

const ROTTEN_FOOD = 2959;
const PIE_DISH = 2313;
const HARVESTS = 3;

/** Food ids, the one that heals most first. */
const FOOD_IDS: readonly number[] = QUEST_FOOD_ITEMS.map(food => food.id);
/** Food that leaves a slice, a dish or a bowl in the slot it is eaten from. */
const LEAVES_A_REST = /pie|cake|pizza|stew|curry/i;

// Why: the bowl only covers the mirror, and a ghast turns food into rotten food and a pie into its dish besides, so the quest needs none of the three.

/** What may leave the pack for a slot: the leavings first, then the food that heals least. */
const SPARE: readonly number[] = [ROTTEN_FOOD, NS_ID.BOWL, PIE_DISH, ...[...FOOD_IDS].reverse()];

const spareIds = (): number[] => SPARE.filter(id => dropProtected(id, 'druidspirit') === null);

/** What the quest puts in the pack next, and the slots it takes. */
interface Taking {
    slots: number;
    what: string;
    /** Taken in the swamp, whatever the bank holds. */
    swampOnly?: boolean;
}

function nextTaking(snap: QuestSnapshot, stage: number): Taking | null {
    const oneFor = (id: number, what: string): Taking | null => (heldId(snap, id) > 0 ? null : { slots: 1, what });
    switch (stage) {
        // Why: the bowl is dropped again for the mirror under it, so the two never need more than one slot.
        case NS_STAGE.SPOKEN_FILLIMAN:
            return oneFor(NS_ID.MIRROR, 'the mirror');
        case NS_STAGE.SHOWN_MIRROR:
            return oneFor(NS_ID.JOURNAL, "Filliman's journal");
        case NS_STAGE.GIVEN_JOURNAL:
            return oneFor(NS_ID.SPELL, 'the bloom scroll');
        case NS_STAGE.BLESSED:
        case NS_STAGE.CASTED_SPELL:
        case NS_STAGE.PICKED_FUNGI:
        case NS_STAGE.SPOKEN_FILLIMAN2:
            return snap.progress?.flags.has(NS_FLAG.NATURE) ? null : oneFor(NS_ID.FUNGI, 'the bloom scroll and its fungus');
        case NS_STAGE.FULL_TRANSFORM:
            return { slots: 1, what: 'the druid pouch' };
        case NS_STAGE.BLESSED_SICKLE:
        case NS_STAGE.CASTED_SICKLE_BLOOM:
        case NS_STAGE.PICKED_SICKLE:
        case NS_STAGE.ADDED_POUCH:
        case NS_STAGE.KILLED_GHAST1:
        case NS_STAGE.KILLED_GHAST2: {
            if (heldId(snap, NS_ID.SICKLE_BLESSED) === 0 || heldId(snap, NS_ID.POUCH) > 0) {
                return null;
            }
            const picked = POUCH_ITEMS.reduce((sum, id) => sum + heldId(snap, id), 0);
            return oneFor(NS_ID.POUCH_EMPTY, 'the druid pouch')
                ?? { slots: HARVESTS - picked, what: 'the harvest', swampOnly: true };
        }
        default:
            return null;
    }
}

/** Eat for a food that heals a hurt account and clears its slot, Drop for the rest. */
function clearingOp(item: InvItem): 'Eat' | 'Drop' {
    const heals = FOOD_IDS.includes(item.id) && Skills.effective('hitpoints') < Skills.level('hitpoints');
    return heals && !LEAVES_A_REST.test(item.name ?? '') ? 'Eat' : 'Drop';
}

/** Eats or drops what may go until the slots are free; false, naming what they are for, when it cannot. */
async function clearPack({ slots, what }: Taking, log: (m: string) => void): Promise<boolean> {
    while (Inventory.free() < slots) {
        const before = Inventory.free();
        const pack = Inventory.items();
        const item = spareIds().map(id => pack.find(held => held.id === id)).find(held => held !== undefined);
        if (!item) {
            log(`${what} needs ${slots} free, ${before} here, and no food is left to eat or drop`);
            return false;
        }
        const op = clearingOp(item);
        if (!(await item.interact(op)) || !(await Execution.delayUntil(() => Inventory.free() > before, 5000))) {
            log(`${what} needs ${slots} free, ${before} here: ${op} on ${itemName(item.id, item.name)} freed no slot`);
            return false;
        }
        log(`${op === 'Eat' ? 'ate' : 'dropped'} ${itemName(item.id, item.name)} to make room for ${what}`);
    }
    return true;
}

// Why: a full pack is refused the mirror and every harvest, while the journal, the scroll and the pouch fall from it to the ground, where nothing picks them up.

/** The step that makes room for what the quest puts in the pack next; null when it fits. */
export function roomStep(snap: QuestSnapshot, stage: number): QuestStep | null {
    const taking = nextTaking(snap, stage);
    const short = taking ? taking.slots - (snap.freeSlots ?? 28) : 0;
    if (!taking || short <= 0) {
        return null;
    }
    const name = `make room for ${taking.what}`;
    const spare = spareIds().reduce((sum, id) => sum + heldId(snap, id), 0);
    if (spare >= short) {
        if (inSwamp(snap.tile) || inGrotto(snap.tile)) {
            return customStep(name, log => clearPack(taking, log));
        }
        // Why: food carried for the ghasts makes way where the harvest is picked; a bank on the road would only have it drawn again.
        if (taking.swampOnly) {
            return null;
        }
    }
    if (inGrotto(snap.tile)) {
        return customStep('leave the grotto', leaveGrotto);
    }
    // Why: the engine parks a room deposit asked for twice over the same pack, naming what fills it.
    return { kind: 'deposit', keep: [...NS_TOOLS], keepIds: FOOD_IDS, room: taking.slots, roomKeep: { foods: FOOD_IDS }, reason: name };
}
