import { foodPoolHeal } from '../../fight/model.js';
import { QuestFood } from '../../food.js';
import { questPickaxe } from '../../pickaxe.js';
import { customStep, prepareItem, waitStep } from '../../engine/questSteps.js';
import { BANK_SLOTS, UNBANKABLE_IDS } from '../../engine/room.js';
import { Skills } from '../../../../skills/Skills.js';
import { LQ_ID, LQ_TILE } from '../legends/areas.js';
import { smeltGoldBar } from '../legends/gather.js';
import { onKaramja } from '../tbwt/areas.js';
import { NO_PROGRESS_WARN } from '../../engine/watchdog.js';
import { KHAZARD_SHOP } from '../seaslug/areas.js';
import Tile from '../../../../../geometry/Tile.js';
import { cachedBankId as banked, heldId as held, inventoryAndBankCount as owned } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { WT_ITEM, WT_TILE, type WatchtowerItem } from './areas.js';
import { bankSurplus, clearSpace, fitSupplies, foodCount, foodNames, phaseItems, QUEST_RATION } from './loadout.js';
import { watchtowerArea } from './areas.js';
import { visitFood } from './visit.js';

export { banked, held, owned };

// Why: every shop here was read out of the engine's own configs.
export const ARDOUGNE_ADVENTURER = { npc: 'Aemad', anchor: new Tile(2613, 3294, 0) };
export const MAGIC_GUILD = { npc: 'Magic Store owner', anchor: new Tile(2595, 3087, 1) };
export const OGRE_HERBLORE = { npc: 'Ogre merchant', anchor: new Tile(2528, 3048, 0) };

// Shop asking prices run above the obj cost, so each of these leaves headroom.
const ROPE_PRICE = 60;
const DEATH_RUNE_PRICE = 120;
const VIAL_PRICE = 20;
const PESTLE_PRICE = 40;
const PICKAXE_PRICE = 60;

/** Tolls and shop money the quest runs on. */
const KIT_COINS = 2000;

export function withdrawFrom(items: { name: string; id?: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: WT_TILE.YANILLE_BANK };
}

export function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: WT_TILE.YANILLE_BANK };
}

/** Bank first, then shop. Null once the pack already holds enough. */
export function source(
    snap: QuestSnapshot,
    item: WatchtowerItem,
    qty: number,
    shop: { npc: string; anchor: Tile },
    unitGp: number
): QuestStep | null {
    if (held(snap, item.id) >= qty) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const missing = qty - held(snap, item.id);
    const inBank = banked(snap, item.id);
    if (inBank > 0) {
        return withdrawFrom([{ name: item.name, id: item.id, qty: Math.min(missing, inBank) }]);
    }
    return { kind: 'buy', item: item.name, qty: missing, shop, estGp: missing * unitGp };
}

export function bankOnly(snap: QuestSnapshot, item: WatchtowerItem, qty: number = 1): QuestStep | null {
    if (held(snap, item.id) >= qty) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const inBank = banked(snap, item.id);
    if (inBank > 0) {
        return withdrawFrom([{ name: item.name, id: item.id, qty: Math.min(qty - held(snap, item.id), inBank) }]);
    }
    return prepareItem(item.name, qty);
}

export function sourceGateBar(snap: QuestSnapshot, refused: boolean): QuestStep | null {
    const bar = bankOnly(snap, WT_ITEM.GOLD_BAR);
    if (bar?.kind !== 'wait') return bar;
    if (!refused) return null;
    const ids = new Set([...snap.bankIds?.keys() ?? [], ...snap.wornIds ?? []]);
    for (const id of snap.invIds?.keys() ?? []) if (!UNBANKABLE_IDS.has(id)) ids.add(id);
    if (ids.size <= BANK_SLOTS || Skills.effective('smithing') < 40) return bar;
    if (held(snap, LQ_ID.GOLD_ORE)) return customStep('smelt a gold bar at the Ardougne furnace', smeltGoldBar);
    const free = snap.freeSlots ?? 0;
    if (free < 3) return bar;
    if (banked(snap, LQ_ID.GOLD_ORE)) return withdrawFrom([{ name: 'Gold ore', id: LQ_ID.GOLD_ORE, qty: 1 }]);
    const fare = onKaramja(snap.tile) ? 30 : 60;
    if ((snap.mining ?? 0) < 40 || held(snap, WT_ITEM.COINS.id) < fare) return bar;
    const pick = questPickaxe(snap);
    if (!pick || (!pick.carried && free < 4)) return bar;
    if (!pick.carried) return withdrawFrom([{ name: pick.name, id: pick.id, qty: 1 }]);
    return { kind: 'mineRock', rock: 'Gold', item: 'Gold ore', qty: 1, anchor: LQ_TILE.GOLD_ROCKS };
}

