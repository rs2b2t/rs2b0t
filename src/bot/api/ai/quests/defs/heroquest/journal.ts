import { Game } from '../../../../game/Game.js';
import { questProgressAt, readQuestJournal, type JournalCache } from '../../journalReader.js';
import { matchJournal, normalizeJournal } from '../../journalText.js';
import type { QuestProgress } from '../../engine/types.js';
import type { HeroGang } from './config.js';
import { HERO_NAME } from './areas.js';

/** `%heroquest`, numbered as `quest_hero.constant` numbers it. */
export const HERO_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    PHOENIX_SPOKEN: 2,
    PHOENIX_ALFONSE: 3,
    PHOENIX_CHARLIE: 4,
    PHOENIX_KILLED_GRIP: 5,
    PHOENIX_ARMBAND: 6,
    BLACKARM_SPOKEN: 7,
    BLACKARM_HQ: 8,
    BLACKARM_PAPERS: 9,
    BLACKARM_MANSION: 10,
    BLACKARM_PAPERS_GIVEN: 11,
    BLACKARM_LOOTED: 12,
    BLACKARM_ARMBAND: 13,
    COMPLETE: 14
} as const;

export function journalGang(stage: number): HeroGang | null {
    if (stage >= HERO_STAGE.PHOENIX_SPOKEN && stage <= HERO_STAGE.PHOENIX_ARMBAND) return 'phoenix';
    if (stage >= HERO_STAGE.BLACKARM_SPOKEN && stage <= HERO_STAGE.BLACKARM_ARMBAND) return 'blackarm';
    return null;
}

// Why: colour tags become a space, so no needle may span a tag boundary, and every needle below opens with one because "she gave me" contains "he gave me".
function normalize(lines: readonly string[] | string): string {
    const body = normalizeJournal(lines);
    return body.length === 0 ? '' : ` ${body} `;
}

// Why: the page keeps every earlier line struck through, so this order separates the stages: each needle is that stage's own next-step line, which no later page repeats.
const STAGES: readonly [string, number][] = [
    [' quest complete!', HERO_STAGE.COMPLETE],
    [' in reward she gave me a master thief', HERO_STAGE.BLACKARM_ARMBAND],
    [' to prove my skills', HERO_STAGE.PHOENIX_ARMBAND],
    [" i gave scarface pete's candlestick to katrine", HERO_STAGE.BLACKARM_ARMBAND],
    [' i gave straven scarface', HERO_STAGE.PHOENIX_ARMBAND],
    [' with the help of a phoenix gang member who killed grip', HERO_STAGE.BLACKARM_LOOTED],
    [' after rewarding the player who assisted me', HERO_STAGE.BLACKARM_LOOTED],
    [' i can move around the hideout', HERO_STAGE.BLACKARM_PAPERS_GIVEN],
    // Why: "presented myself to" is the struck-through line at every later stage, and it doesn't contain this.
    [' need to present myself to', HERO_STAGE.BLACKARM_MANSION],
    [' disguise myself as', HERO_STAGE.BLACKARM_PAPERS],
    [' speak to other gang members', HERO_STAGE.BLACKARM_HQ],
    [' say the password she gave me', HERO_STAGE.BLACKARM_SPOKEN],
    [' a rival gang member collected a candlestick for me', HERO_STAGE.PHOENIX_KILLED_GRIP],
    [' as soon as they have given me my', HERO_STAGE.PHOENIX_KILLED_GRIP],
    [' help me get through this door', HERO_STAGE.PHOENIX_CHARLIE],
    [' speak to charlie round the back', HERO_STAGE.PHOENIX_ALFONSE],
    [' use the password he gave me at', HERO_STAGE.PHOENIX_SPOKEN],
    // Why: the phoenix intro line renders at every phoenix stage, so it only reads as STARTED once every later phoenix needle above has missed.
    [' i should visit their hideout', HERO_STAGE.STARTED],
    [' leader of the black arm gang', HERO_STAGE.STARTED],
    [' i can start this quest by speaking to', HERO_STAGE.NOT_STARTED],
    [' will let me into the', HERO_STAGE.STARTED]
];

// Why: the 3 item lines are driven by `~obj_gettotal`, which counts the bank as well as the pack, so they say the item exists somewhere, never that it's carried.
const FLAGS: readonly [string, string][] = [
    [' firebird feather - i now have one', 'feather'],
    [' cooked lava eel - i now have one', 'eel'],
    [' armband - i now have one', 'armband'],
    [' i have all required items', 'ready-to-hand-in']
];

export function parseHeroQuestJournal(lines: readonly string[] | string): QuestProgress | undefined {
    return matchJournal(normalize(lines), STAGES, FLAGS);
}

let owner: string | null = null;
let cache: JournalCache<QuestProgress> = {};

export function resetHeroQuestProgress(): void {
    owner = null;
    cache = {};
}

export async function readHeroQuestProgress(): Promise<QuestProgress | undefined> {
    const name = Game.myName();
    if (!name || owner !== name) {
        owner = name;
        cache = {};
    }
    const accountCache = cache;
    const previous = accountCache.lastGood;
    const progress = await readQuestJournal(HERO_NAME, HERO_STAGE, parseHeroQuestJournal, questProgressAt, accountCache);
    if (progress?.stage === HERO_STAGE.NOT_STARTED) {
        accountCache.lastGood = undefined;
    } else if (progress && previous && progress.stage < previous.stage
        && (progress.stage === HERO_STAGE.STARTED || journalGang(progress.stage) === journalGang(previous.stage))) {
        accountCache.lastGood = { ...progress, stage: previous.stage };
        return accountCache.lastGood;
    }
    return progress;
}
