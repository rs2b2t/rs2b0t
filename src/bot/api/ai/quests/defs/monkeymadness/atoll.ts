import Tile from '../../../../../geometry/Tile.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import type { DangerZoneRect } from '../../../../../event/webwalk/data/dangerZones.js';
import { clearBoxes } from '../../exec/prompts.js';
import { openDialogue } from '../../exec/primitives.js';
import { WalkOut } from '../../exec/walkout.js';
import {
    BONZARA, CHILD, CHILD_TOY_LOST, ELDER_GUARD, ELDER_GUARD_ZONES, GARKOR, KRUK, LUMDO_ATOLL, MINDER, MM_LOC, MM_NPC, MM_OBJ, MM_TILE,
    SLEEPING_GUARD_ZONE, WAYDAR_HOME, WAYMOTTIN, ZOOKNOCK, ZOOKNOCK_ANOTHER, ZOOKNOCK_LOST, ZOO_MONKEY, inArena, inArenaBelow, inAtoll, inAtollSouth,
    inAtollUnder, inAway, inCrackCave, inCrashIsland, inHangar, inJail, inKrukPocket, inSleepingGuardZone, inTempleBasement, inThroneHall, inTrapDungeon,
    inTrapdoorBox, inWarehouseCave, inWarehouseEast, inZooCage, jailCellAt, onAtoll
} from './areas.js';
import { ROOF_STAND, dungeonBare, flamesBare, jailFit, quietTo, ravineBare, restOnBeach, templeByRoof } from './humanWays.js';
import { DUNGEON_FOOD_FLOOR, RAVINE_FOOD, dosePoints } from './kit.js';
import { leaveHangar } from './mainland.js';
import {
    ATOLL_FOOD_FLOOR, atollFloor, bareHuman, castHeld, clickWalk, disguiseOff, disguiseOn, disguised, drive, driveToEnd, eatOne, foodHeld, greegreeOwned, heldDoses,
    heldId, here, keeper, locNear, opLoc, prayerless, protect, searchCrate, sipPrayer, stopped, talk, teleportOff, unprotect, walk, wearAmulet, wornId, type Log
} from './live.js';

/** A leg's answer: null when it got where it was going, else why not. */
type Why = string | null;

const PICK_PACE_MS = 1800;
const JAIL_ROUNDS = 6;
const PICK_ATTEMPTS = 20;
/** Looks for the jail door in a row, each as long as a picked one takes to be a door again, before there is said to be none. */
const DOOR_LOOKS = 5;
/** No walk out of a cell under this share of the hitpoints: a jail guard's punch takes a fifth. */
const JAIL_WALK_OUT = 0.7;
const RAVINE_EAT = 0.65;
const RAVINE_PRAYER = 40;
const RAVINE_POINTS = 35;
const RAVINE_MS = 6 * 60_000;
const DASH_ENERGY = 2;
const CHILD_MS = 10 * 60_000;
const CHILD_TOY_WAIT_MS = 65_000;
const CHILD_BANANAS = 5;
/** Ticks the fade after the trapdoor, the crack or Bonzara holds the player; the server drops every click in them (mm_temple.rs2, mm_demon.rs2). */
const LANDING_TICKS = 5;
const TRAPDOOR_TRIES = 3;
/** The run energy the way round the trapdoor's guards is begun with, and the longest wait for it: a percent comes back in six or seven ticks. */
const TRAPDOOR_ENERGY = 25;
const TRAPDOOR_REST_MS = 110_000;
const TRAPDOOR_APPROACHES = 2;
/** The food a failed approach may have cost for another one. */
const TRAPDOOR_APPROACH_FOOD = 2;
const BRIDGE_CROSSINGS = 3;
/** The temple trapdoor's climb lands about 3 s after its click; one still above ground by now was dropped. */
const CLIMB_MS = 4000;

function jailGuardNear(at: Tile | null, reach = 1): boolean {
    if (!at) return false;
    return Npcs.query().where(n => (n.id === MM_NPC.JAIL_TREFAJI || n.id === MM_NPC.JAIL_ABERAB) && n.tile().distanceTo(at) <= reach).first() !== null;
}

/** Waits for the tile to hold for 2 s (a pending knock-out lands inside it), at most 10 s. */
async function settle(): Promise<Tile | null> {
    let last = here();
    let since = performance.now();
    const until = performance.now() + 10_000;
    while (performance.now() < until && performance.now() - since < 2000 && !stopped()) {
        await Execution.delay(300);
        const now = here();
        if (!now || !last || !now.equals(last)) {
            last = now;
            since = performance.now();
        }
    }
    return here();
}

// Why: the patrol stands on the cell's way out (2771,2796) and its punch knocks a human back into a cell, so every round settles, eats to the line, picks in the patrol's gap and walks on at once.

/** Out of Ape Atoll's jail: the knock-out cell's door picked, then the yard walked out of. */
export async function unjail(log: Log): Promise<Why> {
    if (!inJail(here())) return null;
    for (let round = 1; round <= JAIL_ROUNDS; round++) {
        if (stopped()) return 'stopped';
        const at = await settle();
        if (!inJail(at)) return null;
        if (bareHuman()) await jailFit();
        while (Skills.hpFraction() < JAIL_WALK_OUT && (await eatOne())) await Execution.delayTicks(2);
        // Why: a human without prayer, food or a teleport has nothing left to lose here, and waiting for hitpoints in the cell never ends.
        if (Skills.hpFraction() < JAIL_WALK_OUT && (!prayerless() || castHeld())) {
            await teleportOff(null, `the jail at ${Math.round(Skills.hpFraction() * 100)}% hitpoints and no food`, log);
            return 'no walk out of the cell under 70% hitpoints: teleported off';
        }
        const cell = jailCellAt(at);
        if (cell) {
            if (!cell.pickable) {
                log(`jail: in ${cell.name}, whose door cannot be picked: waiting for a guard's knock-out into the knock-out cell`);
                if (!(await Execution.delayUntil(() => { const c = jailCellAt(here()); return !c || c.pickable; }, 120_000))) {
                    return `in ${cell.name}: its door cannot be picked and no knock-out came in two minutes`;
                }
                continue;
            }
            let looks = 0;
            for (let pick = 0; pick < PICK_ATTEMPTS && jailCellAt(here()) && !stopped(); pick++) {
                const start = performance.now();
                if (jailGuardNear(MM_TILE.jailDoor, 2)) {
                    await Execution.delayUntil(() => !jailGuardNear(MM_TILE.jailDoor, 2), 10_000);
                }
                await clearBoxes();
                const jailDoor = (): Loc | null => locNear([MM_LOC.JAIL_DOOR], MM_TILE.jailDoor, 1);
                const door = jailDoor();
                if (!door) {
                    // Why: a picked door is an invisible wall for three ticks (open_and_close_doors.rs2), after this account's own late pick or another prisoner's.
                    if (++looks > DOOR_LOOKS) return `no Jail Door at ${MM_TILE.jailDoor}`;
                    await Execution.delayUntil(() => !jailCellAt(here()) || jailDoor() !== null, 3000);
                    continue;
                }
                looks = 0;
                await door.interact('Pick-lock');
                await Execution.delayUntil(() => !jailCellAt(here()), 3000);
                const rest = PICK_PACE_MS - (performance.now() - start);
                if (rest > 0) await Execution.delay(rest);
            }
            if (jailCellAt(here())) continue;
            log(`jail: picked the lock (at ${here()})`);
        } else if (jailGuardNear(here())) {
            await Execution.delayUntil(() => !jailGuardNear(here()), 15_000);
            if (jailCellAt(here())) continue;
        }
        await walk(MM_TILE.jailYardExit, 1, log, undefined, 30_000);
        const out = await settle();
        if (!inJail(out)) {
            log(`jail: out at ${out}`);
            return null;
        }
    }
    return `knocked back into the jail's cells ${JAIL_ROUNDS} rounds running (at ${here()})`;
}

