import { customStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Reach } from '../../../../walking/Reach.js';
import { hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { driveDialog, talkThrough } from '../../exec/primitives.js';
import { findSceneTarget, settleScene, useOnLoc } from '../../exec/prompts.js';
import {
    ASKELADDEN,
    FT_ID,
    FT_LOC,
    FT_TILE,
    LALLI,
    OLAF,
    onStage,
    pastBackstage
} from './areas.js';
import { combine, gatherAxe, gatherKnife, gatherShark, heldId, talkUntil, walkTo } from './supplies.js';

const TRIAL_WON = /completed the Bard's Trial/i;
const TINDERBOX = 590;
const AXE_IDS = [1349, 1351, 1353, 1355, 1357, 1359, 1361];

// Why: Askeladden only parts with a pet rock once Lalli has named him, and no journal line separates those 2 states.
// Why: the latch is process state; a fresh session re-asks Lalli, which the content treats as a no-op.
let lalliAsked = false;

export function resetBardLatch(): void {
    lalliAsked = false;
}

/** Olaf's trial: cut the musical tree, carve and string a lyre, have Fossegrimen enchant it, then play it on the longhall stage. */
export function bardStep(snap: QuestSnapshot): QuestStep | null {
    if (hasFlag(snap.progress, 'bard-done')) {
        return null;
    }
    if (!hasFlag(snap.progress, 'bard-started')) {
        return talkTo(OLAF(['Yes']));
    }
    if (heldId(snap, FT_ID.ENCHANTED_LYRE) > 0) {
        return customStep('play the lyre on the longhall stage', perform);
    }
    if (heldId(snap, FT_ID.LYRE) > 0) {
        return gatherShark(snap)
            ?? customStep('offer the shark to Fossegrimen', offerShark);
    }
    if (heldId(snap, FT_ID.UNSTRUNG_LYRE) > 0 && heldId(snap, FT_ID.GOLDEN_WOOL) > 0) {
        return combine(FT_ID.GOLDEN_WOOL, FT_ID.UNSTRUNG_LYRE, FT_ID.LYRE, 'string the lyre with golden wool');
    }
    if (heldId(snap, FT_ID.GOLDEN_FLEECE) > 0) {
        return customStep('spin the fleece at the Seers spinning wheel', spinFleece);
    }
    if (heldId(snap, FT_ID.UNSTRUNG_LYRE) === 0) {
        if (heldId(snap, FT_ID.BRANCH) > 0) {
            return gatherKnife(snap)
                ?? combine(FT_ID.KNIFE, FT_ID.BRANCH, FT_ID.UNSTRUNG_LYRE, 'carve the branch into an unstrung lyre');
        }
        return gatherAxe(snap)
            ?? { kind: 'pickLoc', loc: 'Swaying tree', op: 'Cut-branch', item: 'Branch', anchor: FT_TILE.MUSICAL_TREE };
    }
    return fleeceStep(snap);
}

// Why: Lalli only trades the fleece for a bowl of stone soup, and the stone is Askeladden's pet rock.
function fleeceStep(snap: QuestSnapshot): QuestStep {
    const room = stewRoomStep(snap);
    if (room) {
        return room;
    }
    if (heldId(snap, FT_ID.PET_ROCK) === 0) {
        if (!lalliAsked) {
            return customStep('ask Lalli who traded him the wool', askLalli);
        }
        return customStep('take a pet rock from Askeladden', takePetRock);
    }
    for (const crop of SOUP_CROPS) {
        if (!snap.inv.has(crop.name.toLowerCase())) {
            return { kind: 'pickLoc', loc: crop.name, op: 'Pick', item: crop.name, anchor: crop.patch };
        }
    }
    return customStep('cook stone soup and take the golden fleece', stoneSoup);
}

/** Free slots Lalli's stew still wants: one per stone-soup part not yet held, and one for the fleece. */
export function stewRoomNeed(snap: QuestSnapshot): number {
    return 1 + [FT_ID.PET_ROCK, FT_ID.CABBAGE, FT_ID.POTATO, FT_ID.ONION].filter(id => heldId(snap, id) === 0).length;
}

/** The quest's own objects and tools, which the stew's room deposit leaves in the pack. */
const STEW_KEEP_IDS: readonly number[] = [...Object.values(FT_ID), TINDERBOX, ...AXE_IDS];

// Why: `pickables.rs2` answers a full pack "You don't have room for this potato." and picks nothing, so a full pack picked the same crop until the run parked.

/** A Seers bank deposit that makes room for the stew; a wait when nothing in the pack may go. Null when the room is there. */
export function stewRoomStep(snap: QuestSnapshot): QuestStep | null {
    const need = stewRoomNeed(snap);
    if (snap.freeSlots === undefined || snap.freeSlots >= need) {
        return null;
    }
    const spare = [...(snap.invIds?.keys() ?? [])].some(id => !STEW_KEEP_IDS.includes(id));
    if (!spare) {
        return waitStep(`Lalli's stew wants ${need} free slots and the pack holds only the quest's own items`);
    }
    return { kind: 'deposit', keep: [], keepIds: STEW_KEEP_IDS, bank: FT_TILE.SEERS_BANK };
}

async function askLalli(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(LALLI([]).anchor, 2, log))) {
        return false;
    }
    if (!(await talkThrough('Lalli', ['Other human?'], log))) {
        return false;
    }
    lalliAsked = true;
    return true;
}

