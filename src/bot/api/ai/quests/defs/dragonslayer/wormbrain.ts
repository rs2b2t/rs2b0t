import { customStep as custom } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems, type GroundItem } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { DS_ID, DS_NPC, SHIP_PRICE } from './areas.js';
import { RUNE, fetchRunes, holdsRunes, unarmoured, type Runes } from './runes.js';

// Why: `wormbrain.rs2` [ai_queue3] drops the map piece on his cell's floor when he dies, `telegrab.rs2` does not refuse it, and the bars stop neither spell.

const TELEGRAB = 'Telekinetic Grab';
const TELEGRAB_LEVEL = 33;
const STRIKE = 'Wind Strike';
/** He has 5 hitpoints and a Wind Strike does up to 2. */
const STRIKES = 15;
const GRAB_RUNES: Runes = [{ id: RUNE.LAW, qty: 1 }, { id: RUNE.AIR, qty: STRIKES + 1 }, { id: RUNE.MIND, qty: STRIKES }];
/** What a first try left of the strikes is enough for a second, and none are needed for a piece that lies there. */
const GRAB_LEAST: Runes = [{ id: RUNE.LAW, qty: 1 }, { id: RUNE.AIR, qty: 6 }, { id: RUNE.MIND, qty: 5 }];
/** Failed tries before he is paid after all. */
const GRAB_TRIES = 3;

let failures = 0;

/** The step that takes his piece for a law rune the account owns, or null when he has to be paid. */
export function grabFromWormbrain(snap: QuestSnapshot, coinsHeld: boolean): QuestStep | null {
    if (failures >= GRAB_TRIES || (snap.magic ?? 1) < TELEGRAB_LEVEL) {
        return null;
    }
    if (heldId(snap, RUNE.LAW) === 0 && bankedId(snap, RUNE.LAW) === 0) {
        return snap.bankKnown || coinsHeld ? null : { kind: 'scanBank' };
    }
    return holdsRunes(snap, GRAB_LEAST)
        ? custom('take the map piece from Wormbrain with Telekinetic Grab', takeFromWormbrain)
        : fetchRunes(snap, GRAB_RUNES, SHIP_PRICE);
}

const piece = (): GroundItem | null => GroundItems.query().where(g => g.id === DS_ID.MAP_WORMBRAIN).within(8).nearest();
const held = (): boolean => Inventory.countById(DS_ID.MAP_WORMBRAIN) > 0;

async function strikeWormbrain(log: (m: string) => void): Promise<boolean> {
    log('striking Wormbrain through the bars');
    for (let casts = 0; casts < STRIKES && !piece(); casts++) {
        if (EventSignal.pending()) {
            return false;
        }
        const wormbrain = Npcs.query().name('Wormbrain').action('Attack').within(8).nearest();
        if (!wormbrain) {
            break;
        }
        const before = Inventory.countById(RUNE.MIND);
        if (before === 0 || !(await Game.castOnNpc(STRIKE, wormbrain))
            || !(await Execution.delayUntilTicks(() => Inventory.countById(RUNE.MIND) < before, 5))) {
            log('the strike at Wormbrain was not cast');
            return false;
        }
        await Execution.delayUntilTicks(() => piece() !== null, 5);
    }
    // He falls for a few ticks before the piece lands.
    return Execution.delayUntilTicks(() => piece() !== null, 10);
}

async function takeFromWormbrain(log: (m: string) => void): Promise<boolean> {
    if (held()) {
        return true;
    }
    if (!(await Traversal.walkResilient(DS_NPC.WORMBRAIN_STAND, { radius: 1, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (piece() || await unarmoured(() => strikeWormbrain(log), log)) {
        const drop = piece();
        log('grabbing the map piece off the floor of his cell');
        if (drop && await Game.castOnGroundItem(TELEGRAB, drop) && await Execution.delayUntilTicks(held, 12)) {
            failures = 0;
            return true;
        }
    }
    if (!EventSignal.pending() && ++failures >= GRAB_TRIES) {
        log(`no map piece after ${failures} tries: he is paid instead`);
    }
    return false;
}
