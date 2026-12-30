import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import type { RoomKeep } from '../../engine/room.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import { RG_ITEM, type RegicideArea } from './areas.js';
import { RG_FLAG } from './journal.js';
import { KEEP_IDS, fromBank } from './supplies.js';

/** What a full pack banks for the pendant's slot: anything the quest has no use for, then spare food. */
function roomForPendant(snap: QuestSnapshot): RoomKeep {
    const spare = [...snap.invIds?.keys() ?? []].filter(id => !KEEP_IDS.includes(id));
    return { caps: spare.map(id => ({ id, qty: 0 })), foods: QUEST_FOOD_ITEMS.map(item => item.id) };
}

// Why: the journal counts a banked pendant as given, and Lord Iorwerth hands out no second one while it lies there, but the tracker wants it in the pack or worn.
// Why: no crossing leads from the camps to the palisade at this stage, so in the forest the failed bank walk is what sends the engine for a teleport, or parks the quest saying why.

/** The pendant back out of the bank; null once it is carried, was never given, or the bank is known to hold none. */
export function pendantStep(snap: QuestSnapshot, area: RegicideArea): QuestStep | null {
    const given = snap.progress?.flags.has(RG_FLAG.PENDANT) ?? false;
    // Why: no bank is reachable from the pass either, and the crossing goes on to the forest as before.
    if (!given || (area !== 'mainland' && area !== 'tirannwn')) {
        return null;
    }
    const step = fromBank(snap, RG_ITEM.PENDANT, 1);
    return step?.kind === 'withdraw' ? { ...step, room: roomForPendant(snap) } : step;
}
