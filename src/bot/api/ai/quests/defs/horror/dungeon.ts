import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { findSceneTarget, driveUntil, settleScene } from '../../exec/prompts.js';
import { talkStrict } from '../../exec/primitives.js';
import { HD_ID, HD_ITEM, HD_LOC, HD_TILE } from './areas.js';
import { bestFood } from './food.js';
import { Reach } from '../../../../walking/Reach.js';
import { inBasement, inQuestLighthouse } from './lighthouse.js';

/** The 6 slots of the strange wall, in the order they are loaded. */
const SLOTS: readonly { id: number; item: string }[] = [
    { id: HD_ID.AIR_RUNE, item: HD_ITEM.AIR_RUNE },
    { id: HD_ID.WATER_RUNE, item: HD_ITEM.WATER_RUNE },
    { id: HD_ID.EARTH_RUNE, item: HD_ITEM.EARTH_RUNE },
    { id: HD_ID.FIRE_RUNE, item: HD_ITEM.FIRE_RUNE },
    { id: HD_ID.DAGGER, item: HD_ITEM.DAGGER },
    { id: HD_ID.ARROW, item: HD_ITEM.ARROW }
];

const PLACED = /you place (a|an) .* into the slot in the wall/i;
const NO_SPACE = /there is no space to put/i;

export function inCavern(tile: { x: number; z: number; level: number } | null): boolean {
    return tile !== null && tile.level === 0 && tile.x >= 2496 && tile.x <= 2559 && tile.z >= 4608 && tile.z <= 4671;
}

export function inPostquestCavern(tile: { x: number; z: number; level: number } | null): boolean {
    return tile !== null && tile.level === 1 && tile.x >= 2496 && tile.x <= 2559 && tile.z >= 9984 && tile.z <= 10047;
}

export function inLighthouse(tile: { x: number; z: number; level: number } | null): boolean {
    if (!tile || tile.level < 0 || tile.level > 2 || tile.z < 3636 || tile.z > 3644) return false;
    if (tile.z === 3636) return tile.x === 2509;
    const inset = tile.z === 3637 || tile.z === 3644 ? 2 : tile.z === 3638 || tile.z === 3643 ? 1 : 0;
    return tile.x >= 2505 + inset && tile.x <= 2512 - inset;
}

async function changeFloor(level: number, target: number): Promise<boolean> {
    const op = target > level ? 'Climb-up' : 'Climb-down';
    const stairs = Locs.query().name(HD_LOC.STAIRS).action(op).within(12)
        .where(loc => loc.tile().level === level).nearest();
    if (!stairs || !(await stairs.interact(op))) return false;
    if (!(await Execution.delayUntil(() => Game.tile()?.level === target, 8000))) return false;
    await settleScene();
    return true;
}

async function claimZamorakBook(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here || !inLighthouse(here)) return false;
    if (here.level !== 1 && !(await changeFloor(here.level, 1))) return false;
    if (!Inventory.countById(HD_ID.CASKET) && Inventory.isFull()) {
        const food = bestFood();
        if (!food || !(await food.interact('Eat')) || !(await Execution.delayUntil(() => !Inventory.isFull(), 4000))) return false;
    }
    log('claiming the Zamorak book from Jossik');
    await talkStrict('Jossik', ['Zamorak'], log);
    return Execution.delayUntil(() => Inventory.countById(HD_ID.ZAMORAK_BOOK) > 0, 4000);
}

let pendingBookFor: string | null = null;

