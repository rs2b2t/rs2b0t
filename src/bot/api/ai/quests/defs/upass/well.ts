import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import Tile from '../../../../../geometry/Tile.js';
import { driveUntil, findSceneTarget, heldId } from '../../exec/prompts.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { UP_ITEM, UP_LOC, UP_TILE, insideIbanTemple, upassArea } from './areas.js';
import { locById } from './bridge.js';

type At = QuestSnapshot['tile'];

/** The doors' landing, a tile east of the bolts' floor: the wait, eat and fall-back tile. */
export const WELL_LANDING = new Tile(UP_TILE.IBAN_DOOR.x - 2, UP_TILE.IBAN_DOOR.z, 1);
/** A bolt hits 5 to 10, so a throw starts at four of the hardest and an account eats on the floor at three. */
export const WELL_SEND_HP = 40;
export const WELL_FLOOR_EAT_HP = 30;
/** Throws per step; a walk a bolt cut short counts as one. */
export const WELL_THROWS = 3;

// Why: the doors' script runs on past the forcemove before "Join the damned, mortal!", and a use sent inside it is dropped.
const DOOR_SETTLE_TICKS = 4;
const POLL_MS = 200;
const WATCH_MS = 6_000;
const START_GRACE_MS = 1_800;
const STILL_MS = 1_200;
const FACE_SILENT_MS = 2_400;

/** `lord_iban.rs2` lands its bolts on x 2136-2141, z 4639-4650, level 1, every 10 ticks whatever the player carries. */
export function onBoltFloor(t: At): boolean {
    return !!t && t.level === 1 && t.x >= 2136 && t.x <= 2141 && t.z >= 4639 && t.z <= 4650;
}

/** The 2x2 well's east neighbours, the tiles its use is taken from. */
export function onWellFace(t: At): boolean {
    const well = UP_TILE.IBAN_ALTAR;
    return !!t && t.level === 1 && t.x === well.x + 2 && (t.z === well.z || t.z === well.z + 1);
}

export type WellVerdict = 'thrown' | 'dead' | 'incomplete' | 'unreached';

/** The well's answers in `quest_upass.rs2`, plus the engine's own for a use it could not walk to. */
export function wellVerdict(said: string): WellVerdict | null {
    const s = said.toLowerCase();
    if (s.includes('throw the doll of iban into the pit') || s.includes('iban has finally gone to rest')) {
        return 'thrown';
    }
    if (s.includes('iban is already dead')) {
        return 'dead';
    }
    if (s.includes('doll is still incomplete')) {
        return 'incomplete';
    }
    return s.includes("can't reach that") ? 'unreached' : null;
}

export interface WellSeen {
    said: string;
    dollHeld: boolean;
    inTemple: boolean;
    onFace: boolean;
    sinceSendMs: number;
    stillMs: number;
    onFaceMs: number;
}

export type WellOutcome = 'thrown' | 'dead' | 'incomplete' | 'cut short' | 'silent' | 'left';

/** One look at a throw in flight: null while it may still go. */
export function watchWell(seen: WellSeen): WellOutcome | null {
    const verdict = wellVerdict(seen.said);
    if (verdict === 'thrown' || !seen.dollHeld) {
        return 'thrown';
    }
    if (!seen.inTemple) {
        return 'left';
    }
    if (verdict === 'dead' || verdict === 'incomplete') {
        return verdict;
    }
    if (verdict === 'unreached') {
        return 'cut short';
    }
    if (seen.onFace) {
        return seen.onFaceMs >= FACE_SILENT_MS ? 'silent' : null;
    }
    return seen.sinceSendMs >= START_GRACE_MS && seen.stillMs >= STILL_MS ? 'cut short' : null;
}

/** The hitpoints a throw starts at, capped by the account's maximum. */
export function wellSendLine(maxHp: number): number {
    return Math.min(maxHp, WELL_SEND_HP);
}

function same(a: At, b: At): boolean {
    return !!a && !!b && a.x === b.x && a.z === b.z && a.level === b.level;
}

async function eatOnce(): Promise<boolean> {
    const food = Inventory.items().find(item => item.actions().includes('Eat'));
    if (!food) {
        return false;
    }
    const before = Skills.effective('hitpoints');
    await food.interact('Eat');
    return Execution.delayUntilTicks(() => Skills.effective('hitpoints') > before, 3);
}

