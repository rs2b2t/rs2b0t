import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Execution } from '../../../api/execution/Execution.js';
import { ChatDialog } from '../../../api/ui/dialogue/ChatDialog.js';
import { Game } from '../../../api/game/Game.js';
import { gapTo } from '../../../api/combat/hunting/logic.js';
import { actions, reader } from '../../../adapter/ClientAdapter.js';
import { BotHost } from '../../../runtime/BotHost.js';
import Tile from '../../../geometry/Tile.js';
import { Npcs, type Npc } from '../../../api/npcs/Npcs.js';
import { swingStartedThisTick } from '../../../api/combat/fightUpkeep.js';
import { Special } from '../../../api/combat/Special.js';
import { RandomEvents } from '../../../runtime/randomevents/RandomEvents.js';
import { attackAnim, dead, eatOne, engagedAnim, foodCount, livingAxes, nextPotion, prayerDose, prayerLow, sipBoost, sipPrayer, swarmNear } from '../logic.js';
import { Skills } from '../../../api/skills/Skills.js';
import type { AxeHutContext } from '../types.js';
/** Why: one long-running loop keeps the attack clock through kills; the task loop between kills costs the ticks this script exists to save. */
export class AttackAxes implements Task {
    readonly label = 'Attack targets';
    private lastApproach = -10;
    private unreachableTicks = 0;
    private zeroHealthTicks = 0;
    /** NPC index → tick we gave up on it; a reused or client-side corpse must not swallow every click. */
    private readonly staleAt = new Map<number, number>();
    /** NPC index → tick we last saw its attack or block animation, so an engaged target stays in the animated pool. */
    private readonly animatedAt = new Map<number, number>();
    /** NPC index → tick we last saw the actual attack animation; this outranks every other candidate. */
    private readonly attackingAt = new Map<number, number>();
    constructor(private readonly bot: TaskBot & AxeHutContext) {}

    private noteAnimated(): void {
        const tick = BotHost.tickCount;
        for (const npc of Npcs.all()) {
            if (npc.anim === attackAnim(this.bot.target)) {
                this.attackingAt.set(npc.index, tick);
            }
            if (engagedAnim(npc, this.bot.target)) {
                this.animatedAt.set(npc.index, tick);
            }
        }
    }

    private recentlyAnimated(index: number): boolean {
        const at = this.animatedAt.get(index);
        return at !== undefined && BotHost.tickCount - at <= 4;
    }

    private recentlyAttacking(index: number): boolean {
        const at = this.attackingAt.get(index);
        return at !== undefined && BotHost.tickCount - at <= 5;
    }

    private stale(index: number): boolean {
        const at = this.staleAt.get(index);
        if (at === undefined) {
            return false;
        }
        const npc = Npcs.all().find(candidate => candidate.index === index);
        // Why: a real attacker can stay at 0/0 until we hit it; never keep it blacklisted.
        if (!npc || npc.health > 0 || npc.targetsMe() || engagedAnim(npc, this.bot.target)) {
            this.staleAt.delete(index);
            return false;
        }
        return BotHost.tickCount - at <= 30;
    }

    private pick(targets: Npc[]): Npc | null {
        const live = targets.filter(npc => !this.stale(npc.index));
        if (live.length === 0) {
            return null;
        }
        // Why: the axe playing the attack animation is the one fighting us, whatever its client-side health or facing says.
        const attacking = live.filter(npc =>
            npc.anim === attackAnim(this.bot.target) || this.recentlyAttacking(npc.index));
        const facing = Game.inCombat() ? live.filter(npc => npc.targetsMe()) : [];
        const animated = live.filter(npc => engagedAnim(npc, this.bot.target) || this.recentlyAnimated(npc.index));
        const pool = attacking.length > 0
            ? attacking
            : facing.length > 0
                ? facing
                : animated.length > 0
                    ? animated
                    : live;
        pool.sort((a, b) =>
            a.distance() - b.distance()
            || (b.targetsMe() ? 1 : 0) - (a.targetsMe() ? 1 : 0));
        return pool[0] ?? null;
    }

