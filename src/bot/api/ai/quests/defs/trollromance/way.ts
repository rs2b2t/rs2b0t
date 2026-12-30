import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestPocket } from '../../engine/types.js';
import { teleportOut } from '../../exec/fight.js';
import { gotoNpc, talkThrough } from '../../exec/primitives.js';
import { settleScene } from '../../exec/prompts.js';
import { PROTECT, protectedWalk } from '../trollstronghold/combat.js';
import { ARRG_CHALLENGE, TR_ITEM, TR_NPC, TR_TILE, inPlateau, inTrollCave, onTheWay, wolfSafe } from './areas.js';
import { foodNames } from './supplies.js';

type Log = (m: string) => void;

/** troll_thrower attackrange is 8; arm a little before they can start. */
const THROWER_RANGE = 11;
/** Ice Troll huntrange is 3 and Ice wolf 5; the prayer goes up with a margin. */
const HUNTER_NEAR = 8;
/** The plateau chain is at most this many legs; more means it is going round in circles. */
const MAX_LEGS = 14;
/** The sled ride is a scripted run of 20 to 30 ticks after the walk to the slope. */
const SLIDE_MS = 45_000;
const TUNNEL_MS = 15_000;
const RIDE_BUDGET_MS = 20_000;

const throwerNear = (): boolean => Npcs.query().name('Thrower Troll').within(THROWER_RANGE).nearest() !== null;

export function hunterNear(): boolean {
    return Npcs.query().where(n => n.id >= TR_NPC.HUNTER_FIRST && n.id <= TR_NPC.HUNTER_LAST).within(HUNTER_NEAR).nearest() !== null;
}

// Why: `protectedWalk` tracks the threat from the Sustain hook, and only the walker pumps it; every wait up here pumps it too, so the prayer still follows the hunters while a loc op or a ride runs.

async function watchUntil(cond: () => boolean, ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (cond()) {
            return true;
        }
        await Sustain.run();
        await Execution.delayTicks(1);
    }
    return cond();
}

// Why: the baked graph has no edges in the cave or on the plateau, so up here the client's own route is tried first; DirectNavigator clamps each click into the scene.

/** Walk by the client's route, pumping Sustain between clicks. */
async function clientWalk(dest: Tile, radius: number, ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    let issued = 0;
    let last = Game.tile();
    while (Date.now() < end) {
        const me = Game.tile();
        if (!me) {
            return false;
        }
        if (me.level === dest.level && dest.distanceTo(me) <= radius) {
            return true;
        }
        const stalled = last !== null && last.x === me.x && last.z === me.z;
        if (Date.now() - issued > 2400 || stalled) {
            await DirectNavigator.walk(dest);
            issued = Date.now();
        }
        last = me;
        await Sustain.run();
        await Execution.delayTicks(2);
    }
    return false;
}

async function walkNear(dest: Tile, radius: number, log: Log): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === dest.level && dest.distanceTo(here) <= radius) {
        return true;
    }
    if (here && onTheWay(here) && (await clientWalk(dest, radius, 60_000))) {
        return true;
    }
    return Traversal.walkResilient(dest, { radius, attempts: 2, timeoutMs: 120_000, log });
}

/** Operate the loc `name` near `at` and wait until `arrived` holds for where it puts the account. */
async function hop(name: string, op: string, at: Tile, arrived: (t: WorldTile) => boolean, ms: number, log: Log): Promise<boolean> {
    const find = (): Loc | null => Locs.query().name(name).action(op).where(l => l.tile().distanceTo(at) <= 3).nearest();
    if (!find()) {
        await walkNear(at, 4, log);
        await settleScene();
    }
    for (let attempt = 0; attempt < 3; attempt++) {
        const loc = find();
        if (!loc) {
            break;
        }
        if (!(await loc.interact(op))) {
            await Execution.delayTicks(2);
            continue;
        }
        if (await watchUntil(() => { const t = Game.tile(); return t !== null && arrived(t); }, ms)) {
            return true;
        }
    }
    log(`the ${name} (${op}) at (${at.x},${at.z}) did not take the account on`);
    return false;
}

function sledWorn(): boolean {
    return Equipment.items().some(item => item.id === TR_ITEM.WAXED_SLED.id);
}

function sledHeld(): boolean {
    return sledWorn() || Inventory.countById(TR_ITEM.WAXED_SLED.id) > 0;
}

// Why: the waxed sled is wielded by its "Ride" op, which `Equipment.equip` never sends, and `can_ride_sled` only lets it on inside the mountain's zone.
// Why: it also refuses within 10 ticks of combat ("You can't use that during combat."), so a hunter's swing costs a retry rather than the leg.

