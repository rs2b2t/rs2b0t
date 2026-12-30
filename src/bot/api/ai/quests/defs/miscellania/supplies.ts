import { customStep as custom, waitStep } from '../../engine/questSteps.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { sourceLogs } from '../eadgar/supplies.js';
import { AXES } from '../treegnome/supplies.js';
import {
    AFFECTION_DONE,
    APPROVAL_TARGET,
    BOW_IDS,
    CAKE_IDS,
    COURT_BIT,
    KIT_COINS,
    LOG_IDS,
    MISC_ID,
    MISC_NAME,
    MISC_TILE,
    POSY_PRICE,
    RINGS_BRAND
} from './areas.js';
import { giftIds, nextCourtAct } from './courting.js';
import { craftGoldRing } from './island.js';
import { MISC_STAGE, courtFlag, type MiscState } from './journal.js';

/** Hickton's Archery Emporium in Catherby, the shortbow for the second gift. */
const HICKTON = { npc: 'Hickton', anchor: MISC_TILE.HICKTON };
const SHORTBOW_GP = 60;

/** Withdrawals go by id; the name is for the log. */
const QUEST_ITEM_NAMES: Readonly<Record<number, string>> = {
    [MISC_ID.AWFUL_ANTHEM]: 'Awful anthem',
    [MISC_ID.GOOD_ANTHEM]: 'Good anthem',
    [MISC_ID.TREATY]: MISC_NAME.TREATY,
    [MISC_ID.NIB]: MISC_NAME.NIB,
    [MISC_ID.PEN]: MISC_NAME.PEN
};

const anyHeld = (snap: QuestSnapshot, ids: readonly number[]): number | undefined => ids.find(id => heldId(snap, id) > 0);
const anyBanked = (snap: QuestSnapshot, ids: readonly number[]): number | undefined => ids.find(id => bankedId(snap, id) > 0);

const QUEST_ITEMS: readonly number[] = [MISC_ID.AWFUL_ANTHEM, MISC_ID.GOOD_ANTHEM, MISC_ID.TREATY, MISC_ID.NIB, MISC_ID.PEN];

// Why: an axe is kept because a missing log at the pen stage is chopped, and banking the axe it drew would undo the draw.

/** Everything this quest carries to the island; the rest of the pack is banked before the boat. */
export const KEEP_IDS: readonly number[] = [
    MISC_ID.COINS, MISC_ID.IRON_BAR, MISC_ID.POSY, MISC_ID.GOLD_BAR, MISC_ID.RING_MOULD,
    ...QUEST_ITEMS, ...LOG_IDS, ...BOW_IDS, ...CAKE_IDS, ...RINGS_BRAND, ...AXES.map(axe => axe.id)
];

export function coinsWanted(st: MiscState): number {
    const posies = Math.max(0, (APPROVAL_TARGET - st.approval) * POSY_PRICE);
    return st.affection < AFFECTION_DONE ? Math.max(KIT_COINS, posies) : posies;
}

const penChainDone = (snap: QuestSnapshot): boolean => heldId(snap, MISC_ID.PEN) > 0;

// Why: crafting needs level 5 and a trip to a furnace, so a ring is only made once courting reaches the stage that takes it.
const ringDue = (st: MiscState): boolean => st.stage === MISC_STAGE.KING_SIGNED_TREATY && st.affection >= 30;

export interface IslandNeed {
    ids: readonly number[];
    /** Count needed of any one of `ids`. */
    qty: number;
    why: string;
}

// Why: the island has no bank, so whatever the next island move consumes has to be in the pack before the boat, and its lack sends the account back across.

/** What the next island move needs in the pack, or null when it needs nothing carried. */
export function islandNeed(snap: QuestSnapshot, st: MiscState): IslandNeed | null {
    const missing = (need: IslandNeed): IslandNeed | null =>
        need.ids.some(id => heldId(snap, id) >= need.qty) ? null : need;
    if (st.stage === MISC_STAGE.QUEEN_GAVE_TREATY && heldId(snap, MISC_ID.TREATY) === 0 && bankedId(snap, MISC_ID.TREATY) > 0) {
        // Why: Sigrid only writes another treaty when none is owned, and the bank counts.
        return { ids: [MISC_ID.TREATY], qty: 1, why: 'the treaty is in the bank, and Sigrid will not write another while it is' };
    }
    if (st.stage === MISC_STAGE.GAVE_KING_TREATY && !penChainDone(snap)) {
        const log = { ids: LOG_IDS, qty: 1, why: 'a log for the giant nib to make the king a pen' };
        if (heldId(snap, MISC_ID.NIB) > 0) {
            return missing(log);
        }
        return missing({ ids: [MISC_ID.IRON_BAR], qty: 1, why: 'an iron bar for Derrik to forge the giant nib' }) ?? missing(log);
    }
    if (st.stage !== MISC_STAGE.KING_SIGNED_TREATY) {
        return null;
    }
    if (st.affection < AFFECTION_DONE) {
        const act = nextCourtAct(st.female, st.affection, st.court);
        if (act.kind === 'give' && act.gift === 'posy' && heldId(snap, MISC_ID.POSY) === 0) {
            return missing({ ids: [MISC_ID.COINS], qty: POSY_PRICE, why: 'coins for a posy from the flower girl' });
        }
        if (act.kind === 'give' && act.gift !== 'posy') {
            return missing({ ids: giftIds(act.gift, st.female), qty: 1, why: `${act.why}: a ${act.gift} for ${st.female ? 'Prince Brand' : 'Princess Astrid'}` });
        }
        return null;
    }
    if (st.approval < APPROVAL_TARGET - 2) {
        return missing({ ids: [MISC_ID.COINS], qty: POSY_PRICE, why: `coins for posies (approval ${st.approval})` });
    }
    return null;
}

