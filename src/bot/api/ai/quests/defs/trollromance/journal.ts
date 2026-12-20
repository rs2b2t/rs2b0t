import { questProgressAt, readQuestJournal } from '../../journalReader.js';
import { normalizeJournal } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';

export const TROLL_ROMANCE_QUEST = 'Troll Romance';

/** Content `troll_love` stages; the varp is not transmitted, so the journal is the only reading. */
export const TR_STAGE = {
    NOT_STARTED: 0,
    STARTED: 5,
    AGA_WANTS_TROLLWEISS: 10,
    LEARNT_ABOUT_TROLLWEISS: 15,
    BRING_DUNSTAN_MATERIALS: 20,
    DUNSTAN_MADE_SLED: 22,
    WAXED_SLED: 25,
    PICKED_TROLLWEISS: 30,
    DISPOSE_OF_ARRG: 35,
    DEFEATED_ARRG: 40,
    COMPLETE: 45
} as const;

// Why: `troll_love_journal.rs2` keeps every earlier stage as struck-through history, so the open line of the newest stage is matched first.
const MARKERS: readonly (readonly [string, number])[] = [
    ['quest complete', TR_STAGE.COMPLETE],
    ['i should talk to ug to get my reward', TR_STAGE.DEFEATED_ARRG],
    ['i have to defeat arrg', TR_STAGE.DISPOSE_OF_ARRG],
    ['i should give the trollweiss to ug', TR_STAGE.PICKED_TROLLWEISS],
    ['trollweiss from the plateau past the', TR_STAGE.WAXED_SLED],
    ['swamp tar and a cake tin', TR_STAGE.DUNSTAN_MADE_SLED],
    ['need some yew or maple logs', TR_STAGE.BRING_DUNSTAN_MATERIALS],
    ['i should talk to dunstan about the sled', TR_STAGE.LEARNT_ABOUT_TROLLWEISS],
    ['i should ask someone about trollweiss', TR_STAGE.AGA_WANTS_TROLLWEISS],
    ['i should speak to aga', TR_STAGE.STARTED],
    ['i can start this quest by speaking to ug', TR_STAGE.NOT_STARTED]
];

/** Map the quest-list journal text to the content stage. */
export function parseTrollRomanceJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalizeJournal(lines);
    const hit = MARKERS.find(([needle]) => text.includes(needle));
    return hit ? questProgressAt(hit[1]) : undefined;
}

export function readTrollRomanceProgress(): Promise<QuestProgress | undefined> {
    return readQuestJournal(TROLL_ROMANCE_QUEST, TR_STAGE, parseTrollRomanceJournal, questProgressAt);
}
