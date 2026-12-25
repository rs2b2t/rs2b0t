import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { reader } from '../../../../../adapter/ClientAdapter.js';
import { bodyOrigin } from '../../../../combat/hunting/logic.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import type { Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { atCover, castFromCover, castStrike } from '../../strikeCombat.js';
import { SHIP_PRICE, WORMBRAIN_PRICE } from './areas.js';
import { RUNE, fetchRunes, unarmoured, unpaid, type Runes } from './runes.js';

// Why: he comes west along the corridor until he is level with the account, turns south, and his two tiles do not fit into the closet behind the magenta door.
// Why: `quest_dragon.npc` gives him no spell and no arrow, so there he stands two tiles off while the strikes land; `strike-geometry.test.ts` walks it by the engine's own rules.

/** The tile in the closet he cannot come to. */
export const DEMON_CLOSET = new Tile(2930, 9652, 0);
/** Where the strike that calls him is cast from, the nearest to the closet first. */
export const DEMON_CALLS: readonly Tile[] = [
    new Tile(2931, 9655, 0), new Tile(2931, 9654, 0), new Tile(2932, 9655, 0), new Tile(2932, 9654, 0), new Tile(2933, 9655, 0),
    new Tile(2933, 9654, 0), new Tile(2934, 9655, 0), new Tile(2934, 9654, 0), new Tile(2935, 9655, 0)
];

/** Combat level from which he is fought by hand as ever. */
export const DEMON_BY_HAND_FROM = 60;
const FIRE_STRIKE = 'Fire Strike';
const FIRE_STRIKE_LEVEL = 13;
// Why: he has 79 hitpoints; at Magic 13 a Fire Strike lands about four times in five for 0 to 8, which is some 25 casts.
const CASTS = 45;
/** Casts under which no fight is begun from the closet. */
const LEAST_CASTS = 8;
const RUNES: Runes = [{ id: RUNE.MIND, qty: CASTS }, { id: RUNE.AIR, qty: 2 * CASTS }, { id: RUNE.FIRE, qty: 3 * CASTS }];
/** Tries to call him before the pass goes back to the engine. */
const CALLS = 4;
/** Ticks he gets to walk up to the closet. */
const COMING = 12;

/** Passes from the closet without one strike landed after which he is fought by hand. */
const IDLE_PASSES = 3;
let idle = 0;

/** Fetches the runes for him before the maze is entered; null for an account that fights him by hand, holds them, or cannot pay for them with `purse` coins left for the quest. */
export function demonRunes(snap: QuestSnapshot, purse = WORMBRAIN_PRICE + SHIP_PRICE): QuestStep | null {
    return idle < IDLE_PASSES && (snap.combatLevel ?? DEMON_BY_HAND_FROM) < DEMON_BY_HAND_FROM && (snap.magic ?? 1) >= FIRE_STRIKE_LEVEL
        ? fetchRunes(snap, RUNES, purse)
        : null;
}

/** Whether he is struck from the closet: a low account with the runes in its pack and room there for the armour it takes off. */
export function strikesDemon(): boolean {
    const worn = Equipment.items();
    const names = new Set(worn.map(item => item.name?.toLowerCase() ?? ''));
    return idle < IDLE_PASSES
        && (reader.combatLevel() ?? DEMON_BY_HAND_FROM) < DEMON_BY_HAND_FROM
        && Skills.effective('magic') >= FIRE_STRIKE_LEVEL
        && unpaid(RUNES, names).every(r => Inventory.countById(r.id) * CASTS >= r.qty * LEAST_CASTS)
        && Inventory.free() >= worn.length;
}

function gapTo(spot: Tile, demon: Npc): number {
    const at = bodyOrigin(demon.networkTile(), demon.size);
    return Math.max(at.x - spot.x, spot.x - at.x - demon.size + 1, at.z - spot.z, spot.z - at.z - demon.size + 1);
}

/** Whether a strike from `spot` reaches him with a tile between the two, where he cannot answer it. */
export const strikesFreely = (spot: Tile, demon: Npc): boolean => gapTo(spot, demon) >= 2 && castFromCover(spot, demon);

const walk = (to: Tile, log: (m: string) => void): Promise<boolean> =>
    Traversal.walkResilient(to, { radius: 0, attempts: 2, timeoutMs: 30_000, log });

/** One strike from the corridor and straight back into the closet, before he has walked up. */
async function callDemon(demon: Npc, log: (m: string) => void): Promise<void> {
    const spot = DEMON_CALLS.find(tile => strikesFreely(tile, demon)) ?? DEMON_CALLS[0];
    if (await walk(spot, log) && atCover(spot) && strikesFreely(spot, demon)) {
        log('calling the lesser demon to the closet');
        const before = Inventory.countById(RUNE.MIND);
        if (await Game.castOnNpc(FIRE_STRIKE, demon)) {
            await Execution.delayUntilTicks(() => Inventory.countById(RUNE.MIND) < before, 4);
        }
    }
    await walk(DEMON_CLOSET, log);
}

/** Strikes Melzar's lesser demon from the closet; true once he is gone. */
export async function strikeDemon(find: () => Npc | null, log: (m: string) => void): Promise<boolean> {
    if (!(await findSceneTarget(find, 3))) {
        log('no lesser demon in the scene: he may still be respawning');
        return false;
    }
    let struck = false;
    const gone = await unarmoured(async () => {
        for (let calls = 0; calls < CALLS && !EventSignal.pending();) {
            const demon = find();
            if (!demon) {
                return struck;
            }
            if (strikesFreely(DEMON_CLOSET, demon) && (atCover(DEMON_CLOSET) || await walk(DEMON_CLOSET, log))) {
                if (!(await castStrike(DEMON_CLOSET, demon, log))) {
                    return false;
                }
                struck = true;
                continue;
            }
            calls++;
            await callDemon(demon, log);
            await Execution.delayUntilTicks(() => {
                const now = find();
                return !now || strikesFreely(DEMON_CLOSET, now);
            }, COMING);
        }
        return false;
    }, log);
    if (struck) {
        idle = 0;
    } else if (!EventSignal.pending() && ++idle >= IDLE_PASSES) {
        log(`no strike landed from the closet in ${idle} passes: he is fought by hand`);
    }
    return gone;
}
