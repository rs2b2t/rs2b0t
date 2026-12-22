import { QUEST_RATIONS } from '../../food.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestStatus } from '../../../../ui/questlog/Quests.js';
import type Tile from '../../../../../geometry/Tile.js';
import { talkStrict } from '../../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId, settleScene } from '../../exec/prompts.js';
import { RG_ITEM, RG_LOC, RG_NPC, RG_TILE } from './areas.js';
import { RG_STAGE } from './journal.js';
import { pocketAt, travelTirannwn } from './pockets.js';

const IORWERTH = 'Lord Iorwerth';
const TRACKER = 'Elf Tracker';
const MESSENGER = 'Kings messenger';
/** How long the soldier gets before the decide cycle takes its turn back. */
const FIGHT_MS = 240_000;
/** How long one attack is left to run before it is renewed. */
const RENEW_MS = 6_000;
/** Below this, with an empty pack, the fight is not worth the walk back. */
const BAIL_HP = 0.4;
/** Idris, Essyllt and Morvran, the 3 elves of the scout ambush. */
const SCOUT_IDS = [1186, 1187, 1188];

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
// Why: login.rs2 arms that timer only at a login with Underground Pass complete, so a pass finished since the last login brings nobody until the next one.

/** A little over the timer's longest gap of 1200 ticks. */
export const MESSENGER_WINDOW_MS = 13 * 60_000;

/** The messenger missed his whole window this session, so only a fresh login brings him. */
export const MessengerState = {
    missed: false
};

/** Why the messenger can't come yet, or null. An unread quest tab or skill (status `unknown`, level 0) isn't held against the start. */
export function messengerGate(upass: QuestStatus, agility: number, crafting: number): string | null {
    if (upass === 'notStarted' || upass === 'inProgress') {
        return "Regicide's messenger comes only to an account that logs in with Underground Pass complete, and it is not complete";
    }
    if (agility > 0 && crafting > 0 && (agility < 56 || crafting < 10)) {
        return `Regicide wants Agility 56 and Crafting 10 (have ${agility} and ${crafting})`;
    }
    return null;
}

// Why: the messenger's check is on his scroll alone; a quest started under 56 goes on, and every Dense forest on the way to Iorwerth, the tracker and the catapult then refuses the account.

/** Why an account in the forest stages can't walk the forest yet, or null. An unread skill (level 0) isn't held against it. */
export function forestGate(stage: number, agility: number): string | null {
    if (stage <= RG_STAGE.NOT_STARTED || stage >= RG_STAGE.REPORTED_IORWERTH || agility <= 0 || agility >= 56) {
        return null;
    }
    return `Regicide wants Agility 56 for the Dense forests (have ${agility})`;
}

/** Wait for the King's messenger and take his scroll. */
export async function takeSummons(log: (m: string) => void): Promise<boolean> {
    if (heldId(RG_ITEM.SUMMONS.id) > 0) {
        return true;
    }
    if (findMessenger() === null && !ChatDialog.isOpen() && !ChatDialog.canContinue()) {
        log(`waiting up to ${MESSENGER_WINDOW_MS / 60_000} minutes for the King's messenger (his timer fires 4 to 12 minutes after a login with Underground Pass complete)`);
        if (!(await Execution.delayUntil(() => findMessenger() !== null || ChatDialog.isOpen() || ChatDialog.canContinue(), MESSENGER_WINDOW_MS))) {
            MessengerState.missed = true;
            log("the King's messenger did not come: his timer is armed only at a login with Underground Pass complete");
            return false;
        }
    }
    if (await driveUntil(() => heldId(RG_ITEM.SUMMONS.id) > 0, [], log, 30_000)) {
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

// Why: the scout ambush is a `[timer,spawn_idris]` armed by walking into mapsquare 35_49, 35_50 or 36_50, and normal timers only run under `canAccess()`, so this step keeps the quest journal shut while it waits. It must not walk away either, since `spawn_evil_elves` delays whenever you're more than 1 tile from Idris.

/** Stand still in the forest until the elf scouts stage their ambush, then hear them out. */
export async function meetScouts(log: (m: string) => void): Promise<boolean> {
    const elfNear = (): boolean =>
        Npcs.query().where(npc => SCOUT_IDS.includes(npc.id)).within(8).nearest() !== null;
    if (!ChatDialog.isOpen() && !ChatDialog.canContinue() && !elfNear()) {
        log('waiting in the forest for the elf scouts');
        if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue() || elfNear(), 90_000))) {
            return false;
        }
    }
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

