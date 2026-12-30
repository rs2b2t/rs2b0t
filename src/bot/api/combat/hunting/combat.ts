import { reader } from '../../../adapter/ClientAdapter.js';
import type { Task } from '../../bot/Bot.js';
import { buryOneInFight } from '../fightUpkeep.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Execution } from '../../execution/Execution.js';
import { Game, facingPlayer } from '../../game/Game.js';
import { Npcs, type Npc } from '../../npcs/Npcs.js';
import { Skills } from '../../skills/Skills.js';
import { Sustain } from '../../sustain/Sustain.js';
import { ChatDialog } from '../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../walking/Traversal.js';
import { DirectNavigator } from '../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../geometry/Tile.js';
import { SAFESPOT_BLIND_MS, bodyOrigin, chaseMode, engageRangeFor, gapTo, holdDue, hurtOnSpot, nextSafespot, noteSighting, retreatAim, retreatDue, settled, type Sighting, type Style } from './logic.js';
import { huntNames, KBD_LAIR, GUTANOTH_BLUE, HEROES_BLUE, TAVERLEY_BLACK, TAVERLEY_BLUE, type DragonSite } from './sites.js';
import { waitFed, walkApproach, type JiveHost } from './supply.js';

/** What a fight needs from the bot on top of what supply needs. */
export interface CombatHost extends JiveHost {
    readonly fight?: Fight;
    died: boolean;
    targetIdx: number | null;
    countKill(): void;
    rotateSpawns?(): boolean;
    countBurial(): void;
    hpFraction(): number;
    panicHp(): number;
    retreatHp(): number;
    hasFood(): boolean;
    needEat(): boolean;
    eatOnce(): Promise<boolean>;
    shieldReady?(): boolean;
    ensureMeleeStyle?(target: Npc): Promise<boolean>;
    buryBones(): boolean;
    boneName(): string;
    safespotIndex(): number;
    setSafespotIndex(n: number): void;
    /** Arm the spec bar before the next attack. Optional: a host without one never specials. */
    armSpecial?(): Promise<void>;
}

const ATTACK = 'Attack';

const FIELD_RADIUS = 10;
const APPROACH_RADIUS = 12;

const FIGHT_MS = 120_000;
const FIGHT_PASSES = 600;
const LEASH_MS = 12_000;
const LEASH_PASSES = 60;

const RE_ENGAGE_MS = 4000;
const ENGAGE_SETTLE_MS = 1200;
const KILL_GRACE_MS = 6000;
// Why: a dragon standing where the tiles beside it are rock takes the click, walks the bot to the nearest tile it can reach and never gets a swing; a minute fired once on a live fight in a dry spell, and ninety seconds is thirty swings, one fight in a thousand at a quarter hit chance.
const CHASE_STALL_MS = 90_000;
const CHASE_SKIP_MS = 90_000;

const TAKEN_SKIP_MS = 15_000;
const LEASH_SKIP_MS = 20_000;
const PULL_SKIP_MS = 8000;
const REFUSED_SKIP_MS = 5000;

const HOP_ATTEMPTS = 4;
const HOP_MS = 2000;
const RETURN_MS = 60_000;
const APPROACH_MS = 120_000;

/** A gap this long between two of Fight's own polls is time the bot spent somewhere other than the tile. */
const HOLD_GAP_MS = 10_000;
/** How often an empty field with adults in the scene is explained, one line, under Verbose. */
const FIELD_DIAG_MS = 10_000;
const FIELD_DIAG_RADIUS = 16;

/** How long a body must hold its tile before a safespot style clicks it. */
const SETTLE_MS = 1200;
/** A stalled target is re-clicked every few seconds, so only one line in this many says so. */
const REISSUE_LOG_EVERY = 10;

const RETREAT_HOPS = 4;
const RETREAT_HOP_MS = 3000;
const RETREAT_RETRY_MS = 5000;

/** Whether the ladder ran, and whether the bot is back on a tile it can fight from. */
type Step = 'held' | 'moved' | 'stuck';

function claimedByAnother(site: DragonSite, npc: Npc, checkCombatBar = false): boolean {
    if (site.multiway && npc.name === site.target) {
        const tile = npc.networkTile();
        const origin = bodyOrigin(tile, npc.size);
        if (site.multiway({ ...origin, level: tile.level })) return false;
    }
    return npc.targetsAnotherPlayer() || (checkCombatBar && npc.inCombat && !npc.targetsMe());
}

export function anchorFor(site: DragonSite, style: Style, index: number): Tile {
    if (style === 'melee') {
        return site.meleeAnchor;
    }
    // Why: nextSafespot holds its index unclamped, so the clamp lives here where the tile is read.
    return site.safespots[Math.min(index, site.safespots.length - 1)] ?? site.meleeAnchor;
}

function usesSafespot(style: Style): boolean {
    return style !== 'melee';
}

// Why: every Taverley, Heroes' and Gu'Tanoth lair is an open room where a dragon rarely walks up to the anchor on its own, so melee clicks Attack and lets the server carry it beside the body. The black room was left out of the list when melee was added for the blue sites, and its melee run waited on the anchor forever for a dragon that never closed.
const MELEE_CHASE_SITES = [TAVERLEY_BLUE.key, TAVERLEY_BLACK.key, HEROES_BLUE.key, GUTANOTH_BLUE.key];

