import { actions, reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import type { DangerZoneRect } from '../../../../../event/webwalk/data/dangerZones.js';
import Tile from '../../../../../geometry/Tile.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { FreeHold } from '../../../../prayer/freeHold.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { WalkOut } from '../../exec/walkout.js';
import { clearBoxes, driveChoice, heldId } from '../../exec/prompts.js';
import { openDialogue, type NpcStop } from '../../exec/primitives.js';
import type { ProtectionKind, QuestPocket } from '../../engine/types.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import { PRAYER_POTION_IDS, PROTECTION_NAME, PROTECT_LEVEL, prayerUpkeep } from '../../prayer.js';
import { MM_GREEGREES, MM_OBJ, MM_TILE, inAtollUnder, inTempleBasement, inTrapDungeon, inTrapdoorBox, inVillage, onAtoll } from './areas.js';
import { EXIT_CAST, dosePoints, prayerDoses } from './kit.js';
import { BITE_TICKS, biteNow, eatLine, healing, turnBackAt, withoutPrayer } from './noPrayer.js';
import { archersAt, villageShots } from './quietWay.js';

export type Log = (m: string) => void;

/** A leg's end; 'later' is neither its success nor one of its failures. */
export type LegEnd = boolean | 'later';

export { heldId };

// Why: a spell, a jewellery rub or a spirit tree destroys the backpack monkey (content: `~post_tele_checks`), and the islands' walks must never hop off them, so every walk here is a pure walk.
export const PURE_WALK = {
    useTeleportCatalog: false as const,
    policy: { useTeleports: false as const, denyTransportNames: ['Spirit Tree'] }
};

/** The atoll's floor: a leg stops and the account teleports off under half its hitpoints, or under this many bites. */
export const ATOLL_FOOD_FLOOR = 4;
const ATOLL_FLOOR_PCT = 0.5;
/** The atoll's legs eat at this share of the hitpoints. */
export const ATOLL_EAT = 0.6;

export function here(): Tile | null {
    const t = Game.tile();
    return t ? new Tile(t.x, t.z, t.level) : null;
}

export function stopped(): boolean {
    return EventSignal.pending();
}

export function wornId(id: number): boolean {
    return Equipment.items().some(item => item.id === id);
}

export function disguised(): boolean {
    return Equipment.items().some(item => MM_GREEGREES.includes(item.id));
}

/** True for an account no protection prayer covers. */
export function prayerless(): boolean {
    const level = Skills.level('prayer');
    return level > 0 && withoutPrayer(level);
}

export function greegreeOwned(): boolean {
    return heldId(MM_OBJ.GREEGREE) > 0 || wornId(MM_OBJ.GREEGREE);
}

/** True for an account that meets the atoll's archers and guards with nothing but food. */
export function bareHuman(): boolean {
    return prayerless() && !greegreeOwned();
}

export function healingHeld(): number {
    return healing(heldId, Skills.level('hitpoints'));
}

/** The hitpoints left and all that the pack still heals. */
export function lifeLeft(): number {
    return Skills.effective('hitpoints') + healingHeld();
}

/** True when the pack pays for Varrock Teleport. */
export function castHeld(): boolean {
    return [...EXIT_CAST].every(([id, qty]) => heldId(id) >= qty);
}

export function foodHeld(): number {
    return QUEST_FOOD_ITEMS.reduce((sum, item) => sum + heldId(item.id), 0);
}

/** Walks without teleports or spirit trees; true once within `radius` of `dest`. */
export async function walk(dest: Tile, radius: number, log: Log, avoid?: readonly DangerZoneRect[], timeoutMs = 180_000): Promise<boolean> {
    const at = (): boolean => {
        const t = here();
        return t !== null && dest.distanceTo(t) <= radius;
    };
    if (at()) return true;
    await Traversal.walkResilient(dest, { radius, attempts: 3, timeoutMs, log, ...PURE_WALK, avoidZones: avoid });
    return at();
}

// Why: the walker cannot be told to stop when a knock-out lands, and its retries from inside a cell wake the jail guards, so the ravine and the warehouse use single scene clicks that a predicate ends.

/** One scene click towards `dest` (run on), waited on until `done` holds or the account stops; false when the tile is off the scene. */
export async function clickWalk(dest: Tile, done: () => boolean, ms: number): Promise<boolean> {
    const local = reader.toLocal(dest.x, dest.z);
    if (!local) return false;
    if (!Game.runEnabled() && Game.energy() > 1) actions.setRun(true);
    if (!actions.walkTo(local.lx, local.lz)) return false;
    let last = here();
    let moved = performance.now();
    return Execution.delayUntil(() => {
        if (done()) return true;
        const now = here();
        if (!now || !last || !now.equals(last)) moved = performance.now();
        last = now;
        return (now !== null && dest.distanceTo(now) === 0) || performance.now() - moved > 3000;
    }, ms);
}

export type ChainEnd = 'goal' | 'ended' | 'unmatched' | 'timeout';

// Why: a scripted chain has gaps with nothing open while the server sends the next page or runs a cutscene's delay, so a chain counts as ended only after `quietMs` with nothing open.

/** Answers prompts strictly (a menu none of `prefer` matches is left, never guessed at) until `expect` holds or the chain ends. */
export async function chain(prefer: string[], expect: (() => boolean) | null, log: Log, ms = 60_000, quietMs = 5000): Promise<ChainEnd> {
    const deadline = performance.now() + ms;
    let quiet = performance.now();
    while (performance.now() < deadline && !stopped()) {
        if (expect?.()) return 'goal';
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            if (!(await driveChoice(prefer, log))) {
                await clearBoxes();
                return expect?.() ? 'goal' : 'unmatched';
            }
            quiet = performance.now();
            continue;
        }
        if (performance.now() - quiet > quietMs) return expect?.() ? 'goal' : 'ended';
        if (prayerless()) quickBite();
        else await prayerUpkeep();
        await Execution.delayTicks(1);
    }
    return expect?.() ? 'goal' : 'timeout';
}

