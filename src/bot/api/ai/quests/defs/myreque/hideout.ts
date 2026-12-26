import Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { afterDialogueAction, gotoNpc, openDialogue, talkThrough, type NpcStop } from '../../exec/primitives.js';
import { clearBoxes, driveBoxes, promptLoc } from '../../exec/prompts.js';
import type { MeleeWeapon } from '../../weapons.js';
import {
    BOAT_PICK, EXIT_PICK, LEAVE_PICK, MEMBERS, MY_LOC, MY_LOC_ID, MY_TILE, VELIAF, VELIAF_AFTER, VANSTROM_START, placeOf, type MyPlace
} from './areas.js';
import { houndNear, readyForHound } from './hound.js';

const HOP_MS = 25_000;
const TALK_MS = 90_000;
const CUTSCENE_MS = 240_000;
const HOUND_WAIT_MS = 60_000;

const place = (): MyPlace => placeOf(Game.tile());
const isAt = (p: MyPlace) => (): boolean => place() === p;

/** Cyreg's boat to the Hollows, paying the fare; or the Hollows' boat back to Mort'ton. */
export async function rideBoat(back: boolean, log: (m: string) => void): Promise<boolean> {
    if (back) {
        return promptLoc({ name: MY_LOC.BOAT, op: 'Board', near: MY_TILE.HOLLOWS_BOAT, id: MY_LOC_ID.BOAT, within: 8, expect: () => place() !== 'hollows', expectMs: HOP_MS }, log);
    }
    if (!(await walkNear(MY_TILE.BOAT, 6, MY_TILE.CYREG, log))) return false;
    return promptLoc({ name: MY_LOC.BOAT, op: 'Board', near: MY_TILE.BOAT, id: MY_LOC_ID.BOAT, within: 6, prefer: [BOAT_PICK], expect: isAt('hollows'), expectMs: HOP_MS }, log);
}

/** The long walk to a loc's town first, since the loc op's own walk gives up after a minute and a half. */
async function walkNear(loc: Tile, within: number, stand: Tile, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === loc.level && Math.max(Math.abs(here.x - loc.x), Math.abs(here.z - loc.z)) <= within) return true;
    return Traversal.walkResilient(stand, { radius: 2, attempts: 4, timeoutMs: 300_000, log });
}

/** Curpile's doors, which drop the account into the caves. */
export async function enterCaves(log: (m: string) => void): Promise<boolean> {
    if (place() === 'cave') return true;
    if (!(await walkNear(MY_TILE.DOORS, 8, MY_TILE.CURPILE, log))) return false;
    for (const id of [MY_LOC_ID.DOORS_R, MY_LOC_ID.DOORS_L]) {
        if (await promptLoc({ name: MY_LOC.DOORS, op: 'Open', near: MY_TILE.DOORS, id, within: 4, expect: isAt('cave'), expectMs: HOP_MS }, log)) return true;
    }
    return false;
}

/** The caves' own doors out to the swamp. */
export async function leaveCaves(log: (m: string) => void): Promise<boolean> {
    for (const id of [MY_LOC_ID.CAVE_EXIT_L, MY_LOC_ID.CAVE_EXIT_R]) {
        if (await promptLoc({ name: MY_LOC.DOORS, op: 'Open', near: MY_TILE.CAVE_EXIT, id, within: 14, expect: isAt('surface'), expectMs: HOP_MS }, log)) return true;
    }
    return false;
}

/** Past the stalagmite: the level 3 copy of the room before the ambush, the level 0 copy and a hound after it. */
export async function squeezeIn(ready: (() => Promise<boolean>) | null, log: (m: string) => void): Promise<boolean> {
    if (place() !== 'cave') return false;
    if (!(await Traversal.walkResilient(MY_TILE.STALAGMITE_STAND, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) return false;
    // Why: past the ambush a hound waits on the other side, so the weapon and the bar are made ready here where nothing hits the account.
    if (ready && !(await ready())) return false;
    return promptLoc({ name: MY_LOC.STALAGMITE, op: 'Squeeze-past', near: MY_TILE.STALAGMITE, id: MY_LOC_ID.STALAGMITE, within: 3, expect: isAt('room'), expectMs: HOP_MS }, log);
}

/** The room's tunnel back to the caves, on whichever copy of the room the account stands. */
export async function tunnelOut(log: (m: string) => void): Promise<boolean> {
    const level = Game.tile()?.level ?? 0;
    const near = new Tile(MY_TILE.TUNNEL.x, MY_TILE.TUNNEL.z, level);
    return promptLoc({ name: MY_LOC.TUNNEL, op: 'Enter', near, id: MY_LOC_ID.TUNNEL, within: 12, expect: isAt('cave'), expectMs: HOP_MS }, log);
}

/** The corridor's false wall (stage 90 on) into the inn's basement. */
export async function throughWall(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(MY_TILE.WALL_STAND, { radius: 0, attempts: 3, timeoutMs: 120_000, log }))) return false;
    if (await promptLoc({ name: MY_LOC.WALL, op: 'Search', near: MY_TILE.WALL, id: MY_LOC_ID.WALL, within: 3, expect: isAt('basement'), expectMs: 6000 }, log)) return true;
    // Why: the wall stays open a moment after the search, so a search that did not carry the account is stepped through.
    await Traversal.walkResilient(new Tile(MY_TILE.WALL.x, MY_TILE.WALL.z + 1, 0), { radius: 0, attempts: 2, timeoutMs: 15_000, log });
    return place() === 'basement';
}

