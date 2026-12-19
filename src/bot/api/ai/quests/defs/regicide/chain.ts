import Tile from '../../../../../geometry/Tile.js';
import { buyOrWait } from '../../engine/provisioning.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { RG_ITEM, RG_MIXES, RG_TILE, carried, countHeld, held, type RegicideItem } from './areas.js';
import { RG_STAGE } from './journal.js';
import { COAL_TARGET, TAVERLEY_HERBLORE, fromBank, type Supply } from './supplies.js';

/** True once the barrel is somewhere along the naphtha chain, so a second one is not fetched. */
export function barrelInPlay(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.BARREL_TAR) > 0
        || held(snap, RG_ITEM.BARREL_NAPHTHA) > 0
        || countHeld(snap, RG_MIXES) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

export function naphthaMade(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.BARREL_NAPHTHA) > 0
        || countHeld(snap, RG_MIXES) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

export function quicklimeDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.QUICKLIME_DUST) > 0
        || held(snap, RG_ITEM.MIX_QUICKLIME) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

export function sulphurDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.SULPHUR_DUST) > 0
        || held(snap, RG_ITEM.MIX_SULPHUR) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

export function clothDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.CLOTH) > 0 || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

export function rabbitDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.RAW_RABBIT) > 0 || held(snap, RG_ITEM.COOKED_RABBIT) > 0;
}

/**
 * True when, on the mainland, the bomb still wants something only the forest gives.
 * Why: the pot and the rabbit don't count. A general store sells the pot, and the catapult leg catches and cooks a rabbit beside the catapult, so neither is worth a walk through the Underground Pass.
 */
export function forestOwes(snap: QuestSnapshot): boolean {
    return !clothDone(snap)
        || !barrelInPlay(snap)
        || !sulphurDone(snap)
        || (!quicklimeDone(snap) && held(snap, RG_ITEM.QUICKLIME) === 0 && held(snap, RG_ITEM.LIMESTONE) === 0);
}

function limestoneCut(snap: QuestSnapshot): boolean {
    return quicklimeDone(snap) || held(snap, RG_ITEM.LIMESTONE) > 0 || held(snap, RG_ITEM.QUICKLIME) > 0;
}

function coalInHand(snap: QuestSnapshot): boolean {
    return naphthaMade(snap) || carried(snap, RG_ITEM.COAL) + (snap.bankIds?.get(RG_ITEM.COAL.id) ?? 0) >= COAL_TARGET;
}

/** False once a kit line's job is done: the wool once woven, the pestle once the sulphur is ground, the pickaxe once the limestone is cut and the coal is in hand. */
export function kitWanted(snap: QuestSnapshot, item: RegicideItem): boolean {
    switch (item.id) {
        case RG_ITEM.BALL_OF_WOOL.id:
            return !clothDone(snap);
        // Why: the quicklime is ground on the mainland, and the grind draws its own pestle there.
        case RG_ITEM.PESTLE.id:
            return !sulphurDone(snap);
        // Why: the pickaxe also mines the still's coal, and no quest step draws one for that, so it stays until the coal is in hand too.
        case RG_ITEM.PICKAXE.id:
            return !limestoneCut(snap) || !coalInHand(snap);
        default:
            return true;
    }
}

/** The kit with the lines whose job is done left out, so a walk back in neither draws nor waits on them. */
export function activeKit(snap: QuestSnapshot, kit: readonly Supply[]): Supply[] {
    return kit.filter(supply => kitWanted(snap, supply.item));
}

/** Quest items the walk into Tirannwn no longer uses: done kit lines and the papers spent at earlier stages. */
export function spentItems(snap: QuestSnapshot, kit: readonly Supply[]): RegicideItem[] {
    const spent = kit.filter(supply => !kitWanted(snap, supply.item)).map(supply => supply.item);
    const stage = snap.stage ?? RG_STAGE.NOT_STARTED;
    if (stage >= RG_STAGE.SPOKEN_LATHAS) spent.push(RG_ITEM.SUMMONS);
    if (stage >= RG_STAGE.SHOWN_PENDANT) spent.push(RG_ITEM.PENDANT);
    if (stage >= RG_STAGE.SPOKEN_IORWERTH2) spent.push(RG_ITEM.BOOK);
    return spent;
}

/** A deposit that banks exactly `ids` (down to `caps` where given) and keeps everything else the pack holds. */
function bankOnly(snap: QuestSnapshot, ids: ReadonlySet<number>, caps: readonly { id: number; qty: number }[] = []): QuestStep {
    const keepIds = [...snap.invIds ?? []].filter(([id, count]) => count > 0 && !ids.has(id)).map(([id]) => id);
    return { kind: 'deposit', keep: [], keepIds: [...keepIds, ...caps.map(cap => cap.id)], caps, bank: RG_TILE.ARDOUGNE_BANK };
}

// Why: coal and logs take a slot each and the forest burns neither; the still's leg draws its coal from the bank again.

/**
 * Bank what the walk into Tirannwn no longer uses, before the kit is drawn; null when the pack holds none of it.
 * Why: a walk back in that kept the wool, the pestle and the spent papers filled the pack, and the bridge had no slot for Koftik's damp cloth.
 */
export function spentStep(snap: QuestSnapshot, kit: readonly Supply[]): QuestStep | null {
    const spent = [...spentItems(snap, kit), RG_ITEM.COAL, RG_ITEM.LOGS].filter(item => held(snap, item) > 0);
    return spent.length === 0 ? null : bankOnly(snap, new Set(spent.map(item => item.id)));
}

