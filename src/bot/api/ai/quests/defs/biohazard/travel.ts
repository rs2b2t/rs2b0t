import { Game } from '../../../../game/Game.js';
import type Tile from '../../../../../geometry/Tile.js';
import { locById, talkAt, walkTo } from '../../exec/legs.js';
import { driveUntil, promptLoc, settleScene } from '../../exec/prompts.js';
import { BIO_ITEM, BIO_LOC, BIO_NPC, BIO_TILE, bioArea, type BioArea } from './areas.js';
import { wear } from './gear.js';

const OMART_CROSS = ['Ok, lets do it.'];
const KILRON_CROSS = ['Yes I do.'];

export function area(): BioArea {
    return bioArea(Game.tile());
}

export { locById, talkAt, walkTo };

// Why: Both wall crossings require completing an `if_close`/`mes`/`p_delay` chain before `p_teleport` runs.
async function arrive(
    want: (a: BioArea) => boolean,
    prefer: string[],
    log: (m: string) => void,
    ms = 25_000
): Promise<boolean> {
    const landed = await driveUntil(() => want(area()), prefer, log, ms);
    if (landed) {
        await settleScene();
    }
    return landed;
}

// Why: Omart's answer is 5 `if_close`/`mes`/`p_delay` beats before the crossing choice, each leaving the chat modal shut, which `talkStrict` reads as the end and returns on, so the arrival poll drives the choice.
/** Omart's rope ladder. Only offered between released_pigeons and found_distillator. */
async function climbWithOmart(log: (m: string) => void): Promise<boolean> {
    await talkAt(BIO_NPC.OMART, BIO_TILE.OMART, OMART_CROSS, log);
    return arrive(a => a === 'west' || a === 'hq', OMART_CROSS, log);
}

/** Kilron's end of the same ladder; he offers it from climbed_ladder onward, forever. */
async function climbWithKilron(log: (m: string) => void): Promise<boolean> {
    await talkAt(BIO_NPC.KILRON, BIO_TILE.KILRON, KILRON_CROSS, log);
    return arrive(a => a === 'mainland', KILRON_CROSS, log);
}

// Why: the door answers Open with "In you go doc." and only opens once that box is clicked through, which the walker's door crossing gives up on; mourners wander both faces and one on the stand tile fails the client's path search, so `Reach.locOp` owns the approach from either side.
async function crossHqDoor(near: Tile, want: (a: BioArea) => boolean, log: (m: string) => void): Promise<boolean> {
    return promptLoc({
        name: 'Door',
        id: BIO_LOC.HQ_DOOR,
        op: 'Open',
        near,
        within: 8,
        expect: () => want(area()),
        expectMs: 25_000
    }, log);
}

export async function enterHq(log: (m: string) => void): Promise<boolean> {
    if (area() === 'hq' || area() === 'hqUpstairs') {
        return true;
    }
    if (!(await wear(BIO_ITEM.DOCTOR_GOWN, log))) {
        log("the Doctors' gown has to be worn before the mourners open their door");
        return false;
    }
    const landed = await crossHqDoor(BIO_TILE.HQ_DOOR, a => a === 'hq' || a === 'hqUpstairs', log);
    if (landed) {
        await settleScene();
    }
    return landed;
}

/** The same door from the inside, where the script opens it for anyone. */
async function leaveHq(log: (m: string) => void): Promise<boolean> {
    if (area() === 'hqUpstairs' && !(await walkTo(BIO_TILE.HQ_INSIDE, 4, log))) {
        return false;
    }
    if (area() !== 'hq') {
        return area() === 'west' || area() === 'mainland';
    }
    const out = await crossHqDoor(BIO_TILE.HQ_INSIDE, a => a === 'west' || a === 'mainland', log);
    if (out) {
        await settleScene();
    }
    return out;
}

/** West Ardougne, or the headquarters when that is where the caller was heading. */
export async function goWest(log: (m: string) => void): Promise<boolean> {
    switch (area()) {
        case 'west':
        case 'hq':
        case 'hqUpstairs':
            return true;
        case 'mainland':
            return climbWithOmart(log);
        case 'castleUpstairs':
            return (await walkTo(BIO_TILE.ELENA, 6, log)) && climbWithOmart(log);
        case 'sewer':
            return (await walkTo(BIO_TILE.ARDOUGNE_BANK, 4, log)) && climbWithOmart(log);
        default:
            return false;
    }
}

// Why: Kilron crosses from climbed_ladder onward and costs one dialogue, but the manhole and mud pile are baked edges with no requirement eastbound, so there's a way out even when Kilron refuses.
export async function goMainland(log: (m: string) => void): Promise<boolean> {
    switch (area()) {
        case 'mainland':
            return true;
        case 'hq':
        case 'hqUpstairs':
            return (await leaveHq(log)) && goMainland(log);
        case 'west':
            if (await climbWithKilron(log)) {
                return true;
            }
            log('Kilron would not cross — walking out through the manhole instead');
            return walkTo(BIO_TILE.ARDOUGNE_BANK, 4, log);
        case 'sewer':
        case 'castleUpstairs':
            return walkTo(BIO_TILE.ARDOUGNE_BANK, 4, log);
        default:
            return false;
    }
}
