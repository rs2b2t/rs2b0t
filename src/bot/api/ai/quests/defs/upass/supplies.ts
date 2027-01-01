import { Equipment } from '../../../../equipment/Equipment.js';
import { QuestLoadout, questWornGear } from '../../gear.js';
import Tile from '../../../../../geometry/Tile.js';
import { UNBANKABLE_IDS } from '../../engine/room.js';
import { bankedName as bankedNamed, heldName as heldNamed } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { NO_PROGRESS_WARN } from '../../engine/watchdog.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '../../../../../data/itemIndex.js';
import { BOW_TIERS } from '../../../../../data/bows.js';
import { nearestSpade } from '../fishingcontest/areas.js';
import { KHAZARD_SHOP } from '../seaslug/areas.js';
import { PASS_ARROW_TARGET, UP_ITEM, UP_TILE, banked, carried, held, type UpassItem } from './areas.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, carriedRations, drawQuestRations } from '../../food.js';
import { Skills } from '../../../../skills/Skills.js';

export { PASS_ARROW_TARGET as ARROW_TARGET } from './areas.js';
// Why: the grid crossing and the orb corridor alone cost 8 lobsters, and the traps below are timer damage you walk into. Koftik, the paladins and Nilhoof give a dozen food between them, but as separate stacks that each take a slot, so the float covers the trapped stretches.
export const FOOD_TARGET = FOOD_FLOAT;

// Why: upass_bridge.rs2 gates the rope shot on oc_category = weapon_bow, which is 13 items. A crossbow is weapon_crossbow, fires bolts and must not qualify.

const BOWS = [...BOW_TIERS, { id: 2883, name: 'Ogre bow', level: 30 }];
export const BOW_IDS: ReadonlySet<number> = new Set(BOWS.map(i => i.id));

export function usableBows(ranged = 99): ReadonlySet<number> {
    return new Set(BOWS.filter(bow => bow.level <= ranged).map(bow => bow.id));
}

const firstBow = (ids: Iterable<[number, number]> | undefined, ranged?: number): number | null => {
    const usable = usableBows(ranged);
    for (const [id, n] of ids ?? []) {
        if (n > 0 && usable.has(id)) {
            return id;
        }
    }
    return null;
};

/** True once a bow is in the right hand, which is what `upass_bridge` reads. */
export function bowWorn(snap: QuestSnapshot): boolean {
    for (const id of snap.wornIds ?? []) {
        if (BOW_IDS.has(id)) {
            return true;
        }
    }
    return false;
}

export function emptyBowWorn(snap: QuestSnapshot): boolean {
    return bowWorn(snap) && ![...snap.wornIds ?? []].some(id => ITEMS_BY_ID.get(id)?.slot === 'quiver');
}

/** True once a bow is worn or carried, which is what the cave mouth waits for. */
export function bowCarried(snap: QuestSnapshot): boolean {
    return bowWorn(snap) || firstBow(snap.invIds, snap.ranged) !== null;
}

const AEMAD = { npc: 'Aemad', anchor: UP_TILE.AEMAD };
const LOWE = { npc: 'Lowe', anchor: UP_TILE.LOWE };

/** Rope is 18 base against Aemad's 1300 multiplier, a shortbow is 50 flat at Lowe's. Both carry headroom. */
const ROPE_GP = 40;
const BOW_GP = 100;

/** What a bank with no bow is sent to buy. */
const BOW_TO_BUY = UP_ITEM.SHORTBOW;

export function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: UP_TILE.ARDOUGNE_BANK };
}

export function withdraw(items: { name: string; id: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: UP_TILE.ARDOUGNE_BANK };
}

/** Draw `qty` of `item` from the bank, or null when the pack already holds enough. */
export function fromBank(snap: QuestSnapshot, item: UpassItem, qty: number): QuestStep | null {
    const have = carried(snap, item);
    if (have >= qty) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const stock = banked(snap, item);
    if (stock <= 0) {
        return null;
    }
    return withdraw([{ name: item.name, id: item.id, qty: Math.min(qty - have, stock) }]);
}

// Why: the pass has no bank or shop and every trip back out is the dungeon over again, so the kit is drawn in one go before the cave mouth.