    /** The NPC the player is already fighting; single-combat refuses any other target. */
    private combatTarget(): Npc | null {
        const face = reader.selfFaceEntity();
        if (face < 0 || face >= 32768) {
            return null;
        }
        const npc = Npcs.all().find(candidate => candidate.index === face);
        if (!npc || this.stale(npc.index) || (npc.name ?? '').toLowerCase() !== this.bot.target.toLowerCase()) {
            return null;
        }
        return dead(npc) ? null : npc;
    }

    /** Why: search around the player, not the fixed spot; after a roam an adjacent target can be outside the spot radius. */
    private searchCandidate(): Npc | null {
        const here = Game.tile();
        const center = here ? Tile.from(here) : this.bot.spot;
        const close = livingAxes(center, this.bot.leash, this.bot.target);
        if (close.length > 0) {
            return this.pick(close);
        }
        if (this.bot.roam > this.bot.leash) {
            const roam = livingAxes(center, this.bot.roam, this.bot.target);
            if (roam.length > 0) {
                return this.pick(roam);
            }
        }
        // Why: something already hitting us is worth walking to even outside the camp radius.
        const threat = livingAxes(center, 12, this.bot.target).filter(npc => npc.targetsMe());
        if (threat.length > 0) {
            return this.pick(threat);
        }
        const spotClose = livingAxes(this.bot.spot, this.bot.leash, this.bot.target);
        return spotClose.length > 0 ? this.pick(spotClose) : null;
    }

    /**
     * Why: the client's combat bar outlives the server's 8-tick lock, and killing the NPC clears that lock, so a
     * zero-health target is replaced at once instead of waiting for the bar to fade.
     */
    private candidate(): Npc | null {
        if (Game.inCombat()) {
            // Why: the axe hitting us outranks an old click target when single combat has already switched.
            return this.fightingUs() ?? this.combatTarget() ?? this.searchCandidate();
        }
        return this.searchCandidate();
    }

    /** Why: in single combat the legal target is the axe facing us and playing its attack animation. */
    private fightingUs(): Npc | null {
        if (!Game.inCombat()) {
            return null;
        }
        const here = Game.tile();
        if (!here) {
            return null;
        }
        const tile = Tile.from(here);
        const nearby = livingAxes(tile, this.bot.roam, this.bot.target)
            .filter(npc => !this.stale(npc.index));
        // Why: a block only means we hit it; the attack animation (or the tick right after it) is the one fighting us.
        const attacking = nearby.filter(npc =>
            npc.anim === attackAnim(this.bot.target) || this.recentlyAttacking(npc.index));
        const pool = attacking.length > 0
            ? attacking
            : nearby.filter(npc => npc.targetsMe()
                || engagedAnim(npc, this.bot.target)
                || this.recentlyAnimated(npc.index));
        return pool.sort((a, b) =>
            gapTo(tile, a.networkTile(), a.size) - gapTo(tile, b.networkTile(), b.size))[0] ?? null;
    }

    private adjacentTargets(here: Tile, exclude: number): Npc[] {
        return livingAxes(here, 12, this.bot.target)
            .filter(npc => npc.index !== exclude && gapTo(here, npc.networkTile(), npc.size) <= 1);
    }

    validate(): boolean {
        return !swarmNear() && !RandomEvents.busy()
            && (this.bot.flicker.hasTarget() || this.candidate() !== null);
    }

    private refresh(index: number): Npc | null {
        const npc = Npcs.all().find(candidate => candidate.index === index) ?? null;
        // Why: the server reuses NPC indices, so a dead axe's slot can hold an unrelated NPC that would swallow every click.
        return npc !== null && (npc.name ?? '').toLowerCase() === this.bot.target.toLowerCase() ? npc : null;
    }

    private gap(npc: Npc): number {
        const here = Game.tile();
        return here ? gapTo(Tile.from(here), npc.networkTile(), npc.size) : -1;
    }