/** `chain` until `expect` holds; true once it does. */
export async function drive(prefer: string[], expect: () => boolean, log: Log, ms = 60_000): Promise<boolean> {
    const end = await chain(prefer, expect, log, ms);
    if (end !== 'goal') await clearBoxes();
    return end === 'goal';
}

/** `chain` to its end; false only on a menu none of `prefer` matches or a chain that never ended. */
export async function driveToEnd(prefer: string[], log: Log, ms = 60_000): Promise<boolean> {
    const end = await chain(prefer, null, log, ms);
    await clearBoxes();
    return end === 'ended';
}

/** Walk to a stop, open its talk and answer strictly until `expect` holds, or to the end of the chain without one. */
export async function talk(stop: NpcStop, log: Log, expect?: () => boolean, ms = 60_000): Promise<boolean> {
    if (expect?.()) return true;
    const near = Npcs.query().name(stop.npc).within(12).nearest();
    if (!near && !(await walk(stop.anchor, 4, log))) {
        log(`${stop.npc} at ${stop.anchor} was not reached`);
        return false;
    }
    if (!(await openDialogue(stop.npc, log))) {
        return false;
    }
    return expect ? drive(stop.prefer, expect, log, ms) : driveToEnd(stop.prefer, log, ms);
}

export function locNear(ids: readonly number[], near: WorldTile, radius: number): Loc | null {
    return Locs.query().where(l => ids.includes(l.id) && l.tile().level === near.level && l.tile().distanceTo(near) <= radius).nearest();
}

/** Click the nearest loc of `ids` by `near`, walking there first; true once the click was sent, with no wait after it. */
async function clickLoc(ids: readonly number[], op: string, near: Tile, radius: number, log: Log): Promise<boolean> {
    const t = here();
    if (!t || near.distanceTo(t) > radius) {
        if (!(await walk(near, 2, log))) {
            log(`loc ${ids.join('/')} at ${near} was not reached`);
            return false;
        }
    }
    const loc = locNear(ids, near, radius);
    if (!loc) {
        log(`no loc ${ids.join('/')} offering '${op}' near ${near}`);
        return false;
    }
    if (!(await loc.interact(op))) {
        log(`'${op}' on loc ${loc.id} was refused`);
        return false;
    }
    return true;
}

/** Operate the nearest loc of `ids` by `near`, walking there first; with `moved`, true once the account's tile satisfies it. */
export async function opLoc(ids: readonly number[], op: string, near: Tile, radius: number, log: Log, moved?: (t: Tile) => boolean, waitMs = 8000): Promise<boolean> {
    if (!(await clickLoc(ids, op, near, radius, log))) return false;
    if (!moved) {
        await Execution.delayTicks(3);
        return true;
    }
    if (!(await Execution.delayUntil(() => { const now = here(); return now !== null && moved(now); }, waitMs))) {
        log(`'${op}' on loc ${ids.join('/')} did not move the account (at ${here()})`);
        return false;
    }
    await Execution.delayTicks(2);
    await clearBoxes();
    return true;
}

