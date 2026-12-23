import Tile from '../../../../../geometry/Tile.js';
import { Execution } from '../../../../execution/Execution.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { clearBoxes } from '../../exec/prompts.js';
import { WalkOut } from '../../exec/walkout.js';
import { PRAYER_POTION_IDS, PROTECTION_NAME } from '../../prayer.js';
import { strikeSpell } from '../../strike.js';
import { MM_NPC, MM_OBJ, MM_QUEST, inArena } from './areas.js';
import { leaveUnder, unjail } from './atoll.js';
import { dosePoints, prayerDoses } from './kit.js';
import { clickWalk, disguiseOff, eatOne, heldId, here, protect, sipPrayer, stopped, takeOff, wornId, type Log } from './live.js';

// Why: the demon casts a wave every 4 ticks, up to 31 and 0 under Protect from Magic decided on the cast's tick, and inside 2 tiles half its blows are melee the prayer does not stop (mm_demon.rs2 mm_demon_attack).

/** `quest_mm.npc` mm_demon's hitpoints. */
const DEMON_HP = 170;
const WAVE_MAX = 31;
/** Two unprotected waves: what may already be in flight when the account leaves. */
export const DEMON_LEAVE_HP = 2 * WAVE_MAX;
const FIGHT_MS = 20 * 60_000;
const EXIT_MARGIN_MS = 60_000;
const PRAYER_OFF_GRACE_MS = 1200;
const SQUAD_STALL_MS = 10 * 60_000;
const SQUAD_GRACE_MS = 75_000;
/** A dose goes in at a minute of held prayer left. */
const DRINK_AT = 20;
/** Leave with no doses at this many points, while the prayer still holds. */
const EXIT_POINTS = 20;
const SPARE_DOSES = 4;
/** Out of its melee: the demon's centre (its tile plus 1,1) is kept more than this many tiles off. */
const MELEE_REACH = 3;
/** Ticks from the sigil's Wear to its teleport, and two spare. */
const SIGIL_TICKS = 12;

const STRIKE_MAX: Record<string, number> = { 'Wind Strike': 2, 'Water Strike': 4, 'Earth Strike': 6, 'Fire Strike': 8 };

/** Doses a held-prayer fight wants at a Prayer level: 20 points a minute for the arena's 20 minutes, less the bar, plus 4 spare. */
export function demonDoses(prayerLevel: number): number {
    return Math.ceil((20 * 20 - prayerLevel) / dosePoints(prayerLevel)) + SPARE_DOSES;
}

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

export interface DemonReading {
    hp: number;
    maxHp: number;
    points: number;
    doses: number;
    prayerOffMs: number;
    fightMs: number;
    demonHp: number;
    demonHpSeen: boolean;
}

/** Why the account leaves the arena now, or null to fight on. */
export function demonLeave(r: DemonReading): string | null {
    if (r.hp > 0 && r.hp <= DEMON_LEAVE_HP) return `${r.hp}/${r.maxHp} hitpoints, at or under two unprotected waves (${DEMON_LEAVE_HP})`;
    if (r.points <= 0) return `the prayer bar is empty: its waves hit up to ${WAVE_MAX} unprotected`;
    if (r.prayerOffMs > PRAYER_OFF_GRACE_MS) return `Protect from Magic has read off for ${r.prayerOffMs} ms with ${r.points} points`;
    if (r.doses <= 0 && r.points <= EXIT_POINTS) return `no prayer potion dose left and ${r.points} points: leaving while the prayer holds`;
    if (r.fightMs >= FIGHT_MS - EXIT_MARGIN_MS) return 'the demon\'s and the squad\'s 20 minutes are nearly up';
    if (r.fightMs >= SQUAD_STALL_MS && (!r.demonHpSeen || r.demonHp * 2 > DEMON_HP)) return `ten minutes in and the demon still at ${r.demonHp}/${DEMON_HP}`;
    return null;
}