/** The basement's ladder, which comes out south of the Canifis inn. */
export async function climbLadder(log: (m: string) => void): Promise<boolean> {
    return promptLoc({ name: MY_LOC.LADDER, op: 'Climb-up', near: MY_TILE.LADDER, id: MY_LOC_ID.LADDER, within: 10, expect: isAt('surface'), expectMs: HOP_MS }, log);
}

async function talkStop(stop: NpcStop, log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(stop, [], log))) {
        log(`${stop.npc} was not reached`);
        return false;
    }
    return talkThrough(stop.npc, stop.prefer, log);
}

const inHoundRoom = (): boolean => place() === 'room' && Game.tile()?.level === 0;

// Why: each introduction is a bit of a perm varp the client never sees, so all five are talked to every time; a second talk is harmless.
/** The five members unless `given`, then Veliaf takes the weapons and the cutscene runs until the hound stands in the level 0 room. */
export async function meetAndHandOver(wield: MeleeWeapon | undefined, log: (m: string) => void, given = false): Promise<boolean> {
    // Why: once the weapons are given the five answer "This person isn't able to talk to you at this time." with no box, so after a cutscene that was cut short only Veliaf is talked to, who plays it again.
    for (const member of given ? [] : MEMBERS) {
        if (!(await talkStop(member, log))) return false;
    }
    if (!(await readyForHound(wield, log))) return false;
    if (!(await gotoNpc(VELIAF, [], log)) || !(await openDialogue(VELIAF.npc, log))) {
        log('Veliaf was not talked to');
        return false;
    }
    // Why: with the five met and the weapons held, Veliaf's talk has no menu; a menu means one of them is missing, and is left for the log.
    await driveBoxes(() => inHoundRoom() && houndNear(), CUTSCENE_MS, [], log);
    await Execution.delayUntil(() => inHoundRoom() && houndNear(), HOUND_WAIT_MS);
    if (!houndNear()) {
        log('no hound after Veliaf\'s talk: the weapons may not have been taken');
        await clearBoxes();
        return false;
    }
    return true;
}

// Why: Veliaf's menu loops, so the way out is asked once and the talk is then left by its own line.
/** Veliaf after the ambush: "How do I get out of here?" once, then "Ok, thanks.". */
export async function askWayOut(log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(VELIAF_AFTER, [], log)) || !(await openDialogue(VELIAF_AFTER.npc, log))) return false;
    let asked = false;
    const deadline = performance.now() + TALK_MS;
    while (performance.now() < deadline) {
        const options = ChatDialog.options();
        if (options.length > 0) {
            const pick = options.find(o => !asked && o.toLowerCase().includes(EXIT_PICK.toLowerCase()))
                ?? options.find(o => o.toLowerCase().includes(LEAVE_PICK.toLowerCase()));
            if (!pick) {
                log(`no way-out line in [${options.join(' | ')}]`);
                return asked;
            }
            if (pick.toLowerCase().includes(EXIT_PICK.toLowerCase())) asked = true;
            await afterDialogueAction(await ChatDialog.chooseOption(pick), 2);
            continue;
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (!ChatDialog.isOpen()) return asked;
        await Execution.delayTicks(1);
    }
    return asked;
}

// Why: another account's talk turns Vanstrom into the Stranger for a while, and either face runs the stranger's lines past the ambush.
/** Vanstrom, or the Stranger he turns into, in the Canifis inn. */
export async function talkStranger(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(MY_TILE.VANSTROM, { radius: 3, attempts: 3, timeoutMs: 300_000, log }))) return false;
    const name = ['Vanstrom Klause', 'Stranger'].find(n => Npcs.query().name(n).within(10).nearest() !== null);
    if (!name) {
        log('neither Vanstrom nor the Stranger is in the inn');
        return false;
    }
    return talkThrough(name, [], log);
}

/** The talk that starts the quest. */
export const START_STOP = VANSTROM_START;
