// docs/reference/quest-provisioning.md
import type Tile from '../../../../../geometry/Tile.js';
import { MELEE_ARMOUR_IDS, QUEST_ARMOUR } from '../../armour.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { GEM_CUTS, GEM_ROCKS, LQ_ID, LQ_STAGE } from './areas.js';
import { KEEP_IDS, LQ_FOODS, bankedName, dressForCombat, held, heldFood } from './supplies.js';

/** What only the way to the Book of Binding takes: the 7 gems in both forms, and the wall's runes that no spell of the route uses. */
const BOOK_ONLY: readonly number[] = [
    ...GEM_ROCKS.map(gem => gem.id), ...GEM_CUTS.map(gem => gem.uncut), LQ_ID.SOUL_RUNE, LQ_ID.MIND_RUNE
];

const ARMOUR_IDS: readonly number[] = [...QUEST_ARMOUR.map(piece => piece.id), ...MELEE_ARMOUR_IDS];

/** Held things the bank can have back to make room for food. */
export function roomForFood(snap: QuestSnapshot, bank?: Tile): number[] {
    // Why: the book leaves the pack once it is read, so the stage says the same after that.
    const bookDone = held(snap, LQ_ID.BOOK_OF_BINDING) > 0 || (snap.stage ?? 0) >= LQ_STAGE.DEFEATED_NEZI_FIRE;
    const ids = bookDone ? [...BOOK_ONLY] : [];
    // Why: a piece in the pack is spare only once nothing is left to put on.
    if (dressForCombat(snap, bank) === null) ids.push(...ARMOUR_IDS);
    return [...new Set(ids)].filter(id => held(snap, id) > 0);
}

// Why: a full pack draws no food, and everything in it is on the keep list, so the run took an empty float into the demon fight.

/** Bank what the quest is past, when the food float is under half and the pack has no slot for it. */
export function foodRoom(snap: QuestSnapshot, want: number, bank?: Tile): QuestStep | null {
    if ((snap.freeSlots ?? 28) > 0 || !snap.bankKnown || heldFood(snap) >= Math.ceil(want / 2)) return null;
    if (!LQ_FOODS.some(food => bankedName(snap, food) > 0)) return null;
    const out = roomForFood(snap, bank);
    return out.length > 0 ? { kind: 'deposit', keep: [...LQ_FOODS], keepIds: KEEP_IDS.filter(id => !out.includes(id)), bank } : null;
}
