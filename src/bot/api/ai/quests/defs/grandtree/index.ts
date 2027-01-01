// docs/QUESTS.md
import { customStep as custom, journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { prepareStrikes, STRIKE_RUNES } from '../../strike.js';
import { questRecord } from '../../data/quests.js';
import { bankedId, heldId as held } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT, QuestFood } from '../../food.js';
import {
    GLOUGH,
    GT_HOPS,
    GT_ITEMS,
    GT_OBJ,
    GT_PILLARS,
    GT_STAGE,
    GT_TILE,
    HAZELMERE,
    NARNODE,
    NARNODE_UNDER,
    inCaves,
    inKaramja,
    inStronghold
} from './areas.js';
import { descendTrapdoor, fightBlackDemon, isLow } from './fight.js';
import { readGrandTreeStage } from './journal.js';
import {
    anitaKey,
    descendGloughTree,
    femiCart,
    foremanOrder,
    jailedByGlough,
    leaveCaves,
    openChest,
    placeTwig,
    rootRoundsSearched,
    searchCupboard,
    searchNextRoot,
    startQuest,
    giveRock,
    flyToKaramja,
    talkToCharlie
} from './legs.js';


function foodName(): string | null {
    return QuestFood.name;
}

function keepList(): string[] {
    const food = foodName()?.toLowerCase();
    return [...GT_ITEMS, ...STRIKE_RUNES, 'coins', ...(food ? [food] : [])];
}

// Why: The King requires two free slots at the start and four at stage 110.

/** Bank junk when the next dialogue needs more free slots. */
function roomFor(snap: QuestSnapshot, slots: number): QuestStep | null {
    if ((snap.freeSlots ?? 28) >= slots) {
        return null;
    }
    return { kind: 'deposit', keep: keepList() };
}