async function takePetRock(log: (m: string) => void): Promise<boolean> {
    const got = await talkUntil(
        'Askeladden',
        ASKELADDEN([]).anchor,
        [],
        () => Inventory.countById(FT_ID.PET_ROCK) > 0,
        log,
        45_000
    );
    if (!got) {
        log('Askeladden kept his rocks — going back to Lalli first');
        lalliAsked = false;
    }
    return got;
}

/** The 3 rows of the field at Rellekka's south gate. */
const SOUP_CROPS: readonly { id: number; name: string; patch: typeof FT_TILE.CABBAGE_PATCH }[] = [
    { id: FT_ID.CABBAGE, name: 'Cabbage', patch: FT_TILE.CABBAGE_PATCH },
    { id: FT_ID.POTATO, name: 'Potato', patch: FT_TILE.POTATO_PATCH },
    { id: FT_ID.ONION, name: 'Onion', patch: FT_TILE.ONION_PATCH }
];

const SOUP: readonly { id: number; name: string }[] = [
    { id: FT_ID.PET_ROCK, name: 'Pet rock' },
    ...SOUP_CROPS.map(crop => ({ id: crop.id, name: crop.name }))
];

async function stoneSoup(log: (m: string) => void): Promise<boolean> {
    for (const part of SOUP) {
        if (Inventory.countById(part.id) === 0) {
            continue;
        }
        const dropped = await useOnLoc(
            part.id,
            { name: "Lalli's Stew", near: FT_TILE.TROLL_CAULDRON, id: FT_LOC.TROLL_CAULDRON },
            [],
            () => Inventory.countById(part.id) === 0,
            log
        );
        if (!dropped) {
            log(`the cauldron would not take the ${part.name}`);
            return false;
        }
    }
    return talkUntil('Lalli', FT_TILE.TROLL_CAULDRON, [], () => Inventory.countById(FT_ID.GOLDEN_FLEECE) > 0, log, 45_000);
}

// Why: Rellekka's own wheel refuses anyone who isn't a Fremennik yet, so the fleece is spun in Seers' Village.
async function spinFleece(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(FT_TILE.SPINNING_WHEEL, 2, log))) {
        return false;
    }
    const wheel = await findSceneTarget(() => Locs.query().name('Spinning wheel').within(8).nearest());
    const fleece = Inventory.items().find(i => i.id === FT_ID.GOLDEN_FLEECE);
    if (!wheel || !fleece) {
        log('no spinning wheel or no fleece in range');
        return false;
    }
    if (!(await fleece.useOn(wheel))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(FT_ID.GOLDEN_WOOL) > 0, 10_000);
}

async function offerShark(log: (m: string) => void): Promise<boolean> {
    return useOnLoc(
        FT_ID.RAW_SHARK,
        { name: 'Strange altar', near: FT_TILE.LAKE_ALTAR, id: FT_LOC.LAKE_ALTAR },
        [],
        () => Inventory.countById(FT_ID.ENCHANTED_LYRE) > 0,
        log
    );
}

// Why: the door tile is the loc's own tile, so the approach stops beside it and the first Open lands before the walk has settled.
async function openBackstage(log: (m: string) => void): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
        await settleScene();
        const opened = await Reach.locOp({
            name: 'Door',
            op: 'Open',
            near: FT_TILE.BACKSTAGE_DOOR,
            id: FT_LOC.BACKSTAGE_DOOR,
            expect: () => pastBackstage(Game.tile()),
            log
        });
        if (opened === 'done' || pastBackstage(Game.tile())) {
            return true;
        }
    }
    return false;
}

async function perform(log: (m: string) => void): Promise<boolean> {
    if (!onStage(Game.tile())) {
        // Why: the approach walk can land west of the door already, and clicking Open from there fails a crossing that's done.
        if (!pastBackstage(Game.tile())) {
            if (!(await openBackstage(log))) {
                log('the bouncer would not let the lyre past');
                return false;
            }
            // Why: the door queues the bouncer's line, and an open chat modal swallows the walk onto the stage.
            await driveDialog([], log);
        }
        if (!(await walkTo(FT_TILE.STAGE, 1, log))) {
            return false;
        }
    }
    await settleScene();
    const lyre = Inventory.items().find(i => i.id === FT_ID.ENCHANTED_LYRE);
    if (!lyre) {
        return false;
    }
    const mark = GameMessages.mark();
    if (!(await lyre.interact('Play'))) {
        return false;
    }
    // Why: the performance is 4 verses of `say` with 3-tick gaps, and the vote lands only on the last one.
    return Execution.delayUntil(() => GameMessages.sawSince(mark, TRIAL_WON), 60_000);
}