/** Everything the pass consumes, in the order the quest reaches it. */
export const KIT: readonly {
    item: UpassItem;
    qty: number;
    reentryMin?: number;
    reason: string;
    /** Set only where a counter sells it, so a dry bank is not the end of the road. */
    shop?: { npc: string; anchor: Tile };
    unitGp?: number;
}[] = [
    // Why: `upass_rock_ropeswing` deletes the rope before it rolls agility, so a failed swing costs one and drops you in the swamp.
    { item: UP_ITEM.ROPE, qty: 3, reentryMin: 1, reason: 'the rock swing east, which eats one per attempt', shop: AEMAD, unitGp: ROPE_GP },
    { item: UP_ITEM.BRONZE_ARROW, qty: PASS_ARROW_TARGET, reentryMin: 1, reason: 'the fire arrow', shop: AEMAD, unitGp: 6 },
    { item: UP_ITEM.TINDERBOX, qty: 1, reason: 'lighting the cloth arrow and burning the tomb', shop: AEMAD, unitGp: 2 },
    // Why: from inside the slave cages the only reachable thing is the mud, `upass_mud` takes a spade and nothing else, and every route south to the unicorn is behind it.
    { item: UP_ITEM.SPADE, qty: 1, reason: 'the filled-in tunnel out of the slave cages' },
    { item: UP_ITEM.BUCKET, qty: 1, reason: "the dwarf brew for Iban's tomb", shop: KHAZARD_SHOP, unitGp: 5 },
    { item: UP_ITEM.LOBSTER, qty: FOOD_TARGET, reason: 'the demons, Kalrag and the trap falls' }
];

export function canBuyPassSupplies(count: (name: string) => number): boolean {
    const hasBow = BOWS.some(item => count(item.name) > 0);
    let gp = hasBow ? 0 : BOW_GP;
    for (const { item, qty, unitGp } of KIT) {
        if (unitGp) gp += Math.max(0, qty - count(item.name)) * unitGp;
    }
    return count(UP_ITEM.COINS.name) >= gp;
}

export const KEEP_IDS: readonly number[] = [
    ...Object.values(UP_ITEM).map(item => item.id),
    ...QUEST_FOOD_ITEMS.map(item => item.id), ...BOW_IDS
];

// Why: the buy step tops the purse up itself, so a buy emitted with no coins walks to a counter it can't pay and retries there; falling through reaches the shortfall stop.

/** True when pack and bank between them cover the asking price. */
function canAfford(snap: QuestSnapshot, gp: number): boolean {
    return held(snap, UP_ITEM.COINS) + banked(snap, UP_ITEM.COINS) >= gp;
}

export function ropeShop(snap: QuestSnapshot, aemad: typeof AEMAD) {
    if (!snap.tile) return aemad;
    const stalled = snap.noProgress >= NO_PROGRESS_WARN && aemad.anchor.distanceTo(snap.tile) <= 3;
    return stalled || KHAZARD_SHOP.anchor.distanceTo(snap.tile) <= 3 ? KHAZARD_SHOP : aemad;
}

/** Buy the shortfall. Null when nothing is missing, or when there are no coins to pay with. */
function buyAt(
    snap: QuestSnapshot,
    item: UpassItem,
    qty: number,
    shop: { npc: string; anchor: Tile },
    unitGp: number
): QuestStep | null {
    const missing = qty - carried(snap, item);
    const gp = missing * unitGp;
    if (missing <= 0 || !canAfford(snap, gp)) {
        return null;
    }
    if (item.id === UP_ITEM.ROPE.id) shop = ropeShop(snap, shop);
    return { kind: 'buy', item: item.name, qty: missing, shop, estGp: gp, bank: UP_TILE.ARDOUGNE_BANK };
}

/** Withdraw whichever bow the bank holds, else buy one. Null once a bow is worn or carried. */
function sourceBow(snap: QuestSnapshot): QuestStep | null {
    if (bowCarried(snap)) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const stocked = firstBow(snap.bankIds, snap.ranged);
    if (stocked !== null) {
        return withdraw([{ name: ITEMS_BY_ID.get(stocked)?.name ?? BOW_TO_BUY.name, id: stocked, qty: 1 }]);
    }
    return buyAt(snap, BOW_TO_BUY, 1, LOWE, BOW_GP);
}

/** The next missing piece of kit, or null once the pack is ready to go underground. */
export function sourceKit(snap: QuestSnapshot, reentry = false): QuestStep | null {
    for (const { item, qty, reentryMin, shop, unitGp } of KIT) {
        if (reentry && reentryMin !== undefined && carried(snap, item) >= reentryMin) continue;
        if (item.id === UP_ITEM.LOBSTER.id) {
            const food = drawQuestRations(snap, qty, UP_TILE.ARDOUGNE_BANK);
            if (food) return food;
            continue;
        }
        const step = fromBank(snap, item, qty);
        if (step) {
            return step;
        }
        if (item.id === UP_ITEM.SPADE.id && carried(snap, item) < qty) {
            return { kind: 'grabGround', item: item.name, anchor: nearestSpade(snap.tile), waitIfMissing: true };
        }
        if (shop && unitGp !== undefined) {
            const bought = buyAt(snap, item, qty, shop, unitGp);
            if (bought) {
                return bought;
            }
        }
    }
    return sourceBow(snap);
}

/** Free slots the bridge and the shop want: the damp cloth, the wrapped arrow and the change. */
const ROPE_ROOM = 3;