/** Searches of one crate before the leg gives it up: two rounds of the four ticks between an archer's arrows. */
const SEARCHES = 8;
/** Searches that may bring no question at all. */
const SILENT_SEARCHES = 3;
/** The click walks up to the crate, and the question comes three ticks after that. */
const QUESTION_MS = 6000;

// Why: any blow closes the crates' question, an arrow a prayer stops too (npc_combat_ranged.rs2 `playerhit_n_ranged`), and an archer shoots every four ticks.
// Why: so a page is answered on the frame it shows, and a question that is gone is not waited for.

/** Takes one from the crate that was clicked; 'cut' when its question was closed before the item came. */
async function takeOne(got: () => boolean): Promise<'got' | 'cut' | 'silent'> {
    const asked = (): boolean => ChatDialog.isOpen() || ChatDialog.canContinue();
    if (!(await Execution.delayUntil(() => got() || asked(), QUESTION_MS))) return 'silent';
    const deadline = performance.now() + QUESTION_MS;
    while (!got() && performance.now() < deadline && !stopped()) {
        if (ChatDialog.canContinue()) {
            if (!(await ChatDialog.continue())) await Execution.delayTicks(1);
        } else if (ChatDialog.options().length > 0) {
            if (!(await ChatDialog.chooseOption('Yes'))) await Execution.delayTicks(1);
        } else if (!(await Execution.delayUntil(() => got() || ChatDialog.canContinue() || ChatDialog.options().length > 0, 600)) && !asked()) {
            break;
        }
    }
    return got() ? 'got' : 'cut';
}

// Why: a blow can also be the guards' knock-out into the jail, and the way back from there is the leg's, round the sleeping guard.

/** Search a crate whose "Do you wish to take one?" is answered Yes, until the item's count rises; cut short, it is searched again. */
export async function searchCrate(id: number, near: Tile, radius: number, itemId: number, log: Log): Promise<boolean> {
    if (Inventory.free() === 0) {
        log(`a full pack at the crate for ${itemId}`);
        return false;
    }
    const before = heldId(itemId);
    let silent = 0;
    for (let search = 0; search < SEARCHES && silent < SILENT_SEARCHES && !stopped(); search++) {
        // Why: the second search follows the arrow that ended the first at once, and each one after it starts a tick later, so no four begin at the same point between two arrows.
        const later = Math.max(search - 1, 0) % 4;
        if (later > 0) await Execution.delayTicks(later);
        if (!(await clickLoc([id], 'Search', near, radius, log))) return false;
        const end = await takeOne(() => heldId(itemId) > before);
        if (end === 'got') return true;
        if (end === 'silent') silent++;
        await clearBoxes();
        await Sustain.run();
        const t = here();
        if (!t || near.distanceTo(t) > radius) {
            log(`taken away from the crate for ${itemId} to ${t}`);
            return false;
        }
    }
    return false;
}

/** Eat one bite of the quest's food, worst first when `forSlot`; true once something was eaten. */
export async function eatOne(forSlot = false): Promise<boolean> {
    const order = forSlot ? [...QUEST_FOOD_ITEMS].reverse() : QUEST_FOOD_ITEMS;
    for (const food of order) {
        const item = Inventory.items().find(i => i.id === food.id);
        if (!item) continue;
        const before = Inventory.used();
        if (await item.interact('Eat')) {
            await Execution.delayUntil(() => Inventory.used() < before, 2400);
            return true;
        }
    }
    return false;
}

let bittenAt = -BITE_TICKS;

// Why: food neither holds the player nor ends its walk, but any bite shuts an open dialogue, so one that would only be thrifty waits for the talk's end.

/** Sends one bite without waiting for it, when the server takes one and the hitpoints call for it; true when it was sent. */
export function quickBite(line?: number): boolean {
    const t = here();
    const tick = Game.tick();
    if (!t || (tick >= bittenAt && tick < bittenAt + BITE_TICKS)) return false;
    const hp = Skills.effective('hitpoints');
    const maxHp = Skills.level('hitpoints');
    const least = line ?? eatLine(t, maxHp, disguised(), inVillage(t) ? archersAt(villageShots(), t) : 0);
    if ((ChatDialog.isOpen() || ChatDialog.canContinue()) && hp > least) return false;
    const foods = Inventory.items().filter(item => QUEST_FOOD_ITEMS.some(food => food.id === item.id)).map(item => ({ item, heal: foodHealAmount(item.name ?? '') }));
    const bite = biteNow(foods, hp, maxHp, least);
    if (!bite) return false;
    bittenAt = tick;
    void bite.item.interact('Eat');
    return true;
}