/** Climbs out of whichever cave under the atoll the account is in. */
export async function leaveUnder(log: Log): Promise<boolean> {
    for (let attempt = 0; attempt < 3 && inAtollUnder(here()); attempt++) {
        const t = here();
        if (inArena(t) || inArenaBelow(t)) await arenaOut(log);
        else if (inTrapDungeon(t)) await dungeonOut(log);
        else if (inTempleBasement(t)) await opLoc([MM_LOC.ROPE_TEMPLE], 'Climb', MM_TILE.templeRope, 4, log, inAtoll);
        else if (inWarehouseCave(t)) await caveOut(log);
        else await opLoc([MM_LOC.ROPE_WEST], 'Climb', MM_TILE.ropeWest, 4, log, inAtoll);
    }
    return !inAtollUnder(here());
}

/** Back up the trap dungeon's bamboo ladder, under Protect from Melee. */
async function dungeonOut(log: Log): Promise<boolean> {
    if (!inTrapDungeon(here())) return true;
    if (!(await walk(MM_TILE.ladderUp, 2, log))) return false;
    return opLoc([MM_LOC.LADDER_UP], 'Climb-up', MM_TILE.ladderUp, 3, log, inAtoll);
}

// Why: the western rope's top is cut off from the village, so the warehouse cave is left by the eastern one, whose top is inside the sleeping guard's zone.

/** Up the warehouse cave's eastern rope, then out of the sleeping guard's zone to the open ground north of the warehouse. */
export async function caveOut(log: Log): Promise<boolean> {
    if (inWarehouseCave(here()) && !(await opLoc([MM_LOC.ROPE_EAST], 'Climb', MM_TILE.ropeEast, 4, log, inAtoll))) {
        log(`the warehouse cave's eastern rope did not take the account up (at ${here()})`);
        return false;
    }
    if (inSleepingGuardZone(here())) await walk(MM_TILE.dentureApproach, 1, log);
    return inAtoll(here());
}

/** The arena's trapdoors (open, then climb down), then the crack out of its caves. */
export async function arenaOut(log: Log): Promise<boolean> {
    if (inArena(here())) {
        for (const [shut, open] of MM_LOC.ARENA_TRAPDOORS) {
            const t = here();
            if (!t) break;
            const door = locNear([shut, open], t, 40);
            if (!door) continue;
            const at = door.tile();
            if (door.id === shut) await opLoc([shut], 'Open', at, 2, log);
            if (await opLoc([open], 'Open', at, 2, log, inArenaBelow, 12_000)) break;
        }
    }
    if (inArenaBelow(here()) && (await opLoc([MM_LOC.CRACK], 'Enter', MM_TILE.crackStand, 10, log, t => !inAtollUnder(t), 12_000))) {
        await Execution.delayTicks(LANDING_TICKS);
    }
    return !inAtollUnder(here());
}

/** Out of Awowogei's hall, which no walk leaves: the talking elder guard lets a monkey out. */
export async function leaveHall(log: Log): Promise<Why> {
    const out = (): boolean => !inThroneHall(here());
    if (out()) return null;
    if (!(await disguiseOn(log))) return `in Awowogei's hall (at ${here()}) with no greegree: only a monkey is let out`;
    for (let attempt = 0; attempt < 3 && !out(); attempt++) {
        if (!here()?.equals(MM_TILE.hallDoorStand)) await walk(MM_TILE.hallDoorStand, 0, log, ELDER_GUARD_ZONES);
        const guard = Npcs.query().where(n => n.id === MM_NPC.ELDER_GUARD).within(12).nearest();
        if (!guard) return `no elder guard in sight from inside the hall (at ${here()})`;
        if (!(await guard.interact('Talk-to'))) continue;
        await drive([], out, log, 60_000);
        await Execution.delayUntil(out, 3000);
    }
    return out() ? null : `the elder guard did not let the account out of the hall (at ${here()})`;
}

/** The bamboo gate as a monkey: Kruk's shout is continued, and the forcemove carries the account through. */
async function monkeyGate(toSouth: boolean, log: Log): Promise<boolean> {
    const through = (t: Tile): boolean => inAtollSouth(t) === toSouth;
    const stand = toSouth ? MM_TILE.ravineGateNorth : MM_TILE.ravineGateSouth;
    if (await opLoc(MM_LOC.BAMBOO_GATES, 'Open', stand, 4, log, through, 3000)) return true;
    const done = (): boolean => { const t = here(); return t !== null && through(t); };
    if ((await drive([], done, log, 12_000)) || (await Execution.delayUntil(done, 6000))) {
        await Execution.delayTicks(2);
        await clearBoxes();
        return true;
    }
    log(`the bamboo gate did not let the account through (at ${here()}, greegree worn ${disguised()})`);
    return false;
}

export async function crossGate(toSouth: boolean, log: Log): Promise<boolean> {
    if (inAtollSouth(here()) === toSouth) return true;
    if (!(await disguiseOn(log))) return false;
    return monkeyGate(toSouth, log);
}


function prayerHeld(): number {
    return Prayer.points() + heldDoses() * dosePoints(Prayer.max());
}

// Why: a human crosses north only by the ravine archers' knock-out (one landed attack in twenty, `mm_archer.rs2`) and the jail, so the wait is prayed and fed and stops the moment the cell holds the account.

