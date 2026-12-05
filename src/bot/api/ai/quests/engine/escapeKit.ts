// docs/reference/quest-death-guard.md
import type Tile from '../../../../geometry/Tile.js';
import { bestEscapeJewellery } from '../fight/escape.js';
import type { QuestSnapshot, QuestStep } from './types.js';

/** Withdraws of escape jewellery one quest run may make before its fights go without. */
export const ESCAPE_DRAWS = 2;

/** Why: a deposit step banks the kit with everything else, so the jewellery is drawn again before the next fight that declares an escape. */
export function escapeDraw(snap: QuestSnapshot, step: QuestStep, bank?: Tile): QuestStep | null {
    if (step.kind !== 'fight' || !step.escape) return null;
    if (bestEscapeJewellery(snap.invIds ?? new Map()) || !snap.bankKnown || (snap.freeSlots ?? 0) < 1) return null;
    const jewel = bestEscapeJewellery(snap.bankIds ?? new Map());
    return jewel ? { kind: 'withdraw', items: [{ name: jewel.name, qty: 1, id: jewel.id }], bank } : null;
}
