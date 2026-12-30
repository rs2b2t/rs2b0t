import { reader } from '../../../../../adapter/ClientAdapter.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { FoodTrips, upkeepAte } from '../../exec/npcFight.js';
import { talkStrict, talkThrough } from '../../exec/primitives.js';
import { PROTECTION_NAME, holdProtection } from '../../prayer.js';
import { WT_ITEM, WT_LOC, WT_NPC, WT_TILE, watchtowerArea } from './areas.js';
import { edibleNames } from './loadout.js';
import { settleScene } from './scene.js';

export const JANGERBERRY_TARGET = 2;

function locNear(id: number, op: string, within = 8): Loc | null {
    return Locs.query().where(loc => loc.id === id).action(op).within(within).nearest();
}

export async function talkToOg(log: (m: string) => void): Promise<boolean> {
    if ((await Reach.npcDialog({ name: WT_NPC.OG, near: WT_TILE.OG, log })) !== 'done') {
        return false;
    }
    return talkStrict(WT_NPC.OG, ['I seek entrance to the city of ogres.', 'I have lost the key!', 'I have lost the relic part you gave me.'], log);
}

async function enterTobanCamp(log: (m: string) => void): Promise<boolean> {
    if (watchtowerArea(Game.tile()) === 'tobanCamp') {
        return true;
    }
    if (!(await Traversal.walkResilient(WT_TILE.TOBAN_CAVE, { radius: 2, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    const cave = locNear(WT_LOC.TOBAN_CAVE, 'Enter');
    if (!cave || !(await cave.interact('Enter'))) {
        log('no Toban cave entrance in range');
        return false;
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) === 'tobanCamp', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

export async function leaveTobanCamp(log: (m: string) => void): Promise<boolean> {
    if (watchtowerArea(Game.tile()) !== 'tobanCamp') {
        return true;
    }
    if (!(await Traversal.walkResilient(WT_TILE.TOBAN_LADDER, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const ladder = locNear(WT_LOC.TOBAN_LADDER_DOWN, 'Climb-down', 6);
    if (!ladder || !(await ladder.interact('Climb-down'))) {
        log("no ladder out of Toban's camp in range");
        return false;
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) !== 'tobanCamp', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

export async function openTobanChest(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(WT_ITEM.STOLEN_GOLD.id) > 0) {
        return true;
    }
    if (!(await enterTobanCamp(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(WT_TILE.TOBAN_CHEST, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const chest = Locs.query().where(loc => loc.id === WT_LOC.TOBAN_CHEST).within(6).nearest();
    const key = Inventory.items().find(item => item.id === WT_ITEM.TOBAN_KEY.id);
    if (!chest || !key) {
        log("no chest, or no key, at Toban's camp");
        return false;
    }
    // op1 eats the key; using the key on the chest keeps it for a second opening.
    if (!(await key.useOn(chest))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(WT_ITEM.STOLEN_GOLD.id) > 0, 8000);
}

export async function talkToToban(log: (m: string) => void): Promise<boolean> {
    if (!(await enterTobanCamp(log))) {
        return false;
    }
    if ((await Reach.npcDialog({ name: WT_NPC.TOBAN, near: WT_TILE.TOBAN, log })) !== 'done') {
        return false;
    }
    // The unmatched option here is "Die, creature!"
    return talkStrict(
        WT_NPC.TOBAN,
        ['I seek entrance to the city of ogres.', 'I could do something for you...', 'I can\'t find the relic part you gave me.'],
        log
    );
}

async function swingToGrewIsland(log: (m: string) => void): Promise<boolean> {
    if (watchtowerArea(Game.tile()) === 'grewIsland') {
        return true;
    }
    if (!(await Traversal.walkResilient(WT_TILE.ROPESWING_STAND, { radius: 2, attempts: 3, timeoutMs: 300_000, log }))) {
        return false;
    }
    const tree = Locs.query().where(loc => loc.id === WT_LOC.ROPESWING_NOROPE).within(6).nearest();
    const rope = Inventory.items().find(item => item.id === WT_ITEM.ROPE.id);
    if (!tree || !rope) {
        log('no rope, or no swing tree, at the Grew crossing');
        return false;
    }
    if (!(await rope.useOn(tree))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) === 'grewIsland', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

export async function leaveGrewIsland(log: (m: string) => void): Promise<boolean> {
    if (watchtowerArea(Game.tile()) !== 'grewIsland') {
        return true;
    }
    if (!(await Traversal.walkResilient(WT_TILE.GREW_EXIT_STAND, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const swing = locNear(WT_LOC.ROPESWING, 'Swing-on', 6);
    if (!swing || !(await swing.interact('Swing-on'))) {
        log('no Grew-island rope swing in range');
        return false;
    }
    if (!(await Execution.delayUntil(() => watchtowerArea(Game.tile()) !== 'grewIsland', 15_000))) {
        return false;
    }
    await settleScene();
    return true;
}

export async function talkToGrew(log: (m: string) => void): Promise<boolean> {
    if (!(await swingToGrewIsland(log))) {
        return false;
    }
    if ((await Reach.npcDialog({ name: WT_NPC.GREW, near: WT_TILE.GREW, log })) !== 'done') {
        return false;
    }
    // The unmatched option here is "You will have to kill me first."
    return talkStrict(
        WT_NPC.GREW,
        ['Don\'t eat me; I can help you.', 'I\'ve lost the relic part you gave me.', 'I\'ve lost the crystal you gave me.'],
        log
    );
}

export async function pickJangerberries(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(WT_ITEM.JANGERBERRIES.id) >= JANGERBERRY_TARGET) {
        return true;
    }
    if (!(await swingToGrewIsland(log))) {
        return false;
    }
    for (const spot of WT_TILE.JANGERBERRIES) {
        if (Inventory.countById(WT_ITEM.JANGERBERRIES.id) >= JANGERBERRY_TARGET) {
            return true;
        }
        if (!(await Traversal.walkResilient(spot, { radius: 1, attempts: 2, timeoutMs: 45_000, log }))) {
            continue;
        }
        const berry = GroundItems.query().name(WT_ITEM.JANGERBERRIES.name).within(3).nearest();
        if (!berry) {
            continue;
        }
        const before = Inventory.countById(WT_ITEM.JANGERBERRIES.id);
        if (await berry.interact('Take')) {
            await Execution.delayUntil(() => Inventory.countById(WT_ITEM.JANGERBERRIES.id) > before, 5000);
        }
    }
    return Inventory.countById(WT_ITEM.JANGERBERRIES.id) > 0;
}

/** Knock the tooth out of Gorad; `canRestock` when the bank holds more food for the next step to fetch. */
export async function killGorad(log: (m: string) => void, canRestock = false): Promise<boolean> {
    if (Inventory.countById(WT_ITEM.OGRE_TOOTH.id) > 0) {
        return true;
    }
    if (Inventory.free() === 0) {
        log('no free slot — Gorad drops nothing into a full pack');
        return false;
    }
    if (!(await enterTobanCamp(log))) {
        return false;
    }
    if ((await Reach.npcDialog({ name: WT_NPC.GORAD, near: WT_TILE.GORAD, log })) !== 'done') {
        return false;
    }
    if (!(await talkThrough(WT_NPC.GORAD, ["I don't know who you are."], log))) {
        return false;
    }
    // Why: this quest declares no protection of its own, and the host's upkeep raises one that is held.
    holdProtection('melee');
    try {
        return await fightGorad(log, canRestock);
    } finally {
        holdProtection(null);
        if (Prayer.active(PROTECTION_NAME.melee)) {
            await Prayer.set(PROTECTION_NAME.melee, false);
        }
    }
}

/** One attackable npc in Toban's camp as the Gorad fight sees it. */
export interface CampNpc {
    readonly index: number;
    readonly name: string;
    /** It is fighting the account. */
    readonly onUs: boolean;
}

// Why: Toban's camp is single-way combat, and a camp Ogre (huntrange 2) stands three tiles from Gorad's pocket; once one is on the account,
// Why: Gorad's ~npc_retaliate cannot reach it and an attack on him is refused "I'm already under attack!" (player_in_combat_check), so the fight stalls.

/** The npc index to swing at next, or null to let the current fight run: the npc pinning the account first, then Gorad. */
export function goradSwing(npcs: readonly CampNpc[], facing: number, inCombat: boolean): number | null {
    const pinning = npcs.find(npc => npc.onUs && npc.name !== WT_NPC.GORAD);
    if (pinning) {
        return facing === pinning.index ? null : pinning.index;
    }
    // Why: nothing on the account and Gorad not hitting it, so the talk's ~npc_retaliate did not take; the account opens on him itself.
    const gorad = npcs.find(npc => npc.name === WT_NPC.GORAD);
    return gorad && !inCombat ? gorad.index : null;
}

/** About 4 minutes of ticks for Gorad and an ogre at his back. */
const GORAD_FIGHT_TICKS = 400;
/** Ticks to let an Attack click take before clicking the same npc again. */
const RESWING_TICKS = 8;

const goradTrips = new FoodTrips(856);

/** Count Gorad's food trips from none again, for the quest's `onStart`. */
export const forgetGoradTrips = (): void => goradTrips.forget();

async function fightGorad(log: (m: string) => void, canRestock: boolean): Promise<boolean> {
    const foods = new Set(edibleNames());
    let swung = -1;
    let swungAt = -RESWING_TICKS;
    for (let tick = 0; tick < GORAD_FIGHT_TICKS; tick++) {
        if (Inventory.countById(WT_ITEM.OGRE_TOOTH.id) > 0) {
            return true;
        }
        if (EventSignal.pending()) {
            return false;
        }
        if (!Inventory.items().some(item => !item.noted && foods.has(item.name?.toLowerCase() ?? ''))) {
            log("out of food, leaving Toban's camp to restock");
            await leaveTobanCamp(log);
            return false;
        }
        const now = Game.tick();
        await Sustain.run();
        if (Game.tick() !== now) continue;
        if (await upkeepAte()) {
            continue;
        }
        // Why: with no food banked, leaving would only bring the same fight back on fewer hitpoints.
        if (canRestock && goradTrips.start(log)) {
            log(`out of food at ${Skills.effective('hitpoints')} hitpoints: leaving Gorad for more from the bank`);
            await leaveTobanCamp(log);
            return false;
        }
        const npcs = Npcs.query().action('Attack').within(12).results();
        const pick = goradSwing(npcs.map(npc => ({ index: npc.index, name: npc.name ?? '', onUs: npc.targetsMe() })), reader.selfFaceEntity(), Game.inCombat());
        const target = pick === null ? null : npcs.find(npc => npc.index === pick);
        if (target && (pick !== swung || tick - swungAt >= RESWING_TICKS)) {
            if (pick !== swung && target.name !== WT_NPC.GORAD) {
                log(`a camp ${target.name} is on us and the camp is single-way: fighting it before Gorad`);
            }
            if (await target.interact('Attack')) {
                swung = target.index;
                swungAt = tick;
            }
        }
        await Execution.delayTicks(1);
    }
    log('no Ogre tooth from Gorad in time');
    return Inventory.countById(WT_ITEM.OGRE_TOOTH.id) > 0;
}
