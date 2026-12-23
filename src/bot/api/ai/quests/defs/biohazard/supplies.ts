import { waitStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { wearing } from '../../fight/plan.js';
import { fightSupplies, packedStyle, stillShooting, type OpenFight } from '../../fight/style.js';
import { FOOD_FLOAT, QUEST_RATIONS, rationLoadout } from '../../food.js';
import { weaponStep } from '../../kit.js';
import { STRIKE_RUNES } from '../../strike.js';
import { BIO_ITEM, BIO_TILE, banked, held, owned, SICK_MOURNER_ID, type BioItem } from './areas.js';

/** Slots free before Elena's 4-item hand-back is safe; she drops nothing that will not fit. */
export const HANDBACK_SLOTS = 6;

const KEEP_IDS: readonly number[] = Object.values(BIO_ITEM).map(item => item.id);

/** Either of the two mourners the stew made ill, level 13. */
export const SICK_MOURNER: OpenFight = {
    melee: { foe: foeByNpc(SICK_MOURNER_ID)!, flick: true },
    cast: [{ npc: SICK_MOURNER_ID }],
    cover: COVERS.sickMourner
};
/** What rides over the wall, where the pack needs room for the runes. */
const CROSSING_KIT = [...Object.values(BIO_ITEM).map(item => item.name), ...QUEST_RATIONS].map(name => name.toLowerCase());

// Why: he is fought in the doctors' gown, so no chestpiece counts and none is fetched.
/** The step that packs the sick mourner's fight on the East Ardougne side; West Ardougne has no bank. */
export const mournerSupplies = (snap: QuestSnapshot): QuestStep | null =>
    weaponStep(snap) ?? fightSupplies(wearing(snap, [BIO_ITEM.DOCTOR_GOWN.name]), SICK_MOURNER, BIO_TILE.ARDOUGNE_BANK, CROSSING_KIT);

/** Whether the pack as it stands still beats him. */
export const mournerPacked = (snap: QuestSnapshot): boolean =>
    packedStyle(snap, SICK_MOURNER) !== null || stillShooting(snap, COVERS.sickMourner);

export function scanBank(): QuestStep {
    return { kind: 'scanBank' };
}

export function withdraw(items: { name: string; id: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items };
}

// Why: the cupboard, the crate and the chemist all gate their re-issue on `obj_gettotal`, which counts the bank, so a banked copy has to come out.

/** Withdraw a quest item the bank is holding, or null when it is not banked. */
export function reclaim(snap: QuestSnapshot, item: BioItem, qty = 1): QuestStep | null {
    if (held(snap, item) >= qty) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const stock = banked(snap, item);
    if (stock <= 0) {
        return null;
    }
    return withdraw([{ name: item.name, id: item.id, qty: Math.min(qty - held(snap, item), stock) }]);
}

// Why: the float is drawn beside the Ardougne booth on the distraction leg, so the walk from Rimmington to Thessalia is one leg with no bank detour.
// Why: a draw is much larger than the trigger, or the 60 coins spent on the way to the chemist put the purse back under the threshold and buy a second bank trip.

/** What a draw takes out; the suit itself is 10. */
const PURSE = 1000;

/** Coins for Thessalia. `blocking` waits when the bank has none; otherwise it lets the leg run on. */
export function sourceCoins(snap: QuestSnapshot, floor: number, blocking = true): QuestStep | null {
    if (held(snap, BIO_ITEM.COINS) >= floor) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const available = banked(snap, BIO_ITEM.COINS);
    if (available <= 0) {
        return blocking ? waitStep('no coins banked for the priest gown') : null;
    }
    return withdraw([{ name: BIO_ITEM.COINS.name, id: BIO_ITEM.COINS.id, qty: Math.min(PURSE, available) }]);
}

/** Bank everything this quest does not need, so Elena's hand-back has somewhere to land; the mourner's rations stay until his key is won. */
export function tidy(snap: QuestSnapshot, floor: number): QuestStep | null {
    if ((snap.freeSlots ?? 28) >= floor) {
        return null;
    }
    const rations = owned(snap, BIO_ITEM.MOURNER_KEY) > 0 ? [] : rationLoadout(FOOD_FLOAT, item => held(snap, item)).map(({ item: { id }, qty }) => ({ id, qty }));
    return {
        kind: 'deposit', keep: [...STRIKE_RUNES], keepIds: [...KEEP_IDS, ...rations.map(({ id }) => id)], caps: rations, bank: BIO_TILE.ARDOUGNE_BANK
    };
}

export function ownsAll(snap: QuestSnapshot, items: readonly BioItem[]): boolean {
    return items.every(item => owned(snap, item) > 0);
}
