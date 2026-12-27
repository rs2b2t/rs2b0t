import type Tile from '../../../../../geometry/Tile.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Input } from '../../../../../input/Input.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { opIndex } from '../../../../model/Interactable.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { FreeHold } from '../../../../prayer/freeHold.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { clearBoxes } from '../../exec/prompts.js';
import { WalkOut } from '../../exec/walkout.js';
import { PROTECTION_NAME } from '../../prayer.js';
import { MM_NPC, MM_OBJ, MM_STAGE, inArena } from './areas.js';
import { DEMON_ARROWS, DEMON_HP, SPARE_DOSES, bestArm, comesOff, demonDoses, killTicks, repriced, shotsPaid, type DemonArm } from './demonShot.js';
import { readMonkeyMadnessProgress } from './journal.js';
import { dosePoints } from './kit.js';
import {
    clickWalk, disguiseOff, eatOne, heldDoses, heldId, here, protect, sipPrayer, stopped, takeOff, unprotect, wornId, type LegEnd, type Log
} from './live.js';

// Why: the demon casts a wave every 4 ticks, up to 31 and 0 under Protect from Magic decided on the cast's tick, and inside 2 tiles half its blows are melee the prayer does not stop (mm_demon.rs2 mm_demon_attack).

const TICK_MS = 600;
const WAVE_MAX = 31;
/** What may already be in flight when the account leaves. */
const TWO_WAVES = 2 * WAVE_MAX;
/** Ticks from one bite to the next one the server takes (consume.rs2 `%eat_delay`). */
const BITE_TICKS = 3;
/** A minute under the demon's and the squad's 20 minutes. */
const FIGHT_MS = 19 * 60_000;
/** One dropped click on the prayer, which is waited on for 2 s; a second one ends the fight. */
const PRAYER_OFF_GRACE_MS = 2500;
/** The attack goes out again every few ticks, so none leaving for this long is one the server refuses. */
const IDLE_MS = 45_000;
/** Garkor's line brings the demon within seconds of the arrival. */
const NO_SHOW_MS = 45_000;
/** A dose goes in at a minute of held prayer left. */
const DRINK_AT = 20;
/** Leave with no doses at this many points, while the prayer still holds. */
const EXIT_POINTS = 20;
/** Out of its melee: the demon's centre is kept more than this many tiles off. */
const MELEE_REACH = 3;
/** The bow tab's Rapid, `%com_mode` 1. */
const RAPID = 1;
/** Ticks from the sigil's Wear to its teleport, and two spare. */
const SIGIL_TICKS = 12;
const ARENA_TAKEN_MS = 3 * 60_000;

// Why: only the Wear of a sigil in the pack starts its teleport (mm_demon.rs2 opheld2), and the one worn on an earlier visit stays on until it is taken off.

/** What the sigil needs next: its Wear, to come off first, or to be found. */
export function sigilStep(held: number, worn: boolean): 'wear' | 'take off' | 'missing' {
    if (held > 0) return 'wear';
    return worn ? 'take off' : 'missing';
}

/** Puts a sigil worn on an earlier visit back in the pack, once any teleport of its own is past. */
export async function sigilOff(log: Log): Promise<boolean> {
    if (await Execution.delayUntilTicks(() => inArena(here()), SIGIL_TICKS)) return true;
    return takeOff(MM_OBJ.SIGIL, log);
}

/** Puts the arrows in the quiver back in the pack, the only place the kit can count them. */
export async function arrowsOff(log: Log): Promise<boolean> {
    const arrow = DEMON_ARROWS.find(({ id }) => wornId(id));
    return arrow === undefined || takeOff(arrow.id, log);
}

// Why: under the prayer the waves do nothing, so an account two of them could kill still fights, and leaves at the first hit a bite does not mend.

/** The hitpoints at or under which the account leaves the arena, and does not enter it. */
export function demonLeaveAt(maxHp: number): number {
    return Math.min(TWO_WAVES, maxHp - 1);
}

