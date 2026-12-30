import { actions, reader } from '../../../../../adapter/ClientAdapter.js';
import type Tile from '../../../../../geometry/Tile.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { clearBoxes, driveBoxes, findSceneTarget, heldId } from '../../exec/prompts.js';
import { CONTROLS, EDGES, HM_ID, HM_LOC, HM_TILE, LEVERS, cheb, leverBit, leversToPull } from './areas.js';
import { runOn } from './body.js';
import { walkInMine } from './lane.js';
import { hop, navTo, where } from './nav.js';

type Log = (m: string) => void;

const said = (mark: number): string => GameMessages.since(mark).map(m => m.text).join(' | ');
const saw = (mark: number, needle: string): boolean => GameMessages.since(mark).some(m => m.text.includes(needle));

// Why: the run is only memory: a restart forgets a fungus already sent, and the next run sends another (the end cart holds one at most and the second is refused).
let fungusSent = false;

export function fungusWasSent(): boolean {
    return fungusSent;
}

/** Works loc `id` offering `op` within `radius` of `near`, drives what it raises with `prefer` and waits for `done`. */
export async function opLocNear(
    what: string, id: number, op: string, near: Tile, radius: number, prefer: string[], done: () => boolean, waitMs: number, log: Log
): Promise<boolean> {
    if (done()) return true;
    const loc = await findSceneTarget(() => Locs.query().action(op).where(l => l.id === id && cheb(l.tile(), near) <= radius).nearest(), 4);
    if (!loc) {
        log(`hauntedmine: no ${what} (loc ${id}, '${op}') within ${radius} of (${near.x},${near.z})`);
        return false;
    }
    await clearBoxes();
    const mark = GameMessages.mark();
    if (!(await loc.interact(op))) {
        log(`hauntedmine: '${op}' on ${what} was not sent`);
        return false;
    }
    if (await driveBoxes(done, waitMs, prefer, log)) return true;
    log(`hauntedmine: '${op}' on ${what} did not do its work (the server said '${said(mark)}')`);
    return false;
}

const controlsOpen = (): boolean => reader.modals().main === CONTROLS.ROOT;

async function openControls(log: Log): Promise<boolean> {
    if (!(await opLocNear('the points settings', HM_LOC.POINTS, 'Check', HM_TILE.POINTS, 3, [], controlsOpen, 8000, log))) return false;
    // Why: the models are set before `if_openmain`, so a tick after the panel opens they are all there.
    await Execution.delay(1200);
    return controlsOpen();
}

/** Every lever's bit from the models the points settings show. */
async function readLevers(log: Log): Promise<Map<number, boolean> | null> {
    if (!(await openControls(log))) return null;
    const bits = new Map<number, boolean>();
    for (const lever of LEVERS) {
        const model = reader.ifModelId(lever.comId);
        const set = leverBit(lever, model);
        if (set === null) {
            log(`hauntedmine: lever ${lever.letter}'s points show model ${model}, which the settings never draw`);
            return null;
        }
        bits.set(lever.bit, set);
    }
    return bits;
}

function bitsLine(bits: ReadonlyMap<number, boolean>): string {
    return LEVERS.map(l => `${l.letter}=${bits.get(l.bit) ? 1 : 0}`).join(' ');
}

/** Reads the levers, pulls the ones that stand wrong for the cart's way to its end, and reads them again. */
async function setLevers(log: Log): Promise<boolean> {
    for (let round = 0; round < 3; round++) {
        const bits = await readLevers(log);
        await Modals.closeIfOpen();
        if (!bits) return false;
        const pull = leversToPull(bits);
        log(`hauntedmine: the points stand ${bitsLine(bits)}; ${pull.length} lever(s) to pull`);
        if (pull.length === 0) return true;
        for (const lever of pull) {
            const mark = GameMessages.mark();
            const pulled = (): boolean => saw(mark, 'You pull the lever');
            if (!(await opLocNear(`lever ${lever.letter}`, lever.loc, 'Pull', lever.at, 1, [], pulled, 6000, log))) return false;
            // The lever stands pulled (inactive) for a tick.
            await Execution.delay(1200);
        }
    }
    return false;
}

