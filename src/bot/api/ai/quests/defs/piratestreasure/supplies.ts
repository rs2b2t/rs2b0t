import { cachedBankId as bankedId, heldId, wornId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { foeByNpc } from '../../fight/melee.js';
import { newcomerSupplies, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { PT_ID, PT_NAME, PT_TILE, THESSALIA_SHOP } from './areas.js';

export { bankedId, heldId, wornId };

// Why: the crossing costs 30gp each way and Karamja has no bank, so the float is a threshold; topping up to an exact balance puts a booth trip between every purchase.
export const COIN_TARGET = 2000;
export const COIN_LOW = 300;
const APRON_GP = 50;

/** The gardener who keeps the treasure from being dug up, level 3. */
export const GARDENER: OpenFight = { melee: { foe: foeByNpc(PT_ID.GARDENER)!, flick: true }, cast: [{ npc: PT_ID.GARDENER }] };
const DIG_KIT = [PT_NAME.SPADE, PT_NAME.COINS, ...QUEST_RATIONS].map(name => name.toLowerCase());

/** The step that packs for the gardener; null for an account that beats him as it stands, which all but a new one do. */
export const gardenerSupplies = (snap: QuestSnapshot): QuestStep | null => newcomerSupplies(snap, GARDENER, undefined, DIG_KIT);

// Why: `ownsInventory` marks the quest provisioned before the engine reads `coinFloat`, so it is inert and this is the only place coins are drawn.

/** Coins and whichever of the apron and spade the caller still needs. */
export function kit(snap: QuestSnapshot, wantApron: boolean, wantSpade: boolean): QuestStep | null {
    const needCoins = heldId(snap, PT_ID.COINS) < COIN_LOW;
    const needApron = wantApron && heldId(snap, PT_ID.WHITE_APRON) === 0 && !wornId(snap, PT_ID.WHITE_APRON);
    const needSpade = wantSpade && heldId(snap, PT_ID.SPADE) === 0;
    if (!needCoins && !needApron && !needSpade) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }

    const items: { name: string; qty: number; id?: number }[] = [];
    const bankedCoins = snap.bank?.get('coins') ?? 0;
    if (needCoins && bankedCoins > 0) {
        items.push({ name: PT_NAME.COINS, qty: Math.min(COIN_TARGET, bankedCoins) });
    }
    if (needApron && bankedId(snap, PT_ID.WHITE_APRON) > 0) {
        items.push({ name: PT_NAME.WHITE_APRON, qty: 1, id: PT_ID.WHITE_APRON });
    }
    if (needSpade && bankedId(snap, PT_ID.SPADE) > 0) {
        items.push({ name: PT_NAME.SPADE, qty: 1, id: PT_ID.SPADE });
    }
    if (items.length > 0) {
        return { kind: 'withdraw', items };
    }
    if (needApron) {
        return { kind: 'buy', item: PT_NAME.WHITE_APRON, qty: 1, shop: THESSALIA_SHOP, estGp: APRON_GP };
    }
    if (needSpade) {
        return { kind: 'grabGround', item: PT_NAME.SPADE, anchor: PT_TILE.SPADE_SPAWN, waitIfMissing: true };
    }
    return null;
}
