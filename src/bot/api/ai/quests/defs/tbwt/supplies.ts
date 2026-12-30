import { prepareItem, waitStep } from '../../engine/questSteps.js';
import { buyOrWait } from '../../engine/provisioning.js';
import { Equipment, gearKey } from '../../../../equipment/Equipment.js';
import { fishingVendorFor, FISHING_SHOP_COSTS } from '../../../../acquisition/ToolAcquire.js';
import { foodForms } from '../../../../combat/food.js';
import { SHORTBOW } from '../../../../../data/bows.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '../../../../../data/itemIndex.js';
import { armourChoice, armourWorn } from '../../armour.js';
import { bestBanked, bestHeld } from '../../weapons.js';
import { QuestFood, needRations } from '../../food.js';
import { buyGear } from '../../shopGear.js';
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
import { TB_FLAG } from './journal.js';
import { foodNames, loadout, retainLoadout } from './loadout.js';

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

const scanBank: QuestStep = { kind: 'scanBank', bank: TB_TILE.ARDOUGNE_BANK };
const FERRY_FARE = 30;

function wearAll(names: readonly string[]): QuestStep {
    return {
        kind: 'custom',
        name: `wear ${names.join(', ')}`,
        run: async log => {
            for (const name of names) {
                if (!(await Equipment.equip(name))) {
                    log(`cannot wear ${name} — not in the pack, or the server refused it`);
                    return false;
                }
            }
            return true;
        }
    };
}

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

function clearSpace(snap: QuestSnapshot, removeFood = false): QuestStep | null {
    if (heldId(snap, TB_ID.RUM) > 0) return waitStep('make and deliver the Karamjan rum before leaving the island to bank');
    const inventory = [...snap.invIds ?? []].map(([id, count]) => ({ id, count, name: supplyName(id) ?? null }));
    for (const [name, count] of snap.inv) {
        const id = ITEMS_BY_NAME.get(name)?.[0]?.id;
        if (id !== undefined && !inventory.some(item => item.id === id)) inventory.push({ id, count, name });
    }
    const retained = retainLoadout(snap, inventory, QuestFood.name);
    const foods = new Set(foodNames().flatMap(foodForms));
    const keepIds = retained.keepIds.filter(id => !removeFood || !foods.has(supplyName(id)?.toLowerCase() ?? ''));
    const caps = retained.caps.filter(cap => keepIds.includes(cap.id));
    const expendable = inventory.some(item => !keepIds.includes(item.id)) || caps.length > 0;
    return expendable ? { kind: 'deposit', keep: [], keepIds, caps, bank: TB_TILE.ARDOUGNE_BANK, exactKeep: true } : null;
}

