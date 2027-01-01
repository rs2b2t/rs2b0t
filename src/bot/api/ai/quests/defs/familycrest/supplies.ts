import { QUEST_FOOD_ITEMS, QUEST_RATIONS } from '../../food.js';
import { ESCAPE_JEWELLERY } from '../../fight/escape.js';
import { questPickaxe } from '../../pickaxe.js';
import { Skills } from '../../../../skills/Skills.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { planItemFromBank } from '../../engine/provisioning.js';
import { packHolders, roomDepositFrees } from '../../engine/room.js';
import { bankedName, cachedBankId as banked, heldId as held, heldName, wornId as worn } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { foeByNpc, foePerAttack } from '../../fight/melee.js';
import { fightAccount } from '../../fight/plan.js';
import { PROTECT_LEVEL } from '../../prayer.js';
import { ANTIPOISON_IDS, DUEL_RING_IDS, FC_BANK, FC_ID, FC_ITEM, FC_SHOP } from './areas.js';
import type Tile from '../../../../../geometry/Tile.js';
import { bestBanked, bestHeld, packWeapon, wieldedWeapon } from '../../weapons.js';

export { banked, bankedName, held, heldName, worn };

export interface FcItem {
    id: number;
    name: string;
}

/** Server gates from the quest journal. */
export const FC_OFFICIAL_SKILLS = {
    mining: 40,
    crafting: 40,
    smithing: 40,
    magic: 59
} as const;


/** Disjoint from Caleb's 5 fish, so Sustain can't eat the quest. */
export const FC_FOODS = QUEST_RATIONS.filter(name => !['Tuna', 'Bass', 'Salmon', 'Shrimps', 'Swordfish'].includes(name));
export const FOOD_WITHDRAW = 10;

const HELLHOUND = foeByNpc(49)!;
// Why: at Mining 40 a gold rock gives way to a steel pickaxe after 44 ticks on average, and a hound that notices the account bites until it leaves the room.
const GOLD_TICKS = 88;
const GOLD_MARGIN = 1.5;
/** Prayer points that hold Protect from Melee over both rocks. */
const GOLD_POINTS = 25;

/** One cast of each blast, with allowance for splashes on def 173. */
const RUNE_BUY = {
    air: 600,
    water: 200,
    earth: 200,
    fire: 250,
    death: 60
} as const;

// Why: a `buy` step withdraws this much when the pack is under it, so each estimate stays under the leg's coin float or every purchase walks back to a bank.

// Per-purchase coin estimates.
export const RUNE_GP = 25_000;
export const MOULD_GP = 1000;
export const RUBY_GP = 12_000;
export const ANTIPOISON_GP = 2000;

export const CALEB_FISH: readonly FcItem[] = [
    { id: FC_ID.SWORDFISH, name: FC_ITEM.SWORDFISH },
    { id: FC_ID.BASS, name: FC_ITEM.BASS },
    { id: FC_ID.TUNA, name: FC_ITEM.TUNA },
    { id: FC_ID.SALMON, name: FC_ITEM.SALMON },
    { id: FC_ID.SHRIMP, name: FC_ITEM.SHRIMP }
];

export const BLAST_RUNES: readonly { item: FcItem; qty: number }[] = [
    { item: { id: FC_ID.AIR_RUNE, name: FC_ITEM.AIR_RUNE }, qty: RUNE_BUY.air },
    { item: { id: FC_ID.WATER_RUNE, name: FC_ITEM.WATER_RUNE }, qty: RUNE_BUY.water },
    { item: { id: FC_ID.EARTH_RUNE, name: FC_ITEM.EARTH_RUNE }, qty: RUNE_BUY.earth },
    { item: { id: FC_ID.FIRE_RUNE, name: FC_ITEM.FIRE_RUNE }, qty: RUNE_BUY.fire },
    { item: { id: FC_ID.DEATH_RUNE, name: FC_ITEM.DEATH_RUNE }, qty: RUNE_BUY.death }
];

// Why: reference and test material only; as a provisioning threshold the teleport kit alone clears it and the fight runs dry after 6 Fire Blasts.

// One cast of every blast.
export const BLAST_MINIMUM: readonly { item: FcItem; qty: number }[] = [
    { item: { id: FC_ID.AIR_RUNE, name: FC_ITEM.AIR_RUNE }, qty: 13 },
    { item: { id: FC_ID.WATER_RUNE, name: FC_ITEM.WATER_RUNE }, qty: 3 },
    { item: { id: FC_ID.EARTH_RUNE, name: FC_ITEM.EARTH_RUNE }, qty: 4 },
    { item: { id: FC_ID.FIRE_RUNE, name: FC_ITEM.FIRE_RUNE }, qty: 5 },
    { item: { id: FC_ID.DEATH_RUNE, name: FC_ITEM.DEATH_RUNE }, qty: 4 }
];