/** Ropes that see nineteen accounts in twenty over the swing, or 0 where the kit's three do. */
function swingRopes(): number {
    const agility = Skills.level('agility');
    if (agility < 1 || agility >= 30) return 0;
    return agility < 10 ? 6 : agility < 20 ? 5 : 4;
}

// Why: the swing fails three times in five at Agility 1, and an account out of ropes has no way east. They are packed last, as food and runes that found no room would keep it out of the pass.
/** The step that packs ropes past the kit's three on a low Agility level; null when there are enough of them, or no room. */
export function spareRopes(snap: QuestSnapshot): QuestStep | null {
    const room = Math.max(0, (snap.freeSlots ?? 0) - ROPE_ROOM);
    const qty = Math.min(swingRopes(), carried(snap, UP_ITEM.ROPE) + room);
    return fromBank(snap, UP_ITEM.ROPE, qty) ?? buyAt(snap, UP_ITEM.ROPE, qty, AEMAD, ROPE_GP);
}

/** What the kit is still short of, for the stop message. */
export function kitShortfall(snap: QuestSnapshot, reentry = false): string[] {
    const kit = reentry ? KIT.map(supply => ({ ...supply, qty: supply.reentryMin ?? supply.qty })) : KIT;
    const have = (item: UpassItem) => item.id === UP_ITEM.LOBSTER.id ? carriedRations(snap) : carried(snap, item);
    const short = kit.filter(({ item, qty }) => have(item) < qty)
        .map(({ item, qty, reason }) => `${qty}x ${item.id === UP_ITEM.LOBSTER.id ? 'food' : item.name} (${reason}), have ${have(item)}`);
    if (!bowCarried(snap)) {
        short.push('a bow we can wield to fire at the bridge stay rope');
    }
    return short;
}

export function needsEquip(snap: QuestSnapshot, item: UpassItem): boolean {
    return held(snap, item) > 0;
}

// Why: the pass is fought through: 3 paladins at level 62 for their crests, 3 demons for their amulets and Kalrag for the blood. The bow is for one arrow at a rope, so descending in what the fire arrow left on is descending unarmed.

const TIERS = ['dragon', 'rune', 'adamant', 'mithril', 'black', 'steel', 'iron', 'bronze'] as const;

// Why: "Dragon dagger(p)" ends in the poison suffix, so an endsWith test on the kind misses it. Poisoned dagger(p) has no tier word at all.
const POISON = /\(p\+*\)$/;
const POISONS = ['', '(p)', '(p+)', '(p++)'] as const;

const baseName = (name: string): string => name.replace(POISON, '').trimEnd();

const GEAR_SLOTS: readonly { slot: string; kinds: readonly string[] }[] = [
    { slot: 'weapon', kinds: ['scimitar', 'longsword', 'battleaxe', 'sword', 'mace', 'dagger'] },
    { slot: 'body', kinds: ['platebody', 'chainbody'] },
    { slot: 'legs', kinds: ['platelegs', 'plateskirt'] },
    { slot: 'helm', kinds: ['full helm', 'med helm'] },
    { slot: 'shield', kinds: ['kiteshield', 'sq shield'] }
];

/** Refusals are silent, `equip` returns false, so a re-picked piece would burn the run. */
const unwearable = new Set<string>();

function wearingSlot(snap: QuestSnapshot, kinds: readonly string[]): boolean {
    for (const name of snap.worn) {
        if (kinds.some(kind => baseName(name).endsWith(kind))) {
            return true;
        }
    }
    return false;
}

function bestInBank(snap: QuestSnapshot, kinds: readonly string[]): string | null {
    for (const tier of TIERS) {
        for (const kind of kinds) {
            for (const poison of POISONS) {
                const name = `${tier} ${kind}${poison}`;
                if (unwearable.has(name)) {
                    continue;
                }
                if (bankedNamed(snap, name) > 0 || heldNamed(snap, name) > 0) {
                    return name[0]!.toUpperCase() + name.slice(1);
                }
            }
        }
    }
    return null;
}

/** A declared loadout is taken literally; declaring nothing takes the best tier the bank holds. */
export function plannedGear(snap: QuestSnapshot, slots: 'all' | 'weapon' = 'all'): string[] {
    if (slots === 'weapon' && meleeArmed(snap)) return [];
    const weapon = QuestLoadout.current?.worn.righthand;
    const declared = slots === 'weapon' ? (weapon ? [weapon] : []) : Object.values(questWornGear(snap));
    if (declared.length > 0) {
        return declared.filter(name => !unwearable.has(name.toLowerCase()) && !snap.worn.has(name.toLowerCase()));
    }
    const out: string[] = [];
    for (const { slot, kinds } of GEAR_SLOTS) {
        if (slots === 'weapon' && slot !== 'weapon') continue;
        if (wearingSlot(snap, kinds)) {
            continue;
        }
        const pick = bestInBank(snap, kinds);
        if (pick) {
            out.push(pick);
        }
    }
    return out;
}

