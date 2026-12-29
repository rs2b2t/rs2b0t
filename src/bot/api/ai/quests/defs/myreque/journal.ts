import { readQuestJournal, type JournalCache } from '../../journalReader.js';
import { normalizeJournal as normalize } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';
import { MY_QUEST, MY_STAGE } from './areas.js';

// Why: `routequest_journal.rs2` keeps the earlier pages' text, so stage markers are tested newest-first.
const MARKERS: readonly [string, number][] = [
    ['quest complete', MY_STAGE.COMPLETE],
    ['i climbed out of the basement of the inn', MY_STAGE.FOUND_EXIT],
    ['i went through the secret wall veliaf told me about', MY_STAGE.FOUND_WALL],
    ['he says i can get into the basement', MY_STAGE.TOLD_EXIT],
    ['i killed the hell hound and saved the rest of the myreque', MY_STAGE.SAVED],
    ['vanstrom killed sani and harold then summoned a hell hound', MY_STAGE.AMBUSH],
    ['i tried talking to veliaf but he was still busy', MY_STAGE.CUTSCENE],
    ['i met veliaf, he seems to be the leader of the myreque', MY_STAGE.MET_VELIAF],
    ['i entered an underground area', MY_STAGE.UNDERGROUND],
    ["he'll unlock the door for me now", MY_STAGE.ANSWERED],
    ['i came across a guard called', MY_STAGE.FOUND_GUARD],
    ['borrowed the boat and travelled to the', MY_STAGE.ENTERED_HOLLOW],
    ['the boatman loaned me the use of his boat', MY_STAGE.BOAT_REPAIRED],
    ['but i can use his boat', MY_STAGE.BOAT_REPAIRED],
    ['persuaded the boatman to help', MY_STAGE.BOATMAN_AGREED],
    ["won't take me to the myreque's hideout", MY_STAGE.SPOKE_BOATMAN],
    ['asked me to take some weapons to a group', MY_STAGE.STARTED],
    ['i can start this quest by talking to a stranger', MY_STAGE.NOT_STARTED]
];

export function parseMyrequeJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    const hit = MARKERS.find(([needle]) => text.includes(needle));
    return hit ? { stage: hit[1], flags: new Set<string>() } : undefined;
}

/** A failed read doesn't mean the quest went backwards. */
const cache: JournalCache<QuestProgress> = {};

export function readMyrequeProgress(): Promise<QuestProgress | undefined> {
    return readQuestJournal(MY_QUEST, MY_STAGE, parseMyrequeJournal, stage => ({ stage, flags: new Set<string>() }), cache);
}
