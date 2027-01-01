import { itemName } from '#/bot/data/itemName.js';
import { prepareItem, waitStep } from '../../engine/questSteps.js';
import { buyOrWait } from '../../engine/provisioning.js';
import { Equipment, gearKey } from '../../../../equipment/Equipment.js';
import { fishingVendorFor, FISHING_SHOP_COSTS } from '../../../../acquisition/ToolAcquire.js';
import { foodForms } from '../../../../combat/food.js';
import { SHORTBOW } from '../../../../../data/bows.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '../../../../../data/itemIndex.js';
import { armourChoice, armourWorn } from '../../armour.js';
import { wearStep } from '../../kit.js';
import { bestBanked, bestHeld } from '../../weapons.js';
import { QuestFood } from '../../food.js';
import { bankedName as banked, cachedBankId as bankedId, heldId, heldName as held, wornName as worn } from '../../engine/snapshotItems.js';
import { flagValue, hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import {
    AGILITY_DOSES,
    ARROW_TARGET,
    COIN_TARGET,
    onKaramja,
    TBWT_QUEST,
    TB_ARMOUR_SLOTS,
    TB_ARROWS,
    TB_BOWS,
    TB_ID,
    TB_LUBUFU,
    TB_NAME,
    TB_NPC,
    TB_POTIONS,
    TB_SPEARS,
    TB_TAMAYU,
    TB_TILE,
    TB_TINSAY
} from './areas.js';
import { styleNow } from '../../fight/style.js';
import { HUNT_FIGHTS, huntSupplies } from './hunts.js';
import { TB_FLAG } from './journal.js';
import { foodNames, loadout, retainLoadout, type PackItem } from './loadout.js';

export { banked, bankedId, held, heldId, worn };
export { foodNames } from './loadout.js';

export const lubufuStage = (snap: QuestSnapshot): number => flagValue(snap.progress, TB_FLAG.LUBUFU) ?? TB_LUBUFU.UNKNOWN;
export const tinsayStage = (snap: QuestSnapshot): number => flagValue(snap.progress, TB_FLAG.TINSAY) ?? TB_TINSAY.UNKNOWN;
export const tamayuStage = (snap: QuestSnapshot): number => flagValue(snap.progress, TB_FLAG.TAMAYU) ?? TB_TAMAYU.UNKNOWN;
export const tiadecheStage = (snap: QuestSnapshot): number => flagValue(snap.progress, TB_FLAG.TIADECHE) ?? 0;

export function foodHeld(snap: QuestSnapshot): number {
    return [...new Set(foodNames().flatMap(foodForms))].reduce((total, name) => total + held(snap, name), 0);
}

interface Supply {
    name: string;
    id: number;
    qty: number;
    /** Jiminua stocks it inside the quest area, so a shortfall is a purchase. */
    fromJiminua?: boolean;
}

const NET: Supply = { name: TB_NAME.NET, id: TB_ID.NET, qty: 1 };
const KNIFE: Supply = { name: TB_NAME.KNIFE, id: TB_ID.KNIFE, qty: 1, fromJiminua: true };
const PESTLE: Supply = { name: TB_NAME.PESTLE, id: TB_ID.PESTLE, qty: 1, fromJiminua: true };
const TINDERBOX: Supply = { name: TB_NAME.TINDERBOX, id: TB_ID.TINDERBOX, qty: 1, fromJiminua: true };
const SEAWEED: Supply = { name: TB_NAME.SEAWEED, id: TB_ID.SEAWEED, qty: 1 };

export function outstandingSupplies(snap: QuestSnapshot): Supply[] {
    const tools = new Set(loadout(snap).tools);
    return [NET, KNIFE, PESTLE, TINDERBOX, SEAWEED].filter(supply => tools.has(supply.id));
}

// Why: a pack holding paste and no shaft still needs a spear.

/** The Karambwan-poisoned spear the pack is carrying, 0 when there is none. */
export function kpSpearHeld(snap: QuestSnapshot): number {
    return TB_SPEARS.find(spear => heldId(snap, spear.kpId) > 0)?.kpId ?? 0;
}

/** The bare spear the paste still has to go on, null when the pack holds none. */
export function bareSpearHeld(snap: QuestSnapshot): typeof TB_SPEARS[number] | null {
    return TB_SPEARS.find(spear => heldId(snap, spear.id) > 0) ?? null;
}

/** True while the Tamayu leg still owes him a spear and the pack holds nothing that becomes one. */
export function spearWanted(snap: QuestSnapshot): boolean {
    return tamayuStage(snap) < TB_TAMAYU.COMPLETE
        && !hasFlag(snap.progress, TB_FLAG.SPEAR)
        && kpSpearHeld(snap) === 0
        && bareSpearHeld(snap) === null;
}

/** Doses of agility potion the pack is carrying, across every bottle size. */
export function dosesHeld(snap: QuestSnapshot): number {
    return TB_POTIONS.reduce((total, potion) => total + heldId(snap, potion.id) * potion.doses, 0);
}

// Why: Only the fourth dose appears in the journal, so fill all four before starting another bottle.

/** True while Tamayu is still short of his 4 doses and the pack has nothing to pour. */
export function dosesWanted(snap: QuestSnapshot): boolean {
    return tamayuStage(snap) < TB_TAMAYU.COMPLETE
        && !hasFlag(snap.progress, TB_FLAG.AGILITY)
        && dosesHeld(snap) === 0;
}

/** The cheapest spear the bank holds that Tamayu will take, bare ones before poisoned ones. */
export function spearInBank(snap: QuestSnapshot): { name: string; id: number } | null {
    const bare = TB_SPEARS.find(spear => bankedId(snap, spear.id) > 0);
    if (bare) {
        return { name: bare.name, id: bare.id };
    }
    const done = TB_SPEARS.find(spear => bankedId(snap, spear.kpId) > 0);
    return done ? { name: done.kpName, id: done.kpId } : null;
}

/** Bottles to draw for Tamayu's 4 doses, fullest first. Empty when the bank holds no agility potion. */
export function potionsInBank(snap: QuestSnapshot): { name: string; qty: number; id: number }[] {
    const lines: { name: string; qty: number; id: number }[] = [];
    let doses = 0;
    for (const potion of TB_POTIONS) {
        const stocked = bankedId(snap, potion.id);
        const take = Math.min(stocked, Math.ceil((AGILITY_DOSES - doses) / potion.doses));
        if (take > 0) {
            lines.push({ name: potion.name, qty: take, id: potion.id });
            doses += take * potion.doses;
        }
        if (doses >= AGILITY_DOSES) {
            break;
        }
    }
    return lines;
}

function gearCount(snap: QuestSnapshot, name: string, source: 'inv' | 'bank'): number {
    const key = gearKey(name);
    const ids = source === 'inv' ? snap.invIds : snap.bankIds;
    if (typeof key === 'number' && ids?.size) return ids.get(key) ?? 0;
    return source === 'inv' ? held(snap, name) : banked(snap, name);
}

/** The bow this run draws: what is worn or carried, else the best one the bank holds and the account can wield. */
export function bowChoice(snap: QuestSnapshot): string | null {
    const usable = TB_BOWS.filter(bow => (snap.ranged ?? 99) >= bow.ranged);
    const carried = usable.find(bow => worn(snap, bow.name) || gearCount(snap, bow.name, 'inv') > 0);
    if (carried && arrowChoice(snap, carried.name)) return carried.name;
    const bank = usable.find(bow => gearCount(snap, bow.name, 'bank') > 0);
    if (bank && arrowChoice(snap, bank.name)) return bank.name;
    return carried?.name ?? bank?.name ?? null;
}

/** The arrows this run fires: what is worn or carried, else the first the bank holds. */
export function arrowChoice(snap: QuestSnapshot, bow: string): string | null {
    const level = TB_BOWS.find(b => b.name === bow)?.ranged ?? 0;
    const usable = TB_ARROWS.filter(arrow => arrow.minBowLevel <= level);
    return usable.find(({ name }) => worn(snap, name) || held(snap, name) > 0)?.name
        ?? usable.find(({ name }) => banked(snap, name) > 0)?.name
        ?? null;
}

/** The bow and arrows the monkey is shot with; null when the account owns no pair it can use. */
export function rangedKit(snap: QuestSnapshot): readonly [string, string] | null {
    const bow = bowChoice(snap);
    const arrows = bow ? arrowChoice(snap, bow) : null;
    return bow && arrows ? [bow, arrows] : null;
}

const scanBank: QuestStep = { kind: 'scanBank', bank: TB_TILE.ARDOUGNE_BANK };
const FERRY_FARE = 30;


// Why: `buy` walks back to a bank whenever the pack holds less than `estGp`, so the estimate stays under the float; none of these 3 costs more than 100.
const buyAtJiminua = (item: string, qty: number): QuestStep => ({
    kind: 'buy',
    item,
    qty,
    shop: { npc: TB_NPC.JIMINUA, anchor: TB_TILE.JIMINUA },
    estGp: 150
});

const supplyNames = new Map([NET, KNIFE, PESTLE, TINDERBOX, SEAWEED].map(item => [item.id, item.name]));

function supplyName(id: number): string | undefined {
    return supplyNames.get(id) ?? ITEMS_BY_ID.get(id)?.name;
}

function packItems(snap: QuestSnapshot): PackItem[] {
    const inventory: PackItem[] = [...snap.invIds ?? []].map(([id, count]) => ({ id, count, name: supplyName(id) ?? null }));
    for (const [name, count] of snap.inv) {
        const id = ITEMS_BY_NAME.get(name)?.[0]?.id;
        if (id !== undefined && !inventory.some(item => item.id === id)) inventory.push({ id, count, name });
    }
    return inventory;
}

function clearSpace(snap: QuestSnapshot, removeFood = false): QuestStep | null {
    if (heldId(snap, TB_ID.RUM) > 0) return waitStep('make and deliver the Karamjan rum before leaving the island to bank');
    const inventory = packItems(snap);
    const retained = retainLoadout(snap, inventory, QuestFood.name);
    const foods = new Set(foodNames().flatMap(foodForms));
    const keepIds = retained.keepIds.filter(id => !removeFood || !foods.has(supplyName(id)?.toLowerCase() ?? ''));
    const caps = retained.caps.filter(cap => keepIds.includes(cap.id));
    const expendable = inventory.some(item => !keepIds.includes(item.id)) || caps.length > 0;
    return expendable ? { kind: 'deposit', keep: [], keepIds, caps, bank: TB_TILE.ARDOUGNE_BANK, exactKeep: true } : null;
}

/** What the next hunt takes on top of the leg's own supplies, out of the same bank. */
function supplyHunt(snap: QuestSnapshot, { hunt, minFree }: ReturnType<typeof loadout>): QuestStep | null {
    if (hunt === null || (hunt === 'monkey' && rangedKit(snap))) return null;
    const keep = retainLoadout(snap, packItems(snap), QuestFood.name).keepIds.map(id => itemName(id).toLowerCase());
    return huntSupplies({ ...snap, freeSlots: Math.max(0, (snap.freeSlots ?? 28) - minFree) }, hunt, keep);
}

/**
 * The pack and the worn kit, bank first. Null once nothing is outstanding.
 * @see docs/reference/quest-module-shape.md
 */
export function prepare(snap: QuestSnapshot): QuestStep | null {
    const plan = loadout(snap);
    const lubufu = lubufuStage(snap);
    const coins = held(snap, TB_NAME.COINS);
    if (lubufu >= TB_LUBUFU.FETCH_KARAMBWANJI && lubufu < TB_LUBUFU.GIVEN_KARAMBWANJI
        && !onKaramja(snap.tile) && coins < FERRY_FARE) {
        if (!snap.bankKnown) return scanBank;
        if (coins + snap.bankCoins < FERRY_FARE) return waitStep(`need ${FERRY_FARE} coins for the Brimhaven ferry`);
        if (!coins && snap.freeSlots === 0) {
            return clearSpace(snap) ?? clearSpace(snap, true) ?? waitStep('need room for the Brimhaven ferry fare');
        }
        const qty = Math.min(COIN_TARGET - coins, snap.bankCoins);
        return { kind: 'withdraw', items: [{ name: TB_NAME.COINS, qty }], bank: TB_TILE.ARDOUGNE_BANK };
    }
    return plan.deliverCatch || plan.compact ? null : legSupplies(snap, plan) ?? supplyHunt(snap, plan);
}

// Why: this runs on every decide() tick, so each branch is idempotent and falls silent as soon as the pack is right.
/** What the leg itself takes, and the armour the account owns. */
function legSupplies(snap: QuestSnapshot, plan: ReturnType<typeof loadout>): QuestStep | null {
    const missing = outstandingSupplies(snap).filter(s => heldId(snap, s.id) < s.qty);
    const fight = plan.hunt && HUNT_FIGHTS[plan.hunt];
    const bow = plan.hunt === 'monkey' ? rangedKit(snap) : null;
    const equippedBow = fight && !(bestHeld(snap) ?? bestBanked(snap)) ? TB_BOWS.find(b => worn(snap, b.name)) : undefined;
    const coins = held(snap, TB_NAME.COINS);
    const lubufu = lubufuStage(snap);
    const arrows = bow?.[1] ?? (equippedBow ? arrowChoice(snap, equippedBow.name) : plan.hunt === 'monkey' ? arrowChoice(snap, SHORTBOW.name) : null);
    const buyBow = plan.hunt === 'monkey' && !bow && arrows !== null && (snap.ranged ?? 99) >= SHORTBOW.level;
    const kit = [bow?.[0], arrows].filter((name): name is string => Boolean(name));
    // Why: metal comes off again for a spell, so none is fetched or put on for a hunt that is cast.
    const casts = fight ? styleNow(snap, fight) === 'cast' : plan.hunt === 'monkey' && !bow && !buyBow;
    const armour = casts ? [] : TB_ARMOUR_SLOTS.map(slot => armourChoice(snap, slot));
    const gearMissing = [...kit.filter(name => !worn(snap, name)),
        ...armour.flatMap(piece => piece && !armourWorn(snap, piece) ? [piece.name] : [])];
    // Why: only an outstanding purchase justifies a crossing for coin; the ferry's own 30gp fare is covered by the float this withdraws.
    const buying = plan.phase === 'rum' || missing.some(s => s.fromJiminua);
    const coinsLow = coins < (buying ? 100 : 2 * FERRY_FARE);
    const starving = foodHeld(snap) === 0;
    const spearDue = plan.spear && spearWanted(snap);
    const wantSpear = spearDue && (!snap.bankKnown || spearInBank(snap) !== null);
    const wantDoses = plan.potions && dosesWanted(snap);

    const wornSpear = spearDue && TB_SPEARS.flatMap(s => [s.kpName, s.name]).find(name => worn(snap, name));
    if (wornSpear && (snap.freeSlots ?? 28) > 0) return { kind: 'custom', name: 'remove ' + wornSpear + ' for Tamayu', run: () => Equipment.unequip(wornSpear) };
    if (equippedBow && !arrows && snap.bankKnown && (snap.freeSlots ?? 28) > 0) {
        return { kind: 'custom', name: 'remove the empty bow for the Jogre hunt', run: () => Equipment.unequip(equippedBow.name) };
    }
    const carried = gearMissing.filter(name => gearCount(snap, name, 'inv') > 0);
    if (carried.length > 0) return wearStep(carried);
    const food = foodHeld(snap);
    // Why: only the catches need the slots that food over the ration takes, and past them a trip to bank it is a ferry each way for nothing.
    const crowded = food > plan.food && (plan.phase === 'lubufu' || plan.phase === 'tiadeche');
    if (crowded || (snap.freeSlots ?? 28) < plan.minFree) {
        const space = clearSpace(snap) ?? clearSpace(snap, true);
        if (space) return space;
        return waitStep(`${plan.phase} needs ${plan.minFree} free inventory slots`);
    }

    if (missing.length === 0 && gearMissing.length === 0 && !buyBow && !coinsLow && !starving && !wantSpear && !wantDoses) {
        return null;
    }

    if (!snap.bankKnown) {
        return scanBank;
    }

    if (plan.phase === 'lubufu' && lubufu >= TB_LUBUFU.FETCH_KARAMBWANJI && missing.includes(NET)) {
        const id = TB_ID.RAW_KARAMBWANJI;
        const owed = TB_LUBUFU.GIVEN_KARAMBWANJI - lubufu - heldId(snap, id);
        const qty = Math.min(owed, bankedId(snap, id), snap.freeSlots ?? 28);
        if (qty > 0) return { kind: 'withdraw', items: [{ name: TB_NAME.RAW_KARAMBWANJI, id, qty }], bank: TB_TILE.ARDOUGNE_BANK };
    }

    // Jiminua's counter is inside the quest area; only the ferry is worth avoiding.
    if (onKaramja(snap.tile) && !coinsLow && !starving && gearMissing.length === 0) {
        const shopped = missing.find(s => s.fromJiminua && bankedId(snap, s.id) === 0);
        if (shopped) {
            return buyAtJiminua(shopped.name, shopped.qty);
        }
    }

    const fromBank: { name: string; qty: number; id?: number }[] = [];
    const unavailable: string[] = [];
    for (const s of missing) {
        const stocked = bankedId(snap, s.id);
        if (stocked > 0) {
            fromBank.push({ name: s.name, qty: Math.min(s.qty - heldId(snap, s.id), stocked), id: s.id });
        } else if (!s.fromJiminua) {
            unavailable.push(s.name);
        }
    }

    for (const name of gearMissing) {
        if (gearCount(snap, name, 'bank') > 0) {
            const key = gearKey(name);
            fromBank.push(typeof key === 'number' ? { name, id: key, qty: 1 } : { name, qty: name === arrows ? ARROW_TARGET : 1 });
        } else {
            unavailable.push(name);
        }
    }
    // Why: the Hobgoblins by the shoal drop spears, so an empty bank isn't a dead end.
    if (wantSpear) {
        const stocked = spearInBank(snap);
        if (stocked) {
            fromBank.push({ name: stocked.name, qty: 1, id: stocked.id });
        }
    }
    if (wantDoses) {
        const bottles = potionsInBank(snap);
        if (bottles.length > 0) {
            fromBank.push(...bottles);
        } else {
            unavailable.push('an agility potion, any dose');
        }
    }
    if (coinsLow && banked(snap, TB_NAME.COINS) > 0) {
        fromBank.push({ name: TB_NAME.COINS, qty: COIN_TARGET });
    }
    const suppliesSlots = fromBank.reduce((total, item) => {
        const stackable = item.name === TB_NAME.COINS || TB_ARROWS.some(arrow => arrow.name === item.name);
        return total + (stackable ? (held(snap, item.name) > 0 ? 0 : 1) : item.qty);
    }, 0);
    if (suppliesSlots + plan.minFree > (snap.freeSlots ?? 28)) {
        return clearSpace(snap) ?? clearSpace(snap, true) ?? waitStep(`${plan.phase} needs room for supplies and ${plan.minFree} free slots`);
    }
    const foodCapacity = Math.max(0, (snap.freeSlots ?? 28) - suppliesSlots - plan.minFree);
    if (food < plan.food) {
        const stocked = foodNames().flatMap(name => [name, ...foodForms(name).filter(form => form !== name.toLowerCase())])
            .find(name => banked(snap, name) > 0);
        if (stocked && foodCapacity > 0) {
            fromBank.push({ name: stocked, qty: Math.min(plan.food - food, foodCapacity, banked(snap, stocked)) });
        } else if (stocked && starving && fromBank.length === 0) {
            return clearSpace(snap) ?? waitStep('no room for combat food and Karambwan catches');
        }
    }
    if (fromBank.length > 0) {
        return { kind: 'withdraw', items: fromBank, bank: TB_TILE.ARDOUGNE_BANK };
    }
    if (unavailable.includes(NET.name)) {
        const vendor = fishingVendorFor(NET.name, snap.tile);
        return { kind: 'buy', item: NET.name, qty: NET.qty, shop: { npc: vendor.keeper, anchor: vendor.stand }, estGp: FISHING_SHOP_COSTS[NET.name] };
    }
    if (unavailable.length === 1 && unavailable[0] === SEAWEED.name) {
        return prepareItem(SEAWEED.name, SEAWEED.qty);
    }
    if (unavailable.length > 0) {
        return waitStep(`bank has none of: ${unavailable.join(', ')}`);
    }
    if (starving) {
        const configured = QuestFood.name?.trim().toLowerCase();
        const item = foodNames().find(name => name.toLowerCase() === configured) ?? 'Trout';
        return { kind: 'wait', reason: `restock combat food for ${TBWT_QUEST}`, prepareFood: { item, count: plan.food } };
    }
    if (buyBow) {
        return buyOrWait(snap, {
            kind: 'buy', item: SHORTBOW.name, qty: 1, estGp: 150, bank: TB_TILE.ARDOUGNE_BANK,
            shop: { npc: TB_NPC.HICKTON, anchor: TB_TILE.HICKTON }
        });
    }
    // What is left is a Jiminua line and the bank does not stock it.
    const shopped = missing.find(s => s.fromJiminua);
    return shopped ? buyAtJiminua(shopped.name, shopped.qty) : null;
}

/** Levels the recipes need that the quest journal does not ask for. */
export const TB_PROVEN = {
    /** `light_jogre_bones_inv` refuses below this, and the only furnace on Karamja is behind Shilo Village. */
    firemaking: 30,
    /** The marinade and the poorly cooked Karambwan both need it. */
    cooking: 30,
    /** Not required: Tiadeche hands over the one raw Karambwan the spear needs. */
    karambwanFishing: 65
} as const;

export function readiness(levelOf: (skill: string) => number): string | null {
    const short: string[] = [];
    if (levelOf('firemaking') < TB_PROVEN.firemaking) {
        short.push(`Firemaking ${levelOf('firemaking')} < ${TB_PROVEN.firemaking} — Jogre bones cannot be burnt`);
    }
    if (levelOf('cooking') < TB_PROVEN.cooking) {
        short.push(`Cooking ${levelOf('cooking')} < ${TB_PROVEN.cooking} — the marinade cannot be cooked`);
    }
    return short.length === 0 ? null : short.join('; ');
}
