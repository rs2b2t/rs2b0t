import { actions, reader } from '../../../../../adapter/ClientAdapter.js';
import { bodyOrigin } from '../../../../combat/hunting/logic.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../../geometry/Tile.js';

import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import type { Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { clearBoxes } from '../../exec/prompts.js';
import { MM_OBJ, MM_QUEST, inArena } from './areas.js';
import { carried, demonsInView, dress, killCounted, leaveArena, rememberWorn, undress, wornIds } from './demon.js';
import { CORNER_CASTS, DEMON_HP, cornerArm, shotsPaid, type DemonArm } from './demonShot.js';
import { castHeld, disguiseOff, healingHeld, heldId, here, keeper, quickBite, stopped, type LegEnd, type Log } from './live.js';
import { BITE_TICKS } from './noPrayer.js';

// Why: the demon casts a wave of up to 31 every 4 ticks at whom it sees, and sight is mutual, but it stands three tiles wide and never leaves the ring of ropes, whose doors are one tile wide.
// Why: outside the ring the account waits unseen while the squad wears it down; the gnome's blow that would kill it heals it by 25 instead (mm_demon.rs2 ai_queue4), so the account casts the last one.
// Why: a foe idle for eight ticks answers a splash by waiting, so a step to the door, a cast and a step back cost nothing unless the cast lands, and that one is meant to end it.

/** One of the ring's doors, and the tiles by it. */
export interface DemonPost {
    name: string;
    door: Tile;
    south: boolean;
    /** Inside, beside the door's column: no line leads from it through the door, so the demon set down on such a line stays inside. */
    slip: Tile;
    /** Hidden places along the wall, the next one taken when no gnome strikes the demon at the last. */
    waits: readonly Tile[];
    /** The hidden tile of the casts, the one beside it, and the one on the door's column that sees the demon: one run tick there and one back. */
    corner: Tile;
    step: Tile;
    peek: Tile;
}

const at = (x: number, z: number): Tile => new Tile(x, z, 1);

/** The post for the corner of the ring the sigil set the account down in. */
export function demonPost(landing: Tile): DemonPost {
    const slipX = landing.x > 2715 ? 2717 : 2713;
    const x = Math.min(landing.x, 2729);
    const west = x < 2715;
    if (landing.z < 9187) {
        const by = west ? 4 : -4;
        return {
            name: 'the south door', door: at(2715, 9167), south: true, slip: at(slipX, 9168), waits: [x, x + by, x - by, x + 2 * by].map(wx => at(wx, 9158)),
            corner: at(2714, 9160), step: at(2714, 9161), peek: at(2715, 9162)
        };
    }
    return {
        name: 'the north door', door: at(2715, 9206), south: false, slip: at(slipX, 9205),
        waits: [at(x, 9211), ...west ? [at(2705, 9211), at(2696, 9212)] : [at(2725, 9211), at(2721, 9211)]],
        corner: at(2714, 9212), step: at(2714, 9211), peek: at(2715, 9210)
    };
}

/** True outside the ring and off its door's column, where nothing inside sees the account. */
export function hiddenAt(post: DemonPost, t: Tile): boolean {
    if (Math.abs(t.x - post.door.x) < 2) return false;
    return post.south ? t.z <= post.door.z - 4 : t.z >= post.door.z + 4;
}

const WAVE_MAX = 31;
const SIZE = 3;
/** Ticks between two casts: the demon's own four, the eight it must have been idle for, and two over. */
const PEEK_TICKS = 14;
/** The demon's hitpoints over which it is left to the squad again. */
const BACK_AT = 16;
/** The demon stays for 2,000 ticks from its arrival. */
const VISIT_MS = 21 * 60_000;
const NO_SHOW_MS = 2 * 60_000;
/** Out of view for this long it is held off the wall by a gnome that never moves, and only a new squad helps. */
const LOST_TICKS = 150;
const IDLE_MS = 40_000;
/** Turns in a row at the corner to which it did not come. */
const TURNS = 2;
const LINE_IN_SIGHT = 1;
const LINE_HIDDEN = 12;

/** The demon's hitpoints from which one blow of this most may be its last. */
export function peekFrom(maxHit: number): number {
    return Math.max(maxHit - 1, 1);
}

/** The chance that so many casts at a demon anywhere from `peekFrom` down end it; `hit` is the chance that one lands. */
export function visitOdds(hit: number, maxHit: number, casts: number): number {
    const from = peekFrom(maxHit);
    let ends = 0;
    for (let hp = 1; hp <= from; hp++) ends += (maxHit + 1 - hp) / (maxHit + 1) / from;
    return 1 - (1 - hit * ends) ** casts;
}

function hp(): number {
    return Skills.effective('hitpoints');
}

// Why: the sprite reaches a tile a tick after the account does, and a peek ended by it stood in the demon's sight for two ticks and took a wave each time.
function ground(): Tile | null {
    const tile = reader.serverTile();
    return tile && Tile.from(tile);
}

function maxHp(): number {
    return Skills.level('hitpoints');
}

function click(to: Tile): void {
    if (!Game.runEnabled() && Game.energy() > 1) actions.setRun(true);
    const local = reader.toLocal(to.x, to.z);
    if (local) actions.walkTo(local.lx, local.lz);
}

/** One visit to the arena. */
class CornerFight {
    private readonly start = performance.now();
    private readonly post: DemonPost;
    private demonHp = DEMON_HP;
    private barSeen = false;
    private met = false;
    private unseen = 0;
    private casts = 0;
    private lastCast = -PEEK_TICKS;
    private bitten = 0;
    /** The demon has stood behind the door since the account went to the corner. */
    private came = false;
    private idleTurns = 0;

    constructor(private readonly arm: DemonArm, private readonly log: Log) {
        this.post = demonPost(ground()!);
    }

    /** Reads the demon and its bar. */
    private look(): Npc | null {
        const demon = demonsInView()[0] ?? null;
        if (!demon) {
            this.unseen++;
            return null;
        }
        if (!this.met) this.log(`the Jungle Demon stands at ${demon.tile()}, the account at ${ground()}`);
        this.met = true;
        this.unseen = 0;
        if (demon.snap.totalHealth > 0) {
            this.demonHp = Math.ceil(demon.health * DEMON_HP / demon.snap.totalHealth);
            this.barSeen = true;
        }
        return demon;
    }

    /** A bite whatever it spills, sent three ticks after the last at the earliest. */
    private bite(): boolean {
        return quickBite(maxHp() - 1);
    }

    // Why: the demon comes from a script that waits while an interface is open, and so does a walk clicked with one open, but an item used in the pack lets that walk go on (Player.ts updateMovement).
    // Why: so under the open journal the account walks to the door first, and the demon is set down with it a few ticks from out of its sight: one wave, not three.

    private async slip(): Promise<boolean> {
        const journal = reader.questStatuses().find(quest => quest.name.toLowerCase() === MM_QUEST.toLowerCase())?.comId;
        if (journal === undefined || healingHeld() === 0) return false;
        const least = (): boolean => {
            const food = Inventory.items().find(item => item.actions().includes('Eat'));
            return food !== undefined && food.interact('Eat') !== false && actions.ifButton(journal);
        };
        await Execution.delayTicks(1);
        click(this.post.slip);
        if (!actions.ifButton(journal)) return false;
        await Execution.delayTicks(1);
        if (!least()) return false;
        let last = ground();
        let still = 0;
        for (let ticks = 0; ticks < 24 && !stopped() && !ground()?.equals(this.post.slip); ticks++) {
            await Execution.delayTicks(1);
            if (this.look()) return false;
            const now = ground();
            if (now && last?.equals(now) && ++still % BITE_TICKS === 0 && !least()) return false;
            last = now;
        }
        if (!ground()?.equals(this.post.slip)) return false;
        for (let bites = 0; bites < 10 && hp() <= WAVE_MAX && hp() < maxHp() && least(); bites++) await Execution.delayTicks(BITE_TICKS);
        return true;
    }

    /** Hitpoints one wave never takes, or all there are; short of them it takes a bite. Asked out of the demon's sight. */
    private whole(tick: number): boolean {
        if (hp() > WAVE_MAX || hp() >= maxHp()) return true;
        if (tick < this.bitten + BITE_TICKS) return false;
        this.bitten = tick;
        return !this.bite() && healingHeld() === 0 && hp() > maxHp() / 2;
    }

    /** Out of the corner, the cast in the same tick, and back in the next. */
    private async strike(demon: Npc, tick: number): Promise<void> {
        const { corner, peek } = this.post;
        const centre = demon.networkTile();
        if (!Reachability.lineOfSight(peek, { ...bodyOrigin(centre, demon.size), level: centre.level }, SIZE)) return;
        this.came = true;
        click(peek);
        Game.castStanding(this.arm.spell!, demon);
        this.lastCast = tick;
        this.casts++;
        let left = false;
        let back = 0;
        for (let ticks = 0; ticks < 8 && back < BITE_TICKS && !stopped(); ticks++) {
            await Execution.delayTicks(1);
            this.look();
            if (ground()?.equals(corner)) back += left ? 1 : 0;
            else {
                left = true;
                click(corner);
            }
        }
    }

    /** The visit from the landing to the kill: null once the demon is gone after a cast, or why it ended. */
    async run(): Promise<string | null> {
        const { post, log } = this;
        // Why: Garkor's word brings the demon once it is closed, and the scene before it drops every click.
        await Execution.delayUntil(() => reader.modals().chat !== -1 || this.look() !== null || stopped(), 30_000);
        const slipped = await this.slip();
        log(`the arena: at ${ground()}, slipped to the door ${slipped}, out by ${post.name}`);
        let eatAt = slipped ? LINE_IN_SIGHT : WAVE_MAX;
        let hidden = false;
        let cornered = false;
        let sway = 0;
        let bar = -1;
        let barAt = performance.now();
        let toldAt = performance.now();
        while (!stopped()) {
            await Execution.delayTicks(1);
            const tick = Game.tick();
            const now = performance.now();
            const t = ground();
            if (!t || !inArena(t)) return `out of the arena at ${t}`;
            if (now - this.start > VISIT_MS) return "the Jungle Demon's time is over";
            const demon = this.look();
            if (this.casts > 0 && this.unseen >= 4 && tick - this.lastCast <= PEEK_TICKS) return null;
            if (this.met && this.unseen >= LOST_TICKS) return 'the Jungle Demon did not come to the wall';
            if (!this.met && now - this.start > NO_SHOW_MS) return 'no Jungle Demon came';
            if (now - toldAt >= 30_000) {
                log(`the Jungle Demon at ${this.demonHp}/${DEMON_HP}: ${hp()}/${maxHp()} hitpoints at ${t}, ${healingHeld()} healing, ${this.casts} casts, ${Math.round((now - this.start) / 1000)}s in`);
                toldAt = now;
                Execution.noteProgress();
            }
            quickBite(eatAt);
            if (this.demonHp !== bar || cornered) {
                bar = this.demonHp;
                barAt = now;
            } else if (hidden && now - barAt > IDLE_MS) {
                barAt = now;
                sway = (sway + 1) % post.waits.length;
                log(`no gnome strikes the Jungle Demon at ${this.demonHp}: drawn on to ${post.waits[sway]}`);
            }
            const goal = cornered ? post.corner : post.waits[sway]!;
            if (!t.equals(goal)) {
                if (!hidden && hiddenAt(post, t)) {
                    hidden = true;
                    eatAt = LINE_HIDDEN;
                    log(`the arena: out of the demon's sight after ${Math.round((now - this.start) / 1000)}s with ${hp()}/${maxHp()} hitpoints`);
                }
                click(goal);
                continue;
            }
            // Why: every way below crosses the door's column in the demon's sight, or stands on it.
            if (!cornered && this.barSeen && this.demonHp <= peekFrom(this.arm.maxHit)) {
                if (!this.whole(tick)) continue;
                cornered = true;
                log(`the Jungle Demon is down to ${this.demonHp}: to the corner`);
            } else if (cornered && this.demonHp > BACK_AT) {
                if (!this.whole(tick)) continue;
                cornered = false;
                log(`the Jungle Demon is back at ${this.demonHp}: the squad's again`);
                this.idleTurns = this.came ? 0 : this.idleTurns + 1;
                this.came = false;
                if (this.idleTurns >= TURNS) return "a gnome of the squad bars the Jungle Demon's way to the door";
            } else if (cornered && demon && tick - this.lastCast >= PEEK_TICKS) {
                if (!this.whole(tick)) continue;
                if (shotsPaid(this.arm, heldId) === 0) return `out of runes after ${this.casts} casts`;
                await this.strike(demon, tick);
            }
        }
        return 'the leg was stopped';
    }

    get told(): string {
        return `${this.casts} casts of ${this.arm.name}, its last bar ${this.demonHp}, ${hp()}/${maxHp()} hitpoints and ${healingHeld()} healing left`;
    }
}

const FIT_MS = 3 * 60_000;
const FIT_ENERGY = 20;

/** The arm put on, the sigil worn with full hitpoints, and the Jungle Demon ended by a spell from behind the corner. */
export async function cornerLeg(log: Log): Promise<LegEnd> {
    await disguiseOff(log);
    const levels = { ranged: 1, magic: Skills.level('magic'), attack: Skills.level('attack') };
    const best = cornerArm(levels, wornIds(), carried);
    if (!best) {
        log(`not into the arena: under ${CORNER_CASTS} casts' runes in the pack`);
        return false;
    }
    rememberWorn();
    const arm = await dress(best, log);
    const stop = keeper(log);
    let end: LegEnd = false;
    try {
        if (arm) end = await throughSigil(arm, log);
    } finally {
        await stop();
    }
    await undress();
    return end;
}

async function throughSigil(arm: DemonArm, log: Log): Promise<LegEnd> {
    const fit = (): boolean => (hp() >= maxHp() - 3 || healingHeld() === 0) && Game.energy() >= FIT_ENERGY;
    for (const from = performance.now(); !fit() && !stopped() && performance.now() - from < FIT_MS;) {
        quickBite(maxHp() - 4);
        Execution.noteProgress();
        await Execution.delayTicks(1);
    }
    if (hp() < maxHp() - 3 || !castHeld()) {
        log(`not into the arena: ${hp()}/${maxHp()} hitpoints, Varrock Teleport's runes ${castHeld() ? 'held' : 'missing'}`);
        return false;
    }
    await clearBoxes();
    const mark = GameMessages.mark();
    if (!(await Inventory.items().find(item => item.id === MM_OBJ.SIGIL)?.interact('Wear'))) {
        log('the sigil was not worn');
        return false;
    }
    if (!(await Execution.delayUntil(() => inArena(here()) || stopped(), 45_000))) {
        const taken = GameMessages.sawSince(mark, /sigil begins to shake/i);
        log(taken ? 'another player is in the arena, and the sigil left the account behind' : 'the sigil did not take the account to the arena');
        return taken ? 'later' : false;
    }
    if (!inArena(here())) return 'later';
    log(`the Jungle Demon without a prayer: ${arm.name} (max ${arm.maxHit}, ${(arm.hit * 100).toFixed(1)} in 100 land), ${shotsPaid(arm, heldId)} casts, ${healingHeld()} healing`);
    const fight = new CornerFight(arm, log);
    const why = await fight.run();
    if (stopped()) return 'later';
    log(`the Jungle Demon: ${why ?? 'gone after a cast'}; ${fight.told}`);
    const won = !why && (await killCounted());
    await leaveArena(won ? 'the Jungle Demon is dead' : why ?? "the demon is gone and the journal has not moved: the kill was not this account's", log);
    return won;
}

// Why: found in the arena by a restart, the account stands somewhere in the demon's sight, and the way round to the door is only sure from a landing.

/** Out of the arena, for a fight that starts afresh. */
export async function cornerArenaLeg(log: Log): Promise<boolean> {
    await leaveArena('the fight without a prayer starts from the sigil', log);
    return !inArena(here());
}

