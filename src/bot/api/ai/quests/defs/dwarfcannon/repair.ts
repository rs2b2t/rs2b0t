import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type Tile from '../../../../../geometry/Tile.js';
import { isUnderground, talkThrough, walkWithHops } from '../../exec/primitives.js';
import { driveUntil, findSceneTarget } from '../../exec/prompts.js';
import { CANNON_PARTS, CAVE_HOPS, DWARF_CHILD, MC_LOC, MC_OBJ, MC_TILE, RAILINGS } from './areas.js';

const WALK = { attempts: 3, timeoutMs: 180_000 } as const;

export async function walkTo(tile: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === tile.level && tile.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(tile, { ...WALK, radius, log });
}

// Why: the content sets a `%mcannonmulti` bit and leaves the loc alone, so nothing in the scene tells a fixed railing from a broken one; the message is the only oracle.

const RAILING_DONE = /already fixed this railing|replace the railing with no problems/i;
// Why: `stat_random` can refuse below max Crafting, and the refusal only costs a few hitpoints, so repeat the attempt.
const RAILING_FAILED = /fail and cut yourself trying/i;
/** The first line of a search the server took up. */
const RAILING_SEARCHED = /search the railing/i;

/** Inspects in a row a railing may leave unanswered. */
const SILENT_TRIES = 4;
/** How long the first line of a search takes at a railing the character stands by. */
const SEARCH_MS = 5000;
/** How long to rest for a hitpoint when there is nothing left to eat; one comes back a minute. */
const REST_MS = 150_000;

/** Whether one more failed roll would be the last: it takes `stat_base(hitpoints) / 10` off, 3 at most. */
function tooHurt(): boolean {
    return Skills.effective('hitpoints') <= Math.min(3, Math.floor(Skills.level('hitpoints') / 10));
}

// Why: at Crafting 1 three rolls in four fail, so a limit on failed rolls left a railing broken in one go of five and the round began again; only an Inspect nothing answers counts.

/** Repair one railing; true when it is fixed or was already. */
export async function fixOne(entry: { id: number; at: Tile }, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(entry.at, 2, log))) {
        return false;
    }
    let silent = 0;
    while (silent < SILENT_TRIES && !EventSignal.pending()) {
        // Why: each failed roll cuts and nothing else in this loop eats, so an account of few hitpoints could bleed out at one railing.
        await Sustain.run();
        if (tooHurt()) {
            log('too hurt for another failed roll at the railings, and nothing left to eat: resting');
            if (!(await Execution.delayUntil(() => !tooHurt() || EventSignal.pending(), REST_MS)) || EventSignal.pending()) {
                return false;
            }
        }
        const railing = await findSceneTarget(() => Locs.query().where(l => l.id === entry.id).nearest());
        if (!railing) {
            log(`no railing loc ${entry.id} at (${entry.at.x},${entry.at.z})`);
            return false;
        }
        const mark = GameMessages.mark();
        if (!(await railing.interact('Inspect'))) {
            return false;
        }
        const rolled = (): boolean => GameMessages.sawSince(mark, RAILING_DONE) || GameMessages.sawSince(mark, RAILING_FAILED);
        // Why: a click the server dropped says nothing at all, so it is made again after a moment and not after the whole search's budget.
        if (await Execution.delayUntil(() => rolled() || GameMessages.sawSince(mark, RAILING_SEARCHED), SEARCH_MS)) {
            await driveUntil(rolled, ['Try to replace the railing.'], log, 20_000);
        }
        if (GameMessages.sawSince(mark, RAILING_DONE)) {
            return true;
        }
        silent = rolled() ? 0 : silent + 1;
        await Execution.delayTicks(1);
    }
    return false;
}

/**
 * Walk the 6 broken railings in order and replace each.
 * @see Server content railings.rs2
 */
export async function fixRailings(log: (m: string) => void): Promise<boolean> {
    for (const entry of RAILINGS) {
        if (!(await fixOne(entry, log))) {
            if (tooHurt() || EventSignal.pending()) {
                return false;
            }
            log(`railing ${entry.id} did not take — moving on and letting the journal decide`);
        }
        await Execution.delayTicks(1);
    }
    return true;
}

// Why: `needsHop` is a z >= 5000 test, so `crossHops` never fires for the tower.
// Why: `~climb_ladder` passes `movecoord(coord(), 0, 1, 0)`, so the landing is your own tile 1 level up, and the tile above each ladder loc is blocked by the ladder.

/** Climb one ladder from a stand beside it and wait for the level to change. */
async function climb(stand: Tile, op: string, toLevel: number, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(stand, 1, log))) {
        return false;
    }
    const ladder = await findSceneTarget(() => Locs.query().name('Ladder').action(op).within(4).nearest());
    if (!ladder) {
        log(`no Ladder offering '${op}' at (${stand.x},${stand.z},${stand.level})`);
        return false;
    }
    if (!(await ladder.interact(op))) {
        return false;
    }
    return Execution.delayUntil(() => Game.tile()?.level === toLevel, 8000);
}

// Why: neither tower ladder carries a usable transports edge in either direction, so a step that climbs up and stops leaves the walker on a floor it can never route off.

/** Climb back down to ground level from wherever in the tower we are. */
async function leaveTower(log: (m: string) => void): Promise<boolean> {
    if ((Game.tile()?.level ?? 0) === 2 && !(await climb(MC_TILE.TOWER_L2_DOWN, 'Climb-down', 1, log))) {
        return false;
    }
    if ((Game.tile()?.level ?? 0) === 1 && !(await climb(MC_TILE.TOWER_L1_DOWN, 'Climb-down', 0, log))) {
        return false;
    }
    return (Game.tile()?.level ?? 0) === 0;
}