/** The hitpoints at or under which it eats, before the sigil and in the arena: over the leave line while the maximum allows it. */
export function demonEatAt(maxHp: number): number {
    return Math.min(Math.max(maxHp - 20, TWO_WAVES + 5), maxHp - 1);
}

export interface DemonReading {
    hp: number;
    maxHp: number;
    points: number;
    doses: number;
    prayerOffMs: number;
    /** Arrows in the quiver, or casts the runes pay for. */
    shots: number;
    fightMs: number;
    /** The demon in view and no shot leaving. */
    idleMs: number;
    /** Since the first shot, and what the whole kill was priced at. */
    shootingMs: number;
    pricedMs: number;
    demonHp: number;
    demonHpSeen: boolean;
}

/** Why the account leaves the arena now, or null to fight on. */
export function demonLeave(r: DemonReading): string | null {
    const demon = `the demon at ${r.demonHp}/${DEMON_HP}`;
    if (r.hp > 0 && r.hp <= demonLeaveAt(r.maxHp)) return `${r.hp}/${r.maxHp} hitpoints, at or under the leave line ${demonLeaveAt(r.maxHp)}`;
    if (r.points <= 0) return `the prayer bar is empty: its waves hit up to ${WAVE_MAX} unprotected`;
    if (r.prayerOffMs > PRAYER_OFF_GRACE_MS) return `Protect from Magic has read off for ${Math.round(r.prayerOffMs)} ms with ${r.points} points`;
    if (r.doses <= 0 && r.points <= EXIT_POINTS) return `no prayer potion dose left and ${r.points} points: leaving while the prayer holds`;
    if (r.shots <= 0) return `the last shot is gone and ${demon}`;
    if (r.fightMs >= FIGHT_MS) return "the demon's and the squad's 20 minutes are nearly up";
    if (r.idleMs >= IDLE_MS) return `no shot has left for ${Math.round(r.idleMs / 1000)} seconds with the demon in view`;
    if (r.shootingMs >= 2 * r.pricedMs && (!r.demonHpSeen || r.demonHp * 2 > DEMON_HP)) return `twice the time the kill was priced at and ${demon}`;
    return null;
}

/** The pre-sigil check: Protect from Magic, the bar topped up, the doses, a teleport spell paid for, the hitpoints over the leave line. */
export function demonReady(level: number, points: number, doses: number, wantDoses: number, hp: number, maxHp: number, exit: boolean): string | null {
    if (level < 37) return `Prayer ${level}, under Protect from Magic's 37`;
    if (points < level - dosePoints(level)) return `the prayer bar is at ${points} of ${level} before the sigil`;
    if (doses < wantDoses) return `${doses} prayer potion doses, the fight wants ${wantDoses}`;
    if (!exit) return 'no teleport spell paid for (the demon\'s every cast shuts a jewellery rub\'s menu)';
    if (hp <= demonLeaveAt(maxHp)) return `${hp}/${maxHp} hitpoints, at or under the arena's leave line ${demonLeaveAt(maxHp)}`;
    return null;
}

/** True when the pack pays for a standard-book teleport the account can cast. */
export function spellTeleportPaid(magic: number, count: (id: number) => number): boolean {
    const law = count(563) >= 1;
    const air = count(556);
    return law && ((magic >= 25 && air >= 3 && count(554) >= 1) || (magic >= 31 && air >= 3 && count(557) >= 1)
        || (magic >= 37 && air >= 3 && count(555) >= 1) || (magic >= 45 && air >= 5));
}

/** The account's own demon of those in view, nearest first: the one facing it, else one facing no other player, never one refused as another's. */
export function ownDemon<T extends Pick<Npc, 'index' | 'targetsMe' | 'targetsAnotherPlayer'>>(demons: readonly T[], refused: ReadonlySet<number>): T | null {
    const free = demons.filter(demon => !refused.has(demon.index));
    return free.find(demon => demon.targetsMe()) ?? free.find(demon => !demon.targetsAnotherPlayer()) ?? null;
}

