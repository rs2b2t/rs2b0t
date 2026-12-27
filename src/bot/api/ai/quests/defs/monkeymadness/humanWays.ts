import { actions, reader } from '../../../../../adapter/ClientAdapter.js';
import { Navigator } from '../../../../../event/webwalk/Navigator.js';
import Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { clearBoxes } from '../../exec/prompts.js';
import { MM_LOC, MM_OBJ, MM_TILE, inAtoll, inJail, inTempleBasement, inTrapDungeon, inTrapdoorBox, inVillage, jailCellAt } from './areas.js';
import { PURE_WALK, atollFloor, castHeld, clickWalk, healingHeld, heldId, here, lifeLeft, locNear, quickBite, stopped, walk, type Log } from './live.js';
import { POCKET_HEALING, Pocket, RAVINE_WAY, pocketLost, ravineLeast, ravineStep } from './noPrayer.js';
import { archersAt, clickAhead, coverOf, quietWay, villageShots, type Shots } from './quietWay.js';

// Why: a leg of an account without prayer lives by its bites, so each of its waits looks once a tick and bites through `Sustain`, which the leg's keeper holds.

/** Waits up to `ms` for `done`, eating as it goes; true once it holds. */
async function until(done: () => boolean, ms: number): Promise<boolean> {
    const deadline = performance.now() + ms;
    while (!done() && !stopped() && performance.now() < deadline) {
        await Sustain.run();
        Execution.noteProgress();
        await Execution.delayTicks(1);
    }
    return done();
}

function hp(): number {
    return Skills.effective('hitpoints');
}

// Why: the trap dungeon's roof falls on the resting too, two hitpoints at a time, and a walk through the skeletons without energy costs twice what a run does.

/** Waits for run energy where nothing hunts; the healing left ends it once it calls for the way home. */
async function breathe(energy: number, ms: number, log: Log): Promise<void> {
    if (Game.energy() >= energy) return;
    log(`resting for run energy (${Game.energy()}% of ${energy}%)`);
    await until(() => Game.energy() >= energy || atollFloor() !== null, ms);
}
/** True at this share of the hitpoints, or once the food is gone; short of it it takes a bite, whatever that spills. */
function fed(share: number): boolean {
    if (Skills.hpFraction() >= share || healingHeld() === 0) return true;
    quickBite(Math.ceil(Skills.level('hitpoints') * share) - 1);
    return false;
}

/** The jail is left with this share of the hitpoints, and this much run energy. */
const JAIL_FIT = 0.85;
const JAIL_ENERGY = 20;

/** In the cell: eaten up and rested for the run past the archers. */
export function jailFit(): Promise<boolean> {
    return until(() => fed(JAIL_FIT) && Game.energy() >= JAIL_ENERGY, 90_000);
}

const RAVINE_MS = 8 * 60_000;

/** The ravine without a prayer: in one or two archers' sight until one of them knocks the account out; null once in the cell. */
export async function ravineBare(log: Log): Promise<string | null> {
    log("into the village the human way without a prayer: the ravine archers' knock-out, a few arrows at a time");
    const caught = (): boolean => jailCellAt(here()) !== null;
    const spent = (): boolean => lifeLeft() < ravineLeast(castHeld());
    const start = performance.now();
    let at = 0;
    let since = start;
    let arrow = start;
    let last = hp();
    while (!caught() && !stopped() && performance.now() - start < RAVINE_MS) {
        if (!inAtoll(here())) return `off the atoll (at ${here()})`;
        if (spent()) return `the ravine wait given up with ${lifeLeft()} hitpoints and healing left`;
        await Sustain.run();
        const now = performance.now();
        if (hp() < last) arrow = now;
        last = hp();
        const next = ravineStep(at, now - since, now - arrow, last, Skills.level('hitpoints'));
        if (next !== at) {
            at = next;
            since = now;
        }
        const stand = RAVINE_WAY[at]!;
        const t = here();
        if (t && stand.distanceTo(t) > 12) await walk(stand, 0, log, undefined, 60_000);
        else if (t && !stand.equals(t)) await clickWalk(stand, caught, 4000);
        else {
            Execution.noteProgress();
            await Execution.delayTicks(1);
        }
    }
    if (!caught()) return 'no knock-out in the ravine';
    await Execution.delay(2000);
    await clearBoxes();
    return null;
}

const HURT = 0.85;
const COVER_MS = 25_000;
const WAY_MS = 3 * 60_000;
const CLICK_AHEAD = 8;
const OFF_WAY = 3;

function nearestOn(way: readonly Tile[], from: number, t: Tile): number {
    let best = from;
    for (let i = from; i < Math.min(way.length, from + 14); i++) if (way[i]!.distanceTo(t) < way[best]!.distanceTo(t)) best = i;
    return best;
}