export function sourceCoins(snap: QuestSnapshot, want: number): QuestStep | null {
    if (held(snap, WT_ITEM.COINS.id) >= want) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const available = banked(snap, WT_ITEM.COINS.id);
    if (available <= 0) {
        return waitStep(`need ${want} gp for Gu'Tanoth tolls and shops`);
    }
    return withdrawFrom([{ name: WT_ITEM.COINS.name, id: WT_ITEM.COINS.id, qty: Math.min(want - held(snap, WT_ITEM.COINS.id), available) }]);
}

export function sourceRope(snap: QuestSnapshot): QuestStep | null {
    const stalled = snap.noProgress >= NO_PROGRESS_WARN && snap.tile && ARDOUGNE_ADVENTURER.anchor.distanceTo(snap.tile) <= 3;
    const atKhazard = snap.tile && KHAZARD_SHOP.anchor.distanceTo(snap.tile) <= 3;
    return source(snap, WT_ITEM.ROPE, 1, stalled || atKhazard ? KHAZARD_SHOP : ARDOUGNE_ADVENTURER, ROPE_PRICE);
}

export function sourceDeathRune(snap: QuestSnapshot): QuestStep | null {
    return source(snap, WT_ITEM.DEATH_RUNE, 1, { npc: 'Betty', anchor: new Tile(3012, 3259, 0) }, DEATH_RUNE_PRICE);
}

export function sourceVial(snap: QuestSnapshot): QuestStep | null {
    return source(snap, WT_ITEM.VIAL_WATER, 1, ARDOUGNE_ADVENTURER, VIAL_PRICE);
}

export function sourcePestle(snap: QuestSnapshot): QuestStep | null {
    return source(snap, WT_ITEM.PESTLE, 1, OGRE_HERBLORE, PESTLE_PRICE);
}

// Why: the Rock of Dalgroth is the quest's only mining, and without a pickaxe the rock gives no response at all, so the step retries forever.
// Why: Aemad stocks bronze, which is all a max-stats miner needs here.

/** Source a pickaxe, or null when one is held. */
export function sourcePickaxe(snap: QuestSnapshot): QuestStep | null {
    const pick = questPickaxe(snap);
    if (pick?.carried) return null;
    if (pick) return fitSupplies(snap, withdrawFrom([{ name: pick.name, id: pick.id, qty: 1 }]));
    return source(snap, WT_ITEM.PICKAXE, 1, ARDOUGNE_ADVENTURER, PICKAXE_PRICE);
}

/** The candle by the tower respawns already lit, so no tinderbox is needed. */
export function sourceLightSource(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, WT_ITEM.LIT_CANDLE.id) > 0) {
        return null;
    }
    if (banked(snap, WT_ITEM.LIT_CANDLE.id) > 0) {
        return withdrawFrom([{ name: WT_ITEM.LIT_CANDLE.name, id: WT_ITEM.LIT_CANDLE.id, qty: 1 }]);
    }
    return { kind: 'grabGround', item: WT_ITEM.LIT_CANDLE.name, anchor: WT_TILE.CANDLE, waitIfMissing: true };
}

export const carriedFood = foodCount;

// Why: the shamans are 99 in every combat stat and respawn about every 100 ticks, so an enclave trip without food is a death.
// Why: ownsInventory means the engine's own food provisioning never runs for this quest.

/** Source `want` food, or null when the pack has it. */
export function sourceFood(snap: QuestSnapshot, want: number): QuestStep | null {
    const carried = carriedFood(snap);
    if (carried >= want) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    if ((snap.freeSlots ?? 28) <= 2) return clearSpace(snap, 3);
    for (const food of foodNames()) {
        const inBank = snap.bank?.get(food.toLowerCase()) ?? 0;
        if (inBank > 0) {
            return { kind: 'withdraw', items: [{ name: food, qty: Math.min(want - carried, inBank, Math.max(0, (snap.freeSlots ?? 28) - 2)) }], bank: WT_TILE.YANILLE_BANK };
        }
    }
    return { kind: 'wait', reason: 'restock food for the shaman enclave', prepareFood: { item: QuestFood.name || 'Lobster', count: want } };
}