async function rideSled(budgetMs: number, log: Log): Promise<boolean> {
    const end = Date.now() + budgetMs;
    while (!sledWorn() && Date.now() < end) {
        const sled = Inventory.items().find(item => item.id === TR_ITEM.WAXED_SLED.id);
        if (!sled) {
            log('no waxed sled in the pack to ride');
            return false;
        }
        await sled.interact('Ride');
        await watchUntil(sledWorn, 2400);
    }
    return sledWorn();
}

// Why: one ride in 250 crashes on the first slope; the account lands at 2799,3794 with nothing worn and the sled is left on the ground beside it.

async function takeCrashedSled(log: Log): Promise<boolean> {
    if (sledHeld()) {
        return true;
    }
    await walkNear(TR_TILE.SLED_CRASH_DROP, 3, log);
    const drop = GroundItems.query().where(g => g.id === TR_ITEM.WAXED_SLED.id).within(10).nearest();
    if (!drop) {
        log('no waxed sled on the ground by the first slope');
        return false;
    }
    await drop.interact('Take');
    return watchUntil(sledHeld, 6000);
}

async function pickTrollweiss(log: Log): Promise<boolean> {
    if (!(await walkNear(TR_TILE.FLOWERS, 3, log))) {
        return false;
    }
    const flowers = Locs.query().name('Rare Flowers').action('Pick').where(l => l.tile().distanceTo(TR_TILE.FLOWERS) <= 8).nearest();
    if (!flowers) {
        log(`no Rare Flowers near (${TR_TILE.FLOWERS.x},${TR_TILE.FLOWERS.z})`);
        return false;
    }
    if (Inventory.free() === 0) {
        log('no free slot for the Trollweiss');
        return false;
    }
    await flowers.interact('Pick');
    return watchUntil(() => Inventory.countById(TR_ITEM.TROLLWEISS.id) > 0, 8000);
}

function foodLeft(): number {
    return foodNames().reduce((total, name) => total + Inventory.count(name), 0);
}

// Why: a pack with no food left under half hitpoints is dead on the next pair of hunters, so it leaves on foot now, or by teleport at a third.

/** True when the trip was abandoned for the account's sake. */
async function bailIfSpent(log: Log): Promise<boolean> {
    if (foodLeft() > 0) {
        return false;
    }
    const hp = Skills.hpFraction();
    if (hp > 0.5) {
        return false;
    }
    if (hp <= 1 / 3 && (await teleportOut(log))) {
        log('out of food at a third of hitpoints on the way: teleported out');
        return true;
    }
    log('out of food under half hitpoints on the way: leaving on foot');
    await leaveChain(log);
    return true;
}

/** Bring the Trollweiss down from the plateau. */
async function plateauChain(log: Log): Promise<boolean> {
    for (let leg = 0; leg < MAX_LEGS; leg++) {
        const here = Game.tile();
        if (!here) {
            return false;
        }
        const flower = Inventory.countById(TR_ITEM.TROLLWEISS.id) > 0;
        if (!onTheWay(here)) {
            if (flower) {
                return true;
            }
            if (!(await walkNear(TR_TILE.CAVE_MOUTH, 3, log)) || !(await hop('Cave entrance', 'Enter', TR_TILE.CAVE_MOUTH, inTrollCave, TUNNEL_MS, log))) {
                return false;
            }
            continue;
        }
        if (await bailIfSpent(log)) {
            return false;
        }
        let ok: boolean;
        if (flower) {
            ok = await leaveLeg(here, log);
        } else if (inTrollCave(here) && here.z >= 10180) {
            ok = (await walkNear(TR_TILE.CREVASSE_STAND, 2, log)) && (await hop('Crevasse', 'Enter', TR_TILE.CREVASSE, inPlateau, TUNNEL_MS, log));
            if (ok) {
                await rideSled(3000, log);
            }
        } else if (inTrollCave(here)) {
            // The Rellekka cave below the plateau: nothing up here without the flower, so out and round again.
            ok = await leaveLeg(here, log);
        } else if (here.z > 3800) {
            ok = (await rideSled(RIDE_BUDGET_MS, log)) && (await hop('slope', 'Slide', TR_TILE.SLOPE_1, t => inPlateau(t) && t.z < 3800, SLIDE_MS, log));
        } else if (here.z > 3740) {
            ok = await pickTrollweiss(log);
        } else {
            // Below the second slope with no flower: the slopes cannot be climbed, so out by the exit tunnel and round again.
            ok = await leaveLeg(here, log);
        }
        if (!ok) {
            return false;
        }
    }
    log(`the plateau chain ran ${MAX_LEGS} legs without bringing the Trollweiss out`);
    return false;
}