/** West Ardougne's general store, the nearest pot to the Ardougne bank. */
export const WEST_ARDOUGNE_GENERAL = { npc: 'Chadwell', anchor: new Tile(2464, 3287, 0) };

/**
 * The grind's tools: the pestle and mortar, and the empty pot the dust goes into. Null once both are held.
 * Why: `[opheldu,regicide_quicklime]` deletes the lump before it looks for an empty pot, and with none spills the dust, so the pot is as much the grind's as the pestle.
 */
export function grindKit(snap: QuestSnapshot): QuestStep | null {
    const tools = [
        { item: RG_ITEM.PESTLE, shop: TAVERLEY_HERBLORE, estGp: 60 },
        { item: RG_ITEM.POT, shop: WEST_ARDOUGNE_GENERAL, estGp: 10 }
    ];
    for (const tool of tools) {
        if (carried(snap, tool.item) > 0) {
            continue;
        }
        const drawn = fromBank(snap, tool.item, 1);
        if (drawn) {
            return drawn;
        }
        return buyOrWait(snap, { kind: 'buy', item: tool.item.name, qty: 1, shop: tool.shop, estGp: tool.estGp, bank: RG_TILE.ARDOUGNE_BANK });
    }
    return null;
}

/** The bomb chain's items, the order they're drawn back in. */
const CHAIN: readonly RegicideItem[] = [
    RG_ITEM.CLOTH, RG_ITEM.POT, RG_ITEM.BARREL, RG_ITEM.BARREL_TAR, RG_ITEM.BARREL_NAPHTHA,
    RG_ITEM.MIX_QUICKLIME, RG_ITEM.MIX_SULPHUR, RG_ITEM.BARREL_LID, RG_ITEM.BARREL_FUSED,
    RG_ITEM.RAW_RABBIT, RG_ITEM.COOKED_RABBIT, RG_ITEM.SULPHUR, RG_ITEM.SULPHUR_DUST,
    RG_ITEM.LIMESTONE, RG_ITEM.QUICKLIME, RG_ITEM.QUICKLIME_DUST
];

/** Items the rest of the quest has finished with on this pack: the pot and lump once the quicklime is dust, the sulphur once ground, the tools once their jobs are. */
export function doneItems(snap: QuestSnapshot): RegicideItem[] {
    const done: RegicideItem[] = [];
    if (clothDone(snap)) done.push(RG_ITEM.BALL_OF_WOOL);
    if (barrelInPlay(snap)) done.push(RG_ITEM.BARREL);
    if (quicklimeDone(snap)) done.push(RG_ITEM.LIMESTONE, RG_ITEM.QUICKLIME, RG_ITEM.POT);
    if (sulphurDone(snap)) done.push(RG_ITEM.SULPHUR);
    if (quicklimeDone(snap) && sulphurDone(snap)) done.push(RG_ITEM.PESTLE);
    if (!kitWanted(snap, RG_ITEM.PICKAXE)) done.push(RG_ITEM.PICKAXE);
    return done;
}

/** The pack as it will be once `items` are drawn. */
function withDrawn(snap: QuestSnapshot, items: readonly RegicideItem[]): QuestSnapshot {
    const invIds = new Map(snap.invIds ?? []);
    for (const item of items) {
        invIds.set(item.id, Math.max(1, invIds.get(item.id) ?? 0));
    }
    return { ...snap, invIds };
}

// Why: drawn back in one visit, and an item the drawn chain no longer needs stays banked, or the next room deposit banks it again and the two take turns.
// Why: a pack short of a slot per item is made room in first, since a withdraw into a full pack takes nothing.
export function drawBankedChain(snap: QuestSnapshot): QuestStep | null {
    if (!snap.bankKnown) {
        return null;
    }
    const banked = CHAIN.filter(item => (snap.bankIds?.get(item.id) ?? 0) > 0 && carried(snap, item) === 0);
    const drawn = withDrawn(snap, banked);
    const done = new Set(doneItems(drawn).map(item => item.id));
    const items = banked.filter(item => !done.has(item.id));
    if (items.length === 0) {
        return null;
    }
    const free = snap.freeSlots ?? 28;
    if (free >= items.length) {
        return { kind: 'withdraw', items: items.map(item => ({ name: item.name, id: item.id, qty: 1 })), bank: RG_TILE.ARDOUGNE_BANK };
    }
    return chainRoom(snap, drawn, items.length - free);
}

/** Bank the done tools and spent papers, then coal past the chain's need, to free `short` slots for the chain. */
function chainRoom(snap: QuestSnapshot, drawn: QuestSnapshot, short: number): QuestStep {
    const ids = new Set([...doneItems(drawn), ...spentItems(drawn, [])].map(item => item.id));
    const freed = [...ids].reduce((sum, id) => sum + (snap.invIds?.get(id) ?? 0), 0);
    // Why: coal doesn't stack and is the bulk of a full pack at this stage; what goes past the still's need comes first, then as much of the rest as the chain wants, which the coal leg draws again.
    const coal = carried(snap, RG_ITEM.COAL);
    const coalBase = naphthaMade(drawn) ? 0 : Math.min(coal, COAL_TARGET);
    const coalCap = Math.max(0, coalBase - Math.max(0, short - freed - (coal - coalBase)));
    const caps = coal > coalCap ? [{ id: RG_ITEM.COAL.id, qty: coalCap }] : [];
    if (freed === 0 && caps.length === 0) {
        return { kind: 'wait', reason: `no room to draw the bomb chain back from the bank: ${short} more free slot(s) wanted and nothing the quest is done with to bank` };
    }
    return bankOnly(snap, ids, caps);
}