/**
 * Climb the Black Guard watchtower, take the dwarf remains, and come back down.
 * @see Server content mcannon_ladders.rs2
 */
export async function fetchRemains(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(MC_OBJ.REMAINS.name)) {
        return leaveTower(log);
    }
    if ((Game.tile()?.level ?? 0) === 0 && !(await climb(MC_TILE.TOWER_LADDER, 'Climb-up', 1, log))) {
        return false;
    }
    if ((Game.tile()?.level ?? 0) === 1 && !(await climb(MC_TILE.TOWER_L1_LADDER, 'Climb-up', 2, log))) {
        return false;
    }
    if (!(await walkTo(MC_TILE.REMAINS, 2, log))) {
        return false;
    }
    const drop = await findSceneTarget(() => GroundItems.query().name(MC_OBJ.REMAINS.name).within(8).nearest());
    if (!drop) {
        log('no Dwarf remains on the tower floor');
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => Inventory.contains(MC_OBJ.REMAINS.name), 8000))) {
        return false;
    }
    return leaveTower(log);
}

export function inCave(tile: { z: number } | null | undefined): boolean {
    return tile ? isUnderground(tile) : false;
}

// Why: no transports edge carries either telejump, so findPath calls the cave unreachable from outside and the mainland from inside; the module's own hops are the only crossing.

/**
 * Enter the goblin cave, free Gilob's son from the crate, and leave by the mud pile.
 * @see Server content mcannon_crate.rs2, mcannon_cave.rs2
 */
export async function rescueChild(rescued: boolean, log: (m: string) => void): Promise<boolean> {
    if (rescued) {
        return walkWithHops(MC_TILE.COMMANDER, 4, [...CAVE_HOPS], log);
    }
    if (!inCave(Game.tile()) && !(await walkWithHops(MC_TILE.CAVE_ARRIVE, 6, [...CAVE_HOPS], log))) {
        return false;
    }
    if (!(await walkTo(MC_TILE.CRATE, 2, log))) {
        return false;
    }
    const crate = await findSceneTarget(() => Locs.query().where(l => l.id === MC_LOC.CRATE).nearest());
    if (!crate) {
        log(`no crate loc ${MC_LOC.CRATE} at (${MC_TILE.CRATE.x},${MC_TILE.CRATE.z})`);
        return false;
    }
    if (!(await crate.interact('Search'))) {
        return false;
    }
    // The crate spawns the youngster and opens his dialogue in one script, and its last line sets the stage, so drain it.
    await Execution.delayUntilTicks(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 2);
    await talkThrough(DWARF_CHILD.npc, DWARF_CHILD.prefer, log);
    return true;
}

// Why: only `mes` lines reach GameMessages and the "working order" line is a `~chatplayer` dialogue, so the stage reaching 8 is the terminal oracle and the next decide() reads it.

// Why: `oploc1` only falls to its else branch and this line when %mcannon is neither 6 nor 7, so it's the one client-visible proof the repair is over.
const CANNON_DONE = /strange dwarf contraption/i;
const CANNON_FIXED = /manage to fix it/i;
const CANNON_ALREADY = /already fixed this part/i;
/** One Inspect resolves at most one component, and each of these ends that cycle. */
export const CANNON_CYCLE = /manage to fix it|already fixed this part|too hard you fail to fix|can't quite find the problem|strange dwarf contraption/i;

export type PartOutcome = 'fixed' | 'already' | 'done' | 'retry';

const OUTCOMES: readonly (readonly [RegExp, PartOutcome])[] = [
    [CANNON_DONE, 'done'],
    [CANNON_FIXED, 'fixed'],
    [CANNON_ALREADY, 'already']
];

/** Classify one Inspect's message; anything else is worth another Inspect. */
export function cannonOutcome(text: string): PartOutcome {
    return OUTCOMES.find(([pattern]) => pattern.test(text))?.[1] ?? 'retry';
}

// Why: the repair menu offers all 5 components on every Inspect, so a preference list re-picks its first entry forever and every later pass answers "You've already fixed this part of the cannon."

/** Inspect once and answer for one named component; `null` drives no menu. */
async function inspectFor(part: string | null, log: (m: string) => void): Promise<PartOutcome> {
    const cannon = await findSceneTarget(() => Locs.query().where(l => l.id === MC_LOC.BROKEN_CANNON).nearest());
    if (!cannon) {
        log(`no broken cannon loc ${MC_LOC.BROKEN_CANNON} in the shed`);
        return 'retry';
    }
    const mark = GameMessages.mark();
    if (!(await cannon.interact('Inspect'))) {
        return 'retry';
    }
    await driveUntil(() => GameMessages.sawSince(mark, CANNON_CYCLE), part === null ? ['None'] : [part], log, 8000);
    return OUTCOMES.find(([pattern]) => GameMessages.sawSince(mark, pattern))?.[1] ?? 'retry';
}

/**
 * Repair all 4 damaged components, then Inspect once more to close the stage.
 * @see Server content mcannon_broken_cannon.rs2
 */
export async function repairCannon(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(MC_TILE.CANNON, 2, log))) {
        return false;
    }
    for (const part of CANNON_PARTS) {
        for (let attempt = 0; attempt < 5; attempt++) {
            const outcome = await inspectFor(part, log);
            if (outcome === 'done') {
                log('the cannon is repaired and the stage has moved on — leaving the loop');
                return true;
            }
            if (outcome !== 'retry') {
                log(`${part.toLowerCase()}: ${outcome}`);
                break;
            }
            await Execution.delayTicks(1);
        }
    }
    // Why: the 4th component leaves the stage at 7; the Inspect after it, finding all 4 bits set, flips it to 8.
    await inspectFor(null, log);
    return true;
}
