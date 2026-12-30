// docs/QUESTS.md
import { customStep, journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { QUEST_FOOD_ITEMS, questFoodNames } from '../../food.js';
import { TAVERLEY_FOODS, taverleySupplies, taverleyShield } from './supplies.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { BARCRAWL_CARD, BARCRAWL_GP } from '../../barcrawl/BarcrawlLogic.js';
import { AFTER_HORROR_KEEP } from '../fightarena/index.js';
import {
    ANTIPOISON_DOSES, ANTIPOISON_GP, CAGE_ID, CAGE_NAME, EVERY_CAGE, EVERY_SCORPION, SC_ID, SC_ITEM,
    SC_STAGE, SC_TILE, SCORPION_LABEL, THORMAC, caughtIn
} from './areas.js';
import { readScorpionProgress } from './journal.js';
import { leaveDeepDungeon } from './dungeon.js';
import { CATCH_LEG, askTheSeer } from './legs.js';
import { FOOD_FLOAT } from '../../food.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';

function firstCage(counts: ReadonlyMap<number, number> | undefined): number | undefined {
    for (const id of EVERY_CAGE) {
        if ((counts?.get(id) ?? 0) > 0) {
            return id;
        }
    }
    return undefined;
}

// Why: `thormac_lost_cage` hands nothing to a full pack ("you had better free some space and come back"), and the first cage, a bare `inv_add` before the quest starts, drops to the floor.

/** Thormac for a cage, with a slot freed at the bank first when the pack is full. */
function askForCage(snap: QuestSnapshot): QuestStep {
    if ((snap.freeSlots ?? 28) > 0) return talkTo(THORMAC);
    return {
        kind: 'deposit',
        keep: [...(scorpcatcher.tools ?? []), 'coins', ...questFoodNames(TAVERLEY_FOODS)],
        room: 1,
        roomKeep: { foods: QUEST_FOOD_ITEMS.map(item => item.id) },
        reason: "room for Thormac's cage"
    };
}

// Why: Thormac replaces a cage only when none exists in inventory or bank, so withdraw banked cages first.

export function decide(snap: QuestSnapshot, dragonSlayerDone = (): boolean => Quests.status('Dragon Slayer') === 'complete'): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') {
        return firstCage(snap.invIds) === undefined ? askForCage(snap) : talkTo(THORMAC);
    }

    const held = firstCage(snap.invIds);
    if (held === undefined) {
        if (snap.bankKnown !== true) {
            return { kind: 'scanBank' };
        }
        const banked = firstCage(snap.bankIds);
        if (banked !== undefined) {
            return { kind: 'withdraw', items: [{ name: CAGE_NAME, qty: 1, id: banked }] };
        }
        return askForCage(snap);
    }
    if (held === CAGE_ID.FULL) {
        return talkTo(THORMAC);
    }

    const progress = snap.progress;
    if (progress === undefined) {
        return waitStep('Scorpion Catcher journal stage unavailable');
    }
    // Why: the seer's first hint is what makes the Taverley wall searchable, and the other 2 scorpions are already where they will be.
    if (progress.stage < SC_STAGE.FIRST_HINT) {
        return customStep('ask the Seer where the scorpions are', askTheSeer);
    }

    const caught = caughtIn(held);
    const next = EVERY_SCORPION.find(key => !caught.has(key));
    if (next === undefined) {
        return talkTo(THORMAC);
    }
    const shield = next === 'a' ? taverleyShield(snap, dragonSlayerDone) : null;
    if (shield) return shield;
    const supply = next === 'a' ? taverleySupplies(snap, questFoodNames(TAVERLEY_FOODS)) : null;
    if (supply) return supply;
    if (next === 'b' && (snap.inv.get(BARCRAWL_CARD.toLowerCase()) ?? 0) === 0) {
        if (!snap.bankKnown) return { kind: 'scanBank' };
        if ((snap.bank?.get(BARCRAWL_CARD.toLowerCase()) ?? 0) > 0) {
            return { kind: 'withdraw', items: [{ name: BARCRAWL_CARD, qty: 1 }] };
        }
    }
    // Why: the deep gate never uses the key up, so a banked one saves the Jailer fight and Velrak's cell; drawn only above ground, where the bank is a walk.
    const aboveGround = snap.tile !== null && snap.tile !== undefined && snap.tile.z < 6400;
    if (next === 'a' && aboveGround && heldId(snap, SC_ID.DUSTY_KEY) === 0 && bankedId(snap, SC_ID.DUSTY_KEY) > 0) {
        return { kind: 'withdraw', items: [{ name: SC_ITEM.DUSTY_KEY, qty: 1, id: SC_ID.DUSTY_KEY }] };
    }
    return customStep(`catch the ${SCORPION_LABEL[next]} scorpion`, CATCH_LEG[next]);
}

// Why: 31 Prayer is the journal's own gate, but joining the order needs it unboosted and the Jailer, the dragon corridor and Protect from Magic are all live combat the record cannot express.

export function warnReadiness(): string | null {
    const prayer = Skills.level('prayer');
    if (prayer < 37) {
        return `Scorpion Catcher: Prayer ${prayer}, 31 opens the monastery, but the blue dragons between the`
            + ' dusty-key gate and the coffins hit 30 through Protect from Magic at 37 and 50 without it';
    }
    const attack = Math.min(Skills.level('attack'), Skills.level('strength'), Skills.level('defence'));
    if (attack < 40) {
        return `Scorpion Catcher: melee ${attack}, the Jailer is level 47 and has to die for the jail key`;
    }
    return null;
}

export const scorpcatcher: QuestModule = {
    record: questRecord('scorpcatcher'),
    // Why: the quest is spread over the Sorcerer's Tower, the Barbarian Outpost, Taverley Dungeon and the monastery, so the nearest bank beats any one of them pinned.
    bank: SC_TILE.BANK,
    food: FOOD_FLOAT,
    // Why: the 10-bar barcrawl is the only way past the outpost gate and the Karamja antipoison is 2 ferry fares on top, both from the engine's coin float.
    coinFloat: Math.max(1000, BARCRAWL_GP * 2 + ANTIPOISON_GP),
    tools: [CAGE_NAME, SC_ITEM.DUSTY_KEY, SC_ITEM.JAIL_KEY, SC_ITEM.DRAGON_SHIELD, BARCRAWL_CARD, ...ANTIPOISON_DOSES],
    fullBankKeep: AFTER_HORROR_KEEP,
    sustain: { foods: TAVERLEY_FOODS, eatBelowHp: 0.6 },
    readProgress: readScorpionProgress,
    exit: leaveDeepDungeon,
    warnReadiness,
    decide: snap => decide(snap)
};