/** Prayer potion doses in the pack. */
export function heldDoses(): number {
    return prayerDoses(new Map(PRAYER_POTION_IDS.map(id => [id, heldId(id)])));
}

/** What a Drink click did: the bar rose, the dose left the pack with its points still to come, or nothing. */
export function sipOutcome(points: number, pointsNow: number, doses: number, dosesNow: number): 'drank' | 'taken' | 'dropped' {
    if (pointsNow > points) return 'drank';
    return dosesNow < doses ? 'taken' : 'dropped';
}

// Why: a potion delays the player (consume_effects.rs2 p_delay), and the server drops every click on an item or a prayer it reads in the two ticks after.

/** Drink a prayer dose when the bar has room for one (`topUp`) or is down to `at` points; true when one was drunk. */
export async function sipPrayer(topUp: boolean, at = 10): Promise<boolean> {
    const points = Prayer.points();
    if (topUp ? Prayer.max() - points < dosePoints(Prayer.max()) : points > at) return false;
    const doses = heldDoses();
    const outcome = (): ReturnType<typeof sipOutcome> => sipOutcome(points, Prayer.points(), doses, heldDoses());
    for (let click = 0; click < 3 && outcome() === 'dropped'; click++) {
        const dose = Inventory.items().find(item => PRAYER_POTION_IDS.includes(item.id));
        if (!dose || !(await dose.interact('Drink'))) return false;
        await Execution.delayUntil(() => outcome() !== 'dropped', 1800);
    }
    if (outcome() === 'dropped' || !(await Execution.delayUntil(() => outcome() === 'drank', 3000))) return false;
    await Execution.delayTicks(2);
    return true;
}

// Why: a prayer click behind a leftover dialogue or in a dose's delay is dropped without a word, so it is sent again a tick after the 2 s `Prayer.set` waits.

/** Raise a protection prayer and confirm the server took it. */
export async function protect(kind: ProtectionKind, log: Log): Promise<boolean> {
    const name = PROTECTION_NAME[kind];
    for (let click = 0; click < 3; click++) {
        if (FreeHold.up(name)) return true;
        if (Prayer.max() < PROTECT_LEVEL[kind]) return false;
        if (Prayer.points() <= 0 && !(await sipPrayer(false))) {
            log(`${name}: no prayer points and no dose`);
            return false;
        }
        await Modals.closeIfOpen();
        await Prayer.set(name, true);
        if (await Execution.delayUntil(() => Prayer.active(name), 600)) return true;
    }
    return Prayer.active(name);
}

export async function unprotect(kind: ProtectionKind): Promise<void> {
    if (Prayer.active(PROTECTION_NAME[kind])) await Prayer.set(PROTECTION_NAME[kind], false);
}

/** The protection a human wants where it stands: Melee among the temple's and the dungeon's guards, Missiles under the village's archers. */
export function protectionAt(t: WorldTile | null): ProtectionKind | null {
    if (!t || disguised()) return null;
    if (inTrapDungeon(t) || inTempleBasement(t) || inTrapdoorBox(t)) return 'melee';
    if (inVillage(t)) return 'missiles';
    return null;
}

/** Tiles from either end of the trap dungeon's walk within which its clicks are on a ladder or on Zooknock. */
const ENDS = 10;

/** Between the trap dungeon's two ends, where every click is a plain walk and a press on the prayer costs none of them. */
export function inCorridor(t: WorldTile | null): boolean {
    return t !== null && inTrapDungeon(t) && MM_TILE.ladderUp.distanceTo(t) > ENDS && MM_TILE.zooknock.distanceTo(t) > ENDS;
}

// Why: the walker runs `Sustain` every step, so the keeper rides on it: food at 60%, the zone's protection up and drunk for, chained to the host's own upkeep.
// Why: the trap dungeon's walk is some 1,100 ticks there and back, and Protect from Melee held plainly over it is 225 points.