/** From the south into the village: the bamboo gate as a monkey, else the ravine's knock-out and the jail as a human. */
async function toNorth(log: Log): Promise<Why> {
    if (greegreeOwned()) {
        return (await crossGate(false, log)) ? null : 'the bamboo gate did not let the disguised account through (the human way is not taken with a greegree)';
    }
    if (bareHuman()) return (await ravineBare(log)) ?? unjail(log);
    if (foodHeld() < RAVINE_FOOD) return `${foodHeld()} food, under the ${RAVINE_FOOD} the ravine's archers and the jail's punches call for`;
    if (Prayer.max() < RAVINE_PRAYER) return `Prayer ${Prayer.max()}, under ${RAVINE_PRAYER}: no Protect from Missiles against the ravine's archers`;
    for (let sip = 0; sip < 4 && (await sipPrayer(true)); sip++);
    if (prayerHeld() < RAVINE_POINTS) return `${prayerHeld()} prayer points in the bar and the pack, under the ${RAVINE_POINTS} the ravine calls for`;
    log('into the village the human way: the ravine archers\' knock-out and the jail');
    if (!(await protect('missiles', log))) return 'Protect from Missiles would not go up';
    let gaveUp: string | null = null;
    const tend = (): boolean => {
        const t = here();
        if (jailCellAt(t)) return true;
        if (foodHeld() < 3) gaveUp = 'down to its last food';
        if (!inAtoll(t)) gaveUp = 'off the atoll';
        return gaveUp !== null;
    };
    const upkeep = async (): Promise<void> => {
        if (Skills.hpFraction() < RAVINE_EAT) await eatOne();
        if (Prayer.points() <= 10 && !(await sipPrayer(false)) && Prayer.points() <= 1) gaveUp = 'out of prayer points';
        if (!jailCellAt(here())) await protect('missiles', log);
    };
    const deadline = performance.now() + RAVINE_MS;
    try {
        while (performance.now() < deadline && !tend() && !stopped()) {
            for (const spot of [MM_TILE.ravineKnockout, MM_TILE.ravineGateSouth]) {
                await upkeep();
                if (tend()) break;
                if (!(await clickWalk(spot, tend, 20_000))) await walk(spot, 2, log, undefined, 30_000);
                const until = performance.now() + 12_000;
                while (performance.now() < until && !tend()) {
                    await upkeep();
                    await Execution.delay(600);
                }
                if (tend()) break;
            }
        }
    } finally {
        await unprotect('missiles');
    }
    if (!jailCellAt(here())) return gaveUp ? `the ravine wait given up: ${gaveUp}` : 'no knock-out in the ravine after six minutes';
    await Execution.delay(3000);
    await clearBoxes();
    return unjail(log);
}

// Why: quest_mm.rs2 [oploc1,mm_jumping_square] refuses the jump to a monkey, which has the bamboo gate instead, so the bridge is left to a human.

/** From the village to the south: the bamboo gate with a greegree, else the bridge. */
async function crossSouth(log: Log): Promise<boolean> {
    await passGuardWest(log);
    if (greegreeOwned() && (await crossGate(true, log))) return true;
    return toSouth(log);
}

// Why: an archer's or a guard's knock-out can still land on the bridge and puts the player into the jail, from where only the ladder leads back up.

/** North to south by the one-way bridge: its ladder up, along it, and off its end. */
async function toSouth(log: Log): Promise<boolean> {
    const up = (): boolean => here()?.level === 2;
    const south = (t: Tile | null): boolean => t !== null && t.level === 0 && inAtollSouth(t);
    for (let crossing = 1; crossing <= BRIDGE_CROSSINGS && !stopped(); crossing++) {
        if (await unjail(log)) return false;
        if (!up() && !(await opLoc([MM_LOC.BRIDGE_LADDER], 'Climb-up', MM_TILE.bridgeFoot, 3, log, t => t.level === 2)) && !inJail(here())) return false;
        if (up()) {
            await disguiseOff(log);
            await walk(MM_TILE.bridgeWalk, 1, log);
            if (up() && (await opLoc([MM_LOC.JUMP_SQUARE], 'Jump off', MM_TILE.bridgeEnd, 3, log, south, 10_000))) return true;
        }
        if (up() || south(here())) return south(here());
        log(`taken off the bridge south to ${here()} (crossing ${crossing} of ${BRIDGE_CROSSINGS}): to its ladder again`);
    }
    return false;
}

function northGround(t: Tile | null): boolean {
    return t !== null && t.level === 0 && inAtoll(t) && !inAtollSouth(t);
}

/** Near Awowogei's hall a walk is planned round the elder guards, whose footprints the collision data does not see. */
function avoidFor(dest: Tile): DangerZoneRect[] {
    const zones: DangerZoneRect[] = [SLEEPING_GUARD_ZONE];
    if (dest.level === 0 && dest.distanceTo(MM_TILE.throne) <= 12 && !inThroneHall(dest)) zones.push(...ELDER_GUARD_ZONES);
    return zones;
}

// Why: the walker clicks as far along its path as it can and the client draws its own line to there, straight through the talking elder guard, at whom the server stops (a test account stood five minutes beside him), so his south side is passed in two clicks of its own.

const GUARD_WEST = new Tile(2799, 2755, 0);
const GUARD_EAST = new Tile(2804, 2755, 0);

/** Past the talking elder guard's south side, eastwards or back. */
async function passElderGuard(east: boolean, log: Log): Promise<void> {
    const [from, to] = east ? [GUARD_WEST, GUARD_EAST] : [GUARD_EAST, GUARD_WEST];
    await walk(from, 0, log, ELDER_GUARD_ZONES);
    await clickWalk(to, () => here()?.equals(to) ?? false, 8000);
}

/** A monkey between the talking elder guard and Garkor goes west past the guard first, wherever it is bound. */
async function passGuardWest(log: Log): Promise<void> {
    const t = here();
    if (disguised() && t?.level === 0 && t.x > MM_TILE.elderGuard.x + 1 && t.distanceTo(MM_TILE.elderGuard) <= 12) await passElderGuard(false, log);
}

/** A walk on the atoll, across the divide where it must, out of the jail and the hall first. */
export async function go(dest: Tile, radius: number, log: Log): Promise<Why> {
    const floor = atollFloor();
    if (floor) return floor;
    let why = await unjail(log);
    if (why) return `the jail: ${why}`;
    if (inThroneHall(here()) && !inThroneHall(dest) && (why = await leaveHall(log))) return why;
    if (inAtollUnder(here()) && !inAtollUnder(dest)) await leaveUnder(log);
    const t = here();
    if (!onAtoll(t)) return `off Ape Atoll (at ${t}): no walk leads to ${dest}`;
    if (northGround(t) !== northGround(dest) && dest.level === 0 && inAtoll(dest)) {
        if (northGround(dest)) {
            if ((why = await toNorth(log))) return `into the village from the south: ${why}`;
        } else if (!(await crossSouth(log))) {
            return 'the one-way bridge south was not crossed';
        }
    }
    if (disguised() && dest.x >= GUARD_EAST.x && dest.distanceTo(MM_TILE.throne) <= 12 && (here()?.x ?? dest.x) < GUARD_EAST.x) await passElderGuard(true, log);
    for (let attempt = 0; attempt < 3; attempt++) {
        const quiet = bareHuman() && northGround(dest) && northGround(here());
        if (await (quiet ? quietTo(dest, radius, log) : walk(dest, radius, log, avoidFor(dest)))) return null;
        if (!inJail(here())) break;
        log(`knocked into the jail on the walk to ${dest}: out again`);
        if ((why = await unjail(log))) return `the jail: ${why}`;
    }
    return `no walk from ${here()} to ${dest}`;
}

