import { Npcs } from '../../../../npcs/Npcs.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { normalizeJournal } from '../../journalText.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { FA_NPC, pocketOf } from './areas.js';

export const FIGHT_ARENA_QUEST = 'Fight Arena';

/** Mirrors `%arenaquest` in `quest_arena.constant`. Stages 4 and 7 are never set. */
export const FA_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    OBTAINED_ARMOUR: 2,
    SPOKEN_DRUNKGUARD: 3,
    GIVEN_KHALI_BREW: 5,
    ENTERED_OGRE_FIGHT: 6,
    DEFEATED_OGRE: 8,
    SENT_JAIL: 9,
    DEFEATED_SCORPION: 10,
    DEFEATED_BOUNCER: 11,
    FREED_SERVILS: 12,
    DEFEATED_KHAZARD: 13,
    COMPLETE: 14
} as const;

export { normalizeJournal };

// Why: the journal keeps every earlier paragraph, so the newest line present is the stage and the order of this table is the parse.
// Why: no needle may end on punctuation, as a colour tag beside a mark normalises to a space between them.
const NEEDLES: readonly (readonly [string, number])[] = [
    ['quest complete!', FA_STAGE.COMPLETE],
    ['i eventually killed', FA_STAGE.DEFEATED_KHAZARD],
    ['challenged me to fight him, but i ran away', FA_STAGE.FREED_SERVILS],
    ['wants to kill me himself', FA_STAGE.DEFEATED_BOUNCER],
    ['ordered me to fight his pet', FA_STAGE.DEFEATED_SCORPION],
    ['going to have to fight in the arena', FA_STAGE.SENT_JAIL],
    ['should talk to jeremy in the fight arena', FA_STAGE.DEFEATED_OGRE],
    ['i need to protect jeremy and his father', FA_STAGE.ENTERED_OGRE_FIGHT],
    ['now i\'ve got the keys', FA_STAGE.GIVEN_KHALI_BREW],
    ['guards told me that he really likes', FA_STAGE.SPOKEN_DRUNKGUARD],
    ['luckily i found some khazard armour in a chest', FA_STAGE.OBTAINED_ARMOUR],
    ['and try to find her family', FA_STAGE.STARTED],
    ['i can start this quest by speaking to', FA_STAGE.NOT_STARTED]
];

export function parseFightArenaJournal(lines: readonly string[] | string): number | undefined {
    const text = normalizeJournal(lines);
    if (text.length === 0) {
        return undefined;
    }
    return NEEDLES.find(([needle]) => text.includes(needle))?.[1];
}

// Why: a read taken while something is swinging comes back empty, and standing still to re-read it is the one thing the arena punishes.
// Why: the stage only ever moves forward, so the last one read is a sound floor to act on until the next read lands.
let lastRead: number | undefined;

/** Forget the cached stage. Tests and a fresh account want a clean slate. */
export function resetFightArenaStage(): void {
    lastRead = undefined;
}

const BEASTS: readonly number[] = [FA_NPC.OGRE, FA_NPC.SCORPION, FA_NPC.BOUNCER];

// Why: the servils are freed in the tick the General turns on the player, and his blows keep the journal shut from then on, so the last stage read still asks for a beast that is dead.
// Why: he also faces the player while he talks, so a beast loose in the arena rules it out.

/** True while General Khazard himself fights us, which he only does once the servils are free. */
function generalFightsUs(): boolean {
    return (lastRead === undefined || lastRead === FA_STAGE.DEFEATED_SCORPION || lastRead === FA_STAGE.DEFEATED_BOUNCER)
        && Npcs.query().where(n => n.id === FA_NPC.KHAZARD && n.targetsMe()).within(20).exists()
        && !Npcs.query().where(n => BEASTS.includes(n.id) && pocketOf(n.networkTile()) === 'arena').within(20).exists();
}

// Why: the journal body is built only when the player opens the quest, and it is a main modal that hides every later read until it is closed.

/** The stage, read from the quest list colour and the journal scroll. */
export async function readFightArenaStage(): Promise<number | undefined> {
    const status = Quests.status(FIGHT_ARENA_QUEST);
    if (status === 'complete') {
        lastRead = FA_STAGE.COMPLETE;
        return FA_STAGE.COMPLETE;
    }
    if (status === 'notStarted') {
        lastRead = FA_STAGE.NOT_STARTED;
        return FA_STAGE.NOT_STARTED;
    }
    if (status !== 'inProgress') {
        return lastRead;
    }
    const stage = parseFightArenaJournal(await Quests.journal(FIGHT_ARENA_QUEST));
    await Modals.closeIfOpen();
    if (stage !== undefined) {
        lastRead = stage;
        return stage;
    }
    if (generalFightsUs()) {
        lastRead = FA_STAGE.FREED_SERVILS;
    }
    return lastRead;
}
