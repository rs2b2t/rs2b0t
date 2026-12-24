import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { findSceneTarget, driveUntil, heldId, settleScene, useOnLoc } from '../../exec/prompts.js';
import { gotoNpc, openDialogue, talkThrough, type NpcStop } from '../../exec/primitives.js';
import {
    ANITA,
    CHARLIE,
    FEMI,
    FOREMAN,
    GLOUGH,
    GT_HOPS,
    GT_LOC,
    GT_OBJ,
    GT_PILLARS,
    GT_ROOTS,
    GT_TILE,
    NARNODE,
    NARNODE_UNDER,
    PILOT,
    inCaves,
    inStronghold
} from './areas.js';

type Log = (m: string) => void;

const TALK_MS = 120_000;

function here(): Tile | null {
    const t = Game.tile();
    return t ? new Tile(t.x, t.z, t.level) : null;
}

// Why: several legs are one scripted chain that closes the dialogue, walks you, teleports you and only then speaks again; `driveDialog` gives up in the 1.5s gaps, so the goal ends these.

/** Talk, then keep answering whatever the chain raises until `expect` lands. */
async function talkUntil(stop: NpcStop, expect: () => boolean, log: Log, ms = TALK_MS): Promise<boolean> {
    if (expect()) {
        return true;
    }
    if (!(await gotoNpc(stop, GT_HOPS, log))) {
        return false;
    }
    if (!(await openDialogue(stop.npc, log))) {
        return false;
    }
    return driveUntil(expect, stop.prefer, log, ms);
}

function locAt(id: number, tile: Tile, within = 4): Loc | null {
    return Locs.query()
        .where(l => l.id === id && l.tile().level === tile.level && l.tile().distanceTo(tile) <= 1)
        .within(within)
        .nearest();
}

// Why: the King walks you to his trapdoor, drops you into the foundations and climbs you back out inside one `opnpc`, so the bark sample landing is the end of the talk.
// Why: The underground King repeats the initial offer, so interrupted dialogue can resume there.

/** Start the quest and come away with the bark sample and translation book. */
export async function startQuest(log: Log): Promise<boolean> {
    const stop = inCaves(here()) ? { ...NARNODE_UNDER, prefer: NARNODE.prefer } : NARNODE;
    return talkUntil(stop, () => heldId(GT_OBJ.BARK) > 0, log);
}

// Why: Glough calls the guards, marches you to a ladder and jails you at the top of the tree, then the King lets you out, one chain ending with a teleport 1 tile east of the cell.
// Why: an interrupted run resumes from inside the cell, where Charlie's own `apnpc1` runs the same chain from the middle.

// Why: a chain that broke after the teleport also leaves you 1 tile east of the cell, so this leg never short-circuits on the goal state.
// Why: a stage-70 pass that starts there walks back to Glough, who jails you again and runs the chain from the top.

/** Confront Glough with his journal and get out of the cage. */
export async function jailedByGlough(log: Log): Promise<boolean> {
    const released = (): boolean => {
        const t = here();
        return t !== null && t.level === 3 && t.z === GT_TILE.jail.z && t.x > GT_TILE.jail.x
            && !ChatDialog.isOpen() && !ChatDialog.canContinue();
    };
    const inCell = (): boolean => {
        const t = here();
        return t !== null && t.level === 3 && GT_TILE.jail.distanceTo(t) === 0;
    };
    const stop = inCell() ? CHARLIE : GLOUGH;
    if (!(await gotoNpc(stop, GT_HOPS, log))) {
        return false;
    }
    if (!(await openDialogue(stop.npc, log))) {
        return false;
    }
    return driveUntil(released, stop.prefer, log, TALK_MS);
}

// Why: `~grandtree_spawn_charlie` adds Charlie for 500 ticks only on a climb up the middle ladder (ladders.rs2) or a login in the jail, so an account already on the top floor after he despawned finds nobody there.

/** True when the account stands by the jail and Charlie is not there, so the middle ladder has to bring him back. */
export function charlieGone(t: { x: number; z: number; level: number } | null, inView: boolean): boolean {
    return t !== null && !inView && t.level === GT_TILE.charlie.level && GT_TILE.charlie.distanceTo(new Tile(t.x, t.z, t.level)) <= 8;
}

function charlie(): Npc | null {
    return Npcs.query().name(CHARLIE.npc).within(8).nearest();
}

