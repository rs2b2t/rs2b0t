import { reader } from '../../../../../adapter/ClientAdapter.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { questProgressAt, readQuestJournal } from '../../journalReader.js';
import { normalizeJournal } from '../../journalText.js';
import { flagValue, hasFlag, type QuestProgress } from '../../engine/types.js';
import { APPROVAL_START, MISC_VARP } from './areas.js';

export const MISC_QUEST = 'Throne of Miscellania';

/** Content `misc_quest` stages. */
export const MISC_STAGE = {
    NOT_STARTED: 0,
    TALKED_TO_KING: 10,
    TALKED_TO_QUEEN: 20,
    QUEEN_REQUESTS_RECOGNITION: 30,
    NEED_BARD: 40,
    PRINCE_COMPOSED_ANTHEM: 50,
    ADVISOR_CORRECTED_ANTHEM: 60,
    QUEEN_GAVE_TREATY: 70,
    GAVE_KING_TREATY: 80,
    KING_SIGNED_TREATY: 90,
    COMPLETE: 100
} as const;

export const MISC_FLAG = {
    /** The stage and the numbers below came from the varps, not the journal. */
    VARPS: 'varps',
    AUDIENCE: 'audience',
    FEMALE: 'female',
    APPROVAL: 'approval',
    AFFECTION: 'affection',
    COURT: 'court'
} as const;

/** The quest state; the numbers are only real when `fromVarps`, and read 0 from the journal. */
export interface MiscState {
    stage: number;
    fromVarps: boolean;
    approval: number;
    affection: number;
    /** `misc_varbit_3`, the courting flags. */
    court: number;
    audience: boolean;
    female: boolean;
}

export function miscState(progress: QuestProgress | undefined): MiscState | null {
    if (!progress) {
        return null;
    }
    return {
        stage: progress.stage,
        fromVarps: hasFlag(progress, MISC_FLAG.VARPS),
        approval: flagValue(progress, MISC_FLAG.APPROVAL) ?? 0,
        affection: flagValue(progress, MISC_FLAG.AFFECTION) ?? 0,
        court: flagValue(progress, MISC_FLAG.COURT) ?? 0,
        audience: hasFlag(progress, MISC_FLAG.AUDIENCE),
        female: hasFlag(progress, MISC_FLAG.FEMALE)
    };
}

export const approvalOf = (bits1: number): number => (bits1 >>> 18) & 127;
export const affectionOf = (bits1: number): number => (bits1 >>> 25) & 127;
export const courtFlag = (court: number, bit: number): boolean => ((court >>> bit) & 1) === 1;

/** Build progress from the four quest varps and the body type. */
export function progressFromVarps(quest: number, bits1: number, bits2: number, bits3: number, female: boolean): QuestProgress {
    // Why: the approval varbit reads 0 until the king's offer sets 25%, which is not an approval of 0.
    const approval = quest === MISC_STAGE.NOT_STARTED && approvalOf(bits1) === 0 ? APPROVAL_START : approvalOf(bits1);
    const flags = new Set<string>([
        MISC_FLAG.VARPS,
        `${MISC_FLAG.APPROVAL}:${approval}`,
        `${MISC_FLAG.AFFECTION}:${affectionOf(bits1)}`,
        `${MISC_FLAG.COURT}:${bits3 >>> 0}`
    ]);
    if (((bits2 >>> 30) & 1) === 1) {
        flags.add(MISC_FLAG.AUDIENCE);
    }
    if (female) {
        flags.add(MISC_FLAG.FEMALE);
    }
    return { stage: quest, flags };
}

// Why: the journal only carries the stage, and its lines are matched newest first because the struck-through history stays in the text.

/** Journal fallback for the stage, while the varps have not arrived. */
export function parseMiscJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalizeJournal(lines);
    const has = (s: string): boolean => text.includes(s);
    if (text.length === 0) {
        return undefined;
    }
    if (has('quest complete')) return questProgressAt(MISC_STAGE.COMPLETE);
    if (has('i can start this quest by talking to') && has('king vargas')) return questProgressAt(MISC_STAGE.NOT_STARTED);
    if (has('i gave the king the giant pen')) return questProgressAt(MISC_STAGE.KING_SIGNED_TREATY);
    if (has('i gave the king the treaty')) return questProgressAt(MISC_STAGE.GAVE_KING_TREATY);
    if (has('queen sigrid gave me the treaty')) return questProgressAt(MISC_STAGE.QUEEN_GAVE_TREATY);
    if (has('advisor ghrim made a better version')) return questProgressAt(MISC_STAGE.ADVISOR_CORRECTED_ANTHEM);
    if (has('prince brand composed an anthem')) return questProgressAt(MISC_STAGE.PRINCE_COMPOSED_ANTHEM);
    if (has('i talked to queen sigrid') && has('i talked to king vargas') && has('find a bard')) return questProgressAt(MISC_STAGE.NEED_BARD);
    if (has('i talked to king vargas') && has('national anthem')) return questProgressAt(MISC_STAGE.QUEEN_REQUESTS_RECOGNITION);
    if (has('i talked to queen sigrid')) return questProgressAt(MISC_STAGE.TALKED_TO_QUEEN);
    if (has('i offered to become the new ruler')) return questProgressAt(MISC_STAGE.TALKED_TO_KING);
    return undefined;
}

// Why: `misc_quest` and the three varbit varps are transmitted, so they carry the stage, approval, affection and every courting flag without opening the journal.
// Why: a varp that has not arrived reads 0, which looks like a quest not started; the journal settles that case.

export async function readMiscProgress(): Promise<QuestProgress | undefined> {
    const status = Quests.status(MISC_QUEST);
    if (status === 'complete') {
        return questProgressAt(MISC_STAGE.COMPLETE);
    }
    const quest = reader.varp(MISC_VARP.QUEST);
    const female = reader.selfGender() === 1;
    if (quest > 0 || status === 'notStarted') {
        return progressFromVarps(
            quest,
            reader.varp(MISC_VARP.BITS_1),
            reader.varp(MISC_VARP.BITS_2),
            reader.varp(MISC_VARP.BITS_3),
            female
        );
    }
    return readQuestJournal(MISC_QUEST, MISC_STAGE, parseMiscJournal, questProgressAt);
}
