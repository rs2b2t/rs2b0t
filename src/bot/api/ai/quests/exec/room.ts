// docs/reference/quest-kits-and-room.md#room-at-the-bank
import { reader } from '../../../../adapter/ClientAdapter.js';
import { Bank } from '../../../bank/Bank.js';
import { Execution } from '../../../execution/Execution.js';
import { Inventory, type InvItem } from '../../../inventory/Inventory.js';
import { isFoodItem } from '../../../combat/food.js';
import { QuestFood } from '../food.js';
import { describeTrims, packHoldings, planRoomTrims, withdrawSlots, type RoomKeep, type RoomTrim } from '../engine/room.js';
import type { QuestStep } from '../engine/types.js';

let stackableIds: ReadonlySet<number> | null = null;

/** Stackability from the object cache, read once it has loaded. */
export function cacheStackable(id: number): boolean {
    if (stackableIds === null) {
        const catalog = reader.objCatalog();
        if (catalog.length === 0) return false;
        stackableIds = new Set(catalog.filter(obj => obj.stackable).map(obj => obj.id));
    }
    return stackableIds.has(id);
}

function packName(id: number): string {
    return Inventory.items().find(item => item.id === id)?.name ?? '';
}

/** What a room pass did: the trims it banked, and whether every kept count is back in the pack. */
export interface RoomPass { trims: RoomTrim[]; ok: boolean }

/** Banks the trims at an open bank and draws back the copies each keeps; false when a kept count did not come back, logging the count the pack holds. */
async function bankTrims(trims: readonly RoomTrim[], log: (m: string) => void): Promise<boolean> {
    const ids = new Set(trims.map(trim => trim.id));
    await Bank.depositAllMatching((_, id) => ids.has(id), log);
    await Execution.delayUntil(() => trims.every(trim => Inventory.countById(trim.id) === 0), 4000);
    for (const trim of trims) {
        if (trim.keep > 0) await Bank.withdrawXById(trim.id, trim.keep);
    }
    await Execution.delayUntil(() => trims.every(trim => Inventory.countById(trim.id) >= trim.keep), 4000);
    const short = trims.filter(trim => Inventory.countById(trim.id) < trim.keep);
    for (const trim of short) {
        log(`room: kept ${Inventory.countById(trim.id)} ${trim.name || `obj ${trim.id}`} of the ${trim.keep} meant to stay; the redraw came up short`);
    }
    return short.length === 0;
}

/**
 * A deposit's room rule: when the deposit left fewer than `room` free slots, bank the kept surplus `keep` names and draw back what each keeps.
 * Returns the trims it banked, none when the room is already there or nothing kept is surplus, and `ok` false when a redraw came up short.
 */
export async function depositForRoom(room: number, keep: RoomKeep, log: (m: string) => void): Promise<RoomPass> {
    const short = room - Inventory.free();
    if (short <= 0) return { trims: [], ok: true };
    const trims = planRoomTrims(packHoldings(Inventory.items()), short, keep, undefined, packName);
    if (trims.length === 0) {
        log(`the deposit leaves ${Inventory.free()} free slots of the ${room} it is for, and nothing it keeps is surplus`);
        return { trims: [], ok: true };
    }
    if (!(await bankTrims(trims, log))) {
        log(`banking for room left a kept count short; ${Inventory.free()} free slots now`);
        return { trims, ok: false };
    }
    log(`banked what is kept beyond need for room: ${describeTrims(trims)}; ${Inventory.free()} free slots now`);
    return { trims, ok: true };
}

/** Makes room at an open bank for a withdrawal that would not fit, banking only the kept surplus its `room` names; `ok` false when a redraw came up short. */
export async function roomForWithdraw(step: Extract<QuestStep, { kind: 'withdraw' }>, log: (m: string) => void): Promise<RoomPass> {
    if (!step.room) return { trims: [], ok: true };
    const pack = packHoldings(Inventory.items());
    const counts = new Map([...pack].map(([id, held]) => [id, held.count]));
    const short = withdrawSlots(step.items, counts, cacheStackable) - Inventory.free();
    if (short <= 0) return { trims: [], ok: true };
    const kitNeed = new Map<number, number>();
    for (const item of step.items) {
        if (item.id !== undefined) kitNeed.set(item.id, (kitNeed.get(item.id) ?? 0) + item.qty + (counts.get(item.id) ?? 0));
    }
    const trims = planRoomTrims(pack, short, step.room, kitNeed, packName);
    if (trims.length === 0) return { trims, ok: true };
    if (!(await bankTrims(trims, log))) {
        log(`banking for the kit's room left a kept count short; ${Inventory.free()} free slots now`);
        return { trims, ok: false };
    }
    log(`banked what is kept beyond need for the kit: ${describeTrims(trims)}; ${Inventory.free()} free slots now`);
    return { trims, ok: true };
}

// Why: most quest scripts hand an object over only with a free slot, or drop it on the floor without one, so the slot is made before the op.

/** Eats food until the pack has `slots` free ones; false, naming what needed them, when no food `edible` allows is left to eat. */
export async function eatForRoom(
    slots: number,
    what: string,
    log: (m: string) => void,
    edible: (item: InvItem) => boolean = () => true
): Promise<boolean> {
    for (let bite = 0; bite < slots && Inventory.free() < slots; bite++) {
        const before = Inventory.free();
        const food = Inventory.items().find(item => item.actions().includes('Eat') && edible(item));
        if (!food || !(await food.interact('Eat'))) {
            break;
        }
        await Execution.delayUntil(() => Inventory.free() > before, 5000);
    }
    if (Inventory.free() >= slots) {
        return true;
    }
    log(`${slots} free ${slots === 1 ? 'slot' : 'slots'} needed for ${what}, ${Inventory.free()} here, and no food left to eat for room`);
    return false;
}

// Why: a shop and a picked crop put nothing into a full pack, and the walk there was spent before either said so.
// Why: a shared step does not know what its quest gathers, and cabbages, onions, bread and cheese are quest items that carry Eat, so only the food chosen for the quests makes room.

/** Makes `slots` free ones for what a step is about to fetch, eating only the quests' food. */
export function roomForFetch(slots: number, what: string, log: (m: string) => void): Promise<boolean> {
    const food = QuestFood.name;
    return eatForRoom(slots, what, log, item => food !== null && isFoodItem(item.name, food));
}

/** Slots one more `item` takes: none when it stacks on one already held. */
export function slotsForOne(item: string): number {
    const held = Inventory.first(item);
    return held !== null && cacheStackable(held.id) ? 0 : 1;
}