/** Hold the atoll's upkeep for a leg; the returned function ends it. */
export function keeper(log: Log): () => Promise<void> {
    const host = Sustain.hook;
    if (prayerless()) {
        Sustain.set(async () => { quickBite(); });
        return async () => Sustain.set(host);
    }
    let current: ProtectionKind | null = null;
    FreeHold.start(PROTECTION_NAME.melee, { quiet: () => !inCorridor(here()) });
    Sustain.set(async () => {
        if (host) await host();
        if (Skills.hpFraction() < ATOLL_EAT) await eatOne();
        const want = protectionAt(here());
        if (current && current !== want) await unprotect(current);
        current = want;
        if (want && Prayer.max() >= PROTECT_LEVEL[want]) {
            if (Prayer.points() <= 10) await sipPrayer(false);
            if (!FreeHold.up(PROTECTION_NAME[want])) await protect(want, log);
        }
    });
    return async () => {
        Sustain.set(host);
        await FreeHold.end();
        if (current) await unprotect(current);
    };
}

/** Why the account must leave the atoll now, or null: under half its hitpoints after a bite, or under the food floor. */
export function atollFloor(): string | null {
    const t = here();
    if (!t || !onAtoll(t)) return null;
    if (bareHuman()) return lifeLeft() < turnBackAt(t) ? `${lifeLeft()} hitpoints and healing left, under the ${turnBackAt(t)} a human without prayer goes on with` : null;
    const food = foodHeld();
    if (Skills.hpFraction() < ATOLL_FLOOR_PCT && food === 0) return `${Math.round(Skills.hpFraction() * 100)}% hitpoints and no food`;
    if (food < ATOLL_FOOD_FLOOR) return `${food} bites of food left, under ${ATOLL_FOOD_FLOOR}`;
    return null;
}

/** Put on the M'speak amulet when the pack holds it. */
export async function wearAmulet(): Promise<void> {
    if (heldId(MM_OBJ.AMULET) > 0) await Equipment.equipById(MM_OBJ.AMULET);
}

/** Put on the M'speak amulet and wield the Karamjan greegree (only on or under the atoll and in the zoo); true once wielded. */
export async function disguiseOn(log: Log): Promise<boolean> {
    if (heldId(MM_OBJ.AMULET) > 0) await Equipment.equipById(MM_OBJ.AMULET);
    if (wornId(MM_OBJ.GREEGREE)) return true;
    if (heldId(MM_OBJ.GREEGREE) === 0) return false;
    // Why: a greegree's option reads Hold (quest_mm.obj, iop2), which the equipment helper does not look for.
    const hold = async (): Promise<boolean> => {
        await Inventory.items().find(item => item.id === MM_OBJ.GREEGREE)?.interact('Hold');
        return Execution.delayUntil(() => wornId(MM_OBJ.GREEGREE), 3000);
    };
    for (let attempt = 0; attempt < 3; attempt++) {
        if (await hold()) {
            await Execution.delayTicks(2);
            return true;
        }
        // Why: "You cannot use this whilst in combat." holds for 10 ticks after the last blow.
        log('the greegree would not go on: waiting out combat');
        await Execution.delay(6000);
    }
    return wornId(MM_OBJ.GREEGREE);
}

/** Put a worn item back in the pack, eating for a slot when the pack is full (a full pack drops it); true once it is off. */
export async function takeOff(id: number, log: Log): Promise<boolean> {
    const item = Equipment.items().find(worn => worn.id === id);
    if (!item?.name) return true;
    if (Inventory.free() === 0) await eatOne(true);
    if (Inventory.free() > 0 && (await Equipment.unequip(item.name))) return true;
    log(`${item.name} would not come off`);
    return false;
}

/** Put any greegree back in the pack. */
export async function disguiseOff(log: Log): Promise<void> {
    for (const id of MM_GREEGREES) await takeOff(id, log);
}

/** Teleport off the atoll by whatever the pack pays for; true once off it. */
export async function teleportOff(pocket: QuestPocket | null, why: string, log: Log): Promise<boolean> {
    const from = Game.tile();
    if (!from || !onAtoll(from)) return true;
    log(`teleporting off Ape Atoll: ${why}`);
    if (ChatDialog.isOpen() || ChatDialog.canContinue()) await clearBoxes();
    // Why: a random event or a blow's box can eat the cast, and the walk home through the village kills an account without prayer that could cast again.
    for (let cast = 0; cast < 3 && onAtoll(here()) && !stopped() && (cast === 0 || (prayerless() && castHeld())); cast++) {
        await WalkOut.teleportOut(here() ?? from, pocket, log);
    }
    return !onAtoll(here());
}

export function underAtoll(): boolean {
    return inAtollUnder(here());
}