export function heldAntipoison(snap: QuestSnapshot): number {
    return ANTIPOISON_IDS.reduce((sum, id) => sum + held(snap, id), 0);
}

export function bankedAntipoison(snap: QuestSnapshot): FcItem | null {
    for (const id of ANTIPOISON_IDS) {
        if (banked(snap, id) > 0) {
            return { id, name: `Antipoison(${id === FC_ID.ANTIPOISON_4 ? 4 : id === FC_ID.ANTIPOISON_3 ? 3 : id === FC_ID.ANTIPOISON_2 ? 2 : 1})` };
        }
    }
    return null;
}

export function hasPickaxe(snap: QuestSnapshot): boolean {
    return !!questPickaxe(snap, { carriedOnly: true });
}



export function hasWeapon(snap: QuestSnapshot): boolean {
    return bestHeld(snap) !== null;
}

export function bestBankWeapon(snap: QuestSnapshot): FcItem | null {
    return bestBanked(snap);
}

// Why: `hasWeapon` is satisfied by a scimitar in the pack, hence the separate `worn` check; null covers both wielded and none anywhere, since Chronozon dies to the blasts and an unarmed fight is only slow.

/** Equip a melee weapon when one is held or banked, or null. */
export function wieldWeapon(snap: QuestSnapshot, bank?: Tile): QuestStep | null {
    if (wieldedWeapon(snap)) {
        return null;
    }
    const inPack = packWeapon(snap);
    if (inPack) {
        return { kind: 'equip', item: inPack.name };
    }
    if (!snap.bankKnown) {
        return scanBank(bank);
    }
    const fromTheBank = bestBankWeapon(snap);
    return fromTheBank ? fromBank(snap, fromTheBank, 1, bank) : null;
}

// Why: air covers Camelot (5) and the strike half of the others, law is the limit at 1 or 2 a hop, and the quest takes about 10 hops; unused runes come home.

// Runes the standard-spellbook hops need, and how many to carry.
export const TELEPORT_KIT: readonly { item: FcItem; qty: number }[] = [
    { item: { id: FC_ID.LAW_RUNE, name: FC_ITEM.LAW_RUNE }, qty: 30 },
    { item: { id: FC_ID.AIR_RUNE, name: FC_ITEM.AIR_RUNE }, qty: 150 },
    { item: { id: FC_ID.FIRE_RUNE, name: FC_ITEM.FIRE_RUNE }, qty: 30 },
    { item: { id: FC_ID.WATER_RUNE, name: FC_ITEM.WATER_RUNE }, qty: 30 }
];

/** Aubury's rune stock, everything in the kit except law. */
const AUBURY_STOCKS: ReadonlySet<number> = new Set([FC_ID.AIR_RUNE, FC_ID.FIRE_RUNE, FC_ID.WATER_RUNE]);

/** Global `navTeleports`; the nav layer consults the same setting per walk. */
const navTeleportsOn = (): boolean => Traversal.teleportsEnabled();

function heldDuelRing(snap: QuestSnapshot): number {
    return DUEL_RING_IDS.reduce((sum, id) => sum + held(snap, id), 0);
}

// Why: A* only injects a teleport the live inventory can afford and nothing else here carries law, so this is what lets it plan a hop at all.
// Why: one bank trip: Camelot lands 71 tiles from Caleb against a 379-cost walk, and the duel ring 73 from the Al Kharid furnace against about 600 from Witchaven; no runes banked means walking.

/** Carry the teleport kit when nav teleports are on and the bank can pay for it. */
export function teleportKitTopUp(snap: QuestSnapshot, bank?: Tile): QuestStep | null {
    return navTeleportsOn() ? teleportKitPlan(snap, bank) : null;
}

