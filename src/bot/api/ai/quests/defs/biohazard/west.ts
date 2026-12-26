import { Execution } from '../../../../execution/Execution.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { runOpenFight, type FightGround } from '../../exec/openFight.js';
import { driveUntil, findSceneTarget } from '../../exec/prompts.js';
import type { FightStyle } from '../../fight/style.js';
import { BIO_ITEM, BIO_LOC, BIO_TILE } from './areas.js';
import { heldId, wear } from './gear.js';
import { SICK_MOURNER } from './supplies.js';
import { enterHq, locById, walkTo } from './travel.js';

const SICK_ROOM: FightGround = { anchor: BIO_TILE.HQ_UPSTAIRS, radius: 3, guard: 1200 };
// Why: the key arrives from `queue,defeat_biohazard_mourner`, run after the death animation and `npc_del`, so the corpse is gone for several ticks before the pack changes.
const KEY_TICKS = 10;

export async function takeRottenApples(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(BIO_TILE.ROTTEN_APPLES, 1, log))) {
        return false;
    }
    const apples = await findSceneTarget(() => GroundItems.query().where(item => item.id === BIO_ITEM.ROTTEN_APPLES.id).within(8).nearest(), 6);
    if (!apples) {
        log(`no Rotten apples at (${BIO_TILE.ROTTEN_APPLES.x},${BIO_TILE.ROTTEN_APPLES.z}) — waiting for the respawn`);
        return false;
    }
    if (!(await apples.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => heldId(BIO_ITEM.ROTTEN_APPLES.id) > 0, 8000);
}

// Why: the cauldron sits in the headquarters yard, and the only way in that skips the gown-locked building is the Climb-over fence at 2541,3331, a curated transport.
export async function poisonTheStew(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(BIO_TILE.CAULDRON, 1, log))) {
        return false;
    }
    const cauldron = await findSceneTarget(() => locById(BIO_LOC.CAULDRON, null, 8));
    const apples = Inventory.items().find(item => item.id === BIO_ITEM.ROTTEN_APPLES.id);
    if (!cauldron || !apples) {
        log(`no ${cauldron ? 'Rotten apples' : 'Cauldron'} for the stew`);
        return false;
    }
    if (!(await apples.useOn(cauldron))) {
        return false;
    }
    if (!(await driveUntil(() => heldId(BIO_ITEM.ROTTEN_APPLES.id) === 0, [], log, 20_000))) {
        return false;
    }
    // Why: the apple dissolves 3 ticks before the stage moves, so returning on the empty slot hands the next decide a journal that still says "fetch rotten apples".
    await Execution.delayTicks(5);
    return true;
}

/** The nurse's cupboard. It hands nothing over while a gown is already banked or worn. */
export async function takeDoctorGown(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(BIO_TILE.NURSE_CUPBOARD, 0, log))) {
        return false;
    }
    const open = await findSceneTarget(() => locById(BIO_LOC.NURSE_CUPBOARD_OPEN, 'Search', 6));
    if (open) {
        if (!(await open.interact('Search'))) {
            return false;
        }
        return driveUntil(() => heldId(BIO_ITEM.DOCTOR_GOWN.id) > 0, [], log, 10_000);
    }
    const shut = locById(BIO_LOC.NURSE_CUPBOARD_SHUT, 'Open', 6);
    if (!shut || !(await shut.interact('Open'))) {
        log("no cupboard in the nurse's hut");
        return false;
    }
    return Execution.delayUntil(() => locById(BIO_LOC.NURSE_CUPBOARD_OPEN, 'Search', 6) !== null, 6000);
}

// Why: his death asks only that the account be the one he was after, which the first blow or spell sees to at any stage, so the doctor's talk is left out.

/** Get inside, beat a sick mourner, and take his key. */
export async function takeMournerKey(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    const keyed = (): boolean => heldId(BIO_ITEM.MOURNER_KEY.id) > 0;
    if (keyed()) {
        return true;
    }
    if (!(await wear(BIO_ITEM.DOCTOR_GOWN, log)) || !(await enterHq(log))) {
        return false;
    }
    return await runOpenFight(SICK_MOURNER, style, SICK_ROOM, log) && Execution.delayUntilTicks(keyed, KEY_TICKS);
}

/** Through the locked gate and into the crate Elena's distillator is stored in. */
export async function searchTheCrate(log: (m: string) => void): Promise<boolean> {
    if (!(await wear(BIO_ITEM.DOCTOR_GOWN, log)) || !(await enterHq(log))) {
        return false;
    }
    if (heldId(BIO_ITEM.MOURNER_KEY.id) === 0) {
        log('no Key in the pack — the headquarters gate refuses an empty-handed Open');
        return false;
    }
    if (!(await walkTo(BIO_TILE.HQ_CRATE, 1, log))) {
        return false;
    }
    const crate = await findSceneTarget(() => locById(BIO_LOC.HQ_CRATE, 'Search', 6));
    if (!crate) {
        log(`no Crate offering Search at (${BIO_TILE.HQ_CRATE.x},${BIO_TILE.HQ_CRATE.z},1)`);
        return false;
    }
    if (!(await crate.interact('Search'))) {
        return false;
    }
    return driveUntil(() => heldId(BIO_ITEM.DISTILLATOR.id) > 0, [], log, 15_000);
}