/** The pre-sigil check: Protect from Magic, the bar topped up, the doses, a teleport spell paid for, the hitpoints over the leave line. */
export function demonReady(level: number, points: number, doses: number, wantDoses: number, hp: number, exit: boolean): string | null {
    if (level < 37) return `Prayer ${level}, under Protect from Magic's 37`;
    if (points < level - dosePoints(level)) return `the prayer bar is at ${points} of ${level} before the sigil`;
    if (doses < wantDoses) return `${doses} prayer potion doses, the fight wants ${wantDoses}`;
    if (!exit) return 'no teleport spell paid for (the demon\'s every cast shuts a jewellery rub\'s menu)';
    if (hp <= DEMON_LEAVE_HP) return `${hp} hitpoints, at or under the arena's leave line ${DEMON_LEAVE_HP}`;
    return null;
}

/** True when the pack pays for a standard-book teleport the account can cast. */
export function spellTeleportPaid(magic: number, count: (id: number) => number): boolean {
    const law = count(563) >= 1;
    const air = count(556);
    return law && ((magic >= 25 && air >= 3 && count(554) >= 1) || (magic >= 31 && air >= 3 && count(557) >= 1)
        || (magic >= 37 && air >= 3 && count(555) >= 1) || (magic >= 45 && air >= 5));
}

/** The demon's hitpoints off its health bar, scaled to its 170, and whether a hitmark has been seen. */
function demonHealth(health: number, total: number): [number, boolean] {
    if (total <= 0) return [DEMON_HP, false];
    return [Math.ceil(health * DEMON_HP / total), true];
}

function heldDoses(): number {
    return prayerDoses(new Map(PRAYER_POTION_IDS.map(id => [id, heldId(id)])));
}

async function leaveArena(why: string, log: Log): Promise<boolean> {
    log(`the Jungle Demon: leaving the arena: ${why}`);
    for (let attempt = 0; attempt < 3 && inArena(here()) && !stopped(); attempt++) {
        const from = Game.tile();
        if (from) await WalkOut.teleportOut(from, null, log);
        await Execution.delayUntil(() => !inArena(here()), 4000);
    }
    return false;
}

// Why: the squad's every hit is 0 or 1 and a killing one heals the demon 15% instead (mm_demon.rs2 ai_queue4), and only the account's own kill sets the stage, so the account holds fire until the demon is inside its spell's max hit.