/** One move toward the way out from `here`. */
async function leaveLeg(here: WorldTile, log: Log): Promise<boolean> {
    const out = (t: WorldTile): boolean => !onTheWay(t);
    if (inTrollCave(here) && here.z >= 10180) {
        return hop('Tunnel', 'Enter', TR_TILE.CAVE_TUNNEL, out, TUNNEL_MS, log);
    }
    if (inTrollCave(here)) {
        return hop('Tunnel', 'Enter', TR_TILE.RELLEKKA_CAVE, out, TUNNEL_MS, log);
    }
    if (here.z > 3800) {
        return (await walkNear(TR_TILE.PISTE_TOP_STAND, 2, log)) && hop('Tunnel', 'Enter', TR_TILE.PISTE_TOP, inTrollCave, TUNNEL_MS, log);
    }
    if (here.z > 3740) {
        if (!(await takeCrashedSled(log))) {
            log('between the slopes with no waxed sled: the slopes cannot be climbed');
            return false;
        }
        return (await rideSled(RIDE_BUDGET_MS, log)) && hop('slope', 'Slide', TR_TILE.SLOPE_2, t => inPlateau(t) && t.z <= 3740, SLIDE_MS, log);
    }
    return hop('Tunnel', 'Enter', TR_TILE.EXIT_TUNNEL, inTrollCave, TUNNEL_MS, log);
}

async function leaveChain(log: Log): Promise<boolean> {
    for (let leg = 0; leg < 8; leg++) {
        const here = Game.tile();
        if (!here) {
            return false;
        }
        if (!onTheWay(here)) {
            return true;
        }
        if (!(await leaveLeg(here, log))) {
            return false;
        }
    }
    return !onTheWay(Game.tile());
}

/** Up Trollheim to the cave mouth past the throwers, then the plateau under a prayer that follows the hunters. */
export async function fetchTrollweiss(log: Log): Promise<boolean> {
    if (!onTheWay(Game.tile()) && Inventory.countById(TR_ITEM.TROLLWEISS.id) === 0) {
        const there = await protectedWalk('missiles', throwerNear, () => walkNear(TR_TILE.CAVE_MOUTH, 3, log), log);
        if (!there) {
            return false;
        }
    }
    return protectedWalk('melee', hunterNear, () => plateauChain(log), log);
}

// Why: a stranded account on the plateau with no way out once walked further into the wolves with each failed walk, so the last resort is to stand where none reaches.

/** Take the account off the mountain: the way out on foot, then a teleport, then a tile out of the wolves' reach. */
export async function leaveWay(log: Log): Promise<boolean> {
    if (await protectedWalk('melee', hunterNear, () => leaveChain(log), log)) {
        return true;
    }
    if (await teleportOut(log)) {
        return true;
    }
    const here = Game.tile();
    if (here && inPlateau(here) && here.z > 3800 && !wolfSafe(here)) {
        log(`parking out of the ice wolves' reach at (${TR_TILE.PLATEAU_PARK.x},${TR_TILE.PLATEAU_PARK.z}): the way out and the teleports failed`);
        await protectedWalk('melee', hunterNear, () => walkNear(TR_TILE.PLATEAU_PARK, 1, log), log);
    }
    return false;
}

export const WAY_POCKET: QuestPocket = {
    name: 'Trollweiss Mountain',
    contains: onTheWay,
    leave: leaveWay
};

// Why: `trollromance_arrg_combat` teleports the account to the arena and adds Arrg 4 tiles away already attacking, so Protect from Melee goes up before the talk ends.

/** Walk past the throwers to Arrg and challenge him; true once the account stands in the arena. */
export async function challengeArrg(log: Log): Promise<boolean> {
    const stop = { npc: 'Arrg', anchor: TR_TILE.ARRG, leash: 10, prefer: ARRG_CHALLENGE };
    const reached = await protectedWalk('missiles', throwerNear, () => gotoNpc(stop, [], log), log);
    if (!reached) {
        log('Arrg was not reached');
        return false;
    }
    if (Skills.level('prayer') >= PROTECT.melee.level && Prayer.points() > 0) {
        await Prayer.set(PROTECT.melee.name, true);
    }
    await talkThrough('Arrg', ARRG_CHALLENGE, log);
    return Execution.delayUntil(() => atArrgFight(Game.tile()), 6000);
}

export function atArrgFight(t: WorldTile | null | undefined): boolean {
    return !!t && t.level === 0 && Math.max(Math.abs(t.x - TR_TILE.ARRG_FIGHT.x), Math.abs(t.z - TR_TILE.ARRG_FIGHT.z)) <= 8;
}
