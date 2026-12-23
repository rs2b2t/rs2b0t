import { customStep as custom, decideJournalStage, talkTo } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { PACKED_FOODS } from '../../food.js';
import { BLOOM_MAX_COST, DREZEL, inGrotto, NS_HOPS, NS_ID, NS_STAGE } from './areas.js';
import { askToHelp, bloomWithScroll, feedStones, journalLeg, mirrorLeg, solvePuzzle, talkFilliman } from './camp.js';
import { bloomWithSickle, fillPouch, ghastSupplies, killGhast } from './ghasts.js';
import { blessSickle, enterGrotto, exitAfterQuest, leaveGrotto, rechargePrayer, replacePouch, talkInGrotto } from './grotto.js';
import { NS_FLAG, readDruidProgress } from './journal.js';
import { amulet, bankedId, heldId, NS_TOOLS, sickleStep, swampRations } from './supplies.js';

const GHOST_TOPIC = "I'm wearing an amulet of ghost speak!";
const ANOTHER_SCROLL = 'Could I have another bloom scroll please?';
const THANKS = ['Ok thanks.', 'Ok, thanks.'];

const harvestHeld = (snap: QuestSnapshot): number =>
    heldId(snap, NS_ID.PEAR) + heldId(snap, NS_ID.STEM) + heldId(snap, NS_ID.FUNGI);

// Why: the grotto is sealed, so a surface step taken from inside walks at a tile with no route.

/** Leave the pocket before any step that acts outside it. */
function outside(snap: QuestSnapshot, step: QuestStep): QuestStep {
    return inGrotto(snap.tile) ? custom('leave the grotto', leaveGrotto) : step;
}

// Why: the bloomed log reverts 25 ticks after it grows, so a resume with no fungus casts again.

/** A fungus in the pack, by whatever route is open. */
function fungus(snap: QuestSnapshot): QuestStep {
    if (heldId(snap, NS_ID.SPELL) === 0) {
        return custom('ask for another bloom scroll', log => talkFilliman(ANOTHER_SCROLL, log));
    }
    return custom('bloom the swamp for a fungus', bloomWithScroll);
}

function ritual(snap: QuestSnapshot): QuestStep {
    const flags = snap.progress?.flags ?? new Set<string>();
    if (!flags.has(NS_FLAG.NATURE) && heldId(snap, NS_ID.FUNGI) === 0) {
        return fungus(snap);
    }
    if (!flags.has(NS_FLAG.NATURE) || !flags.has(NS_FLAG.SPIRIT)) {
        return custom('feed the ritual stones', log => feedStones(flags, log));
    }
    return custom('solve the ritual', solvePuzzle);
}

