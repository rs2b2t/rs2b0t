import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { HERO_ID, onEntrana } from './areas.js';
import { partnerConfigured } from './config.js';
import { eelStep } from './eel.js';
import { featherStep } from './feather.js';
import { HERO_STAGE } from './journal.js';
import { heldId, wornId } from './state.js';

/** Whether the armband stands still until a rival plays along: the key, Grip's death or a candlestick comes next. */
function rivalComesNext(snap: QuestSnapshot, stage: number): boolean {
    const candlestick = heldId(snap, HERO_ID.CANDLESTICK) > 0;
    const keyring = heldId(snap, HERO_ID.GRIP_KEYS) > 0;
    switch (stage) {
        case HERO_STAGE.PHOENIX_CHARLIE: return true;
        case HERO_STAGE.PHOENIX_KILLED_GRIP: return !candlestick;
        case HERO_STAGE.BLACKARM_PAPERS_GIVEN: return !keyring;
        case HERO_STAGE.BLACKARM_LOOTED: return !candlestick && !keyring;
        default: return false;
    }
}

/** The eel or the feather, which need nobody, while no rival is known; null with nothing left to do alone. */
export function soloStep(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (partnerConfigured() || !rivalComesNext(snap, stage)) {
        return null;
    }
    const eel = eelStep(snap);
    if (eel && eel.kind !== 'wait') {
        return eel;
    }
    // Why: the strip for Entrana would bank what Grip gave or dropped, and he issues no second key while one is in the bank.
    if (heldId(snap, HERO_ID.MISC_KEY) > 0 || heldId(snap, HERO_ID.GRIP_KEYS) > 0) {
        return null;
    }
    const feather = featherStep(snap);
    return feather?.kind === 'wait' ? null : feather;
}

/** The feather leg on Entrana, for an account that sailed there for it. */
export function islandStep(snap: QuestSnapshot): QuestStep | null {
    const sailedForIt = heldId(snap, HERO_ID.FEATHER) > 0 || heldId(snap, HERO_ID.ICE_GLOVES) > 0 || wornId(snap, HERO_ID.ICE_GLOVES);
    return onEntrana(snap.tile) && sailedForIt ? featherStep(snap) : null;
}
