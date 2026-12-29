import { ITEM_DB } from '../../../../../data/itemdb.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { QUEST_FOOD_ITEMS, QUEST_RATIONS } from '../../food.js';
import { foodBites, prayerDosePoints } from '../../fight/model.js';
import { PRAYER_POTION, PRAYER_POTION_IDS } from '../../prayer.js';
import { MELEE_WEAPONS, bestBanked, questDone, wieldable, wieldedWeapon, type MeleeWeapon } from '../../weapons.js';
import { barbarianOutpostPlankSpawns } from '../../data/barbarianOutpost.js';
import { BLOOM_MAX_COST, NS_ID } from '../druidspirit/areas.js';
import { bloomWithSickle, fillPouch } from '../druidspirit/ghasts.js';
import { blessSickle, rechargePrayer, replacePouch } from '../druidspirit/grotto.js';
import { sickleStep } from '../druidspirit/supplies.js';
import {
    BOAT_FARE, FARE_DRAW, FLYNN, MY_ID, MY_STAGE, MY_WEAPONS, PLANKS, SKULGRIMEN, SWORD_SHOP
} from './areas.js';

/** Kept through any deposit this quest issues. */
export const MY_TOOLS: readonly string[] = [
    'steel longsword', 'steel sword', 'steel dagger', 'steel mace', 'steel warhammer', 'plank', 'coins',
    'druid pouch', 'silver sickle', 'mort myre fungi', 'mort myre stem', 'mort myre pear', 'prayer potion'
];

export const MY_TOOL_IDS: readonly number[] = [
    ...MY_WEAPONS.map(w => w.id), MY_ID.PLANK, MY_ID.COINS,
    NS_ID.POUCH, NS_ID.POUCH_EMPTY, NS_ID.SICKLE_BLESSED, NS_ID.FUNGI, NS_ID.STEM, NS_ID.PEAR
];

/** The tools, the rations, the prayer potions and any weapon the hound may be fought with. */
export const MY_KEEP_IDS: readonly number[] = [
    ...MY_TOOL_IDS, ...QUEST_FOOD_ITEMS.map(f => f.id), ...PRAYER_POTION_IDS, ...MELEE_WEAPONS.map(w => w.id)
];

export const FOOD_ASK = 10;
/** Bites below which the account goes back up for food before the hound. */
export const MIN_BITES = 4;
export const PRAYER_POTS = 2;
/** Protect from Melee, which zeroes the hound's crush hits while it is on. */
export const PROTECT_MELEE = 43;
/** A dose is drunk while the bar is this far under the top or more. */
const TOP_UP_SLACK = 6;

// Why: the shops' prices at a full shelf; the warhammer is Skulgrimen's 832, and a trip priced at a sword's 325 can't pay for it.
const WEAPON_PRICE: Readonly<Record<number, number>> = {
    [MY_ID.STEEL_LONGSWORD]: 500,
    [MY_ID.STEEL_SWORD]: 325,
    [MY_ID.STEEL_DAGGER]: 125,
    [MY_ID.STEEL_MACE]: 225,
    [MY_ID.STEEL_WARHAMMER]: 832
};

const scanBank: QuestStep = { kind: 'scanBank' };

export const bites = (snap: QuestSnapshot): number => foodBites(snap.inv, QUEST_RATIONS).length;

export const harvestHeld = (snap: QuestSnapshot): number =>
    heldId(snap, NS_ID.PEAR) + heldId(snap, NS_ID.STEM) + heldId(snap, NS_ID.FUNGI);

/** Every weapon Vanstrom names is in the pack; a wielded copy does not count (`routequest_has_weapons`). */
export function hasWeapons(snap: QuestSnapshot): boolean {
    return MY_WEAPONS.every(w => heldId(snap, w.id) >= w.qty);
}

/** The six weapons, bank first, then their shops. */
export function weaponsStep(snap: QuestSnapshot, fremennikDone: boolean): QuestStep | null {
    const short = MY_WEAPONS.map(w => ({ w, need: w.qty - heldId(snap, w.id) })).filter(s => s.need > 0);
    if (short.length === 0) return null;
    if (!snap.bankKnown) return scanBank;
    const banked = short.map(({ w, need }) => ({ name: w.name, id: w.id, qty: Math.min(need, bankedId(snap, w.id)) })).filter(i => i.qty > 0);
    if (banked.length > 0) return { kind: 'withdraw', items: banked };
    const { w, need } = short[0]!;
    const estGp = WEAPON_PRICE[w.id]! * need;
    if (w.id === MY_ID.STEEL_WARHAMMER) {
        // Why: no other shop stocks a steel warhammer, and Skulgrimen's Trade refuses an account without The Fremennik Trials.
        return fremennikDone
            ? { kind: 'buy', item: w.name, qty: need, shop: SKULGRIMEN, estGp }
            : waitStep('need a Steel warhammer in the bank: only Skulgrimen sells one, after The Fremennik Trials');
    }
    const shop = w.id === MY_ID.STEEL_MACE ? FLYNN : SWORD_SHOP;
    return { kind: 'buy', item: w.name, qty: need, shop, estGp };
}