/** Slots a frail account's pack keeps free for the crystals and the robe the enclave gives. */
const VISIT_ROOM = 3;
/** Bites taken on the way to the enclave, which are no reason to walk back to Yanille. */
const VISIT_SLACK = 3;

// Why: the Nightshade comes first, as its cave wants slots for the map, a light and the flower.
// Why: the potion counts its kills between visits, so a pack that cannot hold a whole visit's food still goes in.

/** Food for the enclave: the quest's ration, or every slot the visit can spare for an account it costs more. */
export function sourceEnclaveFood(snap: QuestSnapshot): QuestStep | null {
    const short = visitFood(snap) - foodPoolHeal(snap.inv, foodNames());
    if (short <= 0 || held(snap, WT_ITEM.NIGHTSHADE.id) === 0) {
        return sourceFood(snap, QUEST_RATION);
    }
    const slack = carriedFood(snap) >= QUEST_RATION ? VISIT_SLACK : 0;
    const room = (snap.freeSlots ?? 28) - VISIT_ROOM;
    const surplus = bankSurplus(snap, VISIT_ROOM);
    if (!surplus && room <= slack) {
        return sourceFood(snap, QUEST_RATION);
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const stock = foodNames().map(name => ({ name, count: snap.bank?.get(name.toLowerCase()) ?? 0 })).filter(food => food.count > 0);
    const best = stock[0];
    if (!best) {
        return sourceFood(snap, QUEST_RATION);
    }
    const heal = foodPoolHeal(new Map([[best.name.toLowerCase(), 1]]), [best.name]);
    const wanted = Math.min(Math.ceil(short / heal), stock.reduce((n, food) => n + food.count, 0));
    if (wanted <= slack) {
        return null;
    }
    return surplus ?? withdrawFrom([{ name: best.name, qty: Math.min(wanted, room, best.count) }]);
}

// Why: the bank supplies the kit in one go; sourcing item by item costs a trip each from wherever the quest has got to.
// Why: only what the bank holds is asked for, so the shop, the ground candle and the guard's riddle stay as fallbacks and an empty bank changes nothing.

/** Everything the kit still needs that the bank can supply, in one withdrawal. */
export function questKit(snap: QuestSnapshot, foodWant: number): QuestStep | null {
    // Why: an unread bank is left to the first stage that needs a scan, so a quest wanting nothing more from the bank never takes a trip to prove it.
    if (!snap.bankKnown || watchtowerArea(snap.tile) !== 'yanille') {
        return null;
    }
    const items: { name: string; id?: number; qty: number }[] = [];
    for (const item of phaseItems(snap)) {
        if (snap.wornIds?.has(item.id) || snap.worn.has(item.name.toLowerCase())) continue;
        const missing = 1 - held(snap, item.id);
        if (missing > 0 && banked(snap, item.id) > 0) {
            items.push({ name: item.name, id: item.id, qty: missing });
        }
    }
    // Why: gear is what the trip is for; a purse 23 coins down or a lobster eaten is no reason to walk back to Yanille, and the stage sourcers refill those.
    // Why: topping a delta up each tick ran 16 bank trips and fed the no-progress watchdog until it parked the quest.
    if (items.length === 0) {
        return null;
    }
    const coinsShort = KIT_COINS - held(snap, WT_ITEM.COINS.id);
    const bankedCoins = banked(snap, WT_ITEM.COINS.id);
    if (coinsShort > 0 && bankedCoins > 0) {
        items.push({ name: WT_ITEM.COINS.name, id: WT_ITEM.COINS.id, qty: Math.min(coinsShort, bankedCoins) });
    }
    const supplySlots = items.reduce((n, item) => n + (item.id === WT_ITEM.COINS.id ? (held(snap, item.id) ? 0 : 1) : item.qty), 0);
    if (supplySlots + 2 > (snap.freeSlots ?? 28)) return clearSpace(snap, supplySlots + 2);
    const foodShort = Math.min(foodWant - carriedFood(snap), (snap.freeSlots ?? 28) - supplySlots - 2);
    if (foodShort > 0) {
        for (const food of foodNames()) {
            const inBank = snap.bank?.get(food.toLowerCase()) ?? 0;
            if (inBank > 0) {
                items.push({ name: food, qty: Math.min(foodShort, inBank) });
                break;
            }
        }
    }
    return items.length > 0 ? fitSupplies(snap, withdrawFrom(items)) : null;
}