export function chasesTarget(site: DragonSite, style: Style): boolean {
    return chaseMode(style, site.fireAtRange === true || MELEE_CHASE_SITES.includes(site.key));
}

function holdsAnchor(site: DragonSite, style: Style): boolean {
    return !chasesTarget(site, style);
}

function spotName(style: Style, index: number): string {
    return usesSafespot(style) ? `safespot ${index}` : 'the melee anchor';
}

function label(site: DragonSite): string {
    return site.target.toLowerCase();
}

function atTile(t: Tile): boolean {
    const here = Game.tile();
    return here !== null && here.x === t.x && here.z === t.z && here.level === t.level;
}

// Why: the server walks an Attack click until it has line of sight, and a safespot sees a body in only some of the places it wanders, so a target the tile cannot see is a walk off the tile.

/** Whether an Attack click from `spot` at this body fires without the server walking closer. */
function sightedFrom(spot: Tile, n: Npc): boolean {
    const o = bodyOrigin(n.networkTile(), n.size);
    return Reachability.lineOfSight(spot, { x: o.x, z: o.z, level: spot.level }, n.size);
}

// Why: the query name match is exact, so 'Baby blue dragon' never matches 'Blue dragon' and the babies stay untargeted.

function huntableNear(site: DragonSite, name: string, ours: number | null, radius: number, from: Tile | null): Npc[] {
    return Npcs.query()
        .name(name)
        .action(ATTACK)
        .where(n => (from === null ? n.distance() <= radius : gapTo(from, n.networkTile(), n.size) <= radius)
            && site.inArea(from === null ? n.tile() : n.networkTile()) && (from === null || sightedFrom(from, n))
            && (n.index === ours || !claimedByAnother(site, n, true)))
        .results();
}

// Why: the stand is idle while its dragon respawns, so the filler is taken then and only then, or it would trade the drop the trip is for. One already engaged stays in the field though: a greater demon on 87 health dropped the moment a dragon respawns heals back before the next lull and is never killed, which live looked like three engagements and no kill. A filler that is biting us stays in too, since losing a metal dragon's aggro is harder than killing it and auto-retaliate is already hitting it.
/** Adults inside `radius` that no other player is fighting and that `from` can see: the target's own first, plus a filler already being fought or biting us, and the rest of the filler only when the target is not up. */
function adultsNear(site: DragonSite, ours: number | null, radius: number, from: Tile | null): Npc[] {
    const primary = huntableNear(site, site.target, ours, radius, from);
    if ((site.alsoHunt?.length ?? 0) === 0) {
        return primary;
    }
    const filler = site.alsoHunt!.flatMap(name => huntableNear(site, name, ours, radius, from));
    if (primary.length === 0) {
        return filler;
    }
    const engaged = filler.filter(n => n.index === ours || n.targetsMe());
    return [...engaged, ...primary];
}

// Why: auto-retaliate swings the casts to whatever bit us last, and a loop that keeps re-clicking the dragon it chose fights its own client; the face entity is the one thing the client says about who we are hitting, so the loop follows it and the kill is counted under that dragon.
/** The huntable npc our own character is facing, when auto-retaliate has picked one. */
function retaliationTarget(site: DragonSite): Npc | null {
    const fe = reader.selfFaceEntity();
    if (fe < 0 || facingPlayer(fe)) {
        return null;
    }
    const names = huntNames(site);
    return Npcs.all().find(n => n.index === fe && names.includes(n.name ?? '')) ?? null;
}

function stillThere(idx: number, name: string): boolean {
    return Npcs.all().some(n => n.index === idx && n.name?.toLowerCase() === name);
}

function onAnySafespot(site: DragonSite): boolean {
    return site.safespots.some(spot => atTile(spot));
}

/** Whether to break off and heal on a safespot rather than where the bot stands. */
function retreatNeeded(host: CombatHost, site: DragonSite): boolean {
    const here = Game.tile();
    return here !== null && retreatDue({
        inLair: site.inArea(here),
        onSafespot: onAnySafespot(site),
        hpFrac: host.hpFraction(),
        retreatHp: host.retreatHp(),
        hasFood: host.hasFood(),
        spots: site.safespots.length
    });
}

// Why: `HoldSafespot` and `WalkToSpot` sit above `Fight` and read its chase state, but nothing outside this file does, and a class-private member cannot be read across sibling task instances.
const CHASE_TARGET = Symbol('Fight.hasChaseTarget');

export class Fight implements Task {
    private engaged: number | null = null;
    private readonly killedSpawns = new Map<number, number>();
    private kills = 0;
    private lootTarget: number | null = null;
    /** What the engaged npc is called, so a site that fills downtime names the thing it killed. */
    private engagedName = '';
    private seenAt = 0;
    private engagedAt = 0;
    private engagedHealth = -1;
    private lastHp = -1;
    private watchedAnchor: Tile | null = null;
    private unattackableSince: number | null = null;
    private blindSince = 0;
    private polledAt = 0;
    private diagAt = 0;
    private biterNotedAt = 0;
    private reclickedAt = 0;
    /** When the engaged dragon last lost health under the loop's eye, or was first engaged. */
    private damagedAt = 0;
    private reissues = 0;
    private readonly skip = new Map<number, number>();
    private readonly seen = new Map<number, Sighting>();

