import { foodForms } from '../../../../combat/food.js';
import { floatWithdraw } from '../../engine/provisioning.js';
import { cachedBankId as bankedId, heldId, heldName } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT, QuestFood } from '../../food.js';
import { EC_ID, EC_NAME, EC_TILE } from './areas.js';

export { bankedId, heldId };

/** The spade, the key, the three parts, the poison and the fish food. */
const QUEST_SLOTS = 7;

// Why: `ownsInventory` opts the module out of the engine's food withdrawal, yet the closet skeleton attacks up to combat 50 and the undead trees at the front door attack everybody.
// Why: only an empty pack draws again, and only before the tube is out, since later legs can start in a pocket with no way to a bank.

/** The food to draw, or null when some is held, the tube is out or no food is set. */
function foodToDraw(snap: QuestSnapshot): string | null {
    const food = QuestFood.name?.trim();
    if (!food || heldId(snap, EC_ID.RUBBER_TUBE) > 0 || foodForms(food).some(form => heldName(snap, form) > 0)) {
        return null;
    }
    return food;
}

/** The module's own spade and food withdrawal, or null when the pack is ready. */
export function kit(snap: QuestSnapshot): QuestStep | null {
    const food = foodToDraw(snap);
    const needsSpade = heldId(snap, EC_ID.SPADE) === 0;
    if (!needsSpade && !food) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }

    const room = (snap.freeSlots ?? 28) - QUEST_SLOTS;
    const ration = food ? floatWithdraw(snap.inv, snap.bank ?? new Map(), food, Math.min(FOOD_FLOAT, room)) : null;
    const items = [
        ...(needsSpade && bankedId(snap, EC_ID.SPADE) > 0 ? [{ name: EC_NAME.SPADE, qty: 1, id: EC_ID.SPADE }] : []),
        ...(ration ? [ration] : [])
    ];
    if (items.length > 0) {
        return { kind: 'withdraw', items };
    }
    // No banked spade. The only free source is the manor ground spawn.
    return needsSpade ? { kind: 'grabGround', item: EC_NAME.SPADE, anchor: EC_TILE.SPADE_SPAWN, waitIfMissing: true } : null;
}
