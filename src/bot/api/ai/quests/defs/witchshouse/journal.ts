import { questProgressAt, readQuestJournal } from '../../journalReader.js';
import { normalizeJournal } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';
import { WITCHS_HOUSE_QUEST } from './areas.js';

/** Matches content `quest_ball.constant`; 4 is unused there. */
export const WH_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    FOUND_MAGNET: 2,
    UNLOCKED_DOOR: 3,
    READ_DIARY: 5,
    DEFEATED: 6,
    COMPLETE: 7
} as const;

function normalize(lines: readonly string[] | string): string {
    return ' ' + normalizeJournal(lines);
}

// Why: the older back-door page keeps the magnet line struck through, so this order separates them; the newer pages drop that line and show stages 1 and 2 alike.
// Why: stages 3 and 5 render from one branch of `ball_journal.rs2`, so the diary read is invisible here and `DiaryState` carries it instead.
const STAGES: readonly [string, number][] = [
    [' quest complete!', WH_STAGE.COMPLETE],
    [' now the shapeshifter is dead', WH_STAGE.DEFEATED],
    [' i have worked out how to unlock the back door', WH_STAGE.UNLOCKED_DOOR],
    [' i should avoid the witch to reach the shed', WH_STAGE.UNLOCKED_DOOR],
    [' i have found a magnet in a cupboard', WH_STAGE.FOUND_MAGNET],
    [' i should find a way into the garden', WH_STAGE.STARTED],
    [' i can start this quest', WH_STAGE.NOT_STARTED]
];

/**
 * Journal text to a varp-aligned stage.
 * @see Server content ball_journal.rs2
 */
export function parseWitchsHouseJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    const hit = STAGES.find(([needle]) => text.includes(needle));
    return hit ? { stage: hit[1], flags: new Set<string>() } : undefined;
}

// Why: `witch.rs2` can reset the varp from 3 to 1, so do not retain a later cached stage.

export function readWitchsHouseProgress(): Promise<QuestProgress | undefined> {
    return readQuestJournal(WITCHS_HOUSE_QUEST, WH_STAGE, parseWitchsHouseJournal, questProgressAt);
}