async function floorEat(): Promise<void> {
    const line = Math.max(WELL_FLOOR_EAT_HP, Math.floor(Skills.level('hitpoints') / 2));
    if (onBoltFloor(Game.tile()) && Skills.effective('hitpoints') < line) {
        await eatOnce();
    }
}

/** Up to the throw's line, eaten on the landing where no bolt lands. */
async function readyToThrow(log: (m: string) => void): Promise<boolean> {
    const line = wellSendLine(Skills.level('hitpoints'));
    if (Skills.effective('hitpoints') >= line) {
        return true;
    }
    if (onBoltFloor(Game.tile()) && !(await DirectNavigator.walkTo(WELL_LANDING, 0, 4_000))) {
        log(`${Skills.effective('hitpoints')} hitpoints on the bolts' floor and the doors' landing not reached`);
        return false;
    }
    while (Skills.effective('hitpoints') < line) {
        if (!(await eatOnce())) {
            log(`${Skills.effective('hitpoints')} hitpoints and no food to reach the ${line} a walk to the well is priced at`);
            return false;
        }
    }
    return true;
}

async function watchThrow(mark: number): Promise<WellOutcome | null> {
    const sent = performance.now();
    let last = Game.tile();
    let movedAt = sent;
    let faceAt = 0;
    while (performance.now() - sent < WATCH_MS) {
        await Execution.delay(POLL_MS);
        await floorEat();
        const now = performance.now();
        const here = Game.tile();
        if (!same(here, last)) {
            last = here;
            movedAt = now;
        }
        const onFace = onWellFace(here);
        faceAt = onFace ? faceAt || now : 0;
        const out = watchWell({
            said: GameMessages.since(mark).map(m => m.text).join(' / '),
            dollHeld: heldId(UP_ITEM.DOLL.id) > 0,
            inTemple: insideIbanTemple(here),
            onFace,
            sinceSendMs: now - sent,
            stillMs: now - movedAt,
            onFaceMs: onFace ? now - faceAt : 0
        });
        if (out) {
            return out;
        }
    }
    return null;
}

/** The doll into the Well of the Damned: a bounded set of throws, each watched until it lands, is cut short, or the account leaves. */
export async function throwIntoWell(log: (m: string) => void): Promise<boolean> {
    if (same(Game.tile(), WELL_LANDING)) {
        await Execution.delayTicks(DOOR_SETTLE_TICKS);
    }
    for (let throwNo = 1; throwNo <= WELL_THROWS; throwNo++) {
        const here = Game.tile();
        if (!insideIbanTemple(here)) {
            log(`off the temple floor at (${here?.x},${here?.z}) with the doll still held: no throw from here`);
            return false;
        }
        if (!(await readyToThrow(log))) {
            return false;
        }
        const well = await findSceneTarget(() => locById(UP_LOC.IBAN_ALTAR, null, 16));
        const doll = Inventory.items().find(item => item.id === UP_ITEM.DOLL.id);
        if (!well || !doll) {
            log(`missing ${well ? 'the doll of Iban' : 'the well of the damned'}`);
            return false;
        }
        const mark = GameMessages.mark();
        if (!(await doll.useOn(well))) {
            log(`throw ${throwNo}: the doll would not go on the well`);
            await Execution.delayTicks(1);
            continue;
        }
        const out = await watchThrow(mark);
        const at = Game.tile();
        if (out === 'thrown') {
            // Why: a doll that left the pack counts only on landing in the second cavern; a death on the bolts' floor also empties the pack and lands on the mainland.
            const landed = await driveUntil(() => {
                const area = upassArea(Game.tile());
                return area === 'mainland' || (area === 'area2' && heldId(UP_ITEM.DOLL.id) === 0);
            }, [], log, 30_000);
            if (landed && upassArea(Game.tile()) === 'area2') {
                log(`the doll went into the Well of the Damned (throw ${throwNo})`);
                return true;
            }
            const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-3).join(' / ');
            log(`could not confirm the doll throw, heard ${said || 'nothing'}`);
            return false;
        }
        if (out === 'cut short') {
            log(`throw ${throwNo} of ${WELL_THROWS}: the walk stopped at (${at?.x},${at?.z})`);
            continue;
        }
        const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-3).join(' / ');
        log(`throw ${throwNo}: ${out ?? 'no answer'} at (${at?.x},${at?.z}), said: ${said || 'nothing'}`);
        return false;
    }
    log(`${WELL_THROWS} throws at the Well of the Damned did not go in`);
    return false;
}
