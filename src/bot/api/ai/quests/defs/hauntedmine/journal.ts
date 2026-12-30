import { questProgressAt, readQuestJournal, type JournalCache } from '../../journalReader.js';
import { normalizeJournal as normalize } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';
import { HM_QUEST, HM_STAGE } from './areas.js';

// Why: hauntedmine_journal.rs2 keeps the earlier lines struck through, so the markers are tested newest first; 7 and 8 share their text.
const MARKERS: readonly [string, number][] = [
    ['quest complete', HM_STAGE.COMPLETE],
    ['make use of them', HM_STAGE.REWARD_DOOR],
    ['i should now find where to use this', HM_STAGE.BOSS_DEFEATED],
    ['i had to use a glowing fungus from the upper levels to light', HM_STAGE.LIGHT_STAIRS],
    ['the mines are too dark to navigate at this level', HM_STAGE.DARK_STAIRS],
    ['i managed to start the lift which allowed me to get to the lower', HM_STAGE.LIFT_USED],
    ['requires a key to be started', HM_STAGE.LIFT_FOUND],
    ['i managed to get into the mines via a thin tunnel high', HM_STAGE.TUNNEL],
    ['other than the sealed main entrance', HM_STAGE.STARTED],
    ['i can start this quest by speaking to the', HM_STAGE.NOT_STARTED]
];

export function parseHauntedJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    const hit = MARKERS.find(([needle]) => text.includes(needle));
    return hit ? questProgressAt(hit[1]) : undefined;
}

/** A failed read doesn't mean the quest went backwards. */
const cache: JournalCache<QuestProgress> = {};

export function readHauntedProgress(): Promise<QuestProgress | undefined> {
    return readQuestJournal(HM_QUEST, HM_STAGE, parseHauntedJournal, questProgressAt, cache);
}
