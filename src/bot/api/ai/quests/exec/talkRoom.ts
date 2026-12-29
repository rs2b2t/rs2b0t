// docs/reference/quest-primitives.md#a-talk-with-a-full-pack
import { isEdibleFood } from '../../../combat/food.js';
import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { QuestFood } from '../food.js';

// Why: Thormac, King Narnode, Lord Iorwerth, the smith of Death Plateau and a dozen others check `inv_freespace` and end the talk instead of giving, so the same talk with the same pack ends the same way every time.
const NO_ROOM_LINE = new RegExp([
    '(free|clear|make yourself) (up )?(some |a little )?(inventory )?space',
    'have some (inventory )?space',
    "(don't|haven't) (seem to )?(have|got) (enough |any )?(space|room)",
    '(got the|have|have enough) room (to|on|in your inv)',
    "can't carry any ?more",
    'inventory is too full'
].join('|'));

/** The most slots an NPC asks for at once: King Narnode wants four. */
const MOST_ASKED = 4;

/** True when an NPC, or the player to the NPC, says that the pack has no room for what is handed over. */
export function wantsRoom(line: string): boolean {
    return NO_ROOM_LINE.test(line.replace(/@\w{3}@/g, '').replace(/[|\s]+/g, ' ').toLowerCase());
}

/** Eats one of the quests' food after a talk that ended for want of room, so the next talk is given the item. */
export async function eatAfterRefusal(said: readonly string[], npc: string, log: (m: string) => void): Promise<void> {
    const free = Inventory.free();
    if (free >= MOST_ASKED || !said.some(wantsRoom)) {
        return;
    }
    // Why: cabbages, onions, bread and cheese are quest items that carry Eat, so only the food chosen for the quests makes room.
    const food = QuestFood.name;
    const meal = food === null ? undefined : Inventory.items().find(item => isEdibleFood(item, food));
    if (!meal || !(await meal.interact('Eat')) || !(await Execution.delayUntil(() => Inventory.free() > free, 3000))) {
        log(`${npc} wants room in the pack (${free} free slots) and no food was eaten for it`);
        return;
    }
    log(`${npc} wants room in the pack: ate a ${meal.name ?? 'meal'} for a slot`);
}