    constructor(private readonly host: CombatHost, private readonly site: DragonSite) {}

    blocksLoot(): boolean {
        if (!Game.sceneReady()) {
            return true;
        }
        if (this.engaged !== null) {
            return true;
        }
        if (this.lootTarget !== null && !stillThere(this.lootTarget, this.engagedName || label(this.site))) {
            this.lootTarget = null;
        }
        return this.lootTarget !== null;
    }

    [CHASE_TARGET](): boolean {
        return chasesTarget(this.site, this.host.style()) && this.field(FIELD_RADIUS)
            .some(n => (this.skip.get(n.index) ?? 0) < performance.now() && !(n.health === 0 && n.snap.totalHealth > 0));
    }

    reset(): void {
        this.clearTarget();
        this.lootTarget = null;
        this.interruptWatch();
    }

    interruptWatch(): void {
        this.lastHp = -1;
        this.watchedAnchor = null;
        this.unattackableSince = null;
        this.blindSince = performance.now();
    }

    validate(): boolean {
        if (this.host.shieldReady?.() === false) {
            return false;
        }
        const onSpot = atTile(this.anchor());
        this.watch(onSpot);
        if (!this.site.inArea(Game.tile()) || this.host.hpFraction() < this.host.panicHp()) {
            return false;
        }
        if (holdsAnchor(this.site, this.host.style()) && !onSpot) {
            return false;
        }
        return this.engaged !== null || this.field(FIELD_RADIUS).length > 0 || this.alternate() !== undefined || this.blindDue();
    }

    // Why: the blind clock belongs to the tile the bot is standing on, and this task is skipped whenever anything above it runs, so a long gap between polls is time spent walking in, looting or banking rather than time the tile showed nothing.

    /** Stamp the poll, restarting the blind clock unless the bot has been on the tile since the last poll. */
    private watch(onSpot: boolean): void {
        const now = performance.now();
        const anchor = this.anchor();
        if (!onSpot || !this.watchedAnchor?.equals(anchor) || now - this.polledAt > HOLD_GAP_MS) {
            this.interruptWatch();
        }
        this.watchedAnchor = onSpot ? anchor : null;
        this.polledAt = now;
    }

    // Why: the ladder only turns inside execute(), so a spot that sees nothing at all would never rotate if an empty field kept the task from running.

    /** Whether the safespot has gone blind long enough to owe a rotation. */
    private blindDue(): boolean {
        return usesSafespot(this.host.style())
            && this.site.safespots.length > 1
            && performance.now() - this.blindSince >= SAFESPOT_BLIND_MS;
    }