async function pickFungus(log: Log): Promise<boolean> {
    const has = (): boolean => heldId(HM_ID.FUNGUS) > 0;
    for (const id of [HM_LOC.FUNGUS, HM_LOC.FUNGUS2]) {
        if (await opLocNear('a glowing fungus', id, 'Pick', HM_TILE.FUNGUS_CAVE, 12, [], has, 8000, log)) return true;
    }
    return has();
}

/**
 * The fungus's ride: down to the fungus caves, a fungus picked, the levers set, the fungus into the cart, START, and the cart at its end.
 * A cart that sinks takes the fungus with it; the next round starts again with a new one.
 */
export async function puzzle(log: Log): Promise<void> {
    if (!(await navTo('lowFungus', log)) || !(await pickFungus(log)) || !(await setLevers(log))) return;
    const cart = await findSceneTarget(() => Locs.query().where(l => l.id === HM_LOC.PUZZLE_CART && cheb(l.tile(), HM_TILE.CART_START) <= 1).nearest(), 4);
    const fungus = Inventory.items().find(i => i.id === HM_ID.FUNGUS);
    if (!cart || !fungus) {
        log('hauntedmine: no mine cart at the points\' start (2778,4506), or no fungus to put in it');
        return;
    }
    let mark = GameMessages.mark();
    if (!(await fungus.useOn(cart))) return;
    const placed = (): boolean => saw(mark, 'You place the glowing fungus') || saw(mark, 'already a load of fungus');
    if (!(await Execution.delayUntil(placed, 8000))) {
        log(`hauntedmine: the fungus did not go into the cart (the server said '${said(mark)}')`);
        return;
    }
    if (!(await openControls(log))) return;
    mark = GameMessages.mark();
    if (!actions.ifButton(CONTROLS.START)) {
        log('hauntedmine: START on the points settings was not sent');
        return;
    }
    // Why: START hides every ending's layer first, so a shown one after it is this run's.
    await Execution.delay(1200);
    const success = (): boolean => reader.ifHidden(CONTROLS.SUCCESS) === false;
    const ended = (): boolean => success() || saw(mark, 'seems to have sunk') || saw(mark, 'come right back to where it started');
    await Execution.delayUntil(ended, 20_000);
    // Why: the ending's own layer, since its "I wonder if that cart is anywhere useful now?" is a chat page, not a message.
    const reached = success();
    await driveBoxes(() => false, 4000);
    await Modals.closeIfOpen();
    if (!reached) {
        log(`hauntedmine: the cart did not reach its end (the server said '${said(mark)}')`);
        return;
    }
    log('hauntedmine: the cart reached its end with the fungus');
    fungusSent = true;
}

/** Takes the fungus out of the cart at the points' end. */
export async function takeFromCart(log: Log): Promise<void> {
    if (!(await navTo('lowEnd', log))) return;
    const has = (): boolean => heldId(HM_ID.FUNGUS) > 0;
    const mark = GameMessages.mark();
    await opLocNear('the cart at the points\' end', HM_LOC.PUZZLE_CART, 'Search', HM_TILE.CART_END, 1, ['Take it.'], has, 8000, log);
    if (has() || saw(mark, 'The cart is empty')) {
        if (!has()) log('hauntedmine: the cart at the points\' end is empty: the fungus goes round again');
        fungusSent = false;
    }
}

/** Tiles from the dash's corner past the ghost's square to the lift. */
const DASH_TILES = 37;
/** Kilograms taken for an account whose weight has not come yet. */
const UNREAD_KG = 40;

