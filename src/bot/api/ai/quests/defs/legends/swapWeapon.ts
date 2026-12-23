import type Tile from '../../../../../geometry/Tile.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { MELEE_WEAPONS, betterWeapon, outranks, wieldedWeapon } from '../../weapons.js';
import { legendsArea } from './areas.js';
import { KEEP_IDS, LQ_FOODS, held, withdraw } from './supplies.js';

// Why: the weapon in hand can fight too, so a better one that will not come out of the bank does not hold the quest up.
const SWAP_GIVE_UP = 3;

/** Takes a better weapon than the one in hand from the pack or a read bank, then banks the one it replaced. */
export function swapWeapon(snap: QuestSnapshot, bank: Tile): QuestStep | null {
    const inHand = wieldedWeapon(snap);
    if (!inHand || legendsArea(snap.tile) !== 'mainland' || snap.noProgress >= SWAP_GIVE_UP) {
        return null;
    }
    const better = betterWeapon(snap);
    if (better && held(snap, better.id) > 0) {
        return { kind: 'equip', item: better.name };
    }
    if (better && (snap.freeSlots ?? 28) > 0) {
        return withdraw([{ name: better.name, id: better.id, qty: 1 }], bank);
    }
    // Why: the kit for the trials fills the pack to its last slot, so the replaced weapon goes back while the booth is at hand.
    const spare = MELEE_WEAPONS.filter(weapon => held(snap, weapon.id) > 0 && outranks(inHand, weapon)).map(weapon => weapon.id);
    return spare.length > 0 ? { kind: 'deposit', keep: [...LQ_FOODS], keepIds: KEEP_IDS, shed: spare, bank } : null;
}