    async execute(): Promise<void> {
        const style = this.host.style();
        const name = label(this.site);
        this.host.setStatus(`fighting ${name}s`);
        const deadline = performance.now() + FIGHT_MS;
        for (let pass = 0; pass < FIGHT_PASSES && performance.now() < deadline; pass++) {
            if (!Game.sceneReady() || EventSignal.pending() || this.host.died || ChatDialog.canContinue() || this.host.shieldReady?.() === false) {
                this.interruptWatch();
                return;
            }
            // Why: eating in dragonfire loses the race, so the fight hands the loop back at the retreat line the same way the task order puts Retreat above Eat.
            // Why: needEat is false with an empty pack, so gating on it alone kept a foodless fight running for the 5s that killed a live run; it now guards only the case it was written for, a fed retreat that would not eat at the end and shuttles.
            if ((!this.host.hasFood() || this.host.needEat()) && retreatNeeded(this.host, this.site)) {
                return;
            }
            // Why: on a site that breathes at the tile an empty pack is hp draining with nothing to stop it, so the fight hands back at once and the bank run above it fires with the hp still there.
            if (this.site.rangedThreat === true && !this.host.hasFood()) {
                return;
            }
            // Why: an eat that never lands means an empty pack, and looping on it burns every pass without pumping Sustain or reaching the panic check below.
            if (this.host.needEat() && !(await this.host.eatOnce())) {
                return;
            }
            if (this.host.hpFraction() < this.host.panicHp()) {
                return;
            }
            const step = await this.ladder();
            if (step === 'stuck') {
                return;
            }
            if (step === 'moved') {
                continue;
            }
            // Why: completion yields to the higher-priority loot tasks before acquiring another dragon.
            if (this.settleKill(name)) {
                return;
            }
            if (holdsAnchor(this.site, style) && !atTile(this.anchor()) && !(await this.walkBack())) {
                return;
            }

            if (this.site.key === TAVERLEY_BLUE.key && style === 'range' && this.engaged !== null) {
                if (this.field(FIELD_RADIUS).some(n => n.index === this.engaged)) {
                    this.unattackableSince = null;
                } else {
                    this.unattackableSince ??= performance.now();
                    if (performance.now() - this.unattackableSince >= SAFESPOT_BLIND_MS) {
                        this.skip.set(this.engaged, performance.now() + LEASH_SKIP_MS);
                        this.clearTarget();
                    }
                }
            }
            const field = this.field(FIELD_RADIUS);
            if (MELEE_CHASE_SITES.includes(this.site.key) && style === 'melee') {
                const dying = field.find(n => n.index === this.engaged && n.health === 0 && n.snap.totalHealth > 0);
                if (dying) {
                    await this.idle();
                    continue;
                }
                const attacker = field.find(n => n.index === this.engaged && n.targetsMe()) ?? field.find(n => n.targetsMe());
                if (attacker && attacker.index !== this.engaged) {
                    this.skip.delete(attacker.index);
                    if (await this.engage(attacker, name)) continue;
                }
            }
            for (const n of field) {
                this.seen.set(n.index, noteSighting(this.seen.get(n.index), usesSafespot(style) ? n.networkTile() : n.tile(), performance.now()));
            }
            const facing = retaliationTarget(this.site);
            // Why: a chase runs with retaliate off, so the face is always its own target and adopting it re-took a dragon the stall skip had dropped.
            if (holdsAnchor(this.site, style) && facing !== null && facing.index !== this.engaged) {
                const gap = gapTo(this.anchor(), usesSafespot(style) ? facing.networkTile() : facing.tile(), facing.size);
                // Why: a biter the field already holds is one the loop can fight from the tile; one it does not, parked a tile past the radius, walks the bot off if the client is left chasing it and drops out again next pass, so the engaged dragon is clicked again at once to cancel the walk.
                if (field.some(n => n.index === facing.index)) {
                    const shown = (facing.name ?? name).toLowerCase();
                    this.host.log(`retaliating at ${shown} ${facing.index} at ${facing.tile()} (gap ${gap}), so it is the target now`);
                    this.engagedName = shown;
                    this.reissues = 0;
                    this.setTarget(facing.index);
                    this.engagedHealth = -1;
                } else {
                    const mine = this.engaged === null ? undefined : field.find(n => n.index === this.engaged);
                    // Why: a fresh Attack click restarts the swing, and one every pass never let a cast finish: 140 re-clicks in six minutes landed nothing. The click back waits out the engage cadence, which is longer than a cast.
                    if (mine && performance.now() - this.reclickedAt >= RE_ENGAGE_MS) {
                        this.reclickedAt = performance.now();
                        if (performance.now() - this.biterNotedAt > FIELD_DIAG_MS) {
                            this.biterNotedAt = performance.now();
                            this.host.vlog?.(`${(facing.name ?? name).toLowerCase()} ${facing.index} bites from gap ${gap}, beyond reach; clicking ${this.engagedName} ${mine.index} back`);
                        }
                        await this.engage(mine, name);
                        continue;
                    }
                }
            }
            const live = this.engaged === null ? undefined : (field.find(n => n.index === this.engaged) ?? (facing?.index === this.engaged ? facing : undefined));
            if (live && claimedByAnother(this.site, live)) {
                this.host.log(`${name} ${live.index} was taken by another player. Finding another.`);
                this.skip.set(live.index, performance.now() + TAKEN_SKIP_MS);
                this.clearTarget();
                continue;
            }
            // Why: Game.inCombat() reads our own combat bar, which never lights up while safespotting, so a changing target health is the only proof the attack landed.
            if (live) {
                if (style === 'melee' && await this.host.ensureMeleeStyle?.(live) === false) {
                    await this.idle();
                    continue;
                }
                if (live.health !== this.engagedHealth) {
                    // Why: a re-issue clears the health it knew and restarts the engage clock, so a fight landing nothing looked fresh every few seconds; only a drop the loop watched counts as damage.
                    if (this.engagedHealth !== -1 && live.health < this.engagedHealth) {
                        this.damagedAt = performance.now();
                    }
                    this.engagedHealth = live.health;
                    this.engagedAt = performance.now();
                }
                if (!holdsAnchor(this.site, style) && performance.now() - this.damagedAt > CHASE_STALL_MS) {
                    const here = Game.tile();
                    this.host.log(`${this.engagedName || name} ${live.index} took no damage for ${CHASE_STALL_MS / 1000}s from (${here?.x}, ${here?.z}), so there is no way in beside it. Skipping it for ${CHASE_SKIP_MS / 1000}s.`);
                    this.skip.set(live.index, performance.now() + CHASE_SKIP_MS);
                    this.clearTarget();
                    continue;
                }
                if (performance.now() - this.engagedAt < RE_ENGAGE_MS) {
                    // Why: the energy comes back mid-fight and only a re-click used to arm it, so a long fight spent one special; armed here, the next swing or shot takes it.
                    await this.host.armSpecial?.();
                    await this.idle();
                    continue;
                }
            }

            const now = performance.now();
            // Why: with two dragons in view the nearest one changes as they shuffle, and a pick that follows it splits the casts between them; the one already engaged, by click or by retaliation, keeps the fight until it is down or gone.
            const target = (this.engaged === null ? undefined : field.find(n => n.index === this.engaged && (this.skip.get(n.index) ?? 0) < now))
                ?? field
                    .filter(n => (this.skip.get(n.index) ?? 0) < now && (!usesSafespot(style) || this.inReach(n) || settled(this.seen.get(n.index), now, SETTLE_MS)))
                    .sort((a, b) => (this.host.rotateSpawns?.() === true ? (this.killedSpawns.get(a.index) ?? 0) - (this.killedSpawns.get(b.index) ?? 0) : 0) || (holdsAnchor(this.site, style) ? Number(this.inReach(b)) - Number(this.inReach(a)) : 0) || a.distance() - b.distance())[0];
            if (!target) {
                this.explainEmptyField(now);
                await this.idle();
                return;
            }
            if (holdsAnchor(this.site, style) && !this.inReach(target)) {
                if (!(await this.leash(target.index))) {
                    this.skip.set(target.index, now + LEASH_SKIP_MS);
                }
                continue;
            }
            if (!(await this.engage(target, name))) {
                continue;
            }
            if (holdsAnchor(this.site, style) && !atTile(this.anchor())) {
                this.skip.set(target.index, performance.now() + PULL_SKIP_MS);
                this.host.log(`${name} ${target.index} pulled us off ${spotName(style, this.host.safespotIndex())}. Skipping it for ${PULL_SKIP_MS / 1000}s.`);
                this.clearTarget();
            }
        }
    }

