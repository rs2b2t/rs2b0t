import { actions, reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { ITEM_BONUS_DB } from '../../../../../data/itembonusdb.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../../geometry/Tile.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import type { Npc } from '../../../../model/Npc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { FreeHold } from '../../../../prayer/freeHold.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { clearBoxes, driveBoxes, heldId } from '../../exec/prompts.js';
import {
    CAST_RANGE, CORNER_MARKS, HM_ID, HM_LOC, HM_NPC, HM_ROOM_BLOCKERS, HM_STAGE, HM_TILE, cheb, inCartLane, inFightZone, onBossLevel, underCrane,
    type HmExit
} from './areas.js';
import { PROTECT_MISSILES, bitesOf, eatAt, hitpoints, packIds, protect, protectedNow, topUpPrayer } from './body.js';
import { readHauntedProgress } from './journal.js';
import { navTo, where } from './nav.js';
import { opLocNear } from './puzzle.js';
import {
    HM_FIGHT, barLeft, chooseSpell, exitCost, exitFor, fightEatLine, fightStock, finishHold, leaveLine, leaveReason, newTally, peakOf, tallyCast,
    type HmTally
} from './rules.js';

type Log = (m: string) => void;

/** He despawns 1000 ticks after the key calls him. */
const FIGHT_MS = 11 * 60_000;
const KEY_TALK_TICKS = 60;
const KEY_CLICKS = 3;
const KEY_RECLICK_TICKS = 8;
/** Out of sight this long, he is gone. */
const GONE_MS = 20_000;
/** His hitpoints: an absence after this much damage with no credit is a kill the server did not count. */
const TREUS_HP = 100;
/** Damage at which an absence may be his death: the journal is read then. */
const KILLED_DEALT = 90;
const STAGE_AFTER_MS = 6000;
const STAGE_EVERY_MS = 5000;
/** Casts sent unfired from a tile before it is given up for that tile of his. */
const TARGET_UNFIRED = 5;
/** Unfired casts at a near-dead ghost before the finish is a swing. */
const MELEE_AFTER_UNFIRED = 2;

const wielded = (): string[] => Equipment.items().flatMap(i => (i.name ? [i.name] : []));
const now = (): number => performance.now();
const key = (t: WorldTile): string => `${t.x},${t.z}`;

function wornMagicBonus(): number {
    return Equipment.items().reduce((n, i) => n + (ITEM_BONUS_DB[i.id]?.magicAttack ?? 0), 0);
}

/** Wields a held magic staff, takes off worn pieces with a negative magic bonus, and reports the bonus after. */
// TODO: wear held robes, hats and amulets with a magic bonus too; this wields a staff only.
async function magicGear(log: Log): Promise<number> {
    if (!wielded().some(n => n.toLowerCase().includes('staff'))) {
        const staff = Inventory.items().find(i => (i.name ?? '').toLowerCase().includes('staff') && (ITEM_BONUS_DB[i.id]?.magicAttack ?? 0) > 0);
        if (staff) {
            await Equipment.equipById(staff.id);
            await Execution.delayUntil(() => Equipment.items().some(i => i.id === staff.id), 2400);
        }
    }
    for (const piece of Equipment.items().filter(i => (ITEM_BONUS_DB[i.id]?.magicAttack ?? 0) < 0)) {
        if (Inventory.free() < 1 || !piece.name) break;
        await Equipment.unequip(piece.name);
        await Execution.delayUntil(() => !Equipment.items().some(i => i.id === piece.id), 2400);
    }
    const bonus = wornMagicBonus();
    log(`hauntedmine: worn magic attack bonus ${bonus} for Treus Dayth`);
    return bonus;
}

/** The Zealot's key and the fungus are done with here: dropped when the swap's pieces want their slots. */
async function swapDrops(log: Log): Promise<void> {
    const off = Equipment.items().filter(i => (ITEM_BONUS_DB[i.id]?.magicAttack ?? 0) < 0).length;
    for (const id of [HM_ID.ZEALOT_KEY, HM_ID.FUNGUS]) {
        if (Inventory.free() >= off) return;
        const item = Inventory.items().find(i => i.id === id);
        if (!item) continue;
        log(`hauntedmine: dropping item ${id}, done with here, for the ${off} piece(s) to come off`);
        await item.interact('Drop');
        await Execution.delayUntil(() => Inventory.countById(id) === 0, 3000);
        await clearBoxes();
    }
}

// Why: every account in the room calls its own Treus Dayth, and a cast at another's is refused, so only the one facing the account is taken, then that index.

/** The account's own Treus Dayth, up or faded; `idx` remembers him once seen facing the account. */
function ownGhost(idx: { at: number }): Npc | null {
    const ghosts = Npcs.query().where(n => n.id === HM_NPC.TREUS || n.id === HM_NPC.TREUS_FADED).within(32).results();
    if (idx.at >= 0) return ghosts.find(g => g.index === idx.at) ?? null;
    const mine = ghosts.find(g => g.targetsMe()) ?? null;
    if (mine) idx.at = mine.index;
    return mine;
}

function anyGhost(): boolean {
    return Npcs.query().where(n => n.id === HM_NPC.TREUS || n.id === HM_NPC.TREUS_FADED).within(32).exists();
}

async function toKeyStand(log: Log): Promise<boolean> {
    if (!(await stepIn(HM_TILE.KEY_STAND, log, 0))) {
        const t = Game.tile();
        log(`hauntedmine: the key's stand (2788,4454) was not reached (the account is at (${t?.x},${t?.z}))`);
        return false;
    }
    // A door's walk or a teleport's delay still holding the account drops the click with no message.
    await Execution.delay(1200);
    return true;
}

function clickKey(): boolean | Promise<boolean> {
    const k = Npcs.query().where(n => n.id === HM_NPC.BOSS_KEY).within(12).nearest();
    return k ? k.interact('Take') : false;
}

type Called = 'ghost' | 'got' | 'none';

// Why: the key's script pages "What the... ?" and a disembodied voice and calls him only after both are continued; a closed page ends it before he is called.

/** Plays the key's cutscene: every page continued as it comes, the key reclicked when a click raised nothing. */
async function callTreus(idx: { at: number }): Promise<Called> {
    const mark = GameMessages.mark();
    let clicks = 0;
    let quiet = 0;
    let talked = false;
    for (let t = 0; t < KEY_TALK_TICKS; t++) {
        if (ownGhost(idx)) return 'ghost';
        if (heldId(HM_ID.MINE_KEY) > 0) return 'got';
        if (ChatDialog.canContinue()) {
            await ChatDialog.continue();
            talked = true;
            quiet = 0;
        } else if (GameMessages.since(mark).some(m => m.text.includes('deal with that ghost before trying to take the key')) && anyGhost()) {
            return ownGhost(idx) ? 'ghost' : 'none';
        } else if (!talked && (clicks === 0 || quiet >= KEY_RECLICK_TICKS) && clicks < KEY_CLICKS) {
            if (!(await clickKey())) return 'none';
            clicks++;
            quiet = 0;
        } else {
            quiet++;
        }
        await Execution.delayTicks(1);
    }
    if (ownGhost(idx)) return 'ghost';
    return heldId(HM_ID.MINE_KEY) > 0 ? 'got' : 'none';
}

/** The tiles under the room's cranes and carts as the client sees them: blockwalk npcs the collision flags do not hold. */
function roomBlocked(): Set<string> {
    const out = new Set<string>();
    for (const n of Npcs.query().where(n => HM_ROOM_BLOCKERS.includes(n.id)).within(32).results()) {
        const t = n.networkTile();
        for (let dx = 0; dx < n.size; dx++) for (let dz = 0; dz < n.size; dz++) out.add(`${t.x + dx},${t.z + dz}`);
    }
    return out;
}

/** A client walk inside the room that eats as it goes and gives up at the leave line; true on arrival. */
async function stepIn(to: Tile, log: Log, eatLine: number): Promise<boolean> {
    const here = Game.tile();
    if (here && here.x === to.x && here.z === to.z) return true;
    const local = reader.toLocal(to.x, to.z);
    if (!local || !actions.walkTo(local.lx, local.lz)) return false;
    const steps = here ? cheb(here, to) : 10;
    const deadline = now() + Math.max(8000, steps * 600 + 3000);
    let last = here;
    let still = now();
    while (now() < deadline) {
        await Execution.delay(200);
        if (eatLine > 0) {
            await eatAt(eatLine);
            const { hp } = hitpoints();
            if (hp > 0 && hp <= leaveLine(peakOf(protectedNow()))) return false;
        }
        const cur = Game.tile();
        if (cur && cur.x === to.x && cur.z === to.z) return true;
        if (cur && last && cur.x === last.x && cur.z === last.z) {
            if (now() - still > 1500) break;
        } else {
            last = cur;
            still = now();
        }
    }
    const end = Game.tile();
    if (!end || end.x !== to.x || end.z !== to.z) log(`hauntedmine: the walk to (${to.x},${to.z}) stopped at (${end?.x},${end?.z})`);
    return !!end && end.x === to.x && end.z === to.z;
}

// TODO: plan each stand on the room's ground with the carts' sight blockers and the corners he floats to; this takes the nearest reachable tile the client's sight line clears.

/** A tile to cast from: in the room, in range of him and in sight, off the carts' rows and the cranes, never under him; null for none. */
function castStand(ghost: Npc, bad: ReadonlySet<string>): Tile | null {
    const me = Game.tile();
    if (!me) return null;
    const at = ghost.networkTile();
    const blocked = roomBlocked();
    const ok = (t: Tile): boolean => inFightZone(t) && !underCrane(t.x, t.z) && !inCartLane(t.x, t.z) && !blocked.has(key(t))
        && cheb(t, at) >= 1 && cheb(t, at) <= CAST_RANGE && !bad.has(`${key(t)}>${key(at)}`) && Reachability.lineOfSight(t, at, ghost.size);
    if (ok(Tile.from(me))) return Tile.from(me);
    const reach = Reachability.routeProbe(me, 4000);
    let best: Tile | null = null;
    for (let x = at.x - CAST_RANGE; x <= at.x + CAST_RANGE; x++) {
        for (let z = at.z - CAST_RANGE; z <= at.z + CAST_RANGE; z++) {
            const t = new Tile(x, z, me.level);
            if (!ok(t) || !reach(t)) continue;
            if (!best || cheb(me, t) < cheb(me, best)) best = t;
        }
    }
    return best;
}

/** Every corner he floats to is inside the engine's npc view (15) of the tile, with one to spare; the key's stand is one such tile. */
function watchesCorners(t: WorldTile): boolean {
    return CORNER_MARKS.every(c => cheb(c, t) <= 14);
}

/** The teleport out, tried twice, else the walk out through the door, eating as it goes; true once off his level. */
async function leaveRoom(exit: HmExit | null, log: Log): Promise<boolean> {
    for (let i = 0; exit && i < HM_FIGHT.EXIT_CASTS; i++) {
        const pack = packIds();
        if (!exitCost(exit, wielded()).every(r => (pack.get(r.id) ?? 0) >= r.count)) break;
        log(`hauntedmine: ${exit.name} out of Treus Dayth's room`);
        if (!(await Game.teleport(exit.name))) continue;
        if (await Execution.delayUntil(() => !onBossLevel(Game.tile() ?? HM_TILE.KEY_STAND), 6000)) return true;
    }
    log("hauntedmine: walking out of Treus Dayth's room");
    return navTo('flooded', log, false);
}

export type FightEnd = 'won' | 'uncredited' | 'out' | 'alive';

async function ghostDead(): Promise<boolean> {
    const p = await readHauntedProgress();
    await clearBoxes();
    return (p?.stage ?? 0) >= HM_STAGE.BOSS_DEFEATED;
}

/** The fight from the cutscene's end: cast from a tile that sees him, eat at the line, and leave by the rules. */
async function fightTreus(exit: HmExit | null, idx: { at: number }, log: Log): Promise<FightEnd> {
    // Why: a press on the prayer drops a cast that waits for its turn, a swing's walk and the clicks of the way out.
    let clicking = false;
    FreeHold.start(PROTECT_MISSILES, { quiet: () => clicking });
    const leave = (): Promise<boolean> => {
        clicking = true;
        return leaveRoom(exit, log);
    };
    const tally: HmTally = newTally();
    const bad = new Set<string>();
    const start = now();
    let lastCast = now();
    let seenAt = now();
    let readAt = 0;
    const { max } = hitpoints();
    while (now() - start < FIGHT_MS) {
        if (ChatDialog.texts().join(' ').toLowerCase().includes('killing strike')) {
            await driveBoxes(() => false, 3000);
            log(`hauntedmine: Treus Dayth is dead (${tally.dealt} damage in ${tally.fired} fired casts, ${tally.eaten} bites)`);
            return 'won';
        }
        const peak = peakOf(protectedNow());
        const eatLine = fightEatLine(peak, max);
        if (await eatAt(eatLine)) tally.eaten++;
        await topUpPrayer();
        await protect();
        const ghost = ownGhost(idx);
        if (ghost) seenAt = now();
        const absent = now() - seenAt;
        if (!ghost && tally.dealt >= KILLED_DEALT && absent >= STAGE_AFTER_MS && now() - readAt >= STAGE_EVERY_MS) {
            readAt = now();
            if (await ghostDead()) return 'won';
        }
        if (!ghost && absent >= GONE_MS) {
            if (await ghostDead()) return 'won';
            if (tally.dealt >= TREUS_HP) {
                log(`hauntedmine: ${tally.dealt} damage dealt and no credit: his last blow landed while he floated`);
                await leave();
                return 'uncredited';
            }
            log(`hauntedmine: Treus Dayth out of sight for ${Math.round(absent / 1000)}s after ${tally.dealt} damage`);
            await leave();
            return 'alive';
        }
        const { hp } = hitpoints();
        const why = finishHold(tally, now() - lastCast) ? null
            : leaveReason({ tally, hp, bites: bitesOf(packIds()), peak, idleMs: now() - lastCast });
        if (why) {
            log(`hauntedmine: leaving Treus Dayth (${why}; ${tally.dealt} damage, ${tally.sent} sent, ${tally.fired} fired, ${tally.eaten} bites)`);
            return (await leave()) ? 'out' : 'alive';
        }
        if (!ghost || ghost.id !== HM_NPC.TREUS) {
            // Floating between corners: wait where every corner is in sight.
            const here = Game.tile();
            if (here && !watchesCorners(here)) await stepIn(HM_TILE.KEY_STAND, log, eatLine);
            await Execution.delayTicks(1);
            continue;
        }
        if (barLeft(tally) <= HM_FIGHT.FINISH_SHARE && tally.unfired >= MELEE_AFTER_UNFIRED) {
            // His last hitpoints, where no cast reaches him: a swing from beside him.
            clicking = true;
            await ghost.interact('Attack');
            await Execution.delayTicks(3);
            clicking = false;
            continue;
        }
        const stand = castStand(ghost, bad);
        if (!stand) {
            await Execution.delayTicks(1);
            continue;
        }
        const here = Game.tile();
        if (!here || here.x !== stand.x || here.z !== stand.z) {
            await stepIn(stand, log, eatLine);
            continue;
        }
        const spell = chooseSpell(Skills.level('magic'), rune => fightStock(packIds(), exit, wielded()).get(rune.toLowerCase()) ?? 0, wielded());
        if (!spell) {
            log('hauntedmine: no runes left for a cast past the teleport out');
            return (await leave()) ? 'out' : 'alive';
        }
        const mx = Skills.xp('magic');
        const hx = Skills.xp('hitpoints');
        const target = ghost.networkTile();
        FreeHold.renew();
        clicking = true;
        const sent = await Game.castOnNpc(spell, ghost);
        if (sent) {
            lastCast = now();
            await Execution.delayUntil(() => Skills.xp('magic') > mx, 3600);
        }
        clicking = false;
        if (!sent) {
            await Execution.delayTicks(1);
            continue;
        }
        await Execution.delayTicks(1);
        tallyCast(tally, Skills.xp('magic') - mx, Skills.xp('hitpoints') - hx);
        if (tally.unfired >= TARGET_UNFIRED) {
            bad.add(`${key(stand)}>${key(target)}`);
            tally.unfired = 0;
        }
        await Execution.delayUntil(() => now() - lastCast >= 3000, 3000);
    }
    log("hauntedmine: Treus Dayth's time ran out");
    return (await leave()) ? 'out' : 'alive';
}


/** Stages 7 and 8: down to his room, the caster's gear, the key taken and Treus Dayth fought until he is gone or the rules say leave. */
export async function bossStep(log: Log): Promise<void> {
    if (!(await navTo('bossRoom', log)) || (await where()) !== 'bossRoom') {
        const t = Game.tile();
        log(`hauntedmine: Treus Dayth not fought: the walk to his room did not arrive (the account at (${t?.x},${t?.z}))`);
        return;
    }
    await swapDrops(log);
    if ((await magicGear(log)) <= 0) {
        log(`hauntedmine: Treus Dayth not fought: the worn gear's magic attack bonus is ${wornMagicBonus()} (${Inventory.free()} free slots)`);
        return;
    }
    const exit = exitFor(packIds(), wielded(), Skills.level('magic'));
    if (!exit) {
        log('hauntedmine: Treus Dayth not fought: the pack pays no teleport out of his room');
        return;
    }
    const { max } = hitpoints();
    const peak = peakOf(false);
    const startHp = Math.min(max, Math.max(Math.floor(max * 8 / 10), 4 * peak));
    for (let i = 0; i < 6 && hitpoints().hp < startHp; i++) if (!(await eatAt(max - 1))) break;
    await protect();
    if (!(await toKeyStand(log))) return;
    const idx = { at: -1 };
    const called = await callTreus(idx);
    if (called === 'got') return;
    if (called === 'none') {
        log("hauntedmine: Treus Dayth not fought: no ghost of the account's own after the key was taken");
        await clearBoxes();
        return;
    }
    let end: FightEnd;
    try {
        end = await fightTreus(exit, idx, log);
    } finally {
        await FreeHold.end();
    }
    if (end !== 'alive' && Prayer.active(PROTECT_MISSILES)) await Prayer.set(PROTECT_MISSILES, false);
    if (end === 'won') await takeKeyAfter(log);
}

/** The key once he is dead: the crate's key respawns at once, and Take works only from its one open side. */
export async function takeKeyAfter(log: Log): Promise<boolean> {
    const has = (): boolean => heldId(HM_ID.MINE_KEY) > 0;
    if (has()) return true;
    if (!(await toKeyStand(log))) return false;
    const mark = GameMessages.mark();
    for (let i = 0; i < 3 && !has(); i++) {
        if (!(await clickKey())) {
            await Execution.delay(1200);
            continue;
        }
        await driveBoxes(has, 6000);
        await Execution.delayUntil(has, 4000);
    }
    if (!has()) log(`hauntedmine: the key was not taken (the server said '${GameMessages.since(mark).map(m => m.text).join(' | ')}')`);
    return has();
}

export async function takeKeyStep(log: Log): Promise<void> {
    if (await navTo('bossRoom', log)) await takeKeyAfter(log);
}

/** To the crystals: the double door opens only with the Crystal-mine key in the pack, so one comes off the crate first. */
export async function toCrystals(log: Log): Promise<boolean> {
    if ((await where()) !== 'crystals' && heldId(HM_ID.MINE_KEY) === 0) {
        log("hauntedmine: no Crystal-mine key for the double door: taking one off the crate in Treus Dayth's room first");
        if (!(await navTo('bossRoom', log)) || !(await takeKeyAfter(log))) return false;
    }
    return navTo('crystals', log);
}

/** The Salve shard strung with a ball of wool. */
export async function stringShard(log: Log): Promise<boolean> {
    const shard = Inventory.items().find(i => i.id === HM_ID.SHARD);
    const wool = Inventory.items().find(i => i.id === HM_ID.BALL_OF_WOOL);
    if (!shard || !wool) return heldId(HM_ID.SALVE) > 0;
    if (!(await wool.useOn(shard))) return false;
    const ok = await Execution.delayUntil(() => heldId(HM_ID.SALVE) > 0, 6000);
    if (!ok) log('hauntedmine: the wool did not string the shard');
    return ok;
}

/** Stage 10: the large crystal cut with the chisel, the shard strung at once. */
export async function cut(log: Log): Promise<void> {
    if (!(await toCrystals(log))) return;
    const has = (): boolean => heldId(HM_ID.SHARD) > 0 || heldId(HM_ID.SALVE) > 0;
    // Why: the crystal cuts nothing into a full pack, so a bite makes the slot.
    if (!has() && Inventory.free() === 0 && !(await eatAt(Number.MAX_SAFE_INTEGER))) {
        log('hauntedmine: no free slot for the crystal and no food to eat for one');
        return;
    }
    if (await opLocNear('the large crystals', HM_LOC.LARGE_CRYSTALS, 'Cut', HM_TILE.LARGE_CRYSTALS, 3, [], has, 8000, log)) await stringShard(log);
}
