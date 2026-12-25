// docs/reference/quest-kits-and-room.md
import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { CB_ID } from '../defs/chompybird/areas.js';
import { heldId } from './snapshotItems.js';
import type { QuestSnapshot, QuestStep } from './types.js';

/** Food a room pass leaves in the pack when the step names no floor of its own. */
export const ROOM_FOOD_FLOOR = 5;

const PACK_SLOTS = 28;
const COINS_ID = 995;

/** Starts the log line of a withdrawal that failed for want of pack room, as against an item the bank lacks. */
export const NO_ROOM = 'no room in the pack';

// Why: the bank refuses a bloated toad, so a deposit that counts it as junk asks for the same deposit forever.
export const UNBANKABLE_IDS: ReadonlySet<number> = new Set([CB_ID.TOAD]);

/** Lets go of everything held that the bank refuses, by its `Release All` op; the bank must be closed. */
export async function releaseUnbankable(log: (message: string) => void): Promise<boolean> {
    for (const id of UNBANKABLE_IDS) {
        const item = Inventory.items().find(held => held.id === id);
        if (!item) continue;
        if (!(await item.interact('Release All')) || !(await Execution.delayUntil(() => Inventory.countById(id) === 0, 3000))) {
            log(`${item.name ?? id} would not release, and the bank refuses it`);
            return false;
        }
        log(`released ${item.name ?? id}, which the bank refuses`);
    }
    return true;
}

/** What a room pass may bank of the items a step keeps. */
export interface RoomKeep {
    /** The most copies of a kept id the next steps use; an id with no cap is never banked for room. */
    caps?: readonly { id: number; qty: number }[];
    /** The quest's food ids, best first; the worst goes first. */
    foods?: readonly number[];
    /** The least food, all ids together, a room pass leaves; default `ROOM_FOOD_FLOOR`. */
    foodFloor?: number;
}

export interface Holding { count: number; slots: number }

/** One kept id banked down to `keep` copies, freeing `freed` slots. */
export interface RoomTrim { id: number; name: string; held: number; keep: number; freed: number }

export function packHoldings(items: readonly { id: number; count: number }[]): Map<number, Holding> {
    const out = new Map<number, Holding>();
    for (const item of items) {
        if (item.count <= 0) continue;
        const held = out.get(item.id) ?? { count: 0, slots: 0 };
        out.set(item.id, { count: held.count + item.count, slots: held.slots + 1 });
    }
    return out;
}

export function describeTrims(trims: readonly RoomTrim[]): string {
    return trims.map(trim => `${trim.held - trim.keep} ${trim.name || `obj ${trim.id}`} (keeping ${trim.keep})`).join(', ');
}

function capMap(keep: RoomKeep): Map<number, number> {
    return new Map((keep.caps ?? []).map(cap => [cap.id, cap.qty]));
}

/**
 * The kept items to bank so `short` more slots come free: every copy over a cap first, then food above the floor, worst first and only as far as still needed.
 * A trim never takes an id below `kitNeed`, and a capped stack frees its slot only when all of it is banked.
 */
export function planRoomTrims(
    pack: ReadonlyMap<number, Holding>,
    short: number,
    keep: RoomKeep,
    kitNeed: ReadonlyMap<number, number> = new Map(),
    name: (id: number) => string = () => ''
): RoomTrim[] {
    const caps = capMap(keep);
    const foods = keep.foods ?? [];
    if (short <= 0 || (caps.size === 0 && foods.length === 0)) return [];
    const isFood = new Set(foods);
    const out: RoomTrim[] = [];
    let freed = 0;
    for (const id of [...caps.keys()].sort((a, b) => a - b)) {
        if (isFood.has(id)) continue;
        const held = pack.get(id) ?? { count: 0, slots: 0 };
        const kept = Math.max(caps.get(id) ?? 0, kitNeed.get(id) ?? 0, 0);
        if (held.count <= kept) continue;
        const free = held.slots >= held.count ? held.count - kept : kept === 0 ? held.slots : 0;
        if (free <= 0) continue;
        out.push({ id, name: name(id), held: held.count, keep: kept, freed: free });
        freed += free;
    }
    if (freed >= short || foods.length === 0) return out;

    const floor = keep.foodFloor && keep.foodFloor > 0 ? keep.foodFloor : ROOM_FOOD_FLOOR;
    let spare = foods.reduce((sum, id) => {
        const held = pack.get(id);
        return held && held.slots >= held.count ? sum + held.count : sum;
    }, 0) - floor;
    for (let i = foods.length - 1; i >= 0 && spare > 0 && freed < short; i--) {
        const id = foods[i];
        const held = pack.get(id);
        // Why: a noted stack of food frees no slot copy by copy.
        if (!held || held.count === 0 || held.slots < held.count) continue;
        const least = Math.max(kitNeed.get(id) ?? 0, caps.get(id) ?? 0);
        const take = Math.min(held.count - least, spare, short - freed);
        if (take <= 0) continue;
        out.push({ id, name: name(id), held: held.count, keep: held.count - take, freed: take });
        freed += take;
        spare -= take;
    }
    return out;
}