    private anchor(): Tile {
        return anchorFor(this.site, this.host.style(), this.host.safespotIndex());
    }

    private alternate(): number | undefined {
        if (this.site.key !== TAVERLEY_BLACK.key || this.host.style() !== 'range' || !atTile(this.anchor()) || this.blocksLoot()) {
            return undefined;
        }
        const ready = (spot: Tile): boolean => adultsNear(this.site, null, FIELD_RADIUS, spot)
            .some(n => gapTo(spot, n.networkTile(), n.size) <= engageRangeFor('range') && (this.skip.get(n.index) ?? 0) < performance.now());
        if (ready(this.anchor())) {
            return undefined;
        }
        return this.site.safespots.map((spot, index) => ({ spot, index }))
            .filter(({ spot }) => TAVERLEY_BLACK.safespots.some(existing => existing.equals(spot)) && ready(spot))
            .sort((a, b) => a.spot.distanceTo(this.anchor()) - b.spot.distanceTo(this.anchor()))[0]?.index;
    }

    // Why: the Brimhaven run stood a dragon's breath away from one for two minutes with no engage line, and nothing said which filter was dropping it; the lines are joined, since the harness shows only a few per poll.

    /** One Verbose line naming every adult near the stand and which of the field's filters it fails. */
    private explainEmptyField(now: number): void {
        if (!this.host.vlog || now - this.diagAt < FIELD_DIAG_MS) {
            return;
        }
        this.diagAt = now;
        const spot = this.anchor();
        const names = huntNames(this.site);
        const near = Npcs.query().where(n => names.includes(n.name ?? '')).within(FIELD_DIAG_RADIUS).results();
        if (near.length === 0) {
            return;
        }
        const rows = near.map(n => {
            const t = usesSafespot(this.host.style()) ? n.networkTile() : n.tile();
            const seen = this.seen.get(n.index);
            return `${n.index}@${t.x},${t.z} gap ${gapTo(spot, t, n.size)} sight ${sightedFrom(spot, n) ? 'y' : 'n'} combat ${n.inCombat ? 'y' : 'n'} me ${n.targetsMe() ? 'y' : 'n'} other ${n.targetsAnotherPlayer() ? 'y' : 'n'} settled ${settled(seen, now, SETTLE_MS) ? 'y' : 'n'} skip ${(this.skip.get(n.index) ?? 0) > now ? 'y' : 'n'}`;
        });
        this.host.vlog(`no target from ${spot}: ${rows.join(' | ')}`);
    }

    private field(radius: number): Npc[] {
        if (this.site.key === TAVERLEY_BLUE.key && this.host.style() === 'range') {
            return adultsNear(this.site, this.engaged, Math.min(radius, engageRangeFor('range')), this.anchor())
                .filter(n => (this.engaged === null || n.index === this.engaged) && (this.skip.get(n.index) ?? 0) < performance.now());
        }
        if (this.site.targetPen) {
            const spot = this.anchor();
            const pen = this.site.targetPen;
            return adultsNear(this.site, this.engaged, Math.min(radius, engageRangeFor(this.host.style())), spot)
                .filter(n => pen(n.networkTile()));
        }
        const searchScene = this.host.rotateSpawns?.() === true || (this.site.key === KBD_LAIR.key && this.host.style() === 'melee');
        const adults = adultsNear(this.site, this.engaged, searchScene ? Infinity : radius, usesSafespot(this.host.style()) ? this.anchor() : null);
        if (this.host.style() === 'melee') {
            const names = this.site.key === TAVERLEY_BLUE.key ? ['Baby blue dragon']
                : this.site.key === GUTANOTH_BLUE.key ? ['Blue dragon', 'Greater demon', 'Ogre chieftain'] : [];
            const defenders = names.filter(name => !huntNames(this.site).includes(name))
                .flatMap(name => huntableNear(this.site, name, this.engaged, radius, null))
                .filter(n => n.index === this.engaged || n.targetsMe());
            return [...defenders, ...adults];
        }
        return adults;
    }