/** Runs a planned way to its end; false when it is left, blocked or `done` ends it first. */
async function follow(way: readonly Tile[], done: () => boolean): Promise<boolean> {
    const end = way[way.length - 1]!;
    const deadline = performance.now() + WAY_MS;
    let at = 0;
    let clicked = 0;
    let still = 0;
    let last: Tile | null = null;
    while (!stopped() && !done() && performance.now() < deadline) {
        const t = here();
        if (!t) return false;
        if (t.equals(end)) return true;
        at = nearestOn(way, at, t);
        if (way[at]!.distanceTo(t) > OFF_WAY) return false;
        still = last && t.equals(last) ? still + 1 : 0;
        if (still >= 12) return false;
        if (clicked <= at + 2 || still === 2 || still === 6) {
            if (!Game.runEnabled() && Game.energy() > 1) actions.setRun(true);
            clicked = clickAhead(way, at, CLICK_AHEAD);
            const local = reader.toLocal(way[clicked]!.x, way[clicked]!.z);
            if (!local || !actions.walkTo(local.lx, local.lz)) return false;
        }
        last = t;
        await Sustain.run();
        await Execution.delayTicks(1);
    }
    return here()?.equals(end) ?? false;
}

/** To a tile of the village by the way fewest archers see, a hurt account eating at its last cover first; true once within `radius`. */
export async function quietTo(dest: Tile, radius: number, log: Log): Promise<boolean> {
    const at = (): boolean => (here()?.distanceTo(dest) ?? 99) <= radius;
    for (let attempt = 0; attempt < 3 && !at() && !stopped(); attempt++) {
        const from = here();
        if (!from || inJail(from) && jailCellAt(from) || !inVillage(from)) return false;
        const shots: Shots = villageShots();
        const way = quietWay(from, dest, shots, attempt === 0) ?? quietWay(from, dest, shots, false);
        if (!way) return walk(dest, radius, log);
        const jailed = (): boolean => jailCellAt(here()) !== null;
        const cover = coverOf(way, shots);
        if (Skills.hpFraction() < HURT && healingHeld() > 0 && archersAt(shots, way[cover]!) === 0) {
            if (cover > 0 && !(await follow(way.slice(0, cover + 1), jailed))) continue;
            let last = hp();
            await until(() => {
                // Why: hitpoints over the base run off one at a time, and that is no arrow.
                const struck = hp() < last - 1;
                last = hp();
                return struck || jailed() || fed(HURT);
            }, COVER_MS);
            await follow(way.slice(cover), () => jailed() || at());
        } else await follow(way, () => jailed() || at());
        if (jailed()) return false;
    }
    return at();
}

/** No spider, zombie or skeleton of the trap dungeon reaches it. */
const DUNGEON_REST = new Tile(2753, 9132, 0);
const BEACH_ENERGY = 75;
/** Minutes on that tile cost a hitpoint or two, the walk past the skeletons without energy a dozen each. */
const DUNGEON_ENERGY = 90;
const REST_MS = 8 * 60_000;
/** The most that is walked between two looks at the healing left. */
const SECTION = 15;

/** On the beach by Lumdo, where nothing hunts: rested for the run through the trap dungeon. */
export async function restOnBeach(log: Log): Promise<void> {
    if ((here()?.distanceTo(MM_TILE.atollLumdo) ?? 99) <= 12) await breathe(BEACH_ENERGY, REST_MS, log);
}

/** The trap dungeon's walk in sections, each of which it may turn back after; null once by Zooknock. */
export async function dungeonBare(fresh: boolean, log: Log): Promise<string | null> {
    if (fresh) {
        if (!(await sections(DUNGEON_REST, 0, log))) return atollFloor() ?? `the trap dungeon's walk ended at ${here()}`;
        await breathe(DUNGEON_ENERGY, REST_MS, log);
    }
    return (await sections(MM_TILE.zooknock, 3, log)) ? null : atollFloor() ?? `the trap dungeon's walk ended at ${here()}`;
}

async function sections(dest: Tile, radius: number, log: Log): Promise<boolean> {
    const from = here();
    if (!from) return false;
    const plan = await Navigator.findPath(from, dest, PURE_WALK);
    let last = from;
    let run = 0;
    for (const { x, z, level } of plan.ok ? plan.waypoints : []) {
        const next = new Tile(x, z, level);
        run += next.distanceTo(last);
        last = next;
        if (run < SECTION) continue;
        run = 0;
        if (!(await walk(next, 3, log)) || atollFloor() || !inTrapDungeon(here())) return false;
    }
    return walk(dest, radius, log);
}

// Why: the way over the temple's ground ends among seven guards, while the trapdoor's stand is also the foot of a ladder from the roof, a pocket only two of them reach.

const LADDER = 4772;
const LADDER_TOP = 4778;
/** The one stand of the ladder west of the temple, on both floors, and the ladder. */
export const ROOF_STAND = new Tile(2793, 2773, 0);
const ROOF_LADDER = new Tile(2794, 2773, 0);
const POCKET_LADDER = new Tile(2805, 2785, 1);
const FLAME_STAND = new Tile(2811, 9208, 0);
const ROOF_EAT_MS = 45_000;
const POCKET_MS = 50_000;

