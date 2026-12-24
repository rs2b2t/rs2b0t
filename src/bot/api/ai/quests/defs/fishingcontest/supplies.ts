import { customStep, waitStep } from '../../engine/questSteps.js';
import { CANT_REACH, GameMessages } from '../../../../chatbox/gameMessages.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Locs } from '../../../../locs/Locs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { bankedId, heldId, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { GARLIC, takeGarlic } from '../../exec/garlic.js';
import { heldId as liveHeldId, settleScene } from '../../exec/prompts.js';
import { QuestFood } from '../../food.js';
import { FC_ID, FC_TILE, HARRY_SHOP, nearestSpade, RED_VINE_LOCS } from './areas.js';
import { claimPass } from './contest.js';

export const ITEM = {
    PASS: 'Fishing pass',
    ROD: 'Fishing rod',
    SPADE: 'Spade',
    WORM: 'Red vine worm',
    TROPHY: 'Fishing trophy',
    COINS: 'Coins'
} as const;

/** Bonzo's entrance fee. */
export const ENTRY_FEE = 5;
// Why: 3 casts win the contest, and the spare 2 cover a cast the server refused and a death on the way in.

/** Worms carried into the contest. */
export const WORM_TARGET = 5;
/** Harry sells a rod for 5gp; the float is one bank trip's worth of margin. */
const ROD_GP = 60;
const COIN_TRIP = 200;
const DIG_MS = 10_000;

/** What every bank visit of the quest leaves in the pack. */
export const TOOLS = ['fishing pass', 'garlic', 'fishing rod', 'spade', 'red vine worm', 'fishing trophy', 'raw giant carp', 'coins'];

// Why: the dwarf's `inv_add` of a pass, start or spare, ignores a full pack, so the talk said "there you go" and nothing arrived.

/** One free slot before a giver, banked down to the quest's tools and the food float; null when one is free. */
export function roomForOne(snap: QuestSnapshot): QuestStep | null {
    if ((snap.freeSlots ?? 28) > 0) {
        return null;
    }
    const food = QuestFood.name?.toLowerCase();
    return { kind: 'deposit', keep: [...TOOLS, ...(food ? [food] : [])] };
}

function fromBank(snap: QuestSnapshot, id: number, name: string, qty: number): QuestStep | null {
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    const banked = bankedId(snap, id);
    return banked > 0 ? { kind: 'withdraw', items: [{ name, qty: Math.min(qty, banked), id }] } : null;
}

export function sourcePass(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, FC_ID.PASS) > 0) {
        return null;
    }
    return fromBank(snap, FC_ID.PASS, ITEM.PASS, 1)
        ?? roomForOne(snap)
        ?? customStep('ask the dwarf for another competition pass', claimPass);
}

export function sourceGarlic(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, FC_ID.GARLIC) > 0) {
        return null;
    }
    return fromBank(snap, FC_ID.GARLIC, GARLIC, 1)
        ?? customStep("take garlic from Morgan's cupboard", takeGarlic);
}

export function sourceRod(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, FC_ID.FISHING_ROD) > 0) {
        return null;
    }
    return fromBank(snap, FC_ID.FISHING_ROD, ITEM.ROD, 1)
        ?? { kind: 'buy', item: ITEM.ROD, qty: 1, shop: HARRY_SHOP, estGp: ROD_GP };
}

export function sourceSpade(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, FC_ID.SPADE) > 0) {
        return null;
    }
    return fromBank(snap, FC_ID.SPADE, ITEM.SPADE, 1)
        // Why: the spawn respawns, so waiting on a taken one beats walking to the other side of the world for the next spade.
        ?? { kind: 'grabGround', item: ITEM.SPADE, anchor: nearestSpade(snap.tile), waitIfMissing: true };
}

export function sourceFee(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, FC_ID.COINS) >= ENTRY_FEE) {
        return null;
    }
    return fromBank(snap, FC_ID.COINS, ITEM.COINS, COIN_TRIP)
        ?? waitStep(`no coins for the ${ENTRY_FEE}gp contest entry fee`);
}

// Why: `need` is 1 once the contest is under way; topping a half-spent pack back to 5 would walk out of Hemenster mid-round and lose the entry at the gate.

/** Top the pack back to {@link WORM_TARGET} whenever it holds fewer than `need`. */
export function sourceWorms(snap: QuestSnapshot, need: number): QuestStep | null {
    const held = heldId(snap, FC_ID.RED_VINE_WORM);
    if (held >= need) {
        return null;
    }
    const banked = fromBank(snap, FC_ID.RED_VINE_WORM, ITEM.WORM, WORM_TARGET - held);
    if (banked) {
        return banked;
    }
    // Why: `dig_red_vine` adds a worm only into a free slot or onto a held stack; a refused dig would read as an unreachable vine.
    return sourceSpade(snap)
        ?? (held === 0 ? roomForOne(snap) : null)
        ?? { kind: 'custom', name: `dig ${WORM_TARGET - held} red vine worm(s)`, run: log => digWorms(WORM_TARGET, log) };
}

// Why: the wood is a sealed pocket whose one entrance, the loose railing, is already a baked transport, so the walk needs no leg of its own.
// Why: the server can only path to some of the 20-odd vines from a given tile (the nearest answered "I can't reach that!" from 1 step away while its neighbour dug fine), so walk the ring.

/** Dig the red-worm patch in McGrubor's Wood up to `target` worms. */
async function digWorms(target: number, log: (m: string) => void): Promise<boolean> {
    const held = (): number => liveHeldId(FC_ID.RED_VINE_WORM);
    if (held() >= target) {
        return true;
    }
    if (!(await Traversal.walkResilient(FC_TILE.VINES, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    // Why: reachability is a property of the pair, so a refusal is only evidence until the next dig moves the character.
    const refused = new Set<string>();
    while (held() < target) {
        if (EventSignal.pending()) {
            return false;
        }
        // Why: the wood's level 44 guard dogs hunt accounts of up to combat 88, and a low one that digs on without a bite can die there with its food in the pack.
        await Sustain.run();
        const vine = Locs.query()
            .where(l => RED_VINE_LOCS.includes(l.id))
            .action('Check')
            .within(8)
            .results()
            .filter(l => !refused.has(`${l.tile().x},${l.tile().z}`))
            .sort((a, b) => a.distance() - b.distance())[0];
        if (!vine) {
            log(`no reachable red-worm Vine at (${FC_TILE.VINES.x},${FC_TILE.VINES.z}) — ${refused.size} refused`);
            return false;
        }
        const before = held();
        const mark = GameMessages.mark();
        if (!(await vine.interact('Check'))) {
            return false;
        }
        await Execution.delayUntil(() => held() > before || GameMessages.sawSince(mark, CANT_REACH), DIG_MS);
        if (held() > before) {
            refused.clear();
            continue;
        }
        refused.add(`${vine.tile().x},${vine.tile().z}`);
    }
    return true;
}