    /** Whether an Attack click from the anchor lands without the server walking the bot closer. */
    private inReach(n: Npc): boolean {
        return gapTo(this.anchor(), usesSafespot(this.host.style()) ? n.networkTile() : n.tile(), n.size) <= engageRangeFor(this.host.style());
    }

    private setTarget(idx: number): void {
        if (idx !== this.engaged) {
            this.damagedAt = performance.now();
            this.unattackableSince = null;
        }
        this.engaged = idx;
        this.lootTarget = idx;
        this.host.targetIdx = idx;
        this.seenAt = performance.now();
    }

    private clearTarget(): void {
        this.engaged = null;
        this.unattackableSince = null;
        this.reissues = 0;
        this.host.targetIdx = null;
        this.engagedHealth = -1;
    }

    // Why: a target index that vanished while the loop was away at the bank is a respawn rather than a kill, so a vanish only counts near the last sighting.

    /** True when the pending engagement ended, including a stale disappearance. */
    private settleKill(name: string): boolean {
        if (this.engaged === null) {
            return false;
        }
        if (stillThere(this.engaged, this.engagedName || name)) {
            this.seenAt = performance.now();
            return false;
        }
        const killed = performance.now() - this.seenAt < KILL_GRACE_MS;
        if (killed) {
            this.killedSpawns.set(this.engaged, ++this.kills);
            if (huntNames(this.site).some(target => target.toLowerCase() === (this.engagedName || name))) this.host.countKill();
            this.host.log(`${this.engagedName || name} ${this.engaged} down`);
        }
        this.reset();
        return true;
    }

    // Why: the safespots are derived as melee-proof, so a hit landing there means the derivation missed an angle and a blind stretch means a dragon body is parked across it.

    /** Advance the safespot ladder, walking back onto the new tile when it turns. */
    private async ladder(): Promise<Step> {
        const style = this.host.style();
        const hp = Skills.effective('hitpoints');
        const onSpot = atTile(this.anchor());
        this.watch(onSpot);
        const hurt = hurtOnSpot({ rangedThreat: this.site.rangedThreat === true, onSpot, lastHp: this.lastHp, hp });
        this.lastHp = onSpot ? hp : -1;
        if (!usesSafespot(style)) {
            return 'held';
        }
        const index = this.host.safespotIndex();
        const alternate = this.alternate();
        if (alternate !== undefined) {
            this.host.setSafespotIndex(alternate);
            this.blindSince = performance.now();
            return (await this.walkBack()) ? 'moved' : 'stuck';
        }
        if (!hurt && style === 'range' && (this.site.key === TAVERLEY_BLACK.key || this.site.key === TAVERLEY_BLUE.key) && this.blocksLoot()) {
            return 'held';
        }
        if (this.field(FIELD_RADIUS).some(n => this.inReach(n))) {
            this.blindSince = performance.now();
        }
        const blindMs = performance.now() - this.blindSince;
        const next = nextSafespot({ index, spots: this.site.safespots.length, hurt, blindMs });
        if (next === index) {
            return 'held';
        }
        this.host.setSafespotIndex(next);
        // Why: resetting the clock with the index stops one rotation from tripping the next on the same pass.
        this.blindSince = performance.now();
        this.skip.clear();
        const why = hurt ? 'a hit landed' : `nothing in range for ${Math.round(SAFESPOT_BLIND_MS / 1000)}s`;
        this.host.log(`rotating to safespot ${next} at ${anchorFor(this.site, style, next)} (${why})`);
        return (await this.walkBack()) ? 'moved' : 'stuck';
    }

    // Why: walkResilient's arrival probe accepts the closest reachable point, so an exact stand is only proved by reading the position back.

    /** Hop onto the current anchor. False hands the walk to HoldSafespot. */
    private async walkBack(): Promise<boolean> {
        const spot = this.anchor();
        if (atTile(spot)) {
            return true;
        }
        this.interruptWatch();
        const where = spotName(this.host.style(), this.host.safespotIndex());
        this.host.setStatus(`returning to ${where}`);
        for (let i = 0; i < HOP_ATTEMPTS && !atTile(spot) && !EventSignal.pending(); i++) {
            await DirectNavigator.walk(spot);
            if (await waitFed(() => atTile(spot), HOP_MS)) {
                break;
            }
        }
        if (atTile(spot)) {
            return true;
        }
        this.host.log(`could not stand on ${where} at ${spot}. Handing back to the walk-back task.`);
        return false;
    }

    // Why: clicking Attack from beyond weapon range makes the server walk us into range, which steps off the safespot.