export function plannedGearIds(snap: QuestSnapshot): number[] {
    return plannedGear(snap).flatMap(name => {
        const matches = ITEMS_BY_NAME.get(name.toLowerCase());
        return matches?.length === 1 ? [matches[0].id] : [];
    });
}

export function bridgeDeposit(snap: QuestSnapshot, room: number): QuestStep | null {
    const keepIds = new Set([...KEEP_IDS, ...UNBANKABLE_IDS, ...plannedGearIds(snap)]);
    const weapon = packWeapon(snap);
    if (weapon) {
        for (const item of ITEMS_BY_NAME.get(weapon) ?? []) keepIds.add(item.id);
    }
    if (![...snap.invIds ?? []].some(([id, qty]) => qty > 0 && !keepIds.has(id))) return null;
    return { kind: 'deposit', bank: UP_TILE.ARDOUGNE_BANK, room, keep: [], keepIds: [...keepIds] };
}

/** Draw and wear the melee kit; refusals are shed. */
export function wearGear(snap: QuestSnapshot, slots: 'all' | 'weapon' = 'all'): QuestStep | null {
    const names = plannedGear(snap, slots);
    if (!snap.bankKnown && (names.length > 0 || !meleeCarried(snap))) {
        return scanBank();
    }
    if (names.length === 0) {
        return null;
    }
    const toDraw = names.filter(name => heldNamed(snap, name) === 0 && bankedNamed(snap, name) > 0);
    if (slots === 'all' && snap.freeSlots !== undefined && snap.freeSlots < toDraw.length) {
        return {
            kind: 'deposit', bank: UP_TILE.ARDOUGNE_BANK, room: toDraw.length,
            keep: names, exactKeep: true, keepIds: [...KEEP_IDS, ...UNBANKABLE_IDS]
        };
    }
    if (toDraw.length > 0) {
        return {
            kind: 'withdraw',
            bank: UP_TILE.ARDOUGNE_BANK,
            items: toDraw.map(name => ({ name, qty: 1 }))
        };
    }
    return {
        kind: 'custom',
        name: `wear ${names.join(', ')}`,
        run: async log => {
            for (const name of names) {
                if (Equipment.contains(name) || (await Equipment.equip(name))) {
                    continue;
                }
                log(`cannot wear ${name}, level or quest requirement; leaving it behind`);
                unwearable.add(name.toLowerCase());
            }
            return true;
        }
    };
}

const WEAPON_KINDS = GEAR_SLOTS[0]!.kinds;
const ARMOUR_SLOTS = GEAR_SLOTS.filter(({ slot }) => slot !== 'weapon' && slot !== 'shield');

/** True once a melee weapon is on; the bow doesn't count. */
export function meleeArmed(snap: QuestSnapshot): boolean {
    return wearingSlot(snap, WEAPON_KINDS);
}

/** True once a melee weapon is on or in the pack, which is what the cave mouth waits for. */
export function meleeCarried(snap: QuestSnapshot): boolean {
    return meleeArmed(snap) || packWeapon(snap) !== null;
}

function packWeapon(snap: QuestSnapshot): string | null {
    return packGear(snap, [{ kinds: WEAPON_KINDS }]);
}

function packGear(snap: QuestSnapshot, slots: readonly { kinds: readonly string[] }[]): string | null {
    for (const { kinds } of slots) {
        if (wearingSlot(snap, kinds)) {
            continue;
        }
        for (const name of snap.inv.keys()) {
            if (kinds.some(kind => baseName(name).endsWith(kind)) && !unwearable.has(name)) {
                return name;
            }
        }
    }
    return null;
}

// Why: `armFireArrow` puts the shortbow in the right hand and the melee weapon in the pack, and nothing after the bridge takes it back out. Armour in the pack is the same plus 5 slots the orb sweep needs, so the full set goes on.

// Why: a rune platebody wants Dragon Slayer, and `equip` answers a refusal and a miss the same way, false, so a plain equip step would retry forever. The piece is written off and the step still succeeds.

export function drawGear(snap: QuestSnapshot, slots: 'all' | 'weapon' | 'armour' = 'all'): QuestStep | null {
    const name = slots === 'weapon' ? packWeapon(snap) : packGear(snap, slots === 'armour' ? ARMOUR_SLOTS : GEAR_SLOTS);
    if (name === null) {
        return null;
    }
    return {
        kind: 'custom',
        name: `wear ${name}`,
        run: async log => {
            if (Equipment.contains(name) || (await Equipment.equip(name))) {
                return true;
            }
            log(`cannot wear ${name}, level or quest requirement; carrying it and moving on`);
            unwearable.add(name);
            return true;
        }
    };
}