/** What `looks` in a row without the demon mean: a lag, its death, or that the account was moved to another corner. */
export function demonGone(met: boolean, looks: number, demonHp: number, maxHit: number): 'lag' | 'dead' | 'moved' {
    if (!met || looks < 4) return 'lag';
    return demonHp <= maxHit ? 'dead' : 'moved';
}

// Why: one Attack keeps a bow shooting until a drink, a bite or a walk stops it, while each cast is a click of its own.

/** True when the attack is to be sent: at first, for each next cast, and after a shot's ticks and three over without one. */
export function attackDue(arm: Pick<DemonArm, 'spell' | 'every'>, now: number, lastClick: number, lastShot: number): boolean {
    if (lastClick === 0) return true;
    if (arm.spell && lastShot > lastClick) return now - lastShot >= (arm.every - 1) * TICK_MS;
    return now - Math.max(lastClick, lastShot) > (arm.every + 3) * TICK_MS;
}

/** The tile 5 off `from`, straight away from the demon's centre. */
export function stepOff(from: Tile, centre: Tile): Tile {
    const dx = Math.sign(from.x - centre.x);
    const dz = Math.sign(from.z - centre.z);
    return from.translate(dx === 0 && dz === 0 ? 5 : 5 * dx, 5 * dz);
}

export function wornIds(): Set<number> {
    return new Set(Equipment.items().map(item => item.id));
}

function wornCount(id: number): number {
    return Equipment.items().find(item => item.id === id)?.count ?? 0;
}

export function carried(id: number): number {
    return heldId(id) + wornCount(id);
}

function carriedArm(count: (id: number) => number): DemonArm | null {
    return bestArm({ ranged: Skills.level('ranged'), magic: Skills.level('magic'), attack: Skills.level('attack') }, wornIds(), count);
}

function shotsLeft(arm: DemonArm): number {
    return shotsPaid(arm, arm.arrow === undefined ? heldId : wornCount);
}

// Why: `Equipment.equipById` is content once the kind is worn, and a loose stack joins the arrows in the quiver only when it is worn too.

async function loadQuiver(id: number): Promise<void> {
    for (let click = 0; click < 3 && heldId(id) > 0; click++) {
        await Inventory.items().find(item => item.id === id)?.interact('Wield');
        await Execution.delayUntil(() => heldId(id) === 0, 3000);
    }
}

// Why: a bow starts on the last weapon's style, whose third is its Longrange (player_combat_stat.rs2), and the arrows and the doses are priced on Rapid.

async function setRapid(): Promise<boolean> {
    for (let click = 0; click < 5 && Game.combatMode() !== RAPID; click++) {
        Game.setCombatMode(RAPID);
        await Execution.delayUntil(() => Game.combatMode() === RAPID, 2000);
    }
    return Game.combatMode() === RAPID;
}

/** Takes off what costs the arm accuracy, puts it on and a bow to Rapid; the arm priced with what is then worn, or null. */
export async function dress(arm: DemonArm, log: Log): Promise<DemonArm | null> {
    for (const id of comesOff(arm, wornIds())) await takeOff(id, log);
    if (arm.arrow !== undefined) await loadQuiver(arm.arrow);
    if (arm.wield !== undefined) {
        for (let click = 0; click < 2 && !wornId(arm.wield); click++) await Equipment.equipById(arm.wield);
        if (!wornId(arm.wield)) {
            log(`${arm.name}: it would not go on`);
            return null;
        }
    }
    // Why: each wave turns a bow back on the demon, and would run a caster into its melee.
    Game.setAutoRetaliate(arm.arrow !== undefined);
    if (arm.arrow !== undefined && !(await setRapid())) {
        log(`${arm.name}: the bow would not go on Rapid`);
        return null;
    }
    return repriced(arm, wornIds());
}

