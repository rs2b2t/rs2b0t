// docs/reference/quest-provisioning.md
import { armourHeld, armourWorn, meleeArmourChoice } from './armour.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';
import { bestBanked, bestHeld } from './weapons.js';

interface Piece {
    readonly id: number;
    readonly name: string;
}

/** The best melee armour and weapon the account owns and may wear, the weapon last. */
export function meleeKit(snap: QuestSnapshot): Piece[] {
    const armour = (['torso', 'legs', 'hat', 'lefthand'] as const).map(slot => meleeArmourChoice(snap, slot));
    return [...armour, bestHeld(snap) ?? bestBanked(snap)].filter((piece): piece is NonNullable<typeof piece> => piece !== null);
}

/** The step that fetches or puts on the next piece of a kit; null when all of it is on. */
export function kitStep(snap: QuestSnapshot, kit: readonly Piece[] = meleeKit(snap)): QuestStep | null {
    const piece = kit.find(item => !armourWorn(snap, item));
    if (!piece) return null;
    return armourHeld(snap, piece)
        ? { kind: 'equip', item: piece.name }
        : { kind: 'withdraw', items: [{ name: piece.name, id: piece.id, qty: 1 }] };
}