/** Climb down off the jail floor and back up the middle ladder, whose climb spawns Charlie. */
async function respawnCharlie(log: Log): Promise<boolean> {
    const top = here();
    log('no Charlie in the jail: climbing down a floor and up the middle ladder to bring him back');
    const down = await findSceneTarget(() => Locs.query().name('Ladder').action('Climb-down').within(6).nearest());
    if (!top || !down || !(await down.interact('Climb-down'))) {
        log('no ladder down beside the jail to bring Charlie back');
        return false;
    }
    if (!(await Execution.delayUntil(() => (here()?.level ?? top.level) < top.level, 8000))) {
        return false;
    }
    await settleScene();
    const up = await findSceneTarget(() => Locs.query().name('Ladder').action('Climb-up').within(6).nearest());
    if (!up || !(await up.interact('Climb-up'))) {
        log('no middle ladder back up to the jail');
        return false;
    }
    if (!(await Execution.delayUntil(() => here()?.level === top.level, 8000))) {
        return false;
    }
    await settleScene();
    return (await findSceneTarget(charlie, 4)) !== null;
}

/** Talk to Charlie in the jail, bringing him back first when he has despawned. */
export async function talkToCharlie(log: Log): Promise<boolean> {
    const seen = (await findSceneTarget(charlie)) !== null;
    if (charlieGone(here(), seen) && !(await respawnCharlie(log))) {
        return false;
    }
    if (!(await gotoNpc(CHARLIE, GT_HOPS, log))) {
        return false;
    }
    return talkThrough(CHARLIE.npc, CHARLIE.prefer, log, CHARLIE.gapMs);
}