/** What was worn before the fight, until it is back on. */
const wornBefore: number[] = [];

/** Remembers what is worn, for `undress`. */
export function rememberWorn(): void {
    if (!wornBefore.length) wornBefore.push(...wornIds());
}

/** Lets the prayer go and puts the former gear back on, once the account is out of the arena. */
export async function undress(): Promise<void> {
    if (stopped() || inArena(here())) return;
    await unprotect('magic');
    for (const id of wornBefore.splice(0)) {
        if (id !== MM_OBJ.SIGIL && heldId(id) > 0 && !wornId(id)) await Equipment.equipById(id);
    }
}

export async function leaveArena(why: string, log: Log): Promise<void> {
    log(`the Jungle Demon: leaving the arena: ${why}`);
    for (let attempt = 0; attempt < 3 && inArena(here()) && !stopped(); attempt++) {
        const from = Game.tile();
        if (from) await WalkOut.teleportOut(from, null, log);
        await Execution.delayUntil(() => !inArena(here()), 4000);
    }
}

/** One bite at or under the eating line; true when one was taken. */
async function demonBite(): Promise<boolean> {
    return Skills.effective('hitpoints') <= demonEatAt(Skills.level('hitpoints')) && eatOne();
}

export function demonsInView(): Npc[] {
    return Npcs.query().where(npc => npc.id === MM_NPC.JUNGLE_DEMON).within(24).results().sort((a, b) => a.distance() - b.distance());
}