/** Every atoll leg's first move: out of the jail, and into the disguise once the account has one. */
export async function atollStart(log: Log): Promise<Why> {
    const why = await unjail(log);
    if (why) return why;
    if (onAtoll(here())) await disguiseOn(log);
    return null;
}

/** Into Kruk's fenced trail by the watchtowers' walkway: the west ladder up, east along level 2, the east ladder down. */
async function toKruk(log: Log): Promise<boolean> {
    if (inKrukPocket(here())) return true;
    if (here()?.level !== 2) {
        if (!(await crossGate(false, log))) return false;
        await passGuardWest(log);
        // Why: refused at the hall's door the account stands between the two elder guards, whose bodies the collision data does not see.
        await walk(MM_TILE.westLadder, 2, log, [SLEEPING_GUARD_ZONE, ...ELDER_GUARD_ZONES]);
        if (!(await opLoc([MM_LOC.LADDER_WEST_WATCHTOWER], 'Climb-up', MM_TILE.westLadder, 2, log, t => t.level === 2))) return false;
    }
    if ((here()?.distanceTo(MM_TILE.eastLadderTop) ?? 99) > 2) await walk(MM_TILE.eastTowerStand, 1, log);
    if (!(await opLoc([MM_LOC.LADDER_TOP_EAST_WATCHTOWER], 'Climb-down', MM_TILE.eastLadderTop, 3, log, t => t.level === 0))) return false;
    return inKrukPocket(here());
}

/** Off Kruk's fenced trail and back into the village, over the walkway again. */
async function leaveKruk(log: Log): Promise<boolean> {
    if (!(await opLoc([MM_LOC.LADDER_EAST_WATCHTOWER], 'Climb-up', new Tile(MM_TILE.eastLadderTop.x, MM_TILE.eastLadderTop.z, 0), 3, log, t => t.level === 2))) return false;
    const west = new Tile(MM_TILE.westLadder.x, MM_TILE.westLadder.z, 2);
    await walk(west, 1, log);
    return opLoc([MM_LOC.LADDER_TOP_WEST_WATCHTOWER], 'Climb-down', west, 3, log, t => t.level === 0);
}

// Why: Kruk escorts only a monkey the elder guard has sent (mm_kruk.rs2 %mm_elder_guard), and from then on he is too busy to talk: the guard alone lets it in again, so a visit with the captive never ends at Kruk.

/** Into Awowogei's hall: Kruk first from his trail, then the elder guard, then Kruk. */
async function toThrone(log: Log): Promise<boolean> {
    const inHall = (): boolean => inThroneHall(here());
    if (inHall()) return true;
    const kruk = async (): Promise<boolean> => {
        if (!(await toKruk(log))) return false;
        await talk(KRUK, log, inHall, 60_000);
        return inHall();
    };
    if (inKrukPocket(here()) && ((await kruk()) || !(await leaveKruk(log)))) return inHall();
    // Why: the guard's own tiles are walked round, so no path ends on them, and he is talked to from the side the account comes from.
    if (!(await go((here()?.x ?? 0) > GUARD_EAST.x ? GUARD_EAST : GUARD_WEST, 0, log))) await talk(ELDER_GUARD, log, inHall, 60_000);
    if (inHall()) return true;
    return kruk();
}

async function throneTalk(log: Log): Promise<boolean> {
    const t = here();
    const throne = t ? locNear([MM_LOC.THRONE], MM_TILE.throne, 6) : null;
    if (!throne || !(await throne.interact('Talk-to'))) {
        log(`no throne near ${MM_TILE.throne}`);
        return false;
    }
    await driveToEnd([], log, 180_000);
    return true;
}

/** Sergeant Garkor: chapter 2's first talk, chapter 3's disguise check, and the plan that ends in the sigil. */
export async function garkorLeg(untilSigil: boolean, log: Log): Promise<boolean> {
    let why = await atollStart(log);
    if (why) { log(why); return false; }
    if (inAtollUnder(here())) await leaveUnder(log);
    if ((why = await leaveHall(log))) { log(why); return false; }
    const stop = keeper(log);
    try {
        if ((why = await go(MM_TILE.garkor, 1, log))) { log(`Garkor: ${why}`); return false; }
        if (!untilSigil) return talk(GARKOR, log);
        const sigil = (): boolean => heldId(MM_OBJ.SIGIL) > 0 || wornId(MM_OBJ.SIGIL);
        for (let attempt = 0; attempt < 3 && !sigil(); attempt++) {
            await talk(GARKOR, log, sigil, 240_000);
            await unjail(log);
        }
        if (!sigil()) log('Garkor gave no sigil');
        return sigil();
    } finally {
        await stop();
    }
}

/** Down the bamboo ladder south of the village and through the trap dungeon to Zooknock, under Protect from Melee. */
async function toZooknock(log: Log): Promise<Why> {
    const near = (): boolean => inTrapDungeon(here()) && (here()?.distanceTo(MM_TILE.zooknock) ?? 99) <= 8;
    if (near()) return null;
    const bare = bareHuman();
    const fresh = !inTrapDungeon(here());
    if (fresh) {
        if (inAtollUnder(here())) await leaveUnder(log);
        if (bare) await restOnBeach(log);
        if (foodHeld() < DUNGEON_FOOD_FLOOR) return `${foodHeld()} food, under the ${DUNGEON_FOOD_FLOOR} the trap dungeon's walk in keeps`;
        const why = await go(MM_TILE.ladderDown, 2, log);
        if (why) return why;
        if (!(await opLoc([MM_LOC.LADDER_DOWN], 'Climb-down', MM_TILE.ladderDown, 3, log, inTrapDungeon))) return 'the bamboo ladder down was not climbed';
    }
    if (bare) return dungeonBare(fresh, log);
    if ((await walk(MM_TILE.zooknock, 3, log)) || near()) return null;
    if (foodHeld() < DUNGEON_FOOD_FLOOR) {
        log('the trap dungeon: turning back to the ladder');
        await dungeonOut(log);
    }
    return `the trap dungeon's walk to Zooknock ended at ${here()}`;
}