async function leaveLighthouse(log: (m: string) => void, justFinished = false): Promise<boolean> {
    await settleScene();
    if (justFinished || (pendingBookFor && pendingBookFor === Game.myName()) || Inventory.countById(HD_ID.CASKET) > 0) {
        if (!Inventory.countById(HD_ID.ZAMORAK_BOOK) && !(await claimZamorakBook(log))) return false;
        pendingBookFor = null;
    }
    for (let i = 0; i < 2; i++) {
        const here = Game.tile();
        if (!here) return false;
        if (here.level === 0) break;
        if (!(await changeFloor(here.level, here.level - 1))) return false;
    }
    const doorway = HD_TILE.REAL_LIGHTHOUSE_L0.translate(0, -1);
    if (!(await Traversal.walkResilient(doorway, { radius: 0, attempts: 3, timeoutMs: 30_000, log }))) return false;
    const door = await findSceneTarget(() => Locs.query().name(HD_LOC.DOORWAY).action('Walk-through').where(loc => loc.tile().equals(doorway)).nearest());
    if (!door || !(await door.interact('Walk-through'))) return false;
    if (!(await Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && HD_TILE.LIGHTHOUSE_DOOR.equals(tile);
    }, 8000))) return false;
    await settleScene();
    return Traversal.walkResilient(HD_TILE.CAUSEWAY_SOUTH, { radius: 1, attempts: 3, timeoutMs: 180_000, log });
}

/** Two "Iron ladder" locs share the basement; only the tile tells them apart. */
function ladderAt(where: Tile) {
    return Locs.query().name(HD_LOC.LADDER).where(l => l.tile().distanceTo(where) <= 1).nearest();
}

// Why: The south side consumes one of each elemental rune, a stab/slash weapon, and an arrow; the north side refuses the search.

/** Load the strange wall; returns the slots it could not fill. */
async function loadWall(log: (m: string) => void): Promise<string[] | null> {
    if (!(await Traversal.walkResilient(HD_TILE.WALL_SOUTH, { radius: 1, attempts: 4, timeoutMs: 120_000, log }))) {
        log('could not reach the south face of the strange wall');
        return null;
    }
    await settleScene();
    const missing: string[] = [];
    for (const slot of SLOTS) {
        const wall = Locs.query().name(HD_LOC.WALL).action('Study').within(6).nearest();
        if (!wall) {
            log('no studiable section of the strange wall in reach');
            return null;
        }
        const held = Inventory.first(slot.item);
        if (!held) {
            // Why: every slot consumes its item, so a missing one is usually already in the wall; failing here would leave the arrow behind it unplaced, so note it and let the door judge.
            missing.push(slot.item);
            continue;
        }
        const mark = GameMessages.mark();
        if (!(await held.useOn(wall))) {
            continue;
        }
        // Why: "I don't think I'll get that back if I put it in there." lands a tick after the use-on and the Yes/No a tick later, so `driveUntil` keeps answering until the message lands; a filled slot skips both.
        const answered = await driveUntil(
            () => GameMessages.sawSince(mark, PLACED) || GameMessages.sawSince(mark, NO_SPACE),
            ['Yes'],
            log,
            15_000
        );
        if (!answered) {
            // The next pass re-reads the wall, and a filled slot says so at once.
            log(`the wall did not answer the ${slot.item} — moving on`);
            continue;
        }
        log(GameMessages.sawSince(mark, PLACED) ? `placed the ${slot.item}` : `${slot.item} slot was already filled`);
    }
    if (missing.length > 0) {
        log(`nothing left in the pack for: ${missing.join(', ')} — assuming already placed`);
    }
    return missing;
}

const CANNOT_MOVE = /cannot see any way to move/i;

/** Open the far-right section and drop into the cavern. It only answers from the south once all 6 slots are filled. */
export async function openWallAndDescend(log: (m: string) => void): Promise<boolean> {
    if (inCavern(Game.tile())) {
        return true;
    }
    if (!inBasement(Game.tile())) {
        log('not in the lighthouse basement');
        return false;
    }
    const startZ = Game.tile()?.z ?? 0;
    if (startZ < 4627) {
        const missing = await loadWall(log);
        if (missing === null) {
            return false;
        }
        const door = Locs.query()
            .name(HD_LOC.WALL)
            .action('Open')
            .where(l => l.tile().z >= 4627 && l.tile().x >= 2516)
            .nearest();
        if (!door) {
            log('no openable section of the strange wall in reach');
            return false;
        }
        const mark = GameMessages.mark();
        if (!(await door.interact('Open'))) {
            return false;
        }
        const through = await Execution.delayUntil(() => (Game.tile()?.z ?? 0) >= 4627, 8000);
        if (!through) {
            if (!GameMessages.sawSince(mark, CANNOT_MOVE)) {
                log('the wall did not open');
            } else if (missing.length > 0) {
                // Why: only the door can tell a slot whose item is gone from one already filled.
                log(`the wall still has empty slots — ${missing.join(', ')} must be re-sourced`);
            } else {
                log('the wall still has empty slots');
            }
            return false;
        }
        await settleScene();
    }
    if (!(await Traversal.walkResilient(HD_TILE.BASEMENT_DOWN, { radius: 2, attempts: 4, timeoutMs: 120_000, log }))) {
        return false;
    }
    const ladder = await findSceneTarget(() => ladderAt(HD_TILE.BASEMENT_DOWN));
    if (!ladder) {
        log('no iron ladder down to the cavern');
        return false;
    }
    if (!(await ladder.interact('Climb'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => inCavern(Game.tile()), 10_000))) {
        log('the ladder did not land in the cavern');
        return false;
    }
    await settleScene();
    return true;
}