/** Run energy, in percent, that `tiles` take at `kg`: a running tick costs 67 + 67 x kg/64 of 10,000, and 3 are spare. */
export function dashEnergy(tiles: number, kg: number): number {
    const tick = 67 + Math.floor(67 * Math.min(Math.max(kg, 0), 64) / 64);
    return Math.min(Math.ceil(Math.ceil(tiles / 2) * tick / 100) + 3, 100);
}

// Why: the ghost shuts the valve 25 ticks after the account crosses its square, not after the valve opens, so the wait for run energy belongs on the corner before it. Run from the valve on 25 percent, the 60 tiles ran a load of 30 kg or more dry.

/** Walks to the corner before the ghost's square, waits there for the energy the dash takes at the account's weight, and runs from then on. */
export async function dashReady(log: Log): Promise<void> {
    if (Game.runEnabled()) actions.setRun(false);
    await walkInMine(HM_TILE.LIFT_DASH, log);
    const kg = Game.weight() || UNREAD_KG;
    const need = dashEnergy(DASH_TILES, kg);
    if (Game.energy() < need) log(`hauntedmine: ${Game.energy()}% run energy at ${kg} kg: waiting for the ${need}% the dash to the lift takes`);
    await runOn(need);
}

/**
 * The valve and the lift: the Zealot's key on the valve (which also sets stage 4 from 3), the run to the lift, and down. A lift that does
 * not respond (a ghost closed the valve first) has the valve turned again, unlocked now, once.
 */
export async function lift(log: Log): Promise<void> {
    if (!(await navTo('lowLift', log))) return;
    const down = EDGES.find(e => e.from === 'lowLift' && e.to === 'flooded')!;
    for (let attempt = 0; attempt < 2; attempt++) {
        const valve = await findSceneTarget(() => Locs.query().where(l => l.id === HM_LOC.VALVE && cheb(l.tile(), HM_TILE.VALVE) <= 1).nearest(), 4);
        if (!valve) {
            log('hauntedmine: no water valve at (2808,4496)');
            return;
        }
        const mark = GameMessages.mark();
        const key = Inventory.items().find(i => i.id === HM_ID.ZEALOT_KEY);
        const sent = attempt === 0 && key ? await key.useOn(valve) : await valve.interact('Turn');
        if (!sent) return;
        const opened = (): boolean => saw(mark, 'You open the valve') || saw(mark, 'already open');
        if (!(await Execution.delayUntil(opened, 8000))) {
            log(`hauntedmine: the valve did not open (the server said '${said(mark)}')`);
            return;
        }
        await dashReady(log);
        if (await hop(down, log)) return;
        if ((await where()) !== 'lowLift') return;
        log('hauntedmine: the lift did not go down: the valve again');
    }
}

// Why: the journal reads stage 8 as 7, and only at 7 do the dark stairs want the fungus, so a walk down without one is tried once and a dark landing remembered.
let darkLanding = false;

export function landedInDark(): boolean {
    return darkLanding;
}

/** Down the flooded level's east stairs to Treus Dayth's door; dropped on the dark level without a fungus, back up. */
export async function descend(log: Log): Promise<void> {
    if (await navTo('bossEast', log)) {
        darkLanding = false;
        return;
    }
    const here = await where();
    if (here === 'dark1' || here === 'dark2') {
        log('hauntedmine: the stairs dropped the account on the dark level: no fungus in the pack; back up');
        darkLanding = heldId(HM_ID.FUNGUS) === 0;
        await navTo('flooded', log);
    }
}

/** A chisel from a crate on the lift's side. */
export async function chiselFromCrate(log: Log): Promise<void> {
    if (!(await navTo('lowLift', log))) return;
    const has = (): boolean => heldId(HM_ID.CHISEL) > 0;
    await opLocNear('a crate of chisels', HM_LOC.CHISEL_CRATE, 'Search', HM_TILE.CHISEL_CRATE, 2, ['Yes.'], has, 8000, log);
}
