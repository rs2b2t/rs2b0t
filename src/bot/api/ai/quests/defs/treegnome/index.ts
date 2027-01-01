import { customStep as custom, decideJournalStage, talkTo, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import type { NpcStop } from '../../exec/primitives.js';
import { LOGS_WANTED, TG_ITEM, TG_NPC, TG_TILE, held, inStronghold, type TgItem } from './areas.js';
import { TG_STAGE, readTreeGnomeProgress } from './journal.js';
import { isLow, killTheWarlord, shootTheWarlord } from './combat.js';
import { fireBallista, leaveStronghold, takeTheOrb } from './stronghold.js';
import { armForTheWarlord, canStrike, chopLogs, rations, roomForOrb, scanBank, sourceAxe, TOOLS, topUpFood } from './supplies.js';
import { carriedRations, FOOD_FLOAT, QUEST_RATIONS } from '../../food.js';
import { prepareStrikes } from '../../strike.js';

const BOLREN: NpcStop = {
    npc: TG_NPC.BOLREN,
    anchor: TG_TILE.BOLREN,
    leash: 8,
    prefer: [
        'Can I help at all?',
        'I would be glad to help.',
        'I will find the warlord and bring back the orbs.',
        'Yes please.'
    ]
};

const MONTAI: NpcStop = {
    npc: TG_NPC.MONTAI,
    anchor: TG_TILE.MONTAI,
    leash: 8,
    prefer: ["Ok, I'll gather some wood.", "I'll try my best."]
};

const LEAVE = custom('walk out of the Khazard stronghold', leaveStronghold);
const KILL_WARLORD = custom('kill the Khazard warlord for the last two orbs', killTheWarlord);
const SHOOT_WARLORD = custom('cast at the Khazard warlord for the last two orbs', shootTheWarlord);

const takeOrb = (snap: QuestSnapshot): QuestStep =>
    custom("search the Khazard chest for the gnomes' orb", log => takeTheOrb(isLow(snap), log));

/** The run past the commanders costs a low account a few blows, so it does not set out without food. */
function fetchOrb(snap: QuestSnapshot): QuestStep {
    return roomForOrb(snap) ?? (isLow(snap) && carriedRations(snap) === 0 ? rations(snap) : null) ?? takeOrb(snap);
}

function hunt(snap: QuestSnapshot): QuestStep {
    if (!isLow(snap)) return topUpFood(snap) ?? roomForOrb(snap) ?? KILL_WARLORD;
    return (canStrike(snap) ? null : prepareStrikes(snap, TOOLS)) ?? roomForOrb(snap) ?? SHOOT_WARLORD;
}

function logsLeg(snap: QuestSnapshot): QuestStep {
    if (held(snap, TG_ITEM.LOGS) >= LOGS_WANTED) {
        return talkTo(MONTAI);
    }
    return sourceAxe(snap) ?? custom(`chop ${LOGS_WANTED} logs on the battlefield`, chopLogs);
}

const CEREMONY_RANGE = 12;

// Why: the chest and the warlord both refuse while a copy sits in the bank, so a banked orb has to come back out.
// Why: Bolren deletes the orbs a tick before the queue that finishes the quest, so an empty pack at his feet is that gap.
function reclaim(snap: QuestSnapshot, item: TgItem, earn: QuestStep): QuestStep {
    if (held(snap, item) > 0) {
        return talkTo(BOLREN);
    }
    if (snap.tile && TG_TILE.BOLREN.distanceTo(snap.tile) <= CEREMONY_RANGE) {
        return waitStep('King Bolren is running the ceremony');
    }
    if (snap.bankKnown !== true) {
        return scanBank();
    }
    return (snap.bankIds?.get(item.id) ?? 0) > 0
        ? { kind: 'withdraw', items: [{ name: item.name, qty: 1, id: item.id }], bank: TG_TILE.BANK }
        : earn;
}

function stageStep(snap: QuestSnapshot, stage: number): QuestStep {
    switch (stage) {
        case TG_STAGE.NOT_STARTED:
            // Why: the axe shop is by the bank in Ardougne, and asked for by Montai it costs the walk back there from the battlefield.
            return (held(snap, TG_ITEM.LOGS) < LOGS_WANTED ? sourceAxe(snap) : null) ?? talkTo(BOLREN);
        case TG_STAGE.STARTED:
        case TG_STAGE.GAVE_LOGS:
            return talkTo(MONTAI);
        case TG_STAGE.SPOKEN_MONTAI:
            return logsLeg(snap);
        case TG_STAGE.FINDING_TRACKERS:
            return custom('fire the gnome ballista at the stronghold', fireBallista);
        case TG_STAGE.BALLISTA_FIRED:
            return fetchOrb(snap);
        case TG_STAGE.RETRIEVED_ORB:
            return reclaim(snap, TG_ITEM.ORB, fetchOrb(snap));
        case TG_STAGE.RETURNED_FIRST_ORB:
            return hunt(snap);
        case TG_STAGE.DEFEATED_WARLORD:
            return reclaim(snap, TG_ITEM.ORBS, hunt(snap));
        default:
            return waitStep(`Tree Gnome Village stage ${stage} is not implemented`);
    }
}

/** The chest is the only errand the stronghold pocket can run; everything else walks out first. */
function chestBusiness(snap: QuestSnapshot, stage: number): boolean {
    if (stage === TG_STAGE.BALLISTA_FIRED) {
        return true;
    }
    // Why: the chest refuses while a copy sits in the bank, so a banked orb means walk out.
    return stage === TG_STAGE.RETRIEVED_ORB
        && held(snap, TG_ITEM.ORB) === 0
        && (snap.bankIds?.get(TG_ITEM.ORB.id) ?? 0) === 0;
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage, 'Tree Gnome Village journal stage unavailable');
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    if (inStronghold(snap.tile)) {
        return chestBusiness(snap, stage) ? takeOrb(snap) : LEAVE;
    }
    // Why: the kit comes out on the opening bank trip; arming at the first fight walks the battlefield back to Ardougne for it.
    // Why: the runes for the warlord are sold in Port Sarim, so bought at his stage they cost the walk there and back a second time.
    const kit = !isLow(snap) ? armForTheWarlord(snap)
        : stage === TG_STAGE.NOT_STARTED ? prepareStrikes(snap, TOOLS) ?? rations(snap) : null;
    return kit ?? stageStep(snap, stage);
}

/** Proven floor 70 melee in rune with Protect from Melee; 50 is the next probe. */
function warnReadiness(): string | null {
    return 'Tree Gnome Village ends on a level 112 warlord with 170 hitpoints — 70 melee in rune took him without a hit landing;'
        + ' under 40 the account casts Strikes at him from the edge of his reach, some 60 of them at Magic 13 and two loads of runes at 1.';
}

export const treegnome: QuestModule = {
    record: questRecord('tree'),
    bank: TG_TILE.BANK,
    food: FOOD_FLOAT,
    sustain: { foods: QUEST_RATIONS, eatBelowHp: 0.5 },
    // Why: with the option on, a low account that stops for a door or a bite turns to fight the commander it is running from.
    autoRetaliate: snap => !isLow(snap),
    tools: TOOLS,
    readProgress: readTreeGnomeProgress,
    exit: leaveStronghold,
    warnReadiness,
    decide
};
