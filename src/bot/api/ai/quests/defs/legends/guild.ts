import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { openBankLeg } from '../../exec/steps.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { LEGENDS_QUEST, LQ_ID, LQ_LOC, LQ_LOC_ID, LQ_NPC, LQ_TILE } from './areas.js';
import { LegendsConfig } from './config.js';
import { driveUntil, heldId, locNear, modalText, promptLoc, settleScene } from './scene.js';

// Why: the ground beside the drive is outside the wall, and Seers' Village lies due north of the compound, so a box with no northern bound reads its bank as inside.

/** Whether a tile is inside the guild wall: the drive north of the gate (z=3349), or the compound it opens into. */
export function insideGuildWall(tile: { x: number; z: number; level: number }): boolean {
    const within = (x1: number, x2: number, z1: number, z2: number): boolean => tile.x >= x1 && tile.x <= x2 && tile.z >= z1 && tile.z <= z2;
    return tile.level === 0 && (within(2726, 2731, 3350, 3363) || within(2721, 2736, 3363, 3386)
        || within(2720, 2737, 3364, 3386) || within(2719, 2738, 3364, 3385));
}

export function insideGuild(): boolean {
    const here = Game.tile();
    return here !== null && insideGuildWall(here);
}

/** Inside the main hall, behind the Legends Guild doors. */
export function inMainHall(): boolean {
    const here = Game.tile();
    return here !== null && here.level === 0 && here.x >= 2722 && here.x <= 2733 && here.z >= 3374 && here.z <= 3390;
}

// Why: `open_legends_gate` looks for a guard within 14 tiles and swings the gate for anyone past `legends_not_started`; before that the guard talks first, and his "Yes, I'd like to talk to Grand Vizier Erkle" branch opens the same gate and takes you through.
// Why: so the gate is what is clicked at every stage: the guards patrol both sides of it, and a walk after one inside runs at the shut gate and dismisses the talk it brings.

const GUARD_PREFER = [
    "Yes, I'd like to talk to Grand Vizier Erkle",
    'Can I go on the quest?',
    'What is this place?',
    // Why: last, so it's only taken when none of the ways in are on offer, and then the guard reads the missing quests into the log.
    'Which quests do I need to complete?'
];

const GUARD_REFUSED = /complete more quests|need to have 107 quest points/i;
/** His answer to "Which quests do I need to complete?". */
const GUARD_DETAIL = /complete the following quests|just one:/i;

/** What the guard said an account lacks, from the conversation's pages in order; null when he refused nothing. */
export function guardRefusal(pages: readonly string[]): string | null {
    const refused = pages.find(page => GUARD_REFUSED.test(page));
    if (!refused) {
        return null;
    }
    const detail = pages.find(page => GUARD_DETAIL.test(page));
    return detail && detail !== refused ? `${refused} ${detail}` : refused;
}

/** Opens before the step is left to its retry: each lets you through, or brings a guard who talks. */
const GATE_TRIES = 4;
const GUARD_TALK_MS = 60_000;
/** Looks with the chat gone before the guard's talk counts as over; the gate takes a few ticks to let you through after his last page. */
const TALK_OVER_LOOKS = 8;

/** Open the guild gate, and answer the guard it brings to an account that has not begun the quest. */
async function askGate(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < GATE_TRIES; attempt++) {
        const pages: string[] = [];
        let quiet = 0;
        // Why: his refusal is a page in the middle of the talk, so every page is noted as it shows, and the talk is run to its end for the quests he names.
        const settled = (): boolean => {
            if (insideGuild()) {
                return true;
            }
            if (ChatDialog.isOpen() || ChatDialog.canContinue() || Modals.isOpen()) {
                quiet = 0;
                const page = modalText();
                if (page !== '' && page !== pages.at(-1)) {
                    pages.push(page);
                }
            } else if (pages.length > 0) {
                quiet++;
            }
            return quiet >= TALK_OVER_LOOKS;
        };
        await promptLoc(
            {
                name: LQ_LOC.GUILD_GATE,
                op: 'Open',
                near: LQ_TILE.GUARD,
                within: 6,
                id: attempt % 2 === 0 ? LQ_LOC_ID.GUILD_GATE_L : LQ_LOC_ID.GUILD_GATE_R,
                prefer: GUARD_PREFER,
                expect: settled,
                expectMs: GUARD_TALK_MS
            },
            log
        );
        if (insideGuild()) {
            await settleScene();
            return true;
        }
        const refused = guardRefusal(pages);
        if (refused) {
            log(`the Legends guard refused entry: ${refused.slice(0, 300)}`);
            return false;
        }
        await Execution.delayTicks(2);
    }
    log('the Legends Guild gate would not open');
    return false;
}