// Why: after the last part Zooknock closes the talk and waits 4 ticks before handing back the enchanted bar and the mould, and a decision read in that gap would tell him the amulet is lost.

/** Uses every part the pack holds on Zooknock, in his order; true when one was taken. */
async function zooknockGive(log: Log): Promise<boolean> {
    let gave = false;
    for (const id of [MM_OBJ.GOLD_BAR, MM_OBJ.DENTURES, MM_OBJ.MOULD, MM_OBJ.MONKEY_BONES, MM_OBJ.TALISMAN]) {
        if (heldId(id) === 0) continue;
        if (id === MM_OBJ.MOULD && heldId(MM_OBJ.ENCHANTED_BAR) > 0) continue;
        const zooknock = Npcs.query().where(n => n.id === MM_NPC.ZOOKNOCK).within(10).nearest();
        if (!zooknock) return gave;
        const before = heldId(id);
        const item = Inventory.items().find(i => i.id === id);
        if (!item || !(await item.useOn(zooknock))) continue;
        await drive(['Yes'], () => heldId(id) < before, log, 90_000);
        if (heldId(MM_OBJ.GREEGREE) > 0) {
            // Why: the talisman's spell runs the chapter 3 cutscene, driven to its end.
            await driveToEnd([], log, 180_000);
            await Execution.delayUntil(() => (here()?.distanceTo(MM_TILE.zooknock) ?? 99) <= 15, 20_000);
            await clearBoxes();
        }
        gave ||= heldId(id) < before;
    }
    if (gave && heldId(MM_OBJ.GOLD_BAR) + heldId(MM_OBJ.DENTURES) === 0 && heldId(MM_OBJ.ENCHANTED_BAR) === 0) {
        await driveToEnd([], log, 30_000);
        await Execution.delayUntil(() => heldId(MM_OBJ.ENCHANTED_BAR) > 0, 12_000);
        await clearBoxes();
    }
    return gave;
}

export type ZooknockErrand = 'first' | 'give' | 'waymottin' | 'amuletLost' | 'greegreeLost';

/** Zooknock's talks and the parts used on him, or Waymottin's replica sigil. */
export async function zooknockLeg(errand: ZooknockErrand, log: Log): Promise<boolean> {
    const why = await atollStart(log);
    if (why) { log(why); return false; }
    if (errand === 'amuletLost' && [MM_OBJ.ENCHANTED_BAR, MM_OBJ.AMULET_UNSTRUNG, MM_OBJ.AMULET].some(id => heldId(id) > 0 || wornId(id))) {
        // Why: "I've lost the monkey amulet..." resets every part Zooknock holds, so it is never said with the work in the pack.
        log('the amulet is not lost: its work is in the pack');
        return true;
    }
    if (errand === 'greegreeLost' && greegreeOwned()) return true;
    const stop = keeper(log);
    try {
        const reached = await toZooknock(log);
        if (reached) { log(`Zooknock was not reached: ${reached}`); return false; }
        if (errand === 'waymottin') {
            // Why: the sigil is added with no room check and a full pack drops it, so a slot is made first and a sigil on the floor is picked up.
            const got = (): boolean => heldId(MM_OBJ.SIGIL) > 0;
            const floor = async (): Promise<void> => {
                const sigil = GroundItems.query().where(g => g.id === MM_OBJ.SIGIL).within(6).nearest();
                if (sigil && Inventory.free() > 0 && (await sigil.interact('Take'))) await Execution.delayUntil(got, 6000);
            };
            await floor();
            if (!got() && Inventory.free() === 0) await eatOne(true);
            if (!got() && Inventory.free() === 0) { log("Waymottin's sigil: a full pack and no food to eat for a slot"); return false; }
            if (!got()) await talk(WAYMOTTIN, log, got, 60_000);
            if (!got()) await floor();
            return got();
        }
        if (errand === 'amuletLost') {
            if (!(await talk(ZOOKNOCK_LOST, log))) return false;
            await zooknockGive(log);
            return true;
        }
        if (errand === 'greegreeLost') {
            if (!(await talk(ZOOKNOCK_ANOTHER, log))) return false;
            await zooknockGive(log);
            return heldId(MM_OBJ.GREEGREE) > 0;
        }
        if (errand !== 'first' && (await zooknockGive(log))) return true;
        const talked = await talk(ZOOKNOCK, log);
        if (talked) await zooknockGive(log);
        return talked;
    } finally {
        await stop();
    }
}

// Why: the warehouse's sleeping guard closes any dialogue and calls the named guards for a human in its zone every two ticks, and it reads tiles at the tick's end, so the zone's corner is crossed inside one run tick.

/** Onto the eastern warehouse's floor without ending a tick in the sleeping guard's zone. */
async function warehouseIn(log: Log): Promise<Why> {
    if (inWarehouseEast(here())) return null;
    if ((here()?.distanceTo(MM_TILE.warehouseDoorstep) ?? 99) > 6 || inJail(here())) {
        const why = await (bareHuman() ? go(MM_TILE.warehouseDoorstep, 0, log) : go(MM_TILE.dentureApproach, 1, log));
        if (why) return why;
    }
    for (let attempt = 0; attempt < 3 && !here()?.equals(MM_TILE.warehouseDoorstep); attempt++) {
        await walk(MM_TILE.warehouseDoorstep, 0, log, [SLEEPING_GUARD_ZONE]);
    }
    if (!here()?.equals(MM_TILE.warehouseDoorstep)) return `the warehouse's doorstep was not reached round the sleeping guard (at ${here()})`;
    if (Game.energy() < DASH_ENERGY) await Execution.delayUntil(() => Game.energy() >= DASH_ENERGY, 20_000);
    for (let attempt = 0; attempt < (bareHuman() ? 5 : 2) && !inWarehouseEast(here()); attempt++) {
        if (!here()?.equals(MM_TILE.warehouseDoorstep)) break;
        await clickWalk(MM_TILE.warehouseInside, () => inWarehouseEast(here()), 4000);
    }
    return inWarehouseEast(here()) ? null : `the warehouse's dash did not land inside (at ${here()}, run energy ${Game.energy()}%)`;
}