/** Shoots the account's own demon from outside its melee until it is dead (null), or says why the account must leave. */
async function fight(arm: DemonArm, log: Log): Promise<string | null> {
    const prayer = PROTECTION_NAME.magic;
    const start = performance.now();
    const refused = new Set<number>();
    let shots = shotsLeft(arm);
    let demonHp = DEMON_HP;
    let demonHpSeen = false;
    let met = -1;
    let metAt = 0;
    let waitFrom = start;
    let unseen = 0;
    let firstShot = 0;
    let lastShot = 0;
    let lastClick = 0;
    let clicked = -1;
    let mark = GameMessages.mark();
    let offSince = 0;
    let bittenAt = 0;
    let toldAt = 0;
    let cornered = '';
    /** The demon the bow is on, attacked again behind every renewal. */
    let struck: Npc | null = null;
    // Why: a renewal drops a spell that waits for its turn, so none is sent from a cast's click until its runes are gone.
    const castWaits = (): boolean => arm.spell !== undefined && lastClick > lastShot && performance.now() - lastClick < (arm.every + 3) * TICK_MS;
    FreeHold.start(prayer, {
        quiet: castWaits,
        after: () => {
            if (struck) Input.interactNpc(struck.index, opIndex(struck.snap.ops, 'Attack'));
        }
    });
    while (!stopped()) {
        if (!inArena(here())) return `already out of it, with the demon at ${demonHp}/${DEMON_HP}`;
        // Why: the demon is put down only once Garkor's line is continued, and a level's message would stand over the fight.
        await clearBoxes();
        if (await sipPrayer(false, DRINK_AT)) lastClick = 0;
        if (!FreeHold.up(prayer)) {
            offSince ||= performance.now();
            await Prayer.set(prayer, true);
        }
        if (FreeHold.up(prayer)) offSince = 0;
        if (performance.now() - bittenAt >= BITE_TICKS * TICK_MS && (await demonBite())) {
            bittenAt = performance.now();
            lastClick = 0;
        }

        const now = performance.now();
        const left = shotsLeft(arm);
        if (left < shots) {
            lastShot = now;
            firstShot ||= now;
            Execution.noteProgress();
        }
        shots = left;
        const hp = Skills.effective('hitpoints');
        const maxHp = Skills.level('hitpoints');
        const points = Prayer.points();
        const doses = heldDoses();
        const why = demonLeave({
            hp, maxHp, points, doses, prayerOffMs: offSince ? now - offSince : 0, shots, fightMs: now - start,
            idleMs: met >= 0 && !unseen ? now - Math.max(metAt, lastShot) : 0, shootingMs: firstShot ? now - firstShot : 0, pricedMs: killTicks(arm) * TICK_MS,
            demonHp, demonHpSeen
        });
        if (why) return why;
        if (now - toldAt >= 30_000) {
            log(`the Jungle Demon at ${demonHp}/${DEMON_HP}: ${hp}/${maxHp} hitpoints, ${points} prayer points, ${doses} doses, ${shots} shots, ${Math.round((now - start) / 1000)}s in`);
            toldAt = now;
        }

        if (clicked >= 0 && GameMessages.sawSince(mark, /that is not your enemy/i)) {
            refused.add(clicked);
            clicked = -1;
        }
        const demon = ownDemon(demonsInView(), refused);
        if (!demon) {
            struck = null;
            const gone = demonGone(met >= 0, ++unseen, demonHp, arm.maxHit);
            if (gone === 'dead') {
                log(`the Jungle Demon is down after ${Math.round((now - start) / 1000)}s, with ${shots} shots and ${doses} doses left`);
                return null;
            }
            if (gone === 'moved') {
                // Why: another player's sigil moves whoever stands near its corner, and puts a new demon down there for the account it moved.
                log(`the Jungle Demon is out of view at ${demonHp}/${DEMON_HP}, the account at ${here()}: waiting for the one that comes next`);
                met = -1;
                waitFrom = now;
            }
            if (met < 0 && now - waitFrom > NO_SHOW_MS) return 'no Jungle Demon came';
            await Execution.delayTicks(1);
            continue;
        }
        unseen = 0;
        const at = here();
        const centre = demon.tile();
        if (demon.index !== met) {
            met = demon.index;
            metAt = now;
            firstShot = 0;
            lastClick = 0;
            demonHp = DEMON_HP;
            demonHpSeen = false;
            log(`the Jungle Demon stands at ${centre}, the account at ${at}`);
        }
        if (demon.snap.totalHealth > 0) {
            demonHp = Math.ceil(demon.health * DEMON_HP / demon.snap.totalHealth);
            demonHpSeen = true;
        }
        if (at && at.distanceTo(centre) <= MELEE_REACH && cornered !== `${at} ${centre}`) {
            struck = null;
            await clickWalk(stepOff(at, centre), () => (here()?.distanceTo(centre) ?? 0) > MELEE_REACH + 1, 4000);
            const then = here();
            // Why: with no way off from here the account shoots on, and the hitpoints' leave line stands.
            if (then && then.distanceTo(centre) <= MELEE_REACH) cornered = `${then} ${centre}`;
            lastClick = 0;
            continue;
        }
        if (demonHp > 0 && attackDue(arm, performance.now(), lastClick, lastShot)) {
            mark = GameMessages.mark();
            clicked = demon.index;
            if (arm.spell) {
                FreeHold.renew();
                await Game.castOnNpc(arm.spell, demon);
            } else {
                struck = demon;
                await demon.interact('Attack');
            }
            lastClick = performance.now();
        }
        await Execution.delayTicks(1);
    }
    return 'the leg was stopped';
}

// Why: the kill moves the quest from a queue of the account's own, which an open box holds up.

/** True once the journal counts the kill. */
export async function killCounted(): Promise<boolean> {
    for (let look = 0; look < 4 && !stopped(); look++) {
        await clearBoxes();
        await Execution.delayTicks(4);
        if (((await readMonkeyMadnessProgress())?.stage ?? 0) >= MM_STAGE.REPORT) return true;
    }
    return false;
}