    private engage(npc: Npc, reason: string): void {
        this.zeroHealthTicks = 0;
        this.bot.flicker.start();
        this.bot.flicker.resume();
        this.bot.flicker.hold();
        this.bot.flicker.engage(npc);
        this.bot.setStatus(`attacking ${npc.name ?? 'target'}`);
        const face = npc.targetsMe() ? 'me' : npc.targetsAnotherPlayer() ? 'other' : 'none';
        this.bot.log(
            `select ${npc.index} reason=${reason} at=${npc.tile().x},${npc.tile().z} ` +
            `gap=${this.gap(npc)} hp=${npc.health} anim=${npc.anim} face=${face}`
        );
    }

    /** Why: one user event per tick, so a prayer batch can never leave the interaction cleared for a whole swing. */
    private clickCurrent(target: Npc, reason: string, gap: number): void {
        target.interact('Attack');
        actions.flushOut();
        this.bot.log(`click ${target.index} ${reason} gap=${gap} hp=${target.health} anim=${target.anim}`);
    }

    private lastReportAt = -20;

    private reportAround(tile: Tile): void {
        const tick = BotHost.tickCount;
        if (tick - this.lastReportAt < 20) {
            return;
        }
        this.lastReportAt = tick;
        const all = Npcs.all();
        const named = all.filter(n => (n.name ?? '').toLowerCase() === this.bot.target.toLowerCase());
        const withAttack = named.filter(n => n.actions().some(a => /^attack$/i.test(a)));
        const nearby = named.filter(n => n.distance() <= 15);
        this.bot.log(
            `no live target: named=${named.length} attackOp=${withAttack.length} ` +
            `within15=${nearby.length} alive15=${nearby.filter(n => !dead(n)).length} ` +
            `query=${livingAxes(tile, 30, this.bot.target).length}`
        );
        this.bot.log(`around: ${nearby
            .map(n => `${n.name}#${n.index} d=${n.distance()} hp=${n.health}/${n.totalHealth} anim=${n.anim} ops=${n.actions().join('/')}`)
            .join(' | ') || 'nothing within 15'}`);
    }

    async execute(): Promise<void> {
        const ctx = this.bot;
        if (swarmNear() || RandomEvents.busy()) {
            ctx.flicker.idle();
            return;
        }
        let current = this.candidate();
        if (!current) {
            const here = Game.tile();
            if (here) {
                this.reportAround(Tile.from(here));
            }
            ctx.flicker.idle();
            return;
        }
        this.engage(current, 'start');

        while (!ctx.died) {
            if (swarmNear() || RandomEvents.busy()) {
                ctx.flicker.idle();
                return;
            }
            if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
                return;
            }
            this.noteAnimated();
            // Why: this loop blocks sibling tasks, so a due bank trip has to break out here for BankTrip to run.
            if (ctx.bankReason() !== null) {
                return;
            }
            const here = Game.tile();
            if (!here) {
                return;
            }
            const tile = Tile.from(here);
            const gap = gapTo(tile, current.networkTile(), current.size);

            if (gap > 1) {
                this.unreachableTicks++;
                ctx.flicker.stopAttacking();
                // Why: if another axe is already fighting us, single combat makes it the only legal target.
                const attacker = this.fightingUs();
                if (attacker && attacker.index !== current.index) {
                    ctx.log(`switch ${current.index}->${attacker.index}: it is fighting us, current gap ${gap}`);
                    current = attacker;
                    this.unreachableTicks = 0;
                    this.engage(current, 'attacker');
                    await Execution.delayTicks(1);
                    continue;
                }
                // Why: single-combat refuses a new target ("I'm already under attack!"), so only switch when not in combat.
                if (!Game.inCombat() && this.unreachableTicks >= 2) {
                    const adjacent = this.pick(this.adjacentTargets(tile, current.index));
                    if (adjacent) {
                        ctx.log(`switch ${current.index}->${adjacent.index}: current gap ${gap}, adjacent gap ${this.gap(adjacent)}`);
                        current = adjacent;
                        this.unreachableTicks = 0;
                        this.engage(current, 'adjacent');
                        await Execution.delayTicks(1);
                        continue;
                    }
                }
                if (this.unreachableTicks >= 8 && !Game.inCombat()) {
                    this.unreachableTicks = 0;
                    const next = this.candidate();
                    if (next && next.index !== current.index) {
                        ctx.log(`retarget ${current.index}->${next.index}: current gap ${gap}, not reached in 8 ticks`);
                        current = next;
                        this.engage(current, 'retry');
                        await Execution.delayTicks(1);
                        continue;
                    }
                }
                // Why: auto-retaliate stops once aggression lapses, so the run clicks the target itself.
                if (BotHost.tickCount - this.lastApproach >= 3) {
                    this.lastApproach = BotHost.tickCount;
                    this.clickCurrent(current, 'approach', gap);
                }
                await Execution.delayTicks(1);
                continue;
            }

            this.unreachableTicks = 0;
            const fresh = this.refresh(current.index);
            if (!fresh || dead(fresh)) {
                if (fresh && dead(fresh)) {
                    ctx.countKill();
                }
                const next = this.candidate();
                if (!next) {
                    this.reportAround(tile);
                    ctx.flicker.idle();
                    return;
                }
                current = next;
                this.engage(current, 'next');
            } else {
                current = fresh;
                // Why: a client-side corpse can keep totalHealth 0 forever; only ignore it if it is not fighting back.
                if (fresh.health === 0 && fresh.totalHealth === 0
                    && !fresh.targetsMe() && !engagedAnim(fresh, this.bot.target)) {
                    this.zeroHealthTicks++;
                    if (this.zeroHealthTicks >= 4) {
                        ctx.log(`retarget ${fresh.index}: no health after ${this.zeroHealthTicks} ticks`);
                        this.staleAt.set(fresh.index, BotHost.tickCount);
                        this.zeroHealthTicks = 0;
                        const next = this.pick(livingAxes(tile, this.bot.roam, this.bot.target)
                            .filter(npc => npc.index !== fresh.index));
                        if (!next) {
                            ctx.flicker.idle();
                            return;
                        }
                        current = next;
                        this.engage(current, 'stale');
                        await Execution.delayTicks(1);
                        continue;
                    }
                } else {
                    this.zeroHealthTicks = 0;
                }
                // Why: a different axe can attack us before the current one retaliates; in single combat only that attacker is legal.
                const attacker = this.fightingUs();
                if (attacker && attacker.index !== current.index) {
                    ctx.log(`switch ${current.index}->${attacker.index}: it is fighting us`);
                    current = attacker;
                    this.unreachableTicks = 0;
                    this.engage(current, 'attacker');
                } else if (!ctx.flicker.hasTarget()) {
                    this.engage(current, 're-engage');
                } else {
                    this.clickCurrent(current, 'engaged', 0);
                }
            }

            if (ctx.useSpecial && !swingStartedThisTick() && !Special.armed() && Special.ready(Special.wielded())) {
                if (await Special.arm()) {
                    ctx.log(`special armed with ${Special.wielded()}`);
                }
            }

            if (ctx.usePotions && !swingStartedThisTick() && nextPotion(ctx.potions) !== null) {
                await sipBoost(ctx.potions, message => ctx.log(message));
                const after = this.refresh(current.index);
                if (after && after.health > 0) {
                    current = after;
                }
            }

            if (!swingStartedThisTick() && prayerLow() && prayerDose() !== null) {
                await sipPrayer(message => ctx.log(message));
            }

            if (!swingStartedThisTick() && ctx.foodName !== 'Off'
                && Skills.hpFraction() * 100 <= ctx.eatAtHp && foodCount(ctx.foodName) > 0) {
                await eatOne(ctx.foodName, message => ctx.log(message));
            }

            await Execution.delayTicks(1);
        }
    }
}
