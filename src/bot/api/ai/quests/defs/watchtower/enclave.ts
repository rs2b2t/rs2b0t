import { EventSignal } from '../../../../execution/EventSignal.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { edibleNames } from './loadout.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { driveDialog } from '../../exec/primitives.js';
import { WT_ITEM, WT_LOC, WT_NPC, WT_TILE, watchtowerArea } from './areas.js';
import { settleScene } from './scene.js';

function locNear(id: number, op: string, within = 10): Loc | null {
    return Locs.query().where(loc => loc.id === id).action(op).within(within).nearest();
}

/** Every entry burns one nightshade; the guard is distracted only for the run past. */
export async function enterEnclave(log: (m: string) => void): Promise<boolean> {
    if (EventSignal.pending()) return false;
    Game.setAutoRetaliate(false);
    if (watchtowerArea(Game.tile()) === 'enclave') {
        return true;
    }
    if (Inventory.countById(WT_ITEM.NIGHTSHADE.id) === 0) {
        log('no Nightshade — the enclave guard cannot be distracted');
        return false;
    }
    if (!(await Traversal.walkResilient(WT_TILE.ENCLAVE_GUARD, { radius: 2, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    const guard = Npcs.query().name(WT_NPC.ENCLAVE_GUARD).nearest();
    const shade = Inventory.items().find(item => item.id === WT_ITEM.NIGHTSHADE.id);
    if (!guard || !shade || !(await shade.useOn(guard))) {
        log('could not use Nightshade on the enclave guard');
        return false;
    }
    // Why: drive the dialogue the nightshade opened and never start a fresh one, as both of this guard's own conversation options make him attack.
    if (await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 8000)) {
        await driveDialog([], log);
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) === 'enclave', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

export async function leaveEnclave(log: (m: string) => void): Promise<boolean> {
    if (watchtowerArea(Game.tile()) !== 'enclave') {
        return true;
    }
    if (!(await Traversal.walkResilient(WT_TILE.ENCLAVE_EXIT, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const cave = locNear(WT_LOC.ENCLAVE_CAVE, 'Enter');
    if (!cave || !(await cave.interact('Enter'))) {
        log('no enclave exit cave in range');
        return false;
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) !== 'enclave', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

async function safeToContinue(log: (m: string) => void): Promise<boolean> {
    if (EventSignal.pending()) return false;
    if (Skills.effective('hitpoints') < Skills.level('hitpoints') * 0.6) await Sustain.run();
    if (EventSignal.pending()) return false;
    const foods = new Set(edibleNames());
    const food = Inventory.items().filter(item => foods.has(item.name?.toLowerCase() ?? '')).reduce((n, item) => n + item.count, 0);
    if (food >= 2 && Inventory.free() >= 2 && Skills.effective('hitpoints') >= Skills.level('hitpoints') * 0.6) return true;
    log('enclave reserve exhausted; retreating for food or inventory space');
    await leaveEnclave(log);
    return false;
}

/** The tick each spot's shaman was last dissolved at. */
const dissolvedAt = new Map<Tile, number>();
const SHAMAN_RESPAWN_TICKS = 102;

// Why: a visit's length is what its food pays for, and a round begun anew at the first spot after every kill walks almost twice as far.

/** The shamans' spots, nearest first, with those just emptied last. */
function shamanRound(): Tile[] {
    const here = Game.tile();
    const now = Game.tick();
    const emptied = (spot: Tile): number => Number(now - (dissolvedAt.get(spot) ?? -Infinity) < SHAMAN_RESPAWN_TICKS);
    const away = (spot: Tile): number => (here ? spot.distanceTo(here) : 0);
    return [...WT_TILE.SHAMANS].sort((a, b) => emptied(a) - emptied(b) || away(a) - away(b));
}

export async function dissolveShamans(log: (m: string) => void): Promise<boolean> {
    if (EventSignal.pending() || !(await safeToContinue(log)) || !(await enterEnclave(log))) return false;
    for (const spot of shamanRound()) {
        if (!(await safeToContinue(log)) || Inventory.countById(WT_ITEM.MAGIC_OGRE_POTION.id) === 0) return false;
        if (!(await Traversal.walkResilient(spot, { radius: 2, attempts: 2, timeoutMs: 90_000, log }))) {
            if (EventSignal.pending()) return false;
            continue;
        }
        if (!(await safeToContinue(log))) return false;
        const shaman = Npcs.query().name(WT_NPC.SHAMAN).where(npc => npc.distance() <= 4).nearest();
        const potion = Inventory.items().find(item => item.id === WT_ITEM.MAGIC_OGRE_POTION.id);
        if (!shaman || !potion) continue;
        const mark = GameMessages.mark();
        if (!(await potion.useOn(shaman))) return false;
        if (!(await Execution.delayUntil(() => GameMessages.sawSince(mark, /the ogre dissolves into spirit form/i), 8000))) return false;
        dissolvedAt.set(spot, Game.tick());
        if (EventSignal.pending()) return false;
        if (await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 8000)) {
            await driveDialog([], log);
        }
        if (EventSignal.pending()) return false;
        Execution.noteProgress();
        return true;
    }
    log('no reachable ogre shaman dissolved');
    return false;
}

export async function mineDalgroth(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(WT_ITEM.CRYSTAL4.id) > 0) {
        return true;
    }
    if (!(await safeToContinue(log)) || !(await enterEnclave(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(WT_TILE.ROCK_OF_DALGROTH, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (!(await safeToContinue(log))) return false;
    const rock = locNear(WT_LOC.ROCK_OF_DALGROTH, 'Mine');
    if (!rock || !(await rock.interact('Mine'))) {
        log('no Rock of Dalgroth in range, or no pickaxe carried');
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(WT_ITEM.CRYSTAL4.id) > 0, 20_000);
}

export async function searchShamanRobe(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(WT_ITEM.CRYSTAL3.id) > 0) {
        return true;
    }
    if (!(await safeToContinue(log)) || !(await enterEnclave(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(WT_TILE.SHAMAN_ROBE, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (!(await safeToContinue(log))) return false;
    if (Inventory.countById(WT_ITEM.SHAMAN_ROBE.id) === 0) {
        const robe = GroundItems.query().name(WT_ITEM.SHAMAN_ROBE.name).within(4).nearest();
        if (!robe || !(await robe.interact('Take'))) {
            log('no shaman robe on the enclave floor');
            return false;
        }
        if (!(await Execution.delayUntil(() => Inventory.countById(WT_ITEM.SHAMAN_ROBE.id) > 0, 6000))) {
            return false;
        }
    }
    const carried = Inventory.items().find(item => item.id === WT_ITEM.SHAMAN_ROBE.id);
    if (!carried || !(await carried.interact('Search'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(WT_ITEM.CRYSTAL3.id) > 0, 8000);
}
