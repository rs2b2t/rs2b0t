import { actions, reader, type WorldTile } from '../../../adapter/ClientAdapter.js';
import Tile from '../../../geometry/Tile.js';
import { DirectNavigator } from '../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../event/webwalk/geometry/Reachability.js';
import { Equipment } from '../../equipment/Equipment.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Execution } from '../../execution/Execution.js';
import { Game } from '../../game/Game.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../npcs/Npcs.js';
import { bodyOrigin } from '../../combat/hunting/logic.js';
import { AUTO_TOGGLE_COM } from '../../combat/CombatStyleLogic.js';
import { Autocast } from '../../magic/Autocast.js';
import { Skills } from '../../skills/Skills.js';
import { Sustain } from '../../sustain/Sustain.js';
import { Traversal } from '../../walking/Traversal.js';
import { strikeSpell } from './strike.js';

const AMMO_SLOT = 13;

export const ARENA_COVER = new Tile(2594, 3167, 0);
const ARENA_CORNER = new Tile(2594, 3169, 0);
/** Where the beast is called from and waited for, then round the north of the rock to the cover. */
export const ARENA_LURE = [new Tile(2600, 3169, 0), ARENA_CORNER, ARENA_COVER];
/** Ticks the first lure tile is held; the beast needs some twenty from the far end of the arena. */
const DRAW_TICKS = 40;
/** Ticks a cast may go unanswered, or a beast stand still, before it is called again. */
const IDLE_TICKS = 6;
export const DEMON_COVER = new Tile(2472, 9865, 0);
export const EXPERIMENT_COVER = new Tile(2936, 3465, 0);
export const EXPERIMENT_TRAP = new Tile(2937, 3466, 0);

export const atCover = (tile: Tile): boolean => {
    const here = reader.serverTile() ?? Game.tile();
    return here !== null && tile.equals(here);
};

function bodyTile(target: Npc): WorldTile {
    const centre = target.networkTile();
    return { ...bodyOrigin(centre, target.size), level: centre.level };
}

// Why: the server steps a body wider than one tile east or west while it can, then north or south, never diagonally.
// Why: a beast that chases from the rows south of the rock slides past under it and comes up beside the cover.

/** Whether a beast with its south-west corner here runs into the rock when it follows the account to the cover. */
export function arenaDrawn(tile: { x: number; z: number }): boolean {
    return tile.x >= 2596 && tile.z >= 3166 && tile.z <= 3169;
}

export function castFromCover(spot: Tile, target: Npc): boolean {
    const tile = bodyTile(target);
    const distance = Math.max(tile.x - spot.x, spot.x - tile.x - target.size + 1,
        tile.z - spot.z, spot.z - tile.z - target.size + 1);
    if (tile.level !== spot.level || distance > 10 || distance < 1) return false;
    if (spot.equals(ARENA_COVER) && !((tile.x >= 2596 && tile.z >= 3166 && tile.z <= 3168) || (tile.x >= 2594 && tile.z === 3169))) return false;
    if (spot.equals(EXPERIMENT_COVER) && !EXPERIMENT_TRAP.equals(tile)) return false;
    return Reachability.lineOfSight(spot, tile, target.size);
}

/** The Strike the pack and the worn staff pay for; null when none. */
const castableStrike = (): string | null =>
    strikeSpell(Skills.effective('magic'), rune => Inventory.count(rune), Equipment.items().flatMap(item => item.name ? [item.name] : []));

export async function readyStrikes(log: (m: string) => void, freeSlot?: () => Promise<boolean>): Promise<boolean> {
    Game.setAutoRetaliate(false);
    if (!(await Execution.delayUntilTicks(() => !Game.autoRetaliateOn(), 5))) return false;
    if (Autocast.armed()) {
        if (!(await Game.openSideTab(0))) return false;
        actions.ifButton(AUTO_TOGGLE_COM);
        if (!(await Execution.delayUntilTicks(() => !Autocast.armed(), 5))) return false;
    }
    for (const item of Equipment.items()) {
        if (item.slot === AMMO_SLOT || !item.name || /staff|amulet|cape|leather gloves|leather boots|robe|wizard/i.test(item.name)) continue;
        const room = !freeSlot || !Inventory.isFull() || await freeSlot();
        if (!room || !(await Equipment.unequip(item.name))) {
            log(`need room to remove ${item.name} before casting`);
            return false;
        }
    }
    return castableStrike() !== null;
}