/** Tops the food up, for the demon and for the jungle spiders where the glider lands. */
function foodFloat(snap: QuestSnapshot): QuestStep | null {
    const food = foodName();
    if (!food) return null;
    const missing = FOOD_FLOAT - (snap.inv.get(food.toLowerCase()) ?? 0);
    if (missing <= 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const qty = Math.min(missing, snap.bank?.get(food.toLowerCase()) ?? 0);
    return qty > 0 ? { kind: 'withdraw', items: [{ name: food, qty }] } : null;
}

/** One ship's fare off Karamja, the only way back from where the glider crash-lands. */
export const KARAMJA_FARE = 30;

/** What a short purse draws: both ships home with a margin. */
const FARE_DRAW = 60;

// Why: `gnome_glider.rs2` sets the ride down in the Karamja jungle and the Gandius glider flies only a finished quest, so the way home is a 30-coin ship and a ride without it strands the account.

/** Coins for the ship home before the glider ride, a wait when there are none to draw, or null once the pack holds the fare. */
export function karamjaFare(snap: QuestSnapshot): QuestStep | null {
    const coins = snap.inv.get('coins') ?? 0;
    if (coins >= KARAMJA_FARE) return null;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    if (coins + snap.bankCoins < KARAMJA_FARE) {
        return waitStep(`the glider crash-lands on Karamja and only a ${KARAMJA_FARE}-coin ship comes back, but the pack holds ${coins} and the bank ${snap.bankCoins}`);
    }
    const draw: QuestStep = { kind: 'withdraw', items: [{ name: 'Coins', qty: Math.min(FARE_DRAW - coins, snap.bankCoins) }] };
    return (coins === 0 ? roomFor(snap, 1) : null) ?? draw;
}

/** The next twig to lay, or null when the pack holds none. */
function nextTwig(snap: QuestSnapshot): number | null {
    const index = GT_PILLARS.findIndex(p => held(snap, p.obj) > 0);
    return index === -1 ? null : index;
}

// Why: the King counts banked twigs when checking for replacements.
function twigPrep(snap: QuestSnapshot): QuestStep | null {
    if (snap.stage !== GT_STAGE.GIVEN_TWIGS) return null;
    if (!snap.bankKnown) return nextTwig(snap) === null ? { kind: 'scanBank' } : null;
    const items = GT_PILLARS
        .filter(({ obj }) => !held(snap, obj) && bankedId(snap, obj) > 0)
        .map(({ obj }) => ({ name: 'Twigs', id: obj, qty: 1 }));
    if (!items.length) return null;
    return roomFor(snap, items.length) ?? { kind: 'withdraw', items };
}

// Why: Anita re-issues the key and the chest re-issues the plans whenever neither the pack nor the bank holds one, so a death between the two only costs a walk.

/** Fetch the key, unlock the chest, take Glough's invasion plans. */
function invasionPlans(snap: QuestSnapshot): QuestStep {
    return held(snap, GT_OBJ.KEY) > 0
        ? custom("unlock Glough's chest", openChest)
        : custom('ask Anita for the chest key', anitaKey);
}

// Why: `_grandtree_root` gives the rock only while `~obj_gettotal` counts none, the bank included, and only into a free slot.

/** Why the caves have to be left for the bank before another root, or null to keep searching. */
function bankTripReason(snap: QuestSnapshot, banked: boolean, roundsSearched: number): string | null {
    if (banked) return 'the banked Daconia rock';
    if ((snap.freeSlots ?? 28) === 0) return 'a free slot for the rock';
    if (!snap.bankKnown && roundsSearched > 0) return 'a bank read after a round of empty roots';
    return null;
}

/** Bank work the root search needs first, or null to search (or drop back down) as before. */
function daconiaPrep(snap: QuestSnapshot, roundsSearched: number): QuestStep | null {
    if (held(snap, GT_OBJ.DACONIA) > 0) return null;
    const banked = bankedId(snap, GT_OBJ.DACONIA) > 0;
    if (inCaves(snap.tile)) {
        const reason = bankTripReason(snap, banked, roundsSearched);
        return reason ? custom(`climb out of the root caves for ${reason}`, leaveCaves) : null;
    }
    if (!snap.bankKnown) return { kind: 'scanBank' };
    if (banked) {
        return roomFor(snap, 1) ?? { kind: 'withdraw', items: [{ name: 'Daconia rock', qty: 1, id: GT_OBJ.DACONIA }] };
    }
    return roomFor(snap, 1);
}

/** `decide` with the count of full root rounds this run has searched. */
export function decideAt(snap: QuestSnapshot, roundsSearched: number): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    const stage = snap.stage;
    if (stage === undefined) { return waitStep('The Grand Tree journal stage unavailable'); }

    // Why: the twig legs live on Glough's pillar floor, a 7-tile pocket with no baked way off it, so the kit is bought on the ground before the first climb.
    // Why: a bank step decided in the pocket has no route and burns its budget proving so, so anyone up there still owing gear climbs back down for it.
    if ((stage === GT_STAGE.GIVEN_TWIGS || stage === GT_STAGE.UNLOCKED_TRAPDOOR) && !inCaves(snap.tile)) {
        const kit = prepareStrikes(snap, keepList()) ?? foodFloat(snap) ?? twigPrep(snap);
        if (kit) {
            return (snap.tile?.level ?? 0) > 0
                ? custom("climb down out of Glough's tree for the kit", descendGloughTree)
                : kit;
        }
    }

    if (stage === GT_STAGE.SEARCHING_DACONIA) {
        const prep = daconiaPrep(snap, roundsSearched);
        if (prep) return prep;
    }
    // Why: everything past the demon happens in the root caves, whose only mouth before the quest ends is Glough's trapdoor, so a death or a surface resume climbs back down first.
    if (stage >= GT_STAGE.DEFEATED_BLACK_DEMON && stage < GT_STAGE.COMPLETE && !inCaves(snap.tile)) {
        return custom('drop back into the root caves', descendTrapdoor);
    }

    switch (stage) {
        case GT_STAGE.NOT_STARTED:
            // Why: no shop near the stronghold sells the runes for the demon, so bought at stage 120 they cost the walk to Port Sarim and back a second time.
            return prepareStrikes(snap, keepList()) ?? roomFor(snap, 2) ?? custom('start the quest with King Narnode', startQuest);
        case GT_STAGE.STARTED:
            // Why: Hazelmere hands nothing over without the sample, and `~check_narnode_items` replaces a lost one.
            return held(snap, GT_OBJ.BARK) > 0
                ? talkTo(HAZELMERE)
                : roomFor(snap, 2) ?? talkTo(NARNODE);
        case GT_STAGE.SPOKEN_HAZELMERE:
            return talkTo(NARNODE);
        case GT_STAGE.RELAYED_MESSAGE:
            return talkTo(GLOUGH);
        case GT_STAGE.SPOKEN_GLOUGH:
            return talkTo(NARNODE);
        case GT_STAGE.FOUND_PRISONER:
            return custom('talk to Charlie in the jail', talkToCharlie);
        case GT_STAGE.SPOKEN_PRISONER:
            return custom("search Glough's cupboard", searchCupboard);
        case GT_STAGE.FOUND_JOURNAL:
            return custom('confront Glough and get out of his cage', jailedByGlough);
        case GT_STAGE.RELEASED_PRISON:
            return inKaramja(snap.tile)
                ? custom('get the lumber order from the foreman', foremanOrder)
                : (isLow(snap) ? foodFloat(snap) : null) ?? karamjaFare(snap) ?? custom('take the glider to Karamja', flyToKaramja);
        case GT_STAGE.OBTAINED_LUMBER_ORDER:
            return inStronghold(snap.tile)
                ? custom('talk to Charlie in the jail', talkToCharlie)
                : custom("ride Femi's cart into the stronghold", femiCart);
        case GT_STAGE.CLUE_CHARLIE:
            return invasionPlans(snap);
        case GT_STAGE.FOUND_INVASION_PLANS:
            if (held(snap, GT_OBJ.INVASION_PLANS) === 0) {
                return invasionPlans(snap);
            }
            return roomFor(snap, 4) ?? talkTo(NARNODE);
        case GT_STAGE.GIVEN_TWIGS: {
            const twig = nextTwig(snap);
            return twig === null
                ? talkTo(NARNODE)
                : custom(`lay twig ${twig + 1} of 4 on its pillar`, placeTwig(twig));
        }
        case GT_STAGE.UNLOCKED_TRAPDOOR:
            return custom('take the trapdoor and kill the Black Demon', log => fightBlackDemon(isLow(snap), log));
        case GT_STAGE.DEFEATED_BLACK_DEMON:
            // Why: Dialogue closes for seven ticks while the guard arrives and five while he checks the passage.
            return talkTo({ ...NARNODE_UNDER, gapMs: 6000 });
        case GT_STAGE.SEARCHING_DACONIA:
            return held(snap, GT_OBJ.DACONIA) > 0
                ? custom('give the King the Daconia rock', giveRock)
                : custom('search the roots for the Daconia rock', searchNextRoot);
        default:
            return waitStep(`unhandled Grand Tree stage ${stage}`);
    }
}