/** Bloom, fill, hunt, the loop the last 4 stages share. */
function ghastLoop(snap: QuestSnapshot, stage: number): QuestStep {
    if (heldId(snap, NS_ID.SICKLE_BLESSED) === 0) {
        return heldId(snap, NS_ID.SICKLE) > 0
            ? custom('bless the sickle', blessSickle)
            : (sickleStep(snap) ?? custom('bless the sickle', blessSickle));
    }
    const supplies = ghastSupplies(snap, stage);
    if (supplies) {
        return supplies;
    }
    if (heldId(snap, NS_ID.POUCH) > 0) {
        return custom('kill a ghast', killGhast(snap));
    }
    if (heldId(snap, NS_ID.POUCH_EMPTY) === 0) {
        if (!snap.bankKnown) {
            return { kind: 'scanBank' };
        }
        for (const id of [NS_ID.POUCH, NS_ID.POUCH_EMPTY]) {
            const count = bankedId(snap, id);
            if (count > 0) {
                return { kind: 'withdraw', items: [{ name: 'Druid pouch', id, qty: id === NS_ID.POUCH ? Math.min(3, count) : 1 }] };
            }
        }
        return custom('replace the druid pouch', replacePouch);
    }
    if (harvestHeld(snap) >= 3) {
        return custom('fill the druid pouch', fillPouch);
    }
    // Why: only the bloom costs prayer (pouch fills and ghast kills are free), so the altar trip is taken here only.
    if ((snap.prayer ?? BLOOM_MAX_COST) < BLOOM_MAX_COST) {
        return custom('recharge prayer at the Paterdomus altar', rechargePrayer);
    }
    return custom('harvest natures bounty', bloomWithSickle);
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    // Why: Both spirits require the amulet; equipping it before starting avoids an extra Lumbridge round trip.
    const wearing = amulet(snap);
    if (wearing) {
        return outside(snap, wearing);
    }
    // Why: from the ritual on the account goes from the camp to the grotto and back with no bank between, and the next one is packed for the ghasts.
    const rations = stage < NS_STAGE.PERFORMED_RITUAL ? swampRations(snap) : null;
    if (rations) {
        return rations;
    }
    if (stage === NS_STAGE.NOT_STARTED) {
        return outside(snap, talkTo(DREZEL));
    }
    switch (stage) {
        case NS_STAGE.STARTED:
        case NS_STAGE.ENTERED_SWAMP:
        case NS_STAGE.FAILED_TALK:
            return outside(snap, custom('find Filliman', log => talkFilliman(GHOST_TOPIC, log)));
        case NS_STAGE.SPOKEN_FILLIMAN:
            return outside(snap, custom('mirror', mirrorLeg));
        case NS_STAGE.SHOWN_MIRROR:
            return outside(snap, custom("Tarlock's journal", journalLeg));
        case NS_STAGE.GIVEN_JOURNAL:
            return outside(snap, custom('offer to help', askToHelp));
        case NS_STAGE.RECEIVED_SPELL:
            return outside(snap, talkTo(DREZEL));
        // Why: a held fungus proves the pick landed and the journal read trails it by a tick; branching on the page alone sent the bot back to Filliman for a scroll it didn't need.
        case NS_STAGE.BLESSED:
        case NS_STAGE.CASTED_SPELL:
        case NS_STAGE.PICKED_FUNGI:
        case NS_STAGE.SPOKEN_FILLIMAN2:
            return outside(snap, ritual(snap));
        case NS_STAGE.PERFORMED_RITUAL:
            return custom('enter the grotto', enterGrotto);
        case NS_STAGE.ENTERED_GROTTO:
            return custom('watch the transformation', log => talkInGrotto(THANKS, log));
        // Why: the sickle is fetched from a bank or cast beside one, so the ghasts are packed for on the way back with it.
        case NS_STAGE.FULL_TRANSFORM: {
            const fetch = sickleStep(snap) ?? ghastSupplies(snap, stage);
            return fetch ? outside(snap, fetch) : custom('hand over the sickle', log => talkInGrotto(THANKS, log));
        }
        case NS_STAGE.BLESSED_SICKLE:
        case NS_STAGE.CASTED_SICKLE_BLOOM:
        case NS_STAGE.PICKED_SICKLE:
        case NS_STAGE.ADDED_POUCH:
        case NS_STAGE.KILLED_GHAST1:
        case NS_STAGE.KILLED_GHAST2: {
            const step = ghastLoop(snap, stage);
            return step.kind === 'custom' && step.run === replacePouch ? step : outside(snap, step);
        }
        case NS_STAGE.KILLED_GHAST3:
            return custom('claim the reward', log => talkInGrotto(THANKS, log));
        default:
            return { kind: 'done' };
    }
}

export const druidspirit: QuestModule = {
    record: questRecord('druidspirit'),
    // Paterdomus, the swamp and Al Kharid: pinning one booth costs a kingdom crossing on the sickle leg.
    bank: 'nearest',
    tools: [...NS_TOOLS],
    ownsInventory: true,
    // Why: the road and the ghasts pack what they take, and a quest that eats is otherwise given eight rations before it starts.
    food: 0,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.5 },
    hops: NS_HOPS,
    readProgress: readDruidProgress,
    exit: exitAfterQuest,
    decide
};
