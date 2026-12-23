// docs/reference/quest-sourcing.md#lost-gear
import { ITEMS_BY_ID } from '../../../data/itemIndex.js';
import { ITEM_DB } from '../../../data/itemdb.js';
import type Tile from '../../../geometry/Tile.js';
import { Skills } from '../../skills/Skills.js';
import { QUEST_ARMOUR, armourChoice, armourHeld, armourWorn, type ArmourSlot } from './armour.js';
import { SHOP_STANDS, shelfPrice, type ShopStand } from './data/sources.js';
import { waitStep } from './engine/questSteps.js';
import { heldName } from './engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';
import { bestBanked, packWeapon, questDone, wieldable, wieldedWeapon } from './weapons.js';

type GearSlot = ArmourSlot | 'weapon' | 'bow';

/** One part in this many of the account's coins may go on a single piece, so the rest of the kit is still paid for. */
const PURSE_SHARE = 5;

const BOWS: readonly { name: string; ranged: number }[] = [{ name: 'Oak shortbow', ranged: 5 }, { name: 'Shortbow', ranged: 1 }];

/** What the account may use in a slot, best first. */
function usablePieces(snap: QuestSnapshot, slot: GearSlot): string[] {
    const ranged = snap.ranged ?? Skills.level('ranged');
    if (slot === 'weapon') return wieldable(snap.attack ?? Skills.level('attack'), questDone).map(weapon => weapon.name);
    if (slot === 'bow') return BOWS.filter(bow => bow.ranged <= ranged).map(bow => bow.name);
    const defence = snap.defence ?? Skills.level('defence');
    return QUEST_ARMOUR.filter(piece => piece.slot === slot && piece.defence <= defence && piece.ranged <= ranged).map(piece => piece.name);
}

interface Offer { item: string; stand: ShopStand; price: number }

function cheapest(offers: readonly Offer[]): Offer | null {
    return offers.reduce<Offer | null>((best, offer) => best && best.price <= offer.price ? best : offer, null);
}

function offerFor(item: string): Offer | null {
    return cheapest(SHOP_STANDS.flatMap(stand => {
        const price = shelfPrice(stand, item, 1);
        return price === null ? [] : [{ item, stand, price }];
    }));
}

/**
 * Buys the best piece for a slot that the levels allow and a share of the purse pays for, or the cheapest there is.
 * Why: a death keeps three items, and a quest that only dressed from the bank then waited for gear nobody would bring.
 */
export function buyGear(snap: QuestSnapshot, slot: GearSlot, bank?: Tile): Extract<QuestStep, { kind: 'buy' }> | null {
    const purse = heldName(snap, 'Coins') + snap.bankCoins;
    const offers = usablePieces(snap, slot).map(offerFor).filter((offer): offer is Offer => offer !== null);
    const pick = offers.find(offer => cheapFor(offer, purse)) ?? cheapest(offers);
    return pick && { kind: 'buy', item: pick.item, qty: 1, shop: { npc: pick.stand.keeper, anchor: pick.stand.at }, estGp: pick.price, bank };
}

function cheapFor(offer: { price: number }, purse: number): boolean {
    return offer.price * PURSE_SHARE <= purse;
}

// Why: a bow, a staff or a tool fills the hand but wins no melee fight, while a whip or a spear does and is no tiered weapon.
const NO_MELEE = /(?:bow|staff| axe|pickaxe)$/i;

function armed(snap: QuestSnapshot): boolean {
    return wieldedWeapon(snap) !== null
        || ITEM_DB.some(item => item.slot === 'righthand' && !NO_MELEE.test(item.name) && armourWorn(snap, item));
}

/** Wields the pack's best melee weapon, draws the bank's or buys one; null once one is in hand. */
export function armAgain(snap: QuestSnapshot, bank?: Tile): QuestStep | null {
    if (armed(snap)) return null;
    const carried = packWeapon(snap);
    if (carried) return { kind: 'equip', item: carried.name };
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const stored = bestBanked(snap);
    if (stored) return { kind: 'withdraw', items: [{ name: stored.name, id: stored.id, qty: 1 }], bank };
    return buyGear(snap, 'weapon', bank) ?? waitStep('no melee weapon to fight with, and none on sale the Attack level can wield');
}

const ARMOUR_SLOTS: readonly ArmourSlot[] = ['torso', 'legs', 'hat', 'lefthand'];

function slotFilled(snap: QuestSnapshot, slot: string): boolean {
    return ITEM_DB.some(item => (item.slot === slot || (slot === 'lefthand' && item.twoHanded)) && armourWorn(snap, item));
}

function drawOrWear(snap: QuestSnapshot, item: { id: number; name: string }, count: number, bank?: Tile): QuestStep | null {
    if (armourHeld(snap, item)) return { kind: 'equip', item: item.name };
    const qty = Math.min(count, snap.bankIds?.get(item.id) ?? 0);
    return qty > 0 ? { kind: 'withdraw', items: [{ name: item.name, id: item.id, qty }], bank } : null;
}

/** The best armour the pack, the bank or a cheap shop has for an empty slot. */
function fillSlot(snap: QuestSnapshot, slot: ArmourSlot, bank?: Tile): QuestStep | null {
    if (slotFilled(snap, slot)) return null;
    const piece = armourChoice(snap, slot);
    if (piece) return drawOrWear(snap, piece, 1, bank);
    const offer = buyGear(snap, slot, bank);
    return offer && cheapFor({ price: offer.estGp }, heldName(snap, 'Coins') + snap.bankCoins) ? offer : null;
}

/**
 * Puts gear lost in a death back on, one step at a time: the same piece from the pack or the bank, else the best there is for its slot.
 * With `every`, the armour slots that were empty before are filled too. Null once nothing is left to put on.
 */
export function dressAgain(snap: QuestSnapshot, lost: readonly { id: number; count: number }[], every: boolean, bank?: Tile): QuestStep | null {
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const pieces = lost.flatMap(({ id, count }) => {
        const item = ITEMS_BY_ID.get(id);
        return item?.slot ? [{ id, count, name: item.name, slot: item.slot }] : [];
    });
    for (const piece of pieces) {
        if (slotFilled(snap, piece.slot)) continue;
        const same = drawOrWear(snap, piece, piece.count, bank);
        if (same) return same;
        const weapon = piece.slot === 'righthand' && !NO_MELEE.test(piece.name) ? armAgain(snap, bank) : null;
        if (weapon && weapon.kind !== 'wait') return weapon;
    }
    for (const slot of ARMOUR_SLOTS) {
        const next = every || pieces.some(piece => piece.slot === slot) ? fillSlot(snap, slot, bank) : null;
        if (next) return next;
    }
    return null;
}