/** {@link teleportKitTopUp} without the settings read, so it is testable. */
export function teleportKitPlan(snap: QuestSnapshot, bank?: Tile): QuestStep | null {
    // Why: both halves are tested up front; keyed on law alone it stopped before the air, on runes alone before the ring.
    const runesShort = TELEPORT_KIT.some(want => held(snap, want.item.id) < Math.ceil(want.qty / 3));
    const ringShort = heldDuelRing(snap) === 0;
    if (!runesShort && !ringShort) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank(bank);
    }

    // Why: law is Magic Guild and Mage Arena stock only, so a bank without it is normal and the spell hops stay off.
    if (runesShort && banked(snap, TELEPORT_KIT[0]!.item.id) > 0) {
        for (const want of TELEPORT_KIT) {
            const step = fromBank(snap, want.item, want.qty, bank);
            if (step) {
                return step;
            }
            // Why: Aubury stocks air, fire and water 20 tiles from the Varrock East booth, so only law has to come from the bank.
            if (held(snap, want.item.id) < Math.ceil(want.qty / 3) && AUBURY_STOCKS.has(want.item.id)) {
                return { kind: 'buy', item: want.item.name, qty: want.qty, shop: FC_SHOP.AUBURY, estGp: RUNE_GP };
            }
        }
    }

    // Independent of the runes: the ring reaches Al Kharid, which no spell on this book can (Ardougne teleport needs Plague City).
    if (ringShort) {
        const ring = DUEL_RING_IDS.find(id => banked(snap, id) > 0);
        if (ring !== undefined) {
            return withdraw([{ name: 'Ring of dueling', id: ring, qty: 1 }], bank);
        }
    }
    return null;
}

function bestBankFood(snap: QuestSnapshot): string | null {
    return FC_FOODS.find(f => bankedName(snap, f) > 0) ?? null;
}

export function heldFood(snap: QuestSnapshot): number {
    return FC_FOODS.reduce((sum, f) => sum + heldName(snap, f), 0);
}

export function scanBank(bank?: Tile): QuestStep {
    return { kind: 'scanBank', bank };
}

export function withdraw(items: { name: string; qty: number; id?: number }[], bank?: Tile): QuestStep {
    return { kind: 'withdraw', items, bank };
}

// Why: `null` covers both "already carried" and "the bank cannot help", and the caller decides whether that is a shop trip or a park.

/** Withdraw a shortfall when the bank has it. */
export function fromBank(snap: QuestSnapshot, item: FcItem, qty = 1, bank?: Tile): QuestStep | null {
    const plan = planItemFromBank(snap, item, qty);
    if (plan === 'scanBank') return scanBank(bank);
    return plan ? withdraw([plan], bank) : null;
}

export function buy(item: FcItem, qty: number, shop: { npc: string; anchor: Tile }, estGp: number): QuestStep {
    return { kind: 'buy', item: item.name, qty, shop, estGp };
}

export const CREST_PART_IDS: readonly number[] = [
    FC_ID.CREST_FROM_CALEB,
    FC_ID.CREST_FROM_AVAN,
    FC_ID.CREST_FROM_CHRONOZON
];

export const CREST_KEEP_IDS: readonly number[] = [...CREST_PART_IDS, FC_ID.FAMILY_CREST];

export function deposit(keep: string[], bank?: Tile): QuestStep {
    return { kind: 'deposit', keep, keepIds: CREST_KEEP_IDS, bank };
}

/** Coin float carried for tolls, ship fares and shop trips. */
const COIN_CARRY = 100_000;

export function coinTopUp(snap: QuestSnapshot, want = COIN_CARRY, bank?: Tile): QuestStep | null {
    const have = heldName(snap, FC_ITEM.COINS);
    if (have >= want / 2) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank(bank);
    }
    const inBank = bankedName(snap, FC_ITEM.COINS);
    if (inBank <= 0) {
        return null;
    }
    return withdraw([{ name: FC_ITEM.COINS, id: FC_ID.COINS, qty: Math.min(want - have, inBank) }], bank);
}

/** Bites for the gold room, whose hellhounds are outlasted or prayed against but not fought. */
export function goldRations(snap: QuestSnapshot): number {
    const me = fightAccount(snap, HELLHOUND);
    const prayed = (snap.prayerLevel ?? 1) >= PROTECT_LEVEL.melee && (snap.prayer ?? 0) >= GOLD_POINTS;
    if (!me || prayed) return FOOD_WITHDRAW;
    const loss = foePerAttack(HELLHOUND, me.fighter) * GOLD_TICKS / HELLHOUND.attackTicks;
    const bites = Math.ceil(loss * GOLD_MARGIN / foodHealAmount(bestBankFood(snap) ?? 'Lobster'));
    return Math.max(FOOD_WITHDRAW, Math.min(bites, heldFood(snap) + (snap.freeSlots ?? 0)));
}

export function foodTopUp(snap: QuestSnapshot, want = FOOD_WITHDRAW, bank?: Tile): QuestStep | null {
    if (heldFood(snap) >= Math.ceil(want / 2)) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank(bank);
    }
    const food = bestBankFood(snap);
    if (!food) {
        return null;
    }
    const take = Math.min(want - heldFood(snap), bankedName(snap, food));
    return take > 0 ? withdraw([{ name: food, qty: take }], bank) : null;
}