/** The denture crate from its east side, then on down the hole for the mould. */
export async function denturesLeg(log: Log): Promise<boolean> {
    let why = await atollStart(log);
    if (why) { log(why); return false; }
    if (inAtollUnder(here())) await leaveUnder(log);
    const stop = keeper(log);
    try {
        if (Inventory.free() === 0) { log('a full pack: no slot for the dentures'); return false; }
        if (!here()?.equals(MM_TILE.dentureEastStand)) {
            if ((why = await warehouseIn(log))) { log(`the eastern warehouse was not reached: ${why}`); return false; }
            for (let attempt = 0; attempt < 3 && !here()?.equals(MM_TILE.dentureEastStand); attempt++) {
                await walk(MM_TILE.dentureEastStand, 0, log, [SLEEPING_GUARD_ZONE]);
            }
        }
        const t = here();
        if (!t || t.distanceTo(MM_TILE.dentureCrate) > 1 || inSleepingGuardZone(t)) {
            log(`the denture crate's stand was not reached (at ${t})`);
            return false;
        }
        if (!(await searchCrate(MM_LOC.DENTURE_CRATE, MM_TILE.dentureCrate, 4, MM_OBJ.DENTURES, log)) && heldId(MM_OBJ.DENTURES) === 0) {
            log(`the denture crate gave nothing (searched from ${t})`);
            return false;
        }
        if (heldId(MM_OBJ.MOULD) === 0 && inAtoll(here())) await caveLeg(log);
        return heldId(MM_OBJ.DENTURES) > 0;
    } finally {
        await stop();
    }
}

/** Down the hole under the warehouse crate, the mould and bananas from the cave's crates, out by the eastern rope. */
async function caveLeg(log: Log): Promise<boolean> {
    if (!inWarehouseCave(here())) {
        if (inAtollUnder(here())) await leaveUnder(log);
        if (inAtoll(here())) {
            if (!inWarehouseEast(here())) {
                const why = await warehouseIn(log);
                if (why) { log(`the hole crate: the warehouse was not entered: ${why}`); return false; }
            }
            await walk(MM_TILE.holeStand, 0, log, [SLEEPING_GUARD_ZONE]);
        }
        for (let attempt = 0; attempt < 2 && !inWarehouseCave(here()); attempt++) {
            if (!(await opLoc([MM_LOC.CRATE_OVER_HOLE], 'Search', MM_TILE.holeCrate, 3, log))) return false;
            await drive(["Yes, I'm sure."], () => inWarehouseCave(here()), log, 30_000);
        }
        if (!inWarehouseCave(here())) { log(`the hole under the crate did not take the account down (at ${here()})`); return false; }
        await Execution.delay(2000);
        await clearBoxes();
        if (Skills.hpFraction() < 0.5) await eatOne();
    }
    if (heldId(MM_OBJ.MOULD) === 0) await searchCrate(MM_LOC.MOULD_CRATE, MM_TILE.mouldCrate, 4, MM_OBJ.MOULD, log);
    // Why: every caller comes for the mould, and a leg that counts as done without it is walked for ever.
    const ok = heldId(MM_OBJ.MOULD) > 0;
    // Why: the cave's rope ends among the village's archers, and the way on is the trap dungeon, which a human without prayer walks only with fresh food.
    if (bareHuman() && castHeld() && (await teleportOff(null, ok ? 'the mould is in the pack' : 'no mould in the cave', log))) return ok;
    for (let attempt = 0; attempt < 8 && heldId(MM_OBJ.BANANA) < 6 && Inventory.free() > 2; attempt++) {
        if (!(await searchCrate(MM_LOC.BANANA_CRATE, MM_TILE.bananaCrates, 6, MM_OBJ.BANANA, log))) break;
    }
    await caveOut(log);
    return ok;
}

export async function caveLegFromStart(log: Log): Promise<boolean> {
    const why = await atollStart(log);
    if (why) { log(why); return false; }
    const stop = keeper(log);
    try {
        return await caveLeg(log);
    } finally {
        await stop();
    }
}

/** The temple trapdoor's guards as 1-tile rects, for a walk round their bodies. */
function guardBodies(): DangerZoneRect[] {
    return Npcs.query().where(n => inTrapdoorBox(n.tile()) && n.actions().some(op => /^attack$/i.test(op))).results()
        .map(n => ({ minX: n.tile().x, maxX: n.tile().x + n.size - 1, minZ: n.tile().z, maxZ: n.tile().z + n.size - 1, level: 0 }));
}

function stringAmulet(): Promise<boolean> {
    const wool = Inventory.items().find(i => i.id === MM_OBJ.BALL_OF_WOOL);
    const amulet = Inventory.items().find(i => i.id === MM_OBJ.AMULET_UNSTRUNG);
    if (!wool || !amulet) return Promise.resolve(false);
    return Promise.resolve(wool.useOn(amulet)).then(ok => ok && Execution.delayUntil(() => heldId(MM_OBJ.AMULET) > 0, 6000));
}

export async function stringLeg(log: Log): Promise<boolean> {
    if (await stringAmulet()) return true;
    log('the wool on the unstrung amulet made no amulet');
    return false;
}

/** Waits outside the guards' hunt for the run energy the way round them takes; a hit ends the wait. */
async function restForTrapdoor(log: Log): Promise<void> {
    const atStage = (): boolean => (here()?.distanceTo(MM_TILE.templeTrapStage) ?? 99) <= 1;
    if (!atStage() || Game.energy() >= TRAPDOOR_ENERGY) return;
    log(`resting at the temple's stage for run energy (${Game.energy()}% of ${TRAPDOOR_ENERGY}%)`);
    const hp = Skills.hpFraction();
    await Execution.delayUntil(() => Game.energy() >= TRAPDOOR_ENERGY || Skills.hpFraction() < hp || !atStage(), TRAPDOOR_REST_MS);
}

// Why: a walk with no run energy gets round the guards far less often, and an approach given up costs the whole trip to the atoll.

/** From the temple's stage onto the trapdoor's stand round its guards, tried again while the first try cost little food. */
async function trapdoorReached(log: Log): Promise<boolean> {
    const food = foodHeld();
    for (let attempt = 1; !stopped(); attempt++) {
        await restForTrapdoor(log);
        await walk(MM_TILE.templeTrapStand, 0, log, guardBodies(), 30_000);
        if ((here()?.distanceTo(MM_TILE.templeTrapdoor) ?? 99) <= 1) return true;
        if (attempt >= TRAPDOOR_APPROACHES || atollFloor() || food - foodHeld() > TRAPDOOR_APPROACH_FOOD || !inTrapdoorBox(here())) return false;
        log("the trapdoor was not reached round its guards: back to the temple's stage for one more try");
        await walk(MM_TILE.templeTrapStage, 1, log, guardBodies(), 10_000);
    }
    return false;
}

// Why: the server drops a click it reads while a dose still holds the player, and a descent given up costs the whole trip to the atoll.