// Why: this runs on every decide() tick, so each branch is idempotent and falls silent as soon as the pack is right.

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
    if (plan.deliverCatch || plan.compact) return null;
    const missing = outstandingSupplies(snap).filter(s => heldId(snap, s.id) < s.qty);
    const monkey = plan.phase === 'sandwich' && tinsayStage(snap) === TB_TINSAY.FETCH_SANDWICH && ![TB_ID.MONKEY_CORPSE, TB_ID.MONKEY_SKIN, TB_ID.SANDWICH].some(id => heldId(snap, id));
    const jogre = (plan.phase === 'bones' && ![TB_ID.JOGRE_BONES, TB_ID.BURNT_JOGRE_BONES, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES].some(id => heldId(snap, id)))
        || (plan.spear && spearWanted(snap) && !spearInBank(snap) && heldId(snap, TB_ID.KARAMBWAN_POISON_PASTE) > 0);
    const melee = jogre ? bestHeld(snap) ?? bestBanked(snap) : null;
    const bow = monkey ? bowChoice(snap) : null;
    const equippedBow = jogre && !melee ? TB_BOWS.find(b => worn(snap, b.name)) : undefined;
    const plannedBow = monkey ? bow ?? SHORTBOW.name : equippedBow?.name;
    const arrows = plannedBow ? arrowChoice(snap, plannedBow) : null;
    const kit = [melee?.name, bow, arrows].filter((name): name is string => Boolean(name));
    const rangedReady = !monkey || Boolean(bow && arrows);
    const armour = TB_ARMOUR_SLOTS.map(slot => ({ slot, piece: armourChoice(snap, slot) }));
    const armourMissing = armour.filter(entry => !entry.piece);
    const gearMissing = [...kit.filter(name => !worn(snap, name)),
        ...armour.flatMap(({ piece }) => piece && !armourWorn(snap, piece) ? [piece.name] : [])];
    // Why: only an outstanding purchase justifies a crossing for coin; the ferry's own 30gp fare is covered by the float this withdraws.
    const buying = plan.phase === 'rum' || missing.some(s => s.fromJiminua);
    const coinsLow = coins < (buying ? 100 : 2 * FERRY_FARE);
    const starving = foodHeld(snap) === 0;
    const wantSpear = plan.spear && spearWanted(snap);
    const wantDoses = plan.potions && dosesWanted(snap);

    const wornSpear = wantSpear && TB_SPEARS.flatMap(s => [s.kpName, s.name]).find(name => worn(snap, name));
    if (wornSpear && (snap.freeSlots ?? 28) > 0) return { kind: 'custom', name: 'remove ' + wornSpear + ' for Tamayu', run: () => Equipment.unequip(wornSpear) };
    if (equippedBow && !arrows && snap.bankKnown && (snap.freeSlots ?? 28) > 0) {
        return { kind: 'custom', name: 'remove the empty bow for the Jogre hunt', run: () => Equipment.unequip(equippedBow.name) };
    }
    const carried = gearMissing.filter(name => gearCount(snap, name, 'inv') > 0);
    if (carried.length > 0) return wearAll(carried);
    const food = foodHeld(snap);
    if (food > plan.food || (snap.freeSlots ?? 28) < plan.minFree) {
        const space = clearSpace(snap) ?? clearSpace(snap, true);
        if (space) return space;
        return waitStep(`${plan.phase} needs ${plan.minFree} free inventory slots`);
    }

    if (missing.length === 0 && gearMissing.length === 0 && armourMissing.length === 0 && rangedReady && !coinsLow && !starving
        && !wantSpear && !wantDoses) {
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
    if (onKaramja(snap.tile) && !coinsLow && !starving && gearMissing.length === 0
        && armourMissing.length === 0 && rangedReady) {
        const shopped = missing.find(s => s.fromJiminua && bankedId(snap, s.id) === 0);
        if (shopped) {
            return buyAtJiminua(shopped.name, shopped.qty);
        }
    }

    const fromBank: { name: string; qty: number; id?: number }[] = [];
    const unavailable: string[] = armourMissing.map(({ slot }) => `usable ${slot} armour`);
    for (const s of missing) {
        const stocked = bankedId(snap, s.id);
        if (stocked > 0) {
            fromBank.push({ name: s.name, qty: Math.min(s.qty - heldId(snap, s.id), stocked), id: s.id });
        } else if (!s.fromJiminua) {
            unavailable.push(s.name);
        }
    }
    const buyBow = monkey && !bow && arrows !== null && (snap.ranged ?? 99) >= SHORTBOW.level;
    if (monkey && !bow && !buyBow) {
        unavailable.push(`any bow this account can draw at Ranged ${snap.ranged ?? '?'}`);
    }
    if (monkey && !arrows) {
        unavailable.push(`arrows usable with ${plannedBow}`);
    }
    for (const name of gearMissing) {
        if (gearCount(snap, name, 'bank') > 0) {
            const key = gearKey(name);
            fromBank.push(typeof key === 'number' ? { name, id: key, qty: 1 } : { name, qty: name === arrows ? ARROW_TARGET : 1 });
        } else {
            unavailable.push(name);
        }
    }
    // Why: Jogres drop spears and their patch is on the route, so an empty bank isn't a dead end.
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
    if (unavailable.length > 0) {
        const reason = `bank has none of: ${unavailable.join(', ')}`;
        if (starving) return needRations(plan.food, reason);
        const lost = [...armourMissing.map(({ slot }) => slot), ...(monkey && !bow ? ['bow' as const] : [])];
        for (const slot of lost) {
            const piece = buyGear(snap, slot, TB_TILE.ARDOUGNE_BANK);
            if (piece) return piece;
        }
        if (monkey && !arrows) return prepareItem('Bronze arrow', ARROW_TARGET, reason);
        if (unavailable.includes(SEAWEED.name)) return prepareItem(SEAWEED.name, SEAWEED.qty, reason);
        return wantDoses ? prepareItem('Agility potion(3)', Math.ceil(AGILITY_DOSES / 3), reason) : waitStep(reason);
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

/** Advisory floors, none of these is a server gate on the quest journal itself. */
export const TB_PROVEN = {
    /** The profile a headed run has finished on, end to end. */
    skills: 70,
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
    if (short.length === 0) {
        return null;
    }
    return `proven at ${TB_PROVEN.skills} across the board; ${short.join('; ')}`;
}