/** The planks Cyreg checks for: the bank, else the Barbarian Outpost spawns. */
export function planksStep(snap: QuestSnapshot): QuestStep | null {
    const need = PLANKS - heldId(snap, MY_ID.PLANK);
    if (need <= 0) return null;
    if (!snap.bankKnown) return scanBank;
    const banked = Math.min(need, bankedId(snap, MY_ID.PLANK));
    if (banked > 0) return { kind: 'withdraw', items: [{ name: 'Plank', id: MY_ID.PLANK, qty: banked }] };
    return { kind: 'grabGround', item: 'Plank', anchor: barbarianOutpostPlankSpawns()[0], waitIfMissing: true };
}

/** The boat's fare. */
export function fareStep(snap: QuestSnapshot): QuestStep | null {
    const held = heldId(snap, MY_ID.COINS);
    if (held >= BOAT_FARE) return null;
    if (!snap.bankKnown) return scanBank;
    const banked = bankedId(snap, MY_ID.COINS);
    if (held + banked < BOAT_FARE) return waitStep(`need ${BOAT_FARE} coins for Cyreg's boat`);
    return { kind: 'withdraw', items: [{ name: 'Coins', id: MY_ID.COINS, qty: Math.min(FARE_DRAW - held, banked) }] };
}

/** The druid pouch filled to `want` charges: the bank, Nature Spirit's grotto, the sickle's bloom, then the fill. */
export function pouchStep(snap: QuestSnapshot, want: number): QuestStep | null {
    if (heldId(snap, NS_ID.POUCH) >= want) return null;
    if (heldId(snap, NS_ID.POUCH) + heldId(snap, NS_ID.POUCH_EMPTY) === 0) {
        if (!snap.bankKnown) return scanBank;
        for (const id of [NS_ID.POUCH, NS_ID.POUCH_EMPTY]) {
            const n = bankedId(snap, id);
            if (n > 0) return { kind: 'withdraw', items: [{ name: 'Druid pouch', id, qty: id === NS_ID.POUCH ? n : 1 }] };
        }
        // Why: the grotto floor's empty pouch is Nature Spirit's own way back to a lost one.
        if ((snap.freeSlots ?? 1) < 1) return roomFor(1);
        return customStep('take a druid pouch from the grotto', replacePouch);
    }
    if (harvestHeld(snap) >= 3) return customStep('fill the druid pouch', fillPouch);
    if (heldId(snap, NS_ID.SICKLE_BLESSED) === 0) {
        // Why: the blessed sickle is untradeable, so a lost one is a plain sickle dipped in the grotto's water.
        return heldId(snap, NS_ID.SICKLE) > 0
            ? customStep('bless the sickle', blessSickle)
            : (sickleStep(snap) ?? customStep('bless the sickle', blessSickle));
    }
    const room = 3 - harvestHeld(snap) - (snap.freeSlots ?? 3);
    if (room > 0) return roomFor(room);
    if ((snap.prayer ?? BLOOM_MAX_COST) < BLOOM_MAX_COST) return customStep('recharge prayer at the Paterdomus altar', rechargePrayer);
    return customStep('bloom Mort Myre for the druid pouch', bloomWithSickle);
}

function roomFor(slots: number): QuestStep {
    return { kind: 'deposit', keep: [...MY_TOOLS], keepIds: MY_KEEP_IDS, room: slots, reason: 'room for the druid pouch' };
}

/** What the hound is fought with: nothing to do when one is wielded, else a pack or bank weapon Veliaf does not need. */
export function houndWeapon(snap: QuestSnapshot, stage: number): { wield?: MeleeWeapon; withdraw?: MeleeWeapon } | null {
    if (wieldedWeapon(snap)) return {};
    // Why: Veliaf counts the pack alone, so wielding one of his copies leaves him a weapon short.
    const spare = (w: MeleeWeapon): boolean => {
        const due = stage < MY_STAGE.CUTSCENE ? MY_WEAPONS.find(m => m.id === w.id)?.qty ?? 0 : 0;
        return heldId(snap, w.id) > due;
    };
    const held = wieldable(snap.attack ?? 1, questDone).find(spare);
    if (held) return { wield: held };
    const banked = bestBanked(snap);
    return banked ? { withdraw: banked } : null;
}