export async function leaveForSupplies(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here) return false;
    const cross = async (name: string, op: string, near: Tile, expect: () => boolean, id?: number) =>
        await Reach.locOp({ name, op, near, expect, id, log }) === 'done' && expect();
    if (inCavern(here)) return cross(HD_LOC.LADDER, 'Climb', HD_TILE.CAVERN_LANDING.translate(0, -2), () => inBasement(Game.tile()), 4413);
    if (inBasement(here)) {
        if (here.z >= 4627) return cross(HD_LOC.WALL, 'Open', HD_TILE.WALL_NORTH.translate(-2, 0), () => (Game.tile()?.z ?? Infinity) < 4627, 4546);
        return cross(HD_LOC.LADDER, 'Climb', HD_TILE.BASEMENT_LADDER, () => inQuestLighthouse(Game.tile()), 4412);
    }
    if (here.level > 0) {
        const stand = here.level === 1 ? HD_TILE.QUEST_STAIRS_L1 : inQuestLighthouse(here) ? HD_TILE.QUEST_STAIRS_L2 : HD_TILE.REAL_STAIRS_L2;
        return cross(HD_LOC.STAIRS, 'Climb-down', stand, () => (Game.tile()?.level ?? Infinity) < here.level);
    }
    const door = HD_TILE.QUEST_LIGHTHOUSE_L0.translate(0, -1);
    if (!(await Traversal.walkResilient(door, { radius: 0, attempts: 3, timeoutMs: 30_000, log }))) return false;
    return cross(HD_LOC.DOORWAY, 'Walk-through', door, () => {
        const tile = Game.tile();
        return tile !== null && HD_TILE.LIGHTHOUSE_DOOR.equals(tile);
    });
}

// Why: completing teleports you into the post-quest cavern, a level-1 pocket of mapsquare 39_156 whose only exit is its iron ladder to the lighthouse ground floor.
// Why: retaliation stays off so the level-100 dagannoths below don't start a fight on the way home.

/** Walk out of the finished quest's cavern. */
export async function exitAfterQuest(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    if (!inPostquestCavern(here)) {
        if (inLighthouse(here)) return leaveLighthouse(log);
        pendingBookFor = null;
        return true;
    }
    const justFinished = HD_TILE.POSTQUEST_CAVERN.equals(here);
    if (justFinished) pendingBookFor = Game.myName();
    Game.setAutoRetaliate(false);
    try {
        if (!(await Traversal.walkResilient(HD_TILE.POSTQUEST_LADDER, { radius: 2, attempts: 4, timeoutMs: 120_000, log }))) {
            log('could not reach the ladder out of the post-quest cavern');
            return false;
        }
        const ladder = await findSceneTarget(() => ladderAt(HD_TILE.POSTQUEST_LADDER));
        if (!ladder || !(await ladder.interact('Climb'))) {
            log('no iron ladder out of the post-quest cavern');
            return false;
        }
        if (!(await Execution.delayUntil(() => {
            const tile = Game.tile();
            return tile !== null && tile.level === 0 && tile.z < 9984;
        }, 10_000))) return false;
    } finally {
        Game.setAutoRetaliate(true);
    }
    return leaveLighthouse(log, justFinished);
}