const walkOnto = (tile: Tile, log: (m: string) => void): Promise<boolean> =>
    Traversal.walkResilient(tile, { radius: 0, attempts: 2, timeoutMs: 30_000, log });

/** Turns the beast on the account with one cast, from the first tile down the lure's column that sees it. */
async function callBeast(beast: Npc, log: (m: string) => void): Promise<boolean> {
    const from = Array.from({ length: 10 }, (_, down) => ARENA_LURE[0]!.translate(0, -down)).find(tile => castFromCover(tile, beast));
    const spell = castableStrike();
    if (!from || !spell || (!atCover(from) && !(await walkOnto(from, log)))) return false;
    const before = Inventory.count('Mind rune');
    if (!(await Game.castOnNpc(spell, beast))) return false;
    // Why: a step before the runes are gone cancels the cast, and each tick after that is one more within the beast's reach.
    return Execution.delayUntilTicks(() => Inventory.count('Mind rune') < before, 5);
}

/** Holds the first lure tile until the rock will stop the beast. False when a random event cuts in. */
async function drawBeast(find: () => Npc | null, log: (m: string) => void): Promise<boolean> {
    const hold = ARENA_LURE[0]!;
    let last: WorldTile | null = null;
    let stepped = 0;
    let called = -IDLE_TICKS - 1;
    for (let tick = 0; tick < DRAW_TICKS; tick++) {
        if (EventSignal.pending()) return false;
        await Sustain.run();
        const beast = find();
        if (!beast) return true;
        const body = bodyTile(beast);
        if (body.x !== last?.x || body.z !== last.z) stepped = tick;
        last = body;
        const hunting = beast.targetsMe();
        if (hunting && arenaDrawn(body)) return true;
        const idle = tick - (hunting ? Math.max(stepped, called) : called);
        if (idle > IDLE_TICKS && await callBeast(beast, log)) called = tick;
        else if (atCover(hold) || !(await walkOnto(hold, log))) await Execution.delayTicks(1);
    }
    log('the beast did not come round to the rock');
    return true;
}

export async function takeStrikeCover(spot: Tile, log: (m: string) => void, lureTarget?: () => Npc | null): Promise<boolean> {
    if (atCover(spot) && !lureTarget) return true;
    const here = reader.serverTile() ?? Game.tile();
    // Why: the short way off the cover, past the south of the rock, leads beside a beast that stands there.
    const lure = here && here.x <= ARENA_CORNER.x ? [ARENA_CORNER, ...ARENA_LURE] : ARENA_LURE;
    for (const tile of spot.equals(ARENA_COVER) ? lure : [spot]) {
        if (EventSignal.pending()) return false;
        await Sustain.run();
        if (!(await walkOnto(tile, log))) return false;
        if (tile.equals(ARENA_LURE[0]!) && lureTarget && !(await drawBeast(lureTarget, log))) return false;
    }
    return atCover(spot);
}

export async function castStrike(spot: Tile, target: Npc, log: (m: string) => void): Promise<boolean> {
    if (EventSignal.pending() || Game.autoRetaliateOn() || !atCover(spot) || !castFromCover(spot, target)) return false;
    const spell = castableStrike();
    if (!spell) { log('out of Strike runes; holding cover'); return false; }
    const before = Inventory.count('Mind rune');
    let settled = false;
    let returning = false;
    try {
        if (!(await Game.castOnNpc(spell, target))) return false;
        for (let tick = 0; tick < 10; tick++) {
            if (EventSignal.pending()) return false;
            await Sustain.run();
            if (!atCover(spot)) {
                returning = await DirectNavigator.walk(spot);
                return false;
            }
            const current = Npcs.all().find(npc => npc.index === target.index && npc.id === target.id);
            if (Game.autoRetaliateOn() || Autocast.armed() || (current && !castFromCover(spot, current))) {
                Game.setAutoRetaliate(false);
                return false;
            }
            if (tick >= 5 && Inventory.count('Mind rune') < before) { settled = true; return true; }
            await Execution.delayTicks(1);
        }
        return false;
    } finally {
        if (!settled && !returning) {
            const here = reader.serverTile() ?? Game.tile();
            if (here) await DirectNavigator.walk(new Tile(here.x, here.z, here.level));
        }
    }
}