export const decide = (snap: QuestSnapshot): QuestStep => decideAt(snap, rootRoundsSearched());

export const grandtree: QuestModule = {
    // Why: a low account walks past the level 44 jungle spiders of Karamja and Hazelmere's island, and with the option on it would fight them at every stop.
    autoRetaliate: snap => !inCaves(snap.tile) && !isLow(snap),
    record: questRecord('grandtree'),
    bank: 'nearest',
    hops: GT_HOPS,
    food: FOOD_FLOAT,
    coinFloat: 2000,
    tools: [...GT_ITEMS, 'coins', ...STRIKE_RUNES],
    readStage: readGrandTreeStage,
    resumeWithPack: snap => (snap.freeSlots ?? 0) > 0 && (
        snap.stage === GT_STAGE.SEARCHING_DACONIA ||
        (snap.stage === GT_STAGE.DEFEATED_BLACK_DEMON && inStronghold(snap.tile))
    ),
    travelArea: tile => {
        if (GT_TILE.caveLanding.distanceTo(tile) <= 3) return 'caveLanding';
        return GT_TILE.narnodeUnder.distanceTo(tile) <= 3 ? 'narnodeUnder' : 'unknown';
    },
    sustain: { foods: ['Lobster'], eatBelowHp: 0.6 },
    exit: leaveCaves,
    observe: (snap, step) => [
        `stage=${snap.stage ?? '?'} step=${step.kind} caves=${inCaves(snap.tile)}`
        + ` stronghold=${inStronghold(snap.tile)} karamja=${inKaramja(snap.tile)}`,
        `held: bark=${held(snap, GT_OBJ.BARK)} scroll=${held(snap, GT_OBJ.SCROLL)}`
        + ` journal=${held(snap, GT_OBJ.JOURNAL)} order=${held(snap, GT_OBJ.LUMBER_ORDER)}`
        + ` key=${held(snap, GT_OBJ.KEY)} plans=${held(snap, GT_OBJ.INVASION_PLANS)}`
        + ` twigs=${GT_PILLARS.filter(p => held(snap, p.obj) > 0).length}/4 rock=${held(snap, GT_OBJ.DACONIA)}`
    ],
    decide
};