    /** Hold the tile while the dragon closes. False means it never did. */
    private async leash(idx: number): Promise<boolean> {
        const name = label(this.site);
        this.host.setStatus(`waiting for ${name} ${idx} to close`);
        // Why: the outline follows what the loop waits on while `engaged` stays with the dragon we clicked Attack on, so a leash that ends in someone else's kill cannot score one.
        this.host.targetIdx = idx;
        const deadline = performance.now() + LEASH_MS;
        for (let pass = 0; pass < LEASH_PASSES && performance.now() < deadline; pass++) {
            if (EventSignal.pending() || this.host.died || ChatDialog.canContinue()) {
                return true;
            }
            if (this.host.needEat() && !(await this.host.eatOnce())) {
                return true;
            }
            if (this.host.hpFraction() < this.host.panicHp() || (await this.ladder()) !== 'held') {
                return true;
            }
            if (!atTile(this.anchor()) && !(await this.walkBack())) {
                return true;
            }
            const field = this.field(FIELD_RADIUS);
            if (this.engaged === null && field.some(n => n.index !== idx && this.inReach(n) && (this.skip.get(n.index) ?? 0) < performance.now())) {
                this.host.targetIdx = null;
                return true;
            }
            const dragon = field.find(n => n.index === idx);
            if (!dragon || this.inReach(dragon)) {
                return true;
            }
            await this.idle();
        }
        this.host.targetIdx = this.engaged;
        return false;
    }

    /** Send the attack and watch for the drag off the safespot. False means the click was refused. */
    private async engage(target: Npc, name: string): Promise<boolean> {
        const style = this.host.style();
        if (this.host.shieldReady?.() === false) {
            return false;
        }
        if (chasesTarget(this.site, style) && !Reachability.canReach(target.tile())) {
            if (!(await Traversal.walkResilient(target.tile(), { radius: 1, attempts: 3, timeoutMs: APPROACH_MS, log: m => this.host.vlog?.(m) }))) {
                this.skip.set(target.index, performance.now() + CHASE_SKIP_MS);
                return false;
            }
            const current = this.field(FIELD_RADIUS).find(n => n.index === target.index && n.id === target.id && n.name === target.name);
            if (!current || claimedByAnother(this.site, current) || !Reachability.canReach(current.tile()) || EventSignal.pending() || this.host.died || !this.host.hasFood()) return false;
            target = current;
        }
        if (style === 'melee' && await this.host.ensureMeleeStyle?.(target) === false) return false;
        await this.host.armSpecial?.();
        if (this.host.shieldReady?.() === false) {
            return false;
        }
        const current = usesSafespot(style) || chasesTarget(this.site, style) ? this.field(FIELD_RADIUS).find(n => n.index === target.index && n.id === target.id && n.name === target.name) : target;
        if (!current || !Game.sceneReady() || EventSignal.pending() || this.host.died || claimedByAnother(this.site, current) || (usesSafespot(style) && (!atTile(this.anchor()) || !this.inReach(current) || (this.skip.get(current.index) ?? 0) > performance.now()))) {
            await this.idle();
            return false;
        }
        // Why: a site that fills downtime kills more than one kind of thing, and a line that names the site's target for all of them reads as the dragon being fought when it is the demon.
        const shown = (target.name ?? name).toLowerCase();
        this.engagedName = shown;
        // Why: a target whose defence roll dwarfs the attack roll shows no health change for minutes, so the re-click runs every few seconds and the line would crowd out everything else.
        if (target.index === this.engaged) {
            this.reissues++;
            if (this.reissues === 1 || this.reissues % REISSUE_LOG_EVERY === 0) {
                this.host.log(`${shown} ${target.index} stalled. Re-issuing the attack (${this.reissues} so far).`);
            }
        } else {
            this.reissues = 0;
            const tile = usesSafespot(style) ? current.networkTile() : current.tile();
            this.host.log(`engaging ${shown} ${target.index} at ${tile} (gap ${gapTo(this.anchor(), tile, current.size)})`);
        }
        if (!(await current.interact(ATTACK))) {
            this.skip.set(target.index, performance.now() + REFUSED_SKIP_MS);
            this.host.log(`${name} ${target.index} refused the attack click. Skipping it for ${REFUSED_SKIP_MS / 1000}s.`);
            await this.idle();
            return false;
        }
        this.setTarget(target.index);
        this.engagedAt = performance.now();
        this.engagedHealth = -1;
        await waitFed(() => (holdsAnchor(this.site, style) && !atTile(this.anchor())) || this.field(FIELD_RADIUS).length === 0, ENGAGE_SETTLE_MS);
        return true;
    }

    // Why: Sustain is call-driven and a safespotting bot never walks, so an idle tick that skips it is a tick the bot cannot eat on.

    /** Spend one idle tick, feeding the sustain hook and burying a bone in the swing cooldown. */
    private async idle(): Promise<void> {
        await Sustain.run();
        if (this.host.buryBones() && (await buryOneInFight(this.host.boneName()))) {
            this.host.countBurial();
            return;
        }
        await Execution.delayTicks(1);
    }
}

// Why: this sits above Eat in the task list, since Eat validates until hp reaches healTo and would otherwise hold the loop for every bite of a heal the dragonfire outpaces.

/** Walk out of the fire onto a safespot, which is where the heal or the walk to the bank then starts. */
export class Retreat implements Task {
    private retryAt = 0;
    private rotated: number | null = null;

    constructor(private readonly host: CombatHost, private readonly site: DragonSite) {}

