import { customStep as custom, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { questRecord } from '../../data/quests.js';
import { heldId } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestPocket, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { APPROVAL_REGENT, AFFECTION_DONE, LOG_IDS, MISC_ID, MISC_TILE, onIsland, royalName, royalTile } from './areas.js';
import { giftIds, nextCourtAct } from './courting.js';
import { buyPosy, islandTalk, islandTalkStrict, islandUseOn, raiseApproval, royalEmote, sailToIsland, sailToRellekka } from './island.js';
import { MISC_STAGE, miscState, readMiscProgress, type MiscState } from './journal.js';
import { islandNeed, shoreKit } from './supplies.js';

export { MISC_QUEST, MISC_STAGE, parseMiscJournal, progressFromVarps, readMiscProgress } from './journal.js';
export { nextCourtAct } from './courting.js';

type Log = (m: string) => void;

function talk(name: string, npc: string, anchor: typeof MISC_TILE[keyof typeof MISC_TILE], prefer: string[] = []): QuestStep {
    return custom(name, log => islandTalk(npc, anchor, prefer, log));
}

const KING = (why: string, prefer: string[] = []): QuestStep => talk(`King Vargas: ${why}`, 'King Vargas', MISC_TILE.KING, prefer);
const SIGRID = (why: string): QuestStep => talk(`Queen Sigrid: ${why}`, 'Queen Sigrid', MISC_TILE.SIGRID);
const BRAND = (why: string): QuestStep => talk(`Prince Brand: ${why}`, 'Prince Brand', MISC_TILE.BRAND);
// Why: Ghrim's help menu follows the corrected anthem, and "What am I meant to be doing again?" is the one option on every version of it.
const GHRIM = (why: string): QuestStep => talk(`Advisor Ghrim: ${why}`, 'Advisor Ghrim', MISC_TILE.GHRIM, ['What am I meant to be doing again?']);

// Why: `opheldu,misc_giant_nib` is keyed on the nib, so the log is used on the nib, which turns the log's slot into the pen.
async function makePen(log: Log): Promise<boolean> {
    const logItem = Inventory.items().find(item => LOG_IDS.includes(item.id));
    const nib = Inventory.items().find(item => item.id === MISC_ID.NIB);
    if (!logItem || !nib) {
        log('no log and giant nib in the pack to make the pen');
        return false;
    }
    if (!(await logItem.useOn(nib))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(MISC_ID.PEN) > 0, 6000);
}

/** Stage 80: the pen chain, the iron bar to Derrik, the nib on a log, the pen to the king. */
function penStep(snap: QuestSnapshot): QuestStep {
    if (heldId(snap, MISC_ID.PEN) > 0) {
        return KING('the giant pen to sign the treaty');
    }
    if (heldId(snap, MISC_ID.NIB) > 0) {
        return custom('put the giant nib on a log', makePen);
    }
    return talk('Derrik: forge a giant nib from the iron bar', 'Derrik', MISC_TILE.DERRIK, ['I have a slightly strange request']);
}

/** Stage 90: court the royal, win the people with posies, then the king hands over the regency. */
function regencyStep(snap: QuestSnapshot, st: MiscState): QuestStep {
    const royal = royalName(st.female);
    const at = royalTile(st.female);
    if (st.affection < AFFECTION_DONE) {
        const act = nextCourtAct(st.female, st.affection, st.court);
        switch (act.kind) {
            case 'stuck':
                return waitStep(`courting ${royal}: ${act.why}`);
            case 'talk':
                return custom(`court ${royal}: ${act.why}`, log => islandTalkStrict(royal, at, act.prefer, log));
            case 'emote':
                return custom(`court ${royal}: ${act.why}`, log => royalEmote(st.female, act.button, act.bit, log));
            case 'give':
                if (act.gift === 'posy' && heldId(snap, MISC_ID.POSY) === 0) {
                    return custom('buy a posy from the flower girl', buyPosy);
                }
                return custom(`court ${royal}: ${act.why}`, log => islandUseOn(royal, at, giftIds(act.gift, st.female), ['Yes'], log));
            case 'done':
                break;
        }
    }
    if (st.approval < APPROVAL_REGENT) {
        return custom(`approval ${st.approval} of ${APPROVAL_REGENT}: posies from the flower girl`, raiseApproval);
    }
    return KING('the regency, with the royal engaged and the people behind you');
}

function islandStep(snap: QuestSnapshot, st: MiscState): QuestStep {
    const need = islandNeed(snap, st);
    if (need) {
        return custom(`sail back to Rellekka: ${need.why}`, sailToRellekka);
    }
    switch (st.stage) {
        case MISC_STAGE.NOT_STARTED:
            // Why: the throne room door only opens once the guard has granted an audience, and with Hero's Quest done he grants it unasked.
            if (!st.audience) {
                return talk('the door guard grants an audience', 'Guard', MISC_TILE.GUARD);
            }
            return KING("offer to rule in the king's stead", ['If I may be so bold']);
        case MISC_STAGE.TALKED_TO_KING:
            return SIGRID("the queen's terms for peace");
        case MISC_STAGE.TALKED_TO_QUEEN:
            return KING("the queen's terms");
        case MISC_STAGE.QUEEN_REQUESTS_RECOGNITION:
            return SIGRID('the queen asks for a new anthem');
        case MISC_STAGE.NEED_BARD:
            return BRAND('the prince writes the anthem');
        case MISC_STAGE.PRINCE_COMPOSED_ANTHEM:
        case MISC_STAGE.ADVISOR_CORRECTED_ANTHEM:
            if (st.stage === MISC_STAGE.ADVISOR_CORRECTED_ANTHEM && heldId(snap, MISC_ID.GOOD_ANTHEM) > 0) {
                return SIGRID('the corrected anthem');
            }
            if (heldId(snap, MISC_ID.AWFUL_ANTHEM) > 0) {
                return GHRIM('correct the awful anthem');
            }
            return BRAND('another copy of the anthem');
        case MISC_STAGE.QUEEN_GAVE_TREATY:
            return heldId(snap, MISC_ID.TREATY) > 0 ? KING('the treaty') : SIGRID('another treaty for the lost one');
        case MISC_STAGE.GAVE_KING_TREATY:
            return penStep(snap);
        case MISC_STAGE.KING_SIGNED_TREATY:
            return regencyStep(snap, st);
    }
    return waitStep(`unrecognized Throne of Miscellania stage ${st.stage}`);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage;
    if (snap.journal === 'complete' || (stage ?? 0) >= MISC_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    const st = miscState(snap.progress);
    if (!st) {
        return waitStep('Throne of Miscellania stage unavailable');
    }
    // Why: before the regency stage only the stage matters, which the journal gives; courting and posies need the varps' real numbers.
    if (!st.fromVarps && st.stage >= MISC_STAGE.KING_SIGNED_TREATY) {
        return waitStep("Throne of Miscellania's approval and courting varps have not arrived");
    }
    if (st.stage === MISC_STAGE.NOT_STARTED) {
        if (Quests.status("Hero's Quest") !== 'complete') {
            return waitStep("Hero's Quest must be complete before Throne of Miscellania");
        }
        if (Quests.status('The Fremennik Trials') !== 'complete') {
            return waitStep('The Fremennik Trials must be complete before Throne of Miscellania');
        }
    }
    if (onIsland(snap.tile)) {
        return islandStep(snap, st);
    }
    return shoreKit(snap, st) ?? custom('sail from Rellekka to Miscellania', sailToIsland);
}

// Why: the islands have no bank and no baked walk, so a resume or a bank walk from there leaves by the longship.
const ISLAND_POCKET: QuestPocket = {
    name: 'Miscellania',
    contains: onIsland,
    leave: sailToRellekka
};

/** The anthems and the treaty are done with once the treaty is signed; the nib and pen once the pen is handed over. */
function spent(snap: QuestSnapshot): readonly number[] {
    const stage = snap.progress?.stage ?? snap.stage ?? 0;
    if (stage >= MISC_STAGE.KING_SIGNED_TREATY) {
        return [MISC_ID.AWFUL_ANTHEM, MISC_ID.GOOD_ANTHEM, MISC_ID.TREATY, MISC_ID.NIB, MISC_ID.PEN, MISC_ID.IRON_BAR];
    }
    if (stage >= MISC_STAGE.QUEEN_GAVE_TREATY) {
        return [MISC_ID.AWFUL_ANTHEM, MISC_ID.GOOD_ANTHEM];
    }
    return [];
}

export const miscellania: QuestModule = {
    record: questRecord('misc'),
    bank: 'nearest',
    tools: ['coins', 'iron bar', 'logs', 'treaty', 'giant nib', 'giant pen', 'awful anthem', 'good anthem', 'flowers', 'gold ring', 'shortbow'],
    toolIds: [MISC_ID.AWFUL_ANTHEM, MISC_ID.GOOD_ANTHEM, MISC_ID.TREATY, MISC_ID.NIB, MISC_ID.PEN],
    spent,
    keepFromDrop: [MISC_ID.TREATY, MISC_ID.NIB, MISC_ID.PEN, MISC_ID.GOOD_ANTHEM],
    ownsInventory: true,
    readProgress: readMiscProgress,
    pockets: [ISLAND_POCKET],
    resumeAt: onIsland,
    coinFloat: 0,
    warnReadiness: () => (Skills.level('crafting') < 5
        ? 'Throne of Miscellania: the last courting gift is a ring, and making a gold ring needs Crafting 5 unless one is banked'
        : null),
    decide
};
