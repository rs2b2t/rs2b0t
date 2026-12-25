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
import type Tile from '../../../../../geometry/Tile.js';
import { talkStrict } from '../../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId, settleScene } from '../../exec/prompts.js';
import { RG_ITEM, RG_LOC, RG_NPC, RG_TILE } from './areas.js';
import { RG_STAGE } from './journal.js';
import { enterVoyageTemple, leaveVoyageTemple } from './pass.js';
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
/** How long the ambush gets to begin: its timer takes 20 to 30 ticks from the step into the forest. */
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
export async function takeSummons(log: (m: string) => void): Promise<boolean> {
    if (heldId(RG_ITEM.SUMMONS.id) > 0) {
        return true;
    }
    if (findMessenger() === null && !ChatDialog.isOpen() && !ChatDialog.canContinue()) {
        log("waiting for the King's messenger");
        if (!(await Execution.delayUntil(() => findMessenger() !== null || ChatDialog.isOpen() || ChatDialog.canContinue(), 180_000))) {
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

// Why: the timer clears itself as it fires, so the ambush comes once per entry of those mapsquares. When Idris ends up more than a tile away the scene stops there with the quest stage as it was, and nobody comes again until the forest is entered anew.

/** Stand still in the forest until the elf scouts stage their ambush, then hear them out. */
export async function meetScouts(log: (m: string) => void): Promise<boolean> {
    const elfNear = (): boolean =>
        Npcs.query().where(npc => SCOUT_IDS.includes(npc.id)).within(8).nearest() !== null;
    if (!ChatDialog.isOpen() && !ChatDialog.canContinue() && !elfNear()) {
        log('waiting in the forest for the elf scouts');
        if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue() || elfNear(), SCOUTS_WAIT_MS))) {
            log('no scouts came; through the cave beside the landing and back, which arms their ambush again');
            return (await enterVoyageTemple(RG_STAGE.SPOKEN_LATHAS, log)) && leaveVoyageTemple(log);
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