/** Climbs a ladder from its stand; true the moment the account is on the other floor. */
async function climb(id: number, op: string, at: Tile, level: number): Promise<boolean> {
    const there = (): boolean => here()?.level === level;
    await clearBoxes();
    for (let click = 0; click < 4 && !there() && !stopped(); click++) {
        await locNear([id], at, 1)?.interact(op);
        await Execution.delayUntil(there, 5000);
    }
    return there();
}

/** Plays the trapdoor's stand; null once in the basement. */
async function pocket(): Promise<string | null> {
    const play = new Pocket();
    const deadline = performance.now() + POCKET_MS;
    let last = hp();
    while (performance.now() < deadline && !stopped()) {
        const t = here();
        if (inTempleBasement(t)) return null;
        if (!t || !inTrapdoorBox(t)) return `out of the trapdoor's pocket at ${t}`;
        const now = hp();
        if (!t.equals(MM_TILE.templeTrapStand)) {
            quickBite();
            await clickWalk(MM_TILE.templeTrapStand, () => inTempleBasement(here()), 1200);
            last = hp();
            continue;
        }
        if (castHeld() && pocketLost(now, Skills.level('hitpoints'), healingHeld())) return 'the food is gone';
        const open = locNear([MM_LOC.TEMPLE_TRAPDOOR_OPEN], MM_TILE.templeTrapdoor, 1);
        const act = play.next({ tick: Game.tick(), hp: now, maxHp: Skills.level('hitpoints'), struck: now < last, open: open !== null, food: healingHeld() > 0 });
        last = now;
        if (act.bite) quickBite(Skills.level('hitpoints') - 1);
        if (act.click) void (open ?? locNear([MM_LOC.TEMPLE_TRAPDOOR], MM_TILE.templeTrapdoor, 1))?.interact(act.click);
        await Execution.delayTicks(1);
    }
    return inTempleBasement(here()) ? null : "fifty seconds in the trapdoor's pocket";
}

/** From the foot of the ladder west of the temple over its roof into the basement; null once there. */
export async function templeByRoof(log: Log): Promise<string | null> {
    if (here()?.level === 0 && !(await climb(LADDER, 'Climb-up', ROOF_LADDER, 1))) return `the ladder west of the temple was not climbed (at ${here()})`;
    const above = new Tile(MM_TILE.templeTrapStand.x, MM_TILE.templeTrapStand.z, 1);
    for (let click = 0; click < 6 && !here()?.equals(above); click++) await clickWalk(above, () => here()?.level !== 1, 8000);
    if (!here()?.equals(above)) return `the temple's roof was not crossed (at ${here()})`;
    const maxHp = Skills.level('hitpoints');
    await until(() => {
        quickBite(maxHp - 4);
        return hp() > maxHp - 4 || healingHeld() === 0;
    }, ROOF_EAT_MS);
    if (castHeld() && healingHeld() < POCKET_HEALING) return `the temple's roof with ${healingHeld()} healing, and the trapdoor's guards take ${POCKET_HEALING}`;
    log(`the temple's roof: down to the trapdoor with ${hp()}/${maxHp} hitpoints and ${healingHeld()} healing`);
    if (!(await climb(LADDER_TOP, 'Climb-down', POCKET_LADDER, 0))) return 'the ladder over the trapdoor was not climbed';
    const why = await pocket();
    log(`the trapdoor's pocket: ${why ?? 'down'} with ${hp()}/${maxHp} hitpoints and ${healingHeld()} healing`);
    return why;
}

/** Out of the basement by teleport with this share of the hitpoints, as nothing can be eaten through the cast. */
const CAST_FIT = 0.7;
const FLAMES_MS = 15_000;

// Why: the server drops every click for some five ticks of the landing and the scene is not there for the first of them, while three zombies strike whoever stays at its foot.

/** The enchanted bar on the Wall of flame, each click sent again until the server took one. */
export async function flamesBare(log: Log): Promise<boolean> {
    const smithed = (): boolean => heldId(MM_OBJ.AMULET_UNSTRUNG) > 0;
    const there = (): boolean => here()?.equals(FLAME_STAND) ?? false;
    let last: Tile | null = null;
    await until(() => {
        const t = here();
        const still = t !== null && last !== null && t.equals(last);
        last = t;
        const local = still ? reader.toLocal(FLAME_STAND.x, FLAME_STAND.z) : null;
        if (local && !there()) actions.walkTo(local.lx, local.lz);
        return there() || !inTempleBasement(t);
    }, FLAMES_MS);
    for (let use = 0; use < 6 && !smithed() && inTempleBasement(here()) && !stopped(); use++) {
        const fire = locNear([MM_LOC.FIREWALL, MM_LOC.FIREWALL_DIAGONAL], FLAME_STAND, 4);
        const bar = Inventory.items().find(item => item.id === MM_OBJ.ENCHANTED_BAR);
        if (!fire || !bar) log(`no ${fire ? 'enchanted bar in the pack' : `Wall of flame near ${here()}`}`);
        else await bar.useOn(fire);
        await until(smithed, 3000);
    }
    if (inTempleBasement(here())) await until(() => fed(CAST_FIT), 8000);
    return smithed();
}