/** The pack slots a withdrawal takes on top of the pack: a stackable line one slot, none when the stack is already held. */
export function withdrawSlots(
    items: readonly { id?: number; qty: number; stackable?: boolean }[],
    pack: ReadonlyMap<number, number>,
    stackable: (id: number) => boolean = () => false
): number {
    let slots = 0;
    for (const item of items) {
        if (item.qty <= 0) continue;
        const id = item.id;
        if (id !== undefined && (item.stackable || id === COINS_ID || stackable(id))) {
            if ((pack.get(id) ?? 0) === 0) slots++;
            continue;
        }
        slots += item.qty;
    }
    return slots;
}

/**
 * The least number of slots a deposit keeping `keepIds`, with `caps` (a cap of 0 beats the keep) and a food floor, frees from this pack.
 * Why: a plan asks for its deposit for room only while this is above 0, as a deposit over a pack of needed items changes nothing.
 */
export function roomDepositFrees(
    snap: { invIds?: ReadonlyMap<number, number>; freeSlots?: number },
    keepIds: readonly number[],
    keep: RoomKeep = {},
    stackable: (id: number) => boolean = id => id === COINS_ID
): number {
    const kept = new Set(keepIds);
    const caps = capMap(keep);
    const isFood = new Set(keep.foods ?? []);
    const floor = keep.foodFloor && keep.foodFloor > 0 ? keep.foodFloor : ROOM_FOOD_FLOOR;
    let freed = 0;
    let food = 0;
    let read = 0;
    for (const [id, count] of snap.invIds ?? []) {
        if (count <= 0) continue;
        const stack = stackable(id);
        read += stack ? 1 : count;
        if (UNBANKABLE_IDS.has(id)) continue;
        const cap = caps.get(id);
        if (!kept.has(id) || (cap !== undefined && cap <= 0)) {
            freed += stack ? 1 : count;
        } else if (cap !== undefined && count > cap && !stack) {
            freed += count - cap;
        } else if (isFood.has(id) && !stack) {
            food += count;
        }
    }
    if (food > floor) freed += food - floor;
    // Why: slots the pack read does not account for hold something unknown, so the deposit is worth its visit.
    const unread = PACK_SLOTS - (snap.freeSlots ?? PACK_SLOTS) - read;
    return unread > 0 ? freed + unread : freed;
}

/** Caps at 0 every id of a set of alternates the pack holds except the one the quest goes on with. */
export function shedAllBut(
    snap: QuestSnapshot,
    ids: readonly number[],
    keep: number,
    caps: { id: number; qty: number }[] = []
): { id: number; qty: number }[] {
    for (const id of ids) {
        if (id !== keep && heldId(snap, id) > 0 && !caps.some(cap => cap.id === id)) caps.push({ id, qty: 0 });
    }
    return caps;
}

/** What fills the pack, the most copies first, for a park reason that names it. */
export function packHolders(pack: ReadonlyMap<string, number>): string {
    const rows = [...pack].filter(([, count]) => count > 0)
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
    return rows.length === 0 ? 'nothing read' : rows.map(([name, count]) => `${count} ${name}`).join(', ');
}

/** A pack by id in a fixed order, to tell one pack from another. */
export function packSignature(pack: ReadonlyMap<number, number>): string {
    return [...pack].filter(([, count]) => count > 0).sort(([a], [b]) => a - b).map(([id, count]) => `${id}:${count}`).join(',');
}

type RoomDeposit = Extract<QuestStep, { kind: 'deposit' }>;

function roomKey(step: RoomDeposit): string {
    return `${step.reason ?? ''}|${step.room ?? 0}`;
}

/** Remembers a deposit for room that left the pack short, so the same deposit is not asked again and again of the same pack. */
export class RoomNotes {
    private short: { key: string; why: string; finished: boolean } | null = null;
    /** The deposit the bank last cut short, by the pack it left. */
    private refused: string | null = null;

    /**
     * Records how a deposit for room ended at the bank; returns the shortfall's reason, or null once the room is made.
     * One the bank cut short, `finished` false, may be a lost click, so it counts only from the second time over the same pack.
     */
    note(step: RoomDeposit, free: number, pack: ReadonlyMap<number, number>, names: ReadonlyMap<string, number>, finished = true): string | null {
        const room = step.room ?? 0;
        if (free >= room) {
            this.clear();
            return null;
        }
        const key = `${roomKey(step)}|${packSignature(pack)}`;
        if (!finished && this.refused !== key) {
            this.refused = key;
            return null;
        }
        const why = `the deposit for room left ${free} free slots of the ${room} it is for, the pack held by ${packHolders(names)}`;
        this.short = { key, why, finished };
        return why;
    }

    /** The park reason when this deposit is asked again over the same pack it last left short, else null. */
    repeat(step: RoomDeposit, pack: ReadonlyMap<number, number>): string | null {
        if (step.room === undefined || this.short?.key !== `${roomKey(step)}|${packSignature(pack)}`) return null;
        const rest = this.short.finished ? 'nothing it keeps may be banked' : 'the bank did not take the rest';
        return `"${step.reason ?? 'deposit for room'}" asked again over the same pack: ${this.short.why}, and ${rest}`;
    }

    /** Forgets a deposit the bank cut short, once the quest parks over it: the bank may take it on the next visit, unlike what a finished one left. */
    forgetCutShort(): void {
        if (this.short?.finished === false) this.clear();
    }

    clear(): void {
        this.short = null;
        this.refused = null;
    }
}
