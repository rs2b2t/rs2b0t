import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { talkStrict } from '../../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId, settleScene } from '../../exec/prompts.js';
import { RG_ITEM, RG_LOC, RG_NPC, RG_TILE } from './areas.js';
import { parseRegicideJournal, REGICIDE, RG_STAGE } from './journal.js';
import { enterVoyageTemple, leaveVoyageTemple } from './pass.js';
import { pocketAt, travelTirannwn } from './pockets.js';

export const MESSENGER_WAIT_MS = 1_200 * 600 + 30_000;

const IORWERTH = 'Lord Iorwerth';
const TRACKER = 'Elf Tracker';
const MESSENGER = 'Kings messenger';
/** Idris, Essyllt and Morvran, the 3 elves of the scout ambush. */
const SCOUT_IDS = [1186, 1187, 1188];
const SCOUT_RETRY = new Tile(2300, 3210, 0);
const SCOUTS_WAIT_MS = 45_000;

/** Walk anywhere in Tirannwn, crossing whatever seals the target's pocket off. */
export async function walkTo(dest: Tile, radius: number, stage: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === dest.level && dest.distanceTo(here) <= radius) {
        return true;
    }
    return travelTirannwn(dest, radius, stage, log);
}

async function talkAt(name: string, near: Tile, stage: number, prefer: string[], log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(near, 3, stage, log))) {
        return false;
    }
    await settleScene();
    if ((await Reach.npcDialog({ name, near, log })) !== 'done') {
        log(`no dialogue with ${name} near (${near.x},${near.z})`);
        return false;
    }
    return talkStrict(name, prefer, log);
}

function findMessenger(): Npc | null {
    return Npcs.query().where(npc => npc.id === RG_NPC.MESSENGER).within(14).nearest();
}

// Why: `start_king_messenger_timer` is armed at login and fires 400-1200 ticks later, so the messenger comes to you wherever you stand and there's nowhere to walk to. His `ai_opplayer2` opens the conversation and hands over the scroll before you click anything.

/** Wait for the King's messenger and take his scroll. */
export async function takeSummons(log: (m: string) => void, waitMs = MESSENGER_WAIT_MS): Promise<boolean> {
    const hasSummons = () => heldId(RG_ITEM.SUMMONS.id) > 0;
    const ready = () => findMessenger() !== null || ChatDialog.isOpen() || ChatDialog.canContinue();
    if (hasSummons()) return true;
    if (!ready()) {
        log("waiting for the King's messenger");
        const woke = await Execution.delayUntil(() => EventSignal.pending() || ready() || hasSummons(), waitMs);
        if (EventSignal.pending()) return false;
        if (!woke) {
            const progress = parseRegicideJournal(await Quests.journal(REGICIDE));
            await Modals.closeIfOpen();
            if (!progress) return false;
            Execution.noteProgress();
            return progress.stage >= RG_STAGE.RECEIVED_MESSAGE;
        }
    }
    if (await driveUntil(hasSummons, [], log, 30_000)) {
        Execution.noteProgress();
        return true;
    }
    // Why: he only opens the dialogue himself once, so after that the scroll is asked for by hand.
    return talkStrict(MESSENGER, [], log);
}

/** King Lathas, upstairs in Ardougne castle, his `regicide_received_message` branch has no choices. */
export async function briefFromLathas(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(RG_TILE.LATHAS, { radius: 2, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    return talkStrict('King Lathas', [], log);
}

// Why: Entering 35_50 rearms the 20-30 tick Idris timer, but moving during the ambush can break it.
export async function meetScouts(log: (m: string) => void): Promise<boolean> {
    const elfNear = (): boolean =>
        Npcs.query().where(npc => SCOUT_IDS.includes(npc.id)).within(8).nearest() !== null;
    const ready = () => ChatDialog.isOpen() || ChatDialog.canContinue() || elfNear();
    const wait = () => Execution.delayUntil(() => EventSignal.pending() || ready(), SCOUTS_WAIT_MS);
    if (!ready()) {
        log('waiting in the forest for the elf scouts');
        if (!(await wait())) {
            const here = Game.tile();
            if (here && Locs.query().where(loc => loc.id === RG_LOC.TEMPLE_ENTRANCE).within(3).nearest()) {
                return (await enterVoyageTemple(RG_STAGE.SPOKEN_LATHAS, log)) && leaveVoyageTemple(log);
            }
            if (!here || (here.x >> 6) !== 36 || pocketAt(here) !== 'isafdar-entry') return false;
            log('crossing into 35_50 to restart the elf scout timer');
            if (!(await walkTo(SCOUT_RETRY, 1, RG_STAGE.SPOKEN_LATHAS, log))) return false;
            if (!ready() && !(await wait())) return false;
        }
    }
    if (EventSignal.pending()) return false;
    // Why: the ambush is one scripted chain: Idris hails, is shot, and the pair who shot him speak, with `p_delay`s between the beats that outlast a dialogue driver's idle gap. The last line queues the elves leaving, so that's the goal.
    return driveUntil(() => !elfNear() && !ChatDialog.isOpen(), [], log, 120_000);
}

export function askIorwerth(stage: number, log: (m: string) => void): Promise<boolean> {
    return talkAt(IORWERTH, RG_TILE.IORWERTH, stage, [], log);
}

export function askTracker(stage: number, log: (m: string) => void): Promise<boolean> {
    return talkAt(TRACKER, RG_TILE.TRACKER, stage, [], log);
}

/** The tracks at the west end of the old camp; Follow moves the stage on. */
export async function followTracks(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(RG_TILE.FOOTPRINTS, 2, RG_STAGE.SHOWN_PENDANT, log))) {
        return false;
    }
    const tracks = await findSceneTarget(() => Locs.query().where(loc => loc.id === RG_LOC.FOOTPRINTS).action('Follow').within(10).nearest());
    if (!tracks || !(await tracks.interact('Follow'))) {
        log('no tracks at the west end of the old camp');
        return false;
    }
    await Execution.delayTicks(3);
    return true;
}

// Why: the stage moves on the crossing itself: `_regicide_cross_over` sets `^regicide_entered_camp` as it puts you down on the far side. Walking on to the king's pavilion is 4 more crossings there and 4 back for a stage already banked.

/** Squeeze past the camp guard's post, which is what the journal counts as finding the camp. */
export async function enterCamp(log: (m: string) => void): Promise<boolean> {
    return walkTo(RG_TILE.CAMP_INSIDE, 1, RG_STAGE.DEFEATED_GUARD, log);
}
