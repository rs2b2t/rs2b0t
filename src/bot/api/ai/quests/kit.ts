// docs/reference/quest-provisioning.md
import { Equipment } from '../../equipment/Equipment.js';
import { armourHeld, armourWorn, meleeArmourChoice, type ArmourSlot } from './armour.js';
import { customStep } from './engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';
import { bestBanked, bestHeld } from './weapons.js';

interface Piece {
    readonly id: number;
    readonly name: string;
}

const ARMOUR_SLOTS: readonly ArmourSlot[] = ['torso', 'legs', 'hat', 'lefthand'];

/** A word out of the name of every piece a melee kit is made of, for a list of what no deposit takes. */
export const MELEE_KIT_WORDS: readonly string[] = [
    'scimitar', 'longsword', 'battleaxe', 'mace', 'sword', 'chainbody', 'platebody', 'platelegs', 'plateskirt', 'full helm', 'med helm', 'kiteshield', 'sq shield'
];

/** The best melee armour and weapon the account owns and may wear, the weapon last; `keep` names a slot that something else is worn in. */
export function meleeKit(snap: QuestSnapshot, keep?: ArmourSlot): Piece[] {
    const armour = ARMOUR_SLOTS.filter(slot => slot !== keep).map(slot => meleeArmourChoice(snap, slot));
    return [...armour, bestHeld(snap) ?? bestBanked(snap)].filter((piece): piece is NonNullable<typeof piece> => piece !== null);
}

/** The step that puts pieces from the pack on; one the server refuses leaves the rest of them on. */
export const wearStep = (names: readonly string[]): QuestStep => customStep(`wear ${names.join(', ')}`, async log => {
    let worn = true;
    for (const name of names) {
        if (await Equipment.equip(name)) continue;
        log(`cannot wear ${name}: not in the pack, or the server refused it`);
        worn = false;
    }
    return worn;
});

// Why: the engine reads the journal after every step and a draw opens the bank anew, so a kit is fetched in one step and put on in the next.
/** The step that fetches the missing pieces of a kit or puts them on; null when all of it is on. */
export function kitStep(snap: QuestSnapshot, kit: readonly Piece[] = meleeKit(snap)): QuestStep | null {
    const off = kit.filter(item => !armourWorn(snap, item));
    const held = off.filter(item => armourHeld(snap, item)).map(({ name }) => name);
    if (held.length > 1) return wearStep(held);
    if (held.length === 1) return { kind: 'equip', item: held[0]! };
    const draw = off.slice(0, Math.max(1, snap.freeSlots ?? off.length));
    return draw.length > 0 ? { kind: 'withdraw', items: draw.map(({ id, name }) => ({ name, id, qty: 1 })) } : null;
}

/** The same for the account's own best weapon alone; null when it is in hand, or there is none. */
export function weaponStep(snap: QuestSnapshot): QuestStep | null {
    const weapon = bestHeld(snap) ?? bestBanked(snap);
    return weapon ? kitStep(snap, [weapon]) : null;
}