/** Through the guild gate, from wherever the account stands. */
export async function enterGuild(log: (m: string) => void): Promise<boolean> {
    if (insideGuild()) {
        return true;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.GUARD, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    return askGate(log);
}

const START_PREFER = [
    'Yes, it sounds great!',
    "Yes actually, what's involved?",
    'Who are you?'
];

/** Radimus hands over the Kharazi notes, which is what starts the quest. */
export async function startQuest(log: (m: string) => void): Promise<boolean> {
    if (heldId(LQ_ID.MAP) > 0 || heldId(LQ_ID.MAP_COMPLETE) > 0) {
        return true;
    }
    if (!(await enterGuild(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.RADIMUS_STUDY, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    const status = await Reach.npcDialog({ name: LQ_NPC.RADIMUS, near: LQ_TILE.RADIMUS_STUDY, log });
    if (status !== 'done') {
        log('Radimus Erkle never opened a dialogue');
        return false;
    }
    return driveUntil(() => heldId(LQ_ID.MAP) > 0, START_PREFER, log, 60_000);
}

// Why: `radimus_erkle_midquest` only offers the lost-map topic when neither map is held, and it charges 30 coins for the copy.

const LOST_MAP_PREFER = [
    'Terrible, I lost my map of the Kharazi Jungle.',
    "Yes, I'll pay for it."
];

/** Buy a replacement map from Radimus, for a run that died holding the old one. */
export async function replaceMap(log: (m: string) => void): Promise<boolean> {
    if (heldId(LQ_ID.MAP) > 0 || heldId(LQ_ID.MAP_COMPLETE) > 0) {
        return true;
    }
    if (!(await enterGuild(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.RADIMUS_STUDY, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    const status = await Reach.npcDialog({ name: LQ_NPC.RADIMUS, near: LQ_TILE.RADIMUS_STUDY, log });
    if (status !== 'done') {
        log('Radimus Erkle never opened a dialogue for the replacement map');
        return false;
    }
    if (await driveUntil(() => heldId(LQ_ID.MAP) > 0, LOST_MAP_PREFER, log, 60_000)) return true;
    if (!ChatDialog.options().includes("I've completed the quest.")) return false;
    log('Radimus says you already own the notes. Checking the bank.');
    return openBankLeg('cannot reach a bank to check for Radimus notes', undefined, log);
}

// Why: the cupboard is a shut loc that becomes an open one, and only the open half carries Search.
// Why: the Search branch returns silently unless Radimus is within 5 tiles, so it's only ever run from his study.

/** Take the free machete out of Radimus' cupboard. */
export async function takeMachete(log: (m: string) => void): Promise<boolean> {
    if (heldId(LQ_ID.MACHETE) > 0) {
        return true;
    }
    if (!(await enterGuild(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.CUPBOARD, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    if (!locNear(LQ_LOC.CUPBOARD_OPEN, 'Search', 6)) {
        const shut = locNear(LQ_LOC.CUPBOARD, 'Open', 6);
        if (shut && (await shut.interact('Open'))) {
            await Execution.delayUntil(() => locNear(LQ_LOC.CUPBOARD_OPEN, 'Search', 6) !== null, 8000);
        }
    }
    return promptLoc(
        {
            name: LQ_LOC.CUPBOARD_OPEN,
            op: 'Search',
            near: LQ_TILE.CUPBOARD,
            id: LQ_LOC_ID.CUPBOARD_OPEN,
            expect: () => heldId(LQ_ID.MACHETE) > 0
        },
        log
    );
}

const HAND_IN_PREFER = ['Yes', 'Ok'];

// Why: he takes the gilded totem and the finished map together, and refuses either alone.

/** Hand the gilded totem and the completed map to Radimus. */
export async function handInTotem(log: (m: string) => void): Promise<boolean> {
    if (!(await enterGuild(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.RADIMUS_STUDY, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    const status = await Reach.npcDialog({ name: LQ_NPC.RADIMUS, near: LQ_TILE.RADIMUS_STUDY, log });
    if (status !== 'done') {
        log('Radimus Erkle never opened a dialogue for the hand-in');
        return false;
    }
    return driveUntil(() => heldId(LQ_ID.GILDED_TOTEM) === 0, HAND_IN_PREFER, log, 60_000);
}

/** The main hall doors refuse everyone below stage 50 and open freely above it. */
export async function enterMainHall(log: (m: string) => void): Promise<boolean> {
    if (inMainHall()) {
        return true;
    }
    if (!(await enterGuild(log))) {
        return false;
    }
    const ok = await promptLoc(
        {
            name: LQ_LOC.GUILD_DOOR,
            op: 'Open',
            near: LQ_TILE.GUILD_DOORS,
            expect: inMainHall
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

// Why: one conversation walks all 4 sessions, each choice re-offers the menu until the 4th, which queues the completion.
// Why: the 4 menus are `p_choice4` pages of 3 skills and a link to the next, so reaching a skill off page 1 means taking the link until its page is up.
// Why: every page carries one link, so listing all 4 costs nothing and the chosen skill coming first stops the walk when it arrives.

/** Say yes, then page to the chosen skill and take it. */
function trainingPrefer(): string[] {
    return [
        "Yes, I'll train now.",
        `* ${LegendsConfig.reward} *`,
        '--- Go to Skill Menu 1 ----',
        '--- Go to Skill Menu 2 ----',
        '--- Go to Skill Menu 3 ----',
        '--- Go to Skill Menu 4 ----'
    ];
}

/** Take Radimus' 4 training sessions, which completes the quest. */
export async function takeTraining(log: (m: string) => void): Promise<boolean> {
    if (!(await enterMainHall(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LQ_TILE.RADIMUS_HALL, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    const status = await Reach.npcDialog({ name: LQ_NPC.RADIMUS, near: LQ_TILE.RADIMUS_HALL, log });
    if (status !== 'done') {
        log('Radimus Erkle never opened a dialogue in the main hall');
        return false;
    }
    return driveUntil(() => Quests.status(LEGENDS_QUEST) === 'complete', trainingPrefer(), log, 120_000);
}