/** The sigil to the arena under Protect from Magic, and the Jungle Demon fought by Strike spells from outside its melee. */
export async function demonLeg(log: Log): Promise<boolean> {
    const magicPrayer = PROTECTION_NAME.magic;
    if (!inArena(here())) {
        await unjail(log);
        await leaveUnder(log);
        await disguiseOff(log);
        if (sigilStep(heldId(MM_OBJ.SIGIL), wornId(MM_OBJ.SIGIL)) === 'take off' && !(await takeOff(MM_OBJ.SIGIL, log))) return false;
        for (let sip = 0; sip < 8 && (await sipPrayer(true)); sip++);
        const exit = spellTeleportPaid(Skills.level('magic'), id => Inventory.countById(id));
        const notReady = demonReady(Prayer.max(), Prayer.points(), heldDoses(), demonDoses(Prayer.max()) - SPARE_DOSES, Skills.level('hitpoints') * Skills.hpFraction(), exit);
        if (notReady) { log(`not into the arena: ${notReady}`); return false; }
        if (!(await protect('magic', log))) { log('not into the arena: Protect from Magic would not go up before the sigil'); return false; }
        const sigil = Inventory.items().find(i => i.id === MM_OBJ.SIGIL);
        if (!sigil || !(await sigil.interact('Wear'))) { log('the sigil was not worn'); return false; }
        if (!(await Execution.delayUntil(() => inArena(here()), 45_000))) { log('the sigil did not take the account to the arena'); return false; }
    }
    Game.setAutoRetaliate(false);
    await protect('magic', log);
    const wielded = (): string[] => Equipment.items().flatMap(item => item.name ? [item.name] : []);
    const spell = strikeSpell(Skills.effective('magic'), rune => Inventory.count(rune), wielded());
    if (!spell) { return leaveArena('no castable Strike spell', log); }
    const maxHit = STRIKE_MAX[spell] ?? 2;
    log(`the Jungle Demon: Protect from Magic held, the squad brings it down, ${spell} (max ${maxHit}) for the last blow`);
    const start = performance.now();
    let seenAt = 0;
    let lastDrop = 0;
    let lastHp = DEMON_HP + 1;
    let offSince = 0;
    let demonHp = DEMON_HP;
    let demonSeen = false;
    let holding = false;
    while (performance.now() - start < FIGHT_MS && !stopped()) {
        if (!inArena(here())) break;
        await clearBoxes();
        if (Prayer.points() <= DRINK_AT) await sipPrayer(false);
        if (Prayer.active(magicPrayer)) offSince = 0;
        else {
            if (offSince === 0) offSince = performance.now();
            await protect('magic', log);
        }
        const why = demonLeave({
            hp: Math.round(Skills.level('hitpoints') * Skills.hpFraction()), maxHp: Skills.level('hitpoints'), points: Prayer.points(), doses: heldDoses(),
            prayerOffMs: offSince ? performance.now() - offSince : 0, fightMs: performance.now() - start, demonHp, demonHpSeen: demonSeen
        });
        if (why) return leaveArena(why, log);
        if (Skills.hpFraction() < 0.6) await eatOne();
        const demon = Npcs.query().where(n => n.id === MM_NPC.JUNGLE_DEMON).within(20).nearest();
        if (!demon) {
            if (seenAt && performance.now() - seenAt > 12_000) break;
            if (!seenAt && performance.now() - start > 90_000) { log('no Jungle Demon appeared in the arena'); return leaveArena('no demon', log); }
            await Execution.delay(1200);
            continue;
        }
        seenAt = performance.now();
        if (!lastDrop) lastDrop = seenAt;
        const [hp, hpSeen] = demonHealth(demon.health, demon.snap.totalHealth);
        demonHp = hp;
        demonSeen ||= hpSeen;
        if (hp < lastHp) lastDrop = seenAt;
        lastHp = hp;
        const t = here();
        if (!t) continue;
        const centre = new Tile(demon.tile().x + 1, demon.tile().z + 1, t.level);
        if (t.distanceTo(centre) <= MELEE_REACH) {
            const dx = Math.sign(t.x - centre.x) || 1;
            const dz = Math.sign(t.z - centre.z);
            const away = new Tile(t.x + 5 * dx, t.z + 5 * dz, t.level);
            await clickWalk(away, () => (here()?.distanceTo(centre) ?? 0) > MELEE_REACH + 1, 4000);
            continue;
        }
        const castNow = (hpSeen && hp <= maxHit) || performance.now() - lastDrop >= SQUAD_GRACE_MS;
        if (!castNow) {
            if (!holding) log(`the Jungle Demon at ${hp}/${DEMON_HP}: holding fire while the squad hits it`);
            holding = true;
            await Execution.delay(600);
            continue;
        }
        holding = false;
        if (!(await Game.castOnNpc(spell, demon))) {
            await Execution.delay(1200);
            continue;
        }
        await Execution.delayTicks(4);
    }
    await Execution.delayTicks(3);
    if (inArena(here()) && Npcs.query().where(n => n.id === MM_NPC.JUNGLE_DEMON).within(20).first()) {
        return leaveArena('the fight ran out of time', log);
    }
    // Why: only the account's own kill moves the quest on, and the journal read on the next decision says whether it did.
    return seenAt > 0 && Quests.status(MM_QUEST) !== 'notStarted';
}