/** From the temple trapdoor's stand into its basement, Open and Climb-down each sent again while nothing came of the last click. */
async function trapdoorDown(): Promise<boolean> {
    const under = (): boolean => inTempleBasement(here());
    const open = (): Loc | null => locNear([MM_LOC.TEMPLE_TRAPDOOR_OPEN], MM_TILE.templeTrapdoor, 1);
    for (let attempt = 0; attempt < TRAPDOOR_TRIES && !under() && !stopped(); attempt++) {
        if (attempt > 0 && atollFloor()) return false;
        await Sustain.run();
        if (!open()) {
            await locNear([MM_LOC.TEMPLE_TRAPDOOR], MM_TILE.templeTrapdoor, 1)?.interact('Open');
            await Execution.delayUntil(() => open() !== null, 3000);
        }
        if (await open()?.interact('Climb-down')) await Execution.delayUntil(under, CLIMB_MS);
    }
    if (!under()) return false;
    await Execution.delayTicks(LANDING_TICKS);
    return true;
}

// Why: the rope's top is inside the trapdoor guards' hunt, so the leg never ends on the temple's ground: up the rope and straight off by teleport.

/** Down the temple trapdoor past its gorilla guards, the enchanted bar on the Wall of flame, strung with wool, then off the atoll. */
export async function smithLeg(log: Log): Promise<boolean> {
    let why = await atollStart(log);
    if (why) { log(why); return false; }
    const stop = keeper(log);
    try {
        if (bareHuman()) return await smithBare(log);
        if (!inTempleBasement(here())) {
            if (inAtollUnder(here())) await leaveUnder(log);
            if (!inTrapdoorBox(here()) && (why = await go(MM_TILE.templeTrapStage, 1, log))) { log(`the temple's stage: ${why}`); return false; }
            if (!(await protect('melee', log)) && Prayer.max() >= 43) log('Protect from Melee would not go up at the temple');
            if (!(await trapdoorReached(log))) {
                await teleportOff(null, 'the approach to the temple trapdoor failed', log);
                return false;
            }
            if (!(await trapdoorDown())) {
                await teleportOff(null, 'the temple trapdoor did not take the account down', log);
                return false;
            }
        }
        if (heldId(MM_OBJ.ENCHANTED_BAR) > 0) {
            const t = here();
            const fire = t ? locNear([MM_LOC.FIREWALL, MM_LOC.FIREWALL_DIAGONAL], t, 16) : null;
            const bar = Inventory.items().find(i => i.id === MM_OBJ.ENCHANTED_BAR);
            if (!fire || !bar) { log(`no Wall of flame near ${t}`); return false; }
            if (await bar.useOn(fire)) await Execution.delayUntil(() => heldId(MM_OBJ.AMULET_UNSTRUNG) > 0, 15_000);
            await clearBoxes();
        }
        if (heldId(MM_OBJ.AMULET_UNSTRUNG) > 0 && heldId(MM_OBJ.BALL_OF_WOOL) > 0) await stringAmulet();
        const made = heldId(MM_OBJ.AMULET_UNSTRUNG) + heldId(MM_OBJ.AMULET) > 0;
        await opLoc([MM_LOC.ROPE_TEMPLE], 'Climb', MM_TILE.templeRope, 4, log, inAtoll, 10_000);
        await teleportOff(null, made ? 'the amulet smithed' : 'no amulet came out of the flames', log);
        if (!made) log('no amulet came out of the flames');
        return made;
    } finally {
        await stop();
    }
}

/** The bar smithed by the way over the temple's roof, and off by teleport from the flames; the bank strings it. */
async function smithBare(log: Log): Promise<boolean> {
    if (!inTempleBasement(here())) {
        let why: Why = here()?.level === 0 ? await go(ROOF_STAND, 0, log) : null;
        if (why) { log(`the ladder west of the temple: ${why}`); return false; }
        if ((why = await templeByRoof(log))) log(why);
    }
    const made = inTempleBasement(here()) && (await flamesBare(log));
    if (onAtoll(here())) await teleportOff(null, made ? 'the amulet smithed' : 'no amulet came out of the flames', log);
    return made;
}

function auntNearGarden(): boolean {
    const aunt = Npcs.query().where(n => n.id === MM_NPC.MONKEY_AUNT).within(30).nearest();
    if (!aunt) return false;
    const t = aunt.tile();
    return t.x >= 2736 && t.x <= 2750 && t.z >= 2788 && t.z <= 2802;
}

async function pickBananas(log: Log): Promise<void> {
    for (let attempt = 0; attempt < 10 && heldId(MM_OBJ.BANANA) < CHILD_BANANAS && Inventory.free() > 1 && !stopped(); attempt++) {
        const tree = Locs.query().where(l => MM_LOC.BANANA_TREES.includes(l.id) && l.tile().distanceTo(MM_TILE.child) <= 5).nearest();
        if (!tree) {
            log('no bearing banana tree by the monkey child');
            return;
        }
        const before = heldId(MM_OBJ.BANANA);
        if (!(await tree.interact('Search'))) return;
        await Execution.delayUntil(() => heldId(MM_OBJ.BANANA) > before, 6000);
    }
}

const CRYING = /the monkey child begins to cry|is too busy crying/i;

// Why: the Aunt takes the child's toy back if she sees it lent, so the garden is entered only while she is off its ground, and the talk cut if she comes back.

/** The monkey child: its uncle line, five bananas, Aunty's toy, and the talisman. */
export async function childLeg(lost: boolean, log: Log): Promise<boolean> {
    const why = await atollStart(log);
    if (why) { log(why); return false; }
    if (heldId(MM_OBJ.AMULET) > 0) await disguiseOn(log);
    const stop = keeper(log);
    try {
        const deadline = performance.now() + CHILD_MS;
        let given = false;
        while (performance.now() < deadline && !stopped()) {
            if (heldId(MM_OBJ.TALISMAN) > 0) return true;
            if (!onAtoll(here())) { log('off Ape Atoll before the talisman'); return false; }
            const at = await go(MM_TILE.childWait, 2, log);
            if (at) { log(`the monkey child: ${at}`); return false; }
            if (!given && !lost && heldId(MM_OBJ.BANANA) < CHILD_BANANAS) await pickBananas(log);
            if (auntNearGarden()) {
                await Execution.delayUntil(() => !auntNearGarden(), 20_000);
                continue;
            }
            if (Inventory.free() === 0) await eatOne(true);
            const bananas = heldId(MM_OBJ.BANANA);
            const mark = GameMessages.mark();
            if (!(await walk(MM_TILE.child, 3, log)) || !(await openDialogue(CHILD.npc, log))) continue;
            await drive((lost ? CHILD_TOY_LOST : CHILD).prefer, () => heldId(MM_OBJ.TALISMAN) > 0 || auntNearGarden(), log, 45_000);
            await clearBoxes();
            if (heldId(MM_OBJ.TALISMAN) > 0) return true;
            const cries = GameMessages.sawSince(mark, CRYING);
            if (bananas > 0 && heldId(MM_OBJ.BANANA) < bananas) given = true;
            if (cries || (given && heldId(MM_OBJ.BANANA) === 0)) {
                log(cries ? 'the child cries over its toy: waiting out Aunty\'s new one' : 'the bananas are the child\'s: waiting out Aunty\'s toy');
                await walk(MM_TILE.childWait, 2, log);
                await Execution.delay(CHILD_TOY_WAIT_MS);
            }
        }
        log('no talisman from the monkey child in ten minutes');
        return heldId(MM_OBJ.TALISMAN) > 0;
    } finally {
        await stop();
    }
}