/** A sword the account can wield, from the Varrock shop Veliaf's swords come from. */
function shopSword(attack: number): { name: string; estGp: number } {
    const tier = attack >= 20 ? 'Mithril' : attack >= 10 ? 'Black' : attack >= 5 ? 'Steel' : 'Iron';
    const name = `${tier} sword`;
    return { name, estGp: ITEM_DB.find(item => item.name === name)?.cost ?? 1000 };
}

/** The step that arms the account for the hound; null once it is armed. */
export function houndWeaponStep(snap: QuestSnapshot, stage: number): QuestStep | null {
    const arms = houndWeapon(snap, stage);
    if (arms && !arms.wield && !arms.withdraw) return null;
    if (arms?.wield) return { kind: 'equip', item: arms.wield.name };
    if (!snap.bankKnown) return scanBank;
    if (arms?.withdraw) return { kind: 'withdraw', items: [{ name: arms.withdraw.name, id: arms.withdraw.id, qty: 1 }] };
    const sword = shopSword(snap.attack ?? 1);
    return { kind: 'buy', item: sword.name, qty: 1, shop: SWORD_SHOP, estGp: sword.estGp };
}

const POTION_DOSES: Readonly<Record<number, number>> = { 2434: 4, 139: 3, 141: 2, 143: 1 };

export function potionDoses(ids: ReadonlyMap<number, number> | undefined): number {
    return PRAYER_POTION_IDS.reduce((sum, id) => sum + (ids?.get(id) ?? 0) * (POTION_DOSES[id] ?? 0), 0);
}

export const potionsHeld = (snap: QuestSnapshot): number => PRAYER_POTION_IDS.reduce((sum, id) => sum + heldId(snap, id), 0);

/** The bar after the drinks before the fight: a dose while it is the slack or more under the top. */
export function toppedBar(points: number, level: number, doses: number): number {
    let bar = Math.min(points, level);
    for (let left = doses; left > 0 && bar < level - TOP_UP_SLACK + 1; left--) {
        bar = Math.min(bar + prayerDosePoints(level), level);
    }
    return bar;
}

// Why: an account that could pray handed the weapons over on a bar too low to raise the prayer and lost 76 hitpoints in 35 seconds.
/** Why Protect from Melee would not hold through the hound; null when it would, or when the account can't pray it. */
export function prayerShort(snap: QuestSnapshot): string | null {
    const level = snap.prayerLevel ?? 0;
    if (level < PROTECT_MELEE) return null;
    const points = snap.prayer ?? level;
    const doses = potionDoses(snap.invIds);
    if (toppedBar(points, level, doses) > level - TOP_UP_SLACK) return null;
    return `Protect from Melee would not hold through the Skeleton Hellhound: a bar of ${points} of ${level} and ${doses} doses in the pack`;
}

/** Prayer potions for an account that can pray Protect from Melee, when the bank has them. */
export function potionsStep(snap: QuestSnapshot): QuestStep | null {
    if ((snap.prayerLevel ?? 0) < PROTECT_MELEE || potionsHeld(snap) >= PRAYER_POTS || !snap.bankKnown) return null;
    const qty = Math.min(PRAYER_POTS - potionsHeld(snap), bankedId(snap, PRAYER_POTION_IDS[0]!));
    return qty > 0 ? { kind: 'withdraw', items: [{ name: PRAYER_POTION, id: PRAYER_POTION_IDS[0], qty }] } : null;
}

/** Rations for the hound when the pack is down to its last few bites. */
export function foodStep(snap: QuestSnapshot): QuestStep | null {
    if (bites(snap) >= MIN_BITES) return null;
    if (!snap.bankKnown) return scanBank;
    let missing = FOOD_ASK - bites(snap);
    const items: { name: string; id: number; qty: number }[] = [];
    for (const food of QUEST_FOOD_ITEMS) {
        const qty = Math.min(missing, bankedId(snap, food.id));
        if (qty <= 0) continue;
        items.push({ ...food, qty });
        missing -= qty;
        if (missing <= 0) break;
    }
    return items.length > 0 ? { kind: 'withdraw', items } : waitStep('no food in the bank for the Skeleton Hellhound');
}
