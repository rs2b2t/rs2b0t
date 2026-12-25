import { questProgressAt, readQuestJournal, type JournalCache } from '../../journalReader.js';
import { normalizeJournal as normalize } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';
import { MM_FLAG, MM_QUEST, MM_STAGE } from './areas.js';

// Why: each chapter's finished lines stay on the page, so the needles are each section's newest line, most advanced first.

const LATE: readonly [number, string][] = [
    [MM_STAGE.COMPLETE, 'i found daero and enrolled'],
    [MM_STAGE.TRAINING, 'i should find daero and enroll'],
    [MM_STAGE.REWARD, 'he gave me a huge stack of gold coins'],
    [MM_STAGE.REWARD, 'i have reported to king narnode.'],
    [MM_STAGE.REPORT, 'i must now report to king narnode'],
    [MM_STAGE.DEMON, 'i have been warned not to wear the sigil']
];

const CHAPTER_3: readonly [number, string][] = [
    [MM_STAGE.GARKOR_PLAN, 'i have rescued one of the monkeys from the zoo'],
    [MM_STAGE.ZOO, 'to demonstrate my worthiness'],
    [MM_STAGE.AWOWOGEI, 'i must seek audience with awowogei']
];

const CHAPTER_1: readonly [number, string][] = [
    [MM_STAGE.CRASH_ISLAND, 'waydar and i landed our glider'],
    [MM_STAGE.FLY, 'i have completed reinitialisation'],
    [MM_STAGE.REINIT, 'i cannot go on the mission until reinitialisation'],
    [MM_STAGE.HANGAR_INTRO, 'i have been taken to the underground military glider hangar'],
    [MM_STAGE.DAERO_BRIEF, 'the orders say i am to undertake'],
    [MM_STAGE.DAERO_BRIEF, "i have given narnode's orders to daero"],
    [MM_STAGE.ORDERS, 'narnode has given me some handwritten orders'],
    [MM_STAGE.REPORT_NARNODE, 'i should report back to king narnode'],
    [MM_STAGE.REPORT_NARNODE, 'i have reported back to king narnode'],
    [MM_STAGE.SHIPYARD, 'chapter 1:']
];

// Why: Zooknock's lists differ only by colour, and `split_init` re-emits the active tags at the head of every wrapped line, so every tag but `@str@` is stripped.

/** Normalise journal lines, keeping only the `@str@` marker. */
function struck(lines: readonly string[] | string): string {
    return (typeof lines === 'string' ? lines : lines.join(' '))
        .replace(/@(?!str@)[a-z0-9]{3}@/gi, '')
        .replace(/[|\s]+/g, ' ')
        .trim()
        .toLowerCase();
}

/** Zooknock's list lines (mm_journal.rs2), with the flag each one struck through sets. */
const ZOOKNOCK_LIST: readonly [string, string][] = [
    [MM_FLAG.GOLD, 'a gold bar.'],
    [MM_FLAG.MOULD, 'a monkey amulet mould.'],
    [MM_FLAG.DENTURES, 'something to do with monkey speech.'],
    [MM_FLAG.TALISMAN, 'an authentic magical monkey talisman.'],
    [MM_FLAG.REMAINS, 'some kind of monkey remains.']
];

function struckItem(tagged: string, item: string): boolean {
    return tagged.includes(`@str@ - ${item}`) || tagged.includes(`@str@- ${item}`) || tagged.includes(`@str@-${item}`);
}

export function parseMonkeyMadnessJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    if (text === '') {
        return undefined;
    }
    if (text.includes('to start this quest i must check how king shareen')) {
        return questProgressAt(MM_STAGE.NOT_STARTED);
    }
    for (const [stage, needle] of LATE) {
        if (text.includes(needle)) return questProgressAt(stage);
    }
    if (text.includes('chapter 3:')) {
        for (const [stage, needle] of CHAPTER_3) {
            if (text.includes(needle)) return questProgressAt(stage);
        }
        return questProgressAt(MM_STAGE.DISGUISE);
    }
    if (text.includes('chapter 2:')) {
        if (text.includes('i am collecting items for zooknock')) {
            const tagged = struck(lines);
            const flags = new Set<string>();
            for (const [flag, item] of ZOOKNOCK_LIST) {
                if (struckItem(tagged, item)) flags.add(flag);
            }
            if (text.includes('for the monkey amulet i needed to give him')) {
                flags.add(MM_FLAG.AMULET_DONE);
            }
            return { stage: MM_STAGE.ITEMS, flags };
        }
        return questProgressAt(text.includes('i found sergeant gakor hiding') ? MM_STAGE.ZOOKNOCK : MM_STAGE.GARKOR);
    }
    for (const [stage, needle] of CHAPTER_1) {
        if (!text.includes(needle)) continue;
        if (stage !== MM_STAGE.CRASH_ISLAND) return questProgressAt(stage);
        // Why: `split_init` cuts the page at 49 lines, so Lumdo's section may never show; Crash Island runs a full round whatever these say.
        const flags = new Set<string>();
        if (text.includes('i found lumdo standing on a beach')) flags.add(MM_FLAG.LUMDO_MET);
        if (text.includes('lumdo said the 10th squad were blown off course')) flags.add(MM_FLAG.LUMDO_REFUSED);
        return { stage, flags };
    }
    return undefined;
}

/** Stands in when a read fails. */
const cache: JournalCache<QuestProgress> = {};

export function readMonkeyMadnessProgress(): Promise<QuestProgress | undefined> {
    return readQuestJournal(MM_QUEST, MM_STAGE, parseMonkeyMadnessJournal, questProgressAt, cache);
}