/** Garkor sees the Karamjan disguise (greegree wielded, amulet worn). */
export async function disguiseLeg(log: Log): Promise<boolean> {
    const why = await atollStart(log);
    if (why) { log(why); return false; }
    if (inAtollUnder(here())) await leaveUnder(log);
    if (!(await disguiseOn(log))) { log('the Karamjan greegree would not go on'); return false; }
    return garkorLeg(false, log);
}

/** As a monkey to Awowogei: the elder guard, Kruk and the throne; with the captive in the pack, it is shown. */
export async function audienceLeg(log: Log): Promise<boolean> {
    const why = await atollStart(log);
    if (why) { log(why); return false; }
    if (inAtollUnder(here())) await leaveUnder(log);
    if (!(await disguiseOn(log))) { log('the Karamjan greegree would not go on'); return false; }
    if (!(await toThrone(log))) { log("neither the elder guard nor Kruk let the account into Awowogei's hall"); return false; }
    const captive = heldId(MM_OBJ.BACKPACK_MONKEY) > 0;
    await throneTalk(log);
    if (captive && heldId(MM_OBJ.BACKPACK_MONKEY) > 0) await throneTalk(log);
    return true;
}

/** Ardougne zoo: the minder caging the "monkey", a zoo monkey into the backpack, the minder letting the human out. */
export async function zooLeg(log: Log): Promise<boolean> {
    const monkey = (): boolean => heldId(MM_OBJ.BACKPACK_MONKEY) > 0;
    const caged = (): boolean => inZooCage(here());
    if (!monkey()) {
        if (!caged()) {
            if (!(await walk(MM_TILE.zooMinder, 4, log, undefined, 900_000))) { log('Ardougne zoo was not reached'); return false; }
            if (!(await disguiseOn(log))) { log('the greegree would not go on in the zoo'); return false; }
            await talk(MINDER, log, caged, 60_000);
            if (!caged()) { log("the minder did not put the 'monkey' in the cage"); return false; }
            await Execution.delay(2000);
        }
        await disguiseOff(log);
        await wearAmulet();
        await talk(ZOO_MONKEY, log, monkey, 60_000);
        if (!monkey()) { log('no zoo monkey jumped into the backpack'); return false; }
    }
    if (caged()) {
        if (Inventory.free() === 0) await eatOne(true);
        await disguiseOff(log);
        await talk(MINDER, log, () => !caged(), 60_000);
        if (caged()) { log('the minder did not let the account out of the cage'); return false; }
    }
    return monkey();
}

/** Out of the zoo's cage: the minder lets only a human out. */
export async function leaveZooCage(log: Log): Promise<boolean> {
    if (!inZooCage(here())) return true;
    if (Inventory.free() === 0) await eatOne(true);
    await disguiseOff(log);
    await talk(MINDER, log, () => !inZooCage(here()), 60_000);
    return !inZooCage(here());
}

// Why: a human north of the divide has no walk back to Lumdo but the bridge, past the archers, while a monkey goes through the bamboo gate.

/** The place on the way home where a teleport is tried first, or null. */
export function teleportSpot(t: Tile | null, monkey: boolean): string | null {
    if (inArena(t) || inArenaBelow(t)) return "the demon's arena";
    if (inCrackCave(t)) return "the crack's cave";
    return northGround(t) && !monkey ? 'the village' : null;
}

// Why: no walk leaves the hangars, Crash Island or the atoll, so the way home is the quest's own chain: down from under the atoll, Lumdo, Waydar, the hangar's device.

/** From anywhere the quest strands the account, back to the mainland. */
export async function leaveIslands(log: Log): Promise<boolean> {
    // Why: a teleport destroys the backpack monkey.
    const captive = heldId(MM_OBJ.BACKPACK_MONKEY) > 0;
    let triedAt: string | null = null;
    const stop = onAtoll(here()) || inCrackCave(here()) ? keeper(log) : null;
    try {
        for (let hop = 0; hop < 14 && !stopped(); hop++) {
            const t = here();
            if (inZooCage(t)) {
                await leaveZooCage(log);
                continue;
            }
            if (!inAway(t)) return true;
            const spot = captive ? null : teleportSpot(t, disguised());
            if (t && spot && spot !== triedAt) {
                // Why: a click dropped in one place says nothing about the next, and Bonzara sends the account on to the village.
                triedAt = spot;
                log(`teleporting home from ${spot}`);
                await clearBoxes();
                await WalkOut.teleportOut(t, null, log);
                if (!inAway(here())) continue;
            }
            if (jailCellAt(t)) await unjail(log);
            else if (inThroneHall(t)) await leaveHall(log);
            else if (inAtollUnder(t)) await leaveUnder(log);
            else if (inCrackCave(t)) {
                if (await talk(BONZARA, log, () => !inCrackCave(here()))) await Execution.delayTicks(LANDING_TICKS);
            } else if (inAtoll(t)) {
                if (!inAtollSouth(t) && !(await crossSouth(log))) await Execution.delay(2000);
                if (inAtollSouth(here())) {
                    // Why: Lumdo takes no monkey aboard, while the ravine's archers shoot at anyone else, so the greegree comes off beside his boat (at the gate it cost a test account 40 hitpoints in four seconds).
                    if (disguised()) await walk(LUMDO_ATOLL.anchor, 3, log);
                    await disguiseOff(log);
                    await talk(LUMDO_ATOLL, log, () => inCrashIsland(here()), 60_000);
                }
            } else if (inCrashIsland(t)) await talk(WAYDAR_HOME, log, () => !inCrashIsland(here()), 60_000);
            else if (inHangar(t)) await leaveHangar(log);
            await clearBoxes();
        }
        return !inAway(here());
    } finally {
        await stop?.();
    }
}

/** Off the atoll now: a teleport, else the walk home. */
export async function offAtoll(why: string, log: Log): Promise<boolean> {
    if (heldId(MM_OBJ.BACKPACK_MONKEY) === 0 && (await teleportOff(null, why, log))) return true;
    return leaveIslands(log);
}

export { ATOLL_FOOD_FLOOR };