/** Food the gold mine leg carries past its hellhounds. */
const MINE_FOOD = 10;

/** The spells' runes: with the jewellery they are the way out of the mine, so no deposit in front of it takes them. */
const TELEPORT_RUNES: readonly number[] = [FC_ID.LAW_RUNE, FC_ID.AIR_RUNE, FC_ID.WATER_RUNE, FC_ID.EARTH_RUNE, FC_ID.FIRE_RUNE];
const STACKS: ReadonlySet<number> = new Set([...TELEPORT_RUNES, FC_ID.DEATH_RUNE, FC_ID.COINS]);
const MINE_FOOD_IDS: readonly number[] = QUEST_FOOD_ITEMS.filter(food => FC_FOODS.includes(food.name)).map(food => food.id);

const MINE_KEEP: readonly number[] = [
    ...CREST_KEEP_IDS, ...TELEPORT_RUNES, ...ESCAPE_JEWELLERY.map(jewel => jewel.id), ...MINE_FOOD_IDS, FC_ID.COINS,
    FC_ID.PERFECT_GOLD_ORE, FC_ID.PERFECT_GOLD_BAR, FC_ID.PERFECT_RUBY_RING, FC_ID.PERFECT_RUBY_NECKLACE,
    FC_ID.RING_MOULD, FC_ID.NECKLACE_MOULD, FC_ID.RUBY, FC_ID.UNCUT_RUBY, FC_ID.CHISEL
];

// Why: a rock answers a full pack with a box and no ore, so a pack with no slots spent ten minutes of swings among the hellhounds for nothing.

/** Bank what the gold mine does not use while the pack lacks slots for `ore` more and for the kit still to be drawn; null when there is room, or food to eat for it. */
export function goldMineRoom(snap: QuestSnapshot, ore: number): QuestStep | null {
    const free = snap.freeSlots;
    const food = heldFood(snap);
    const draws = (hasPickaxe(snap) ? 0 : 1) + (hasWeapon(snap) ? 0 : 1) + (food < MINE_FOOD / 2 ? MINE_FOOD - food : 0);
    if (free === undefined || free >= ore + draws) {
        return null;
    }
    const tools = [questPickaxe(snap, { carriedOnly: true })?.id, bestHeld(snap)?.id].filter(id => id !== undefined);
    const keepIds = [...MINE_KEEP, ...tools];
    const roomKeep = { foods: MINE_FOOD_IDS, foodFloor: MINE_FOOD };
    if (roomDepositFrees(snap, keepIds, roomKeep, id => STACKS.has(id)) > 0) {
        return { kind: 'deposit', keep: [], keepIds, room: ore + draws, roomKeep, bank: LEG_BANK.mine, reason: 'room for the perfect gold ore' };
    }
    return free === 0 && food === 0
        ? { kind: 'wait', reason: `no slot for the perfect gold ore and no food to eat for one: ${packHolders(snap.inv)}` }
        : null;
}

/** Bank stand nearest each leg, this quest is spread over 4 kingdoms. */
export const LEG_BANK = {
    start: FC_BANK.VARROCK_EAST,
    caleb: FC_BANK.CATHERBY,
    alkharid: FC_BANK.AL_KHARID,
    /** The mine is at Witchaven, but the furnace, moulds and Avan are all here. */
    gold: FC_BANK.AL_KHARID,
    /** Nearest bank to the Witchaven ladder, for the kit the mine itself needs. */
    mine: FC_BANK.ARDOUGNE_EAST,
    boot: FC_BANK.FALADOR_EAST,
    // Why: Aubury is 19 tiles from the Varrock East booth and 160 from Edgeville's, and the Jolly Boar Inn is closer to Varrock East too.
    chronozon: FC_BANK.VARROCK_EAST
} as const;

export const SHOP = FC_SHOP;

export function warnFamilyCrestReadiness(): string | null {
    const have = {
        mining: Skills.level('mining'),
        crafting: Skills.level('crafting'),
        smithing: Skills.level('smithing'),
        magic: Skills.level('magic')
    };

    const missing: string[] = [];
    for (const [skill, need] of Object.entries(FC_OFFICIAL_SKILLS)) {
        const n = have[skill as keyof typeof have] ?? 1;
        if (n < need) {
            missing.push(`${skill} ${n}/${need}`);
        }
    }
    if (missing.length > 0) {
        return `official skill reqs not met (${missing.join(', ')}) — Fire Blast and the perfect-gold jewellery will both refuse`;
    }
    return null;
}