/** Open Glough's cupboard and search it for his journal. */
export async function searchCupboard(log: Log): Promise<boolean> {
    if (heldId(GT_OBJ.JOURNAL) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(GT_TILE.cupboardStand, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    const cupboard = new Tile(2476, 3465, 1);
    const shut = locAt(GT_LOC.CUPBOARD_SHUT, cupboard);
    if (shut) {
        log('opening the cupboard in Glough\'s house');
        if (!(await shut.interact('Open'))) {
            return false;
        }
        // Why: a loc that transforms keeps its shut id for a tick, so poll for the open half.
        await Execution.delayUntil(() => locAt(GT_LOC.CUPBOARD_OPEN, cupboard) !== null, 6000);
    }
    const open = locAt(GT_LOC.CUPBOARD_OPEN, cupboard);
    if (!open) {
        log(`no open cupboard at (${cupboard.x},${cupboard.z}) — the Open never landed`);
        return false;
    }
    if (!(await open.interact('Search'))) {
        return false;
    }
    return driveUntil(() => heldId(GT_OBJ.JOURNAL) > 0, [], log, 10_000);
}

// Why: the foreman closes the dialogue, walks you 35 tiles across the yard and teleports you into his office before the first question, so the generic talk step abandons him mid-walk and the next pass drags you back to his spawn.
// Why: once moved, `[opnpc1,grandtree_foreman]` sees him inside the office zone and skips to the interrogation, so a Foreman already in the scene is talked to where he stands.

/** Answer the foreman's 3 questions about Glough and take the lumber order. */
export async function foremanOrder(log: Log): Promise<boolean> {
    if (heldId(GT_OBJ.LUMBER_ORDER) > 0) {
        return true;
    }
    // Why: the gate swaps itself for an inviswall for 3 ticks after teleporting you through, so the client repaths off the landing tile and a 2-pass walk budget goes on the recovery.
    const near = Npcs.query().name(FOREMAN.npc).within(8).nearest();
    if (!near && !(await Traversal.walkResilient(FOREMAN.anchor, { radius: 4, attempts: 5, timeoutMs: 120_000, log }))) {
        return false;
    }
    if (!(await openDialogue(FOREMAN.npc, log))) {
        return false;
    }
    return driveUntil(() => heldId(GT_OBJ.LUMBER_ORDER) > 0, FOREMAN.prefer, log, 180_000);
}

/** Take the King's glider out of the stronghold; it crash-lands in the Karamja jungle. */
export async function flyToKaramja(log: Log): Promise<boolean> {
    const landed = (): boolean => {
        const t = here();
        return t !== null && t.level === 0 && GT_TILE.karamjaCrash.distanceTo(t) <= 12;
    };
    return talkUntil(PILOT, landed, log, 60_000);
}

// Why: at stage 90 the gate guards turn you away and Femi's food cart is the only way back in; she charges only on the 1000gp branch, which the pay option answers.

const GATE_ZONE = [{ minX: 2455, maxX: 2467, minZ: 3383, maxZ: 3386, level: 0 }];
/** Nearer to Femi than this, her cart is the shorter way in. */
const CART_NEAR = 64;

// Why: an account with Tree Gnome Village done rides the spirit trees anyway, and they land inside the walls, so walking out again to Femi is a detour and may cost her fare.
async function spiritTreeIn(log: Log): Promise<boolean> {
    const t = here();
    if (Quests.status('Tree Gnome Village') !== 'complete' || (t !== null && GT_TILE.femi.distanceTo(t) <= CART_NEAR)) {
        return false;
    }
    log('the spirit trees land inside the walls: riding them instead of the cart');
    await Traversal.walkResilient(GT_TILE.spiritTree, { radius: 4, attempts: 4, timeoutMs: 300_000, avoidZones: GATE_ZONE, log });
    return inStronghold(here());
}

/** Back into the stronghold: by the spirit trees for those who may ride them, else on Femi's cart. */
export async function femiCart(log: Log): Promise<boolean> {
    if (inStronghold(here()) || await spiritTreeIn(log)) {
        return true;
    }
    // Why: this leg runs from the Karamja jungle to the gnome gate, 600 tiles, a log balance and a ship, which is more than `gotoNpc`'s 2 45s passes.
    if (!(await Traversal.walkResilient(GT_TILE.femi, { radius: 3, attempts: 6, timeoutMs: 300_000, log }))) {
        return false;
    }
    return talkUntil(FEMI, () => inStronghold(here()), log, 60_000);
}

/** Climb to Anita's first floor and take Glough's chest key from her. */
export async function anitaKey(log: Log): Promise<boolean> {
    if (heldId(GT_OBJ.KEY) > 0) {
        return true;
    }
    const upstairs = (): boolean => {
        const t = here();
        return t !== null && t.level === 1 && GT_TILE.anitaFloor.distanceTo(t) <= 6;
    };
    if (!upstairs()) {
        // Why: this staircase has no baked edge, so the leg owns both directions of it.
        if (!(await Traversal.walkResilient(GT_TILE.anitaStairs, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
            return false;
        }
        const stairs = await findSceneTarget(() => Locs.query().name('Staircase').action('Climb-up').within(4).nearest());
        if (!stairs || !(await stairs.interact('Climb-up'))) {
            log(`no staircase up to Anita at (${GT_TILE.anitaStairs.x},${GT_TILE.anitaStairs.z})`);
            return false;
        }
        if (!(await Execution.delayUntil(upstairs, 8000))) {
            return false;
        }
        await settleScene();
    }
    if (!(await talkUntil(ANITA, () => heldId(GT_OBJ.KEY) > 0, log, 60_000))) {
        return false;
    }
    return descendAnita(log);
}

/** Anita's floor is a 13-tile pocket, so the key leg owns the way down too. */
export async function descendAnita(log: Log): Promise<boolean> {
    const t = here();
    if (!t || t.level !== 1 || GT_TILE.anitaFloor.distanceTo(t) > 6) {
        return true;
    }
    if (!(await Traversal.walkResilient(GT_TILE.anitaFloor, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const stairs = Locs.query().name('Staircase').action('Climb-down').within(4).nearest();
    if (!stairs || !(await stairs.interact('Climb-down'))) {
        log('no staircase down from Anita\'s floor');
        return false;
    }
    return Execution.delayUntil(() => here()?.level === 0, 8000);
}

/** Unlock Glough's chest with Anita's key and take the invasion plans. */
export async function openChest(log: Log): Promise<boolean> {
    return useOnLoc(
        GT_OBJ.KEY,
        { name: 'Closed chest', near: GT_TILE.chestStand, id: GT_LOC.CHEST_SHUT, within: 4 },
        [],
        () => heldId(GT_OBJ.INVASION_PLANS) > 0,
        log
    );
}

// Why: `grandtree_climbtree` is an Agility 25 climb with no baked edge, so both it and the tree back down belong to the legs that use the pillar floor.

/** Climb from Glough's first floor to the pillar floor. */
export async function climbToPillars(log: Log): Promise<boolean> {
    const upstairs = (): boolean => {
        const t = here();
        return t !== null && t.level === 2 && GT_TILE.pillarFloor.distanceTo(t) <= 6;
    };
    if (upstairs()) {
        return true;
    }
    if (!(await Traversal.walkResilient(GT_TILE.climbTreeStand, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const tree = await findSceneTarget(() => Locs.query().where(l => l.id === GT_LOC.CLIMB_TREE).action('Climb-up').within(4).nearest());
    if (!tree || !(await tree.interact('Climb-up'))) {
        log(`no climbable tree at (${GT_TILE.climbTreeStand.x},${GT_TILE.climbTreeStand.z})`);
        return false;
    }
    if (!(await Execution.delayUntil(upstairs, 10_000))) {
        return false;
    }
    await settleScene();
    return true;
}

// Why: the pillar floor is a 7-tile pocket whose only ways off are the tree down and the trapdoor, neither baked, so a bank step decided up here has no route and burns its budget proving it.

/** Climb out of Glough's tree to the ground floor. */
export async function descendGloughTree(log: Log): Promise<boolean> {
    const t = here();
    if (!t || t.level === 0) {
        return true;
    }
    if (t.level >= 2) {
        if (!(await Traversal.walkResilient(GT_TILE.downTreeStand, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
            return false;
        }
        const tree = await findSceneTarget(() => Locs.query().where(l => l.id === GT_LOC.DOWN_TREE).action('Climb-down').within(4).nearest());
        if (!tree || !(await tree.interact('Climb-down'))) {
            log(`no tree down from the pillar floor at (${GT_TILE.downTreeStand.x},${GT_TILE.downTreeStand.z})`);
            return false;
        }
        if (!(await Execution.delayUntil(() => (here()?.level ?? 2) < 2, 10_000))) {
            return false;
        }
        await settleScene();
    }
    // Glough's own ladder is baked, so the last leg down is an ordinary walk.
    return Traversal.walkResilient(GT_TILE.gloughHouseFoot, { radius: 2, attempts: 3, timeoutMs: 90_000, log });
}

/** Lay each twig on the pillar the trapdoor's own `obj_find` checks for it. */
export function placeTwig(index: number): (log: Log) => Promise<boolean> {
    const pillar = GT_PILLARS[index]!;
    return async log => {
        if (!(await climbToPillars(log))) {
            return false;
        }
        return useOnLoc(
            pillar.obj,
            { name: 'Pillar', near: pillar.stand, id: pillar.loc, within: 4 },
            [],
            () => heldId(pillar.obj) === 0,
            log
        );
    };
}

// Why: the roots are searched in a fixed order, so a resumed run walks the shortest remaining leg with no re-roll.
let rootCursor = 0;

/** Test hook; the search order is module state so the sweep survives a re-decide. */
export function resetRootCursor(): void {
    rootCursor = 0;
}

/** Full rounds of the 15 roots searched since the module loaded. */
export function rootRoundsSearched(): number {
    return Math.floor(rootCursor / GT_ROOTS.length);
}

// Why: 14 of the 15 roots answer "You search the root but don't find anything", which is a search that worked, so it isn't reported as a failed step.

/** Search one root for the Daconia rock. */
export async function searchNextRoot(log: Log): Promise<boolean> {
    if (heldId(GT_OBJ.DACONIA) > 0) {
        return true;
    }
    const index = rootCursor % GT_ROOTS.length;
    const root = GT_ROOTS[index]!;
    rootCursor++;
    if (!(await Traversal.walkResilient(root.stand, { radius: 0, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    // Why: both root models render "Root" and the closest pair stands 3 tiles apart, so match on placement.
    const loc = await findSceneTarget(() => Locs.query()
        .name('Root')
        .action('Search')
        .where(l => l.tile().distanceTo(root.sw) <= 1)
        .within(6)
        .nearest());
    if (!loc) {
        log(`no Root at (${root.sw.x},${root.sw.z})`);
        return false;
    }
    if (!(await loc.interact('Search'))) {
        return false;
    }
    const found = await driveUntil(() => heldId(GT_OBJ.DACONIA) > 0, [], log, 6000);
    log(`root ${index + 1}/${GT_ROOTS.length} at (${root.sw.x},${root.sw.z}): ${found ? 'the Daconia rock' : 'nothing'}`);
    return true;
}

/** Hand the rock over; the King's reward queue ends the quest. */
export function giveRock(log: Log): Promise<boolean> {
    return talkUntil(NARNODE_UNDER, () => heldId(GT_OBJ.DACONIA) === 0, log, 60_000);
}

/** Climb out of the root caves so the finished quest can walk to a bank. */
export async function leaveCaves(log: Log): Promise<boolean> {
    if (!inCaves(here())) {
        return true;
    }
    if (!(await Traversal.walkResilient(GT_TILE.caveLadder, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const ladder = Locs.query().name('Ladder').action('Climb-up').within(4).nearest();
    if (!ladder || !(await ladder.interact('Climb-up'))) {
        log(`no ladder out of the caves at (${GT_TILE.caveLadder.x},${GT_TILE.caveLadder.z})`);
        return false;
    }
    return Execution.delayUntil(() => !inCaves(here()), 10_000);
}