/** The fight, then a teleport straight out however it ended; true when the journal counts the kill. */
async function shootDown(arm: DemonArm, log: Log): Promise<LegEnd> {
    log(`the Jungle Demon: Protect from Magic held, ${arm.name} (max ${arm.maxHit}, ${Math.round(arm.hit * 100)} in 100 land), ${shotsLeft(arm)} shots for a kill priced at ${arm.shots}, ${heldDoses()} doses`);
    let why: string | null;
    try {
        why = await fight(arm, log);
    } finally {
        await FreeHold.end();
    }
    const won = !why && (await killCounted());
    if (stopped()) return 'later';
    await leaveArena(won ? 'the Jungle Demon is dead' : why ?? "the demon is gone and the journal has not moved: the kill was not this account's", log);
    return won;
}

/** The bars filled, Protect from Magic up, the sigil worn, and the fight at the other end of it. */
async function throughSigil(arm: DemonArm, log: Log): Promise<LegEnd> {
    for (let bite = 0; bite < 5 && (await demonBite()); bite++) await Execution.delayTicks(BITE_TICKS);
    for (let sip = 0; sip < 8 && (await sipPrayer(true)); sip++);
    const wantDoses = demonDoses(Prayer.max(), killTicks(arm)) - SPARE_DOSES;
    const notReady = demonReady(
        Prayer.max(), Prayer.points(), heldDoses(), wantDoses, Skills.effective('hitpoints'), Skills.level('hitpoints'), spellTeleportPaid(Skills.level('magic'), heldId)
    );
    if (notReady) {
        log(`not into the arena: ${notReady}`);
        return false;
    }
    if (!(await protect('magic', log))) {
        log('not into the arena: Protect from Magic would not go up before the sigil');
        return false;
    }
    if (stopped()) return 'later';
    const mark = GameMessages.mark();
    if (!(await Inventory.items().find(item => item.id === MM_OBJ.SIGIL)?.interact('Wear'))) {
        log('the sigil was not worn');
        return false;
    }
    if (await Execution.delayUntil(() => inArena(here()) || stopped(), 45_000)) return inArena(here()) ? shootDown(arm, log) : 'later';
    if (!GameMessages.sawSince(mark, /sigil begins to shake/i)) {
        log('the sigil did not take the account to the arena');
        return false;
    }
    // Why: with a player near one of the arena's corners the sigil's script moves that player instead and leaves its wearer behind (mm_demon.rs2 huntnext), so the arena takes one at a time.
    log('another player is in the arena, and the sigil left the account behind: trying again in 3 minutes');
    await unprotect('magic');
    const until = performance.now() + ARENA_TAKEN_MS;
    while (performance.now() < until && !stopped()) {
        await Execution.delayTicks(5);
        Execution.noteProgress();
    }
    return 'later';
}

/** The arm put on, the sigil worn under Protect from Magic, and the Jungle Demon shot down by the account itself. */
export async function demonLeg(log: Log): Promise<LegEnd> {
    await disguiseOff(log);
    const best = carriedArm(carried);
    if (!best) {
        log('not into the arena: nothing the pack and the body hold brings the demon down in time');
        return false;
    }
    rememberWorn();
    const arm = await dress(best, log);
    let end: LegEnd = false;
    if (arm && arm.shots > 0 && shotsLeft(arm) >= arm.shots) end = await throughSigil(arm, log);
    else if (arm) log(`not into the arena: ${shotsLeft(arm)} shots of ${arm.name}, and over what is still worn the kill takes ${arm.shots || 'too many'}`);
    await undress();
    return end;
}

/** The fight picked up inside the arena, by a restart or after a random event, with whatever is left to shoot. */
export async function arenaLeg(log: Log): Promise<boolean> {
    await protect('magic', log);
    const best = carriedArm(id => carried(id) > 0 ? Infinity : 0);
    let end: LegEnd = false;
    if (best) end = await shootDown(await dress(best, log) ?? best, log);
    else await leaveArena('nothing carried brings the demon down', log);
    await undress();
    return end !== false;
}