    validate(): boolean {
        return Date.now() >= this.retryAt && retreatNeeded(this.host, this.site);
    }

    async execute(): Promise<void> {
        this.host.fight?.interruptWatch();
        const here = Game.tile();
        if (here === null) {
            return;
        }
        const { index, next } = retreatAim({ rotated: this.rotated, from: here, spots: this.site.safespots });
        this.rotated = null;
        const spot = this.site.safespots[index]!;
        // Why: the ladder reads this to pick the fight tile, so the run resumes on the tile it ran to rather than walking back out to the old one.
        this.host.setSafespotIndex(index);
        this.host.setStatus(`retreating to safespot ${index}`);
        this.host.log(`retreating to safespot ${index} at ${spot} from ${here.x},${here.z} at ${Math.round(this.host.hpFraction() * 100)}% hp${this.host.hasFood() ? '' : ' with an empty pack'}`);
        // Why: the supervisor pauses the script for the length of a random event, so yielding before the first hop leaves the bot in the fire for all of it. One click goes out, then the loop hands over.
        for (let i = 0; i < RETREAT_HOPS && !atTile(spot); i++) {
            if (this.host.died) {
                return;
            }
            await DirectNavigator.walk(spot);
            if (await waitFed(() => atTile(spot), RETREAT_HOP_MS) || EventSignal.pending()) {
                return;
            }
        }
        if (atTile(spot)) {
            return;
        }
        // Why: this task outranks Eat, so a tile a dragon body or another player is sitting on would hold the loop with no bite taken, and the next tile in the ladder is a working fight spot.
        this.host.setSafespotIndex(next);
        this.rotated = next;
        this.retryAt = Date.now() + RETREAT_RETRY_MS;
        this.host.log(`could not reach safespot ${index} at ${spot}. ${this.host.hasFood() ? 'Eating where we stand' : 'Handing to the bank run'} and trying ${next} in ${RETREAT_RETRY_MS / 1000}s.`);
    }
}

export class HoldSafespot implements Task {
    constructor(private readonly host: CombatHost, private readonly site: DragonSite) {}

    validate(): boolean {
        // Why: a chase stands beside its dragon through the fight's two-minute hand-backs, and this task walked it home at every one, a six-second round trip and a restarted swing each time.
        const chasing = !holdsAnchor(this.site, this.host.style()) && this.host.targetIdx !== null;
        return this.site.inArea(Game.tile())
            && !chasing
            && !this.host.fight?.[CHASE_TARGET]()
            && !atTile(this.spot())
            && holdDue({ onSafespot: onAnySafespot(this.site), hasFood: this.host.hasFood() })
            && this.host.hpFraction() >= this.host.panicHp();
    }

    async execute(): Promise<void> {
        this.host.fight?.interruptWatch();
        const style = this.host.style();
        const index = this.host.safespotIndex();
        const spot = this.spot();
        this.host.setStatus(`returning to ${spotName(style, index)}`);
        await Traversal.walkResilient(spot, { radius: 0, attempts: 4, timeoutMs: RETURN_MS, log: m => this.host.log(`  ${m}`) });
        if (atTile(spot)) {
            return;
        }
        // Why: an occupied or unreachable tile would otherwise be retried forever, and the next tile in the ladder is a working fight spot.
        const spots = this.site.safespots.length;
        const next = usesSafespot(style) && spots > 1 ? (index + 1) % spots : index;
        this.host.log(`${spotName(style, index)} at ${spot} could not be reached${next === index ? '' : `. Rotating to ${next}`}.`);
        this.host.setSafespotIndex(next);
    }

    private spot(): Tile {
        return anchorFor(this.site, this.host.style(), this.host.safespotIndex());
    }
}

export class WalkToSpot implements Task {
    constructor(private readonly host: CombatHost, private readonly site: DragonSite) {}

    validate(): boolean {
        const here = Game.tile();
        // Why: a chase stands beside its dragon, tiles off the camp, and this task sits above Fight, so a live target holds it or every pass walked the bot out of its own fight.
        const chasing = !holdsAnchor(this.site, this.host.style()) && this.host.targetIdx !== null;
        return here !== null
            && this.site.inArea(here)
            && !chasing
            && !this.host.fight?.[CHASE_TARGET]()
            && this.host.hpFraction() >= this.host.panicHp()
            && this.anchor().distanceTo(here) > APPROACH_RADIUS;
    }

    async execute(): Promise<void> {
        this.host.fight?.interruptWatch();
        this.host.setStatus('walking to the fight spot');
        const log = (m: string): void => this.host.log(`  ${m}`);
        const spot = this.anchor();
        await walkApproach(this.host, this.site, spot);
        const style = this.host.style();
        await Traversal.walkResilient(spot, { radius: 0, attempts: 5, timeoutMs: APPROACH_MS, log });
        if (!atTile(spot)) {
            this.host.log(`the walk in stopped short of ${spotName(style, this.host.safespotIndex())} at ${spot}. Closing the gap from the walk-back task.`);
        }
    }

    private anchor(): Tile {
        return anchorFor(this.site, this.host.style(), this.host.safespotIndex());
    }
}