// Why: this runs on every decide() pass on the mainland, so each branch is idempotent; a step that leaves the snapshot unchanged would spin here.

/** Everything for the island in one bank visit; null once the pack is ready to sail. */
export function shoreKit(snap: QuestSnapshot, st: MiscState): QuestStep | null {
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    if (snap.invIds && [...snap.invIds.keys()].some(id => !KEEP_IDS.includes(id))) {
        return { kind: 'deposit', keep: [], keepIds: KEEP_IDS };
    }

    const items: { name: string; id: number; qty: number }[] = [];
    const take = (id: number, name: string, qty = 1): void => {
        items.push({ name, id, qty });
    };
    const beforePen = st.stage < MISC_STAGE.KING_SIGNED_TREATY && !penChainDone(snap);
    for (const id of QUEST_ITEMS) {
        if (beforePen && heldId(snap, id) === 0 && bankedId(snap, id) > 0) {
            take(id, QUEST_ITEM_NAMES[id] ?? `obj ${id}`);
        }
    }
    if (beforePen && heldId(snap, MISC_ID.NIB) === 0 && heldId(snap, MISC_ID.IRON_BAR) === 0 && bankedId(snap, MISC_ID.IRON_BAR) > 0) {
        take(MISC_ID.IRON_BAR, MISC_NAME.IRON_BAR);
    }
    const bankedLog = anyBanked(snap, LOG_IDS);
    if (beforePen && anyHeld(snap, LOG_IDS) === undefined && bankedLog !== undefined) {
        take(bankedLog, 'Logs');
    }
    const coins = coinsWanted(st) - heldId(snap, MISC_ID.COINS);
    if (coins > 0 && bankedId(snap, MISC_ID.COINS) > 0) {
        take(MISC_ID.COINS, MISC_NAME.COINS, Math.min(coins, bankedId(snap, MISC_ID.COINS)));
    }
    // Why: the body type, and so the royal and the gifts, is only known from the varp reading.
    const courting = st.fromVarps && st.affection < AFFECTION_DONE;
    if (courting) {
        const rings = giftIds('ring', st.female);
        const bankedRing = anyBanked(snap, rings);
        if (anyHeld(snap, rings) === undefined) {
            if (bankedRing !== undefined) {
                take(bankedRing, 'Ring');
            } else if (ringDue(st)) {
                if (heldId(snap, MISC_ID.GOLD_BAR) === 0 && bankedId(snap, MISC_ID.GOLD_BAR) > 0) {
                    take(MISC_ID.GOLD_BAR, MISC_NAME.GOLD_BAR);
                }
                if (heldId(snap, MISC_ID.RING_MOULD) === 0 && bankedId(snap, MISC_ID.RING_MOULD) > 0) {
                    take(MISC_ID.RING_MOULD, MISC_NAME.RING_MOULD);
                }
            }
        }
        const secondGift = st.affection < 30 && !courtFlag(st.court, COURT_BIT.S2_GIVE);
        const gifts = st.female ? CAKE_IDS : BOW_IDS;
        const bankedGift = anyBanked(snap, gifts);
        if (secondGift && anyHeld(snap, gifts) === undefined && bankedGift !== undefined) {
            take(bankedGift, st.female ? 'Cake' : MISC_NAME.SHORTBOW);
        }
    }
    if (items.length > 0) {
        return { kind: 'withdraw', items };
    }

    if (courting) {
        const rings = giftIds('ring', st.female);
        if (ringDue(st) && anyHeld(snap, rings) === undefined && heldId(snap, MISC_ID.GOLD_BAR) > 0 && heldId(snap, MISC_ID.RING_MOULD) > 0) {
            return custom('craft a gold ring at the East Ardougne furnace', craftGoldRing);
        }
        const secondGift = st.affection < 30 && !courtFlag(st.court, COURT_BIT.S2_GIVE);
        if (secondGift && !st.female && anyHeld(snap, BOW_IDS) === undefined) {
            return { kind: 'buy', item: MISC_NAME.SHORTBOW, qty: 1, shop: HICKTON, estGp: SHORTBOW_GP };
        }
    }
    if (st.stage === MISC_STAGE.GAVE_KING_TREATY && !penChainDone(snap) && anyHeld(snap, LOG_IDS) === undefined) {
        const chop = sourceLogs(snap, 1);
        if (chop) {
            return chop;
        }
    }

    const need = islandNeed(snap, st);
    if (need) {
        return waitStep(`${need.why}: none in the pack or the bank`);
    }
    return null;
}
