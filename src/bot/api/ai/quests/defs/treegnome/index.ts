import { customStep as custom, decideJournalStage, talkTo, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import type { NpcStop } from '../../exec/primitives.js';
import { LOGS_WANTED, TG_ITEM, TG_NPC, TG_TILE, held, inStronghold, type TgItem } from './areas.js';
import { TG_STAGE, readTreeGnomeProgress } from './journal.js';
import { winsUnfed } from '../../fight/plan.js';
import { killTheWarlord, WARLORD_FIGHT } from './combat.js';
import { fireBallista, leaveStronghold, takeTheOrb } from './stronghold.js';
import { armForTheWarlord, chopLogs, scanBank, sourceAxe } from './supplies.js';
import { fightStyle, fightSupplies } from '../../fight/style.js';
import { FOOD_FLOAT, PACKED_FOODS } from '../../food.js';
import { STRIKE_RUNES } from '../../strike.js';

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
const TAKE_ORB = custom("search the Khazard chest for the gnomes' orb", takeTheOrb);
const TOOLS = ['logs', 'axe', 'orb of protection', 'gnome amulet', 'coins', ...STRIKE_RUNES];

function hunt(snap: QuestSnapshot): QuestStep {
    const supplies = fightSupplies(snap, WARLORD_FIGHT, TG_TILE.BANK, TOOLS);
    if (supplies) return supplies;
    const style = fightStyle(snap, WARLORD_FIGHT);
    return custom(`${style === 'cast' ? 'shoot' : 'kill'} the Khazard warlord for the last two orbs`, log => killTheWarlord(style, log, winsUnfed(snap, [WARLORD_FIGHT.melee])));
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
function reclaim(snap: QuestSnapshot, item: TgItem, earn: (snap: QuestSnapshot) => QuestStep): QuestStep {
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
        : earn(snap);
}

function stageStep(snap: QuestSnapshot, stage: number): QuestStep {
    switch (stage) {
        case TG_STAGE.NOT_STARTED:
            return talkTo(BOLREN);
        case TG_STAGE.STARTED:
        case TG_STAGE.GAVE_LOGS:
            return talkTo(MONTAI);
        case TG_STAGE.SPOKEN_MONTAI:
            return logsLeg(snap);
        case TG_STAGE.FINDING_TRACKERS:
            return custom('fire the gnome ballista at the stronghold', fireBallista);
        case TG_STAGE.BALLISTA_FIRED:
            return TAKE_ORB;
        case TG_STAGE.RETRIEVED_ORB:
            return reclaim(snap, TG_ITEM.ORB, () => TAKE_ORB);
        case TG_STAGE.RETURNED_FIRST_ORB:
            return hunt(snap);
        case TG_STAGE.DEFEATED_WARLORD:
            return reclaim(snap, TG_ITEM.ORBS, hunt);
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
        return chestBusiness(snap, stage) ? TAKE_ORB : LEAVE;
    }
    // Why: the kit comes out on the opening bank trip; arming at the first fight walks the battlefield back to Ardougne for it.
    return armForTheWarlord(snap) ?? stageStep(snap, stage);
}

function warnReadiness(): string | null {
    return 'Tree Gnome Village ends on a warlord with 170 hitpoints: by hand from about 40 in melee with Protect from Melee, else with Strikes, 411 of them at Magic 1 and 84 at 13.';
}

export const treegnome: QuestModule = {
    record: questRecord('tree'),
    // Why: the wall and the chest both set a commander on the account, and swinging back at one walks it off the door or ladder it is about to use.
    autoRetaliate: snap => !inStronghold(snap.tile),
    bank: TG_TILE.BANK,
    food: FOOD_FLOAT,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.5 },
    tools: TOOLS,
    readProgress: readTreeGnomeProgress,
    exit: leaveStronghold,
    warnReadiness,
    decide
};