function soldierNear(): Npc | null {
    return Npcs.query()
        .where(npc => npc.id === RG_NPC.OLD_CAMP_GUARD || npc.id === RG_NPC.CAMP_GUARD)
        .action('Attack')
        .within(14)
        .nearest();
}

export function shouldRetreat(): boolean {
    return Skills.hpFraction() < BAIL_HP && !QUEST_RATIONS.some(name => Inventory.count(name) > 0);
}

// Why: the soldier is level 110 with 110 hitpoints, 95 strength and a halberd, against an account this quest only asks 56 Agility of. `Sustain.run()` is not a background task: `Traversal` calls it on every walk and a step that stands still fighting never does, so the fight runs start to finish without eating.
// Why: one `Attack` click isn't enough either. A halberd out-ranges you, so the walk in and every knockback break the interaction off, and an un-renewed fight is a character being hit for free.

/** Fight until the soldier is gone, eating every tick and renewing the attack whenever it lapses. */
async function fightSoldier(log: (m: string) => void): Promise<boolean> {
    log("fighting one of King Tyras's men");
    const deadline = performance.now() + FIGHT_MS;
    let renewAt = 0;
    while (performance.now() < deadline) {
        const target = soldierNear();
        if (!target) {
            return true;
        }
        await Sustain.run();
        if (EventSignal.pending()) return false;
        if (shouldRetreat()) {
            log(`breaking off the fight at ${Math.round(Skills.hpFraction() * 100)}% with no food left`);
            if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
            const pocket = pocketAt(Game.tile());
            if (pocket === 'old-camp-west') await walkTo(RG_TILE.TRACKER, 3, RG_STAGE.SPOKEN_TRACKER2, log);
            if (pocket === 'catapult') await walkTo(RG_TILE.CAMP_RETREAT, 1, RG_STAGE.SPOKEN_TRACKER2, log);
            return false;
        }
        if (performance.now() >= renewAt) {
            if (!(await target.interact('Attack'))) {
                return false;
            }
            renewAt = performance.now() + RENEW_MS;
        }
        await Execution.delayTicks(1);
    }
    return soldierNear() === null;
}

// Why: 2 different soldiers can carry this stage. `spawn_tyras_guard` posts the old camp's one once, latching `^regicide_seen_guard`, while the camp entrance posts a fresh `regicide_tyras_camp_guard` on every crossing attempt, so the entrance is the fallback that always works.

/** Kill the soldier that stands between the tracks and Tyras's camp. */
export async function killSoldier(log: (m: string) => void): Promise<boolean> {
    if (soldierNear()) {
        return fightSoldier(log);
    }
    if (shouldRetreat()) return false;
    const stage = RG_STAGE.SPOKEN_TRACKER2;
    if (pocketAt(Game.tile()) !== 'old-camp-west') {
        if (!(await walkTo(RG_TILE.OLD_CAMP_WEST, 1, stage, log))) {
            return false;
        }
        if (await findSceneTarget(soldierNear, 4)) {
            return fightSoldier(log);
        }
    }
    if (!(await walkTo(RG_TILE.CAMP_ENTRANCE, 1, stage, log))) {
        return false;
    }
    const crossing = await findSceneTarget(() => Locs.query().where(loc => loc.id === 3998).action('Enter').within(8).nearest());
    if (!crossing || !(await crossing.interact('Enter'))) {
        log('no camp crossing to draw the guard out');
        return false;
    }
    if (!(await driveUntil(() => soldierNear() !== null, [], log, 15_000))) {
        return false;
    }
    return fightSoldier(log);
}

// Why: the stage moves on the crossing itself: `_regicide_cross_over` sets `^regicide_entered_camp` as it puts you down on the far side. Walking on to the king's pavilion is 4 more crossings there and 4 back for a stage already banked.

/** Squeeze past the camp guard's post, which is what the journal counts as finding the camp. */
export async function enterCamp(log: (m: string) => void): Promise<boolean> {
    return walkTo(RG_TILE.CAMP_INSIDE, 1, RG_STAGE.DEFEATED_GUARD, log);
}
