// docs/reference/quest-covers.md
import { reader } from '../../../adapter/ClientAdapter.js';
import Tile from '../../../geometry/Tile.js';
import { DirectNavigator } from '../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../event/webwalk/geometry/Reachability.js';
import { bodyOrigin } from '../../combat/hunting/logic.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Execution } from '../../execution/Execution.js';
import { Game } from '../../game/Game.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../npcs/Npcs.js';
import { Sustain } from '../../sustain/Sustain.js';
import { Traversal } from '../../walking/Traversal.js';
import { besideBody, bodyGap, CoverWatch, lureTile, type Cover } from './fight/covers.js';
import { CAST_TICKS } from './fight/model.js';
import { holdProtection, renewProtection } from './prayer.js';
import { atCover, castableStrike, castFromCover, castStrike, readyStrikes, spentRune } from './strikeCombat.js';

type Log = (m: string) => void;

const WALK = { radius: 0, attempts: 2, timeoutMs: 60_000 } as const;
/** The way to the fight from wherever the runes were packed. */
const APPROACH = { radius: 0, attempts: 3, timeoutMs: 300_000 } as const;
/** Ticks a short walk may stand still before the walker takes it over. */
const STALL_TICKS = 3;
const LURE_STEPS = 2048;
const TAG_TICKS = 6;
const SPELL_REACH = 10;
/** Why: a foe takes a step before the cast is read, and one that walks out of the ten tiles pulls the account after it. */
const WANDER_REACH = SPELL_REACH - 1;

const here = () => reader.serverTile() ?? Game.tile();
const nearest = (stands: readonly Tile[]): Tile => {
    const me = here();
    const far = (stand: Tile): number => me ? stand.distanceTo(me) : 0;
    return [...stands].sort((a, b) => far(a) - far(b))[0]!;
};
const afresh = (foe: Npc) => Npcs.all().find(npc => npc.index === foe.index && npc.id === foe.id);
const gapFrom = (stand: Tile, foe: Npc): number => bodyGap(bodyOrigin(foe.networkTile(), foe.size), foe.size, stand);
/** Whether a cast from the stand still finds the foe when it has taken the step it may take. */
const openTo = (stand: Tile, foe: Npc, { stays }: Pick<Cover, 'stays'>): boolean =>
    castFromCover(stand, foe) && gapFrom(stand, foe) <= (stays ? SPELL_REACH : WANDER_REACH);

/** Walks a short way at a click a stall, eating on the way; the walker takes over what a click cannot reach. */
async function stepTo(tile: Tile, log: Log): Promise<boolean> {
    if (Reachability.canReach(tile)) {
        let last = here();
        await DirectNavigator.walk(tile);
        for (let still = 0; still < STALL_TICKS && !EventSignal.pending();) {
            await Execution.delayTicks(1);
            if (atCover(tile)) return true;
            await Sustain.run();
            const now = here();
            still = now && last && now.x === last.x && now.z === last.z ? still + 1 : 0;
            last = now;
        }
    }
    return !EventSignal.pending() && Traversal.walkResilient(tile, { ...WALK, log });
}

/** Shoots a foe from tiles it cannot get beside, one move a call. */
export class CoverCaster {
    casts = 0;
    private castAt = -Infinity;
    private seenAt = '';
    private readonly stands: readonly Tile[];
    private readonly watch: CoverWatch;

    /** `spellFor` names the spell to throw at the foe as it stands: the best Strike the pack pays for unless told otherwise. */
    constructor(private readonly cover: Omit<Cover, 'ids'>, private readonly log: Log,
        private readonly spellFor: (foe: Npc) => string | null = castableStrike) {
        this.stands = cover.stands;
        this.watch = new CoverWatch(cover.stands.length);
    }

    /** One move against the foe, at least a tick long. False when there is no spell to throw at it. */
    async act(foe: Npc): Promise<boolean> {
        if (this.cover.beyond || this.cover.waits) return this.wait(foe);
        const stand = this.stands[this.watch.stand]!;
        const me = here();
        const body = bodyOrigin(foe.networkTile(), foe.size);
        const at = `${body.x},${body.z}`;
        const coming = foe.targetsMe() && at !== this.seenAt;
        this.seenAt = at;
        switch (this.watch.next({
            tick: Game.tick(),
            placed: atCover(stand),
            reached: me !== null && besideBody(body, foe.size, me) && reader.selfBlows().length > 0,
            clear: castFromCover(stand, foe),
            coming
        })) {
            case 'cast':
                return this.cast(stand, foe);
            case 'place':
                if (!(await stepTo(this.stands[this.watch.stand]!, this.log))) await Execution.delayTicks(1);
                return true;
            case 'lure':
                return this.draw(stand, foe, body);
            default:
                await this.idle();
                return true;
        }
    }

    /** One tick on the stand, or a walk to it, while no spell hurts the foe. */
    async hold(): Promise<void> {
        const stand = this.stands[this.watch.stand]!;
        if (atCover(stand) || !(await stepTo(stand, this.log))) await this.idle();
    }

    private async idle(): Promise<void> {
        renewProtection();
        await Execution.delayTicks(1);
    }

    private async cast(stand: Tile, foe: Npc): Promise<boolean> {
        const spell = this.spellFor(foe);
        if (!spell) return false;
        if (Game.tick() - this.castAt < CAST_TICKS) {
            await this.idle();
            return true;
        }
        const clicked = Game.tick();
        if (await castStrike(stand, foe, this.log, spell)) {
            this.casts++;
            this.castAt = clicked;
            return true;
        }
        await Execution.delayTicks(1);
        return true;
    }

    // Why: past its leash the foe never comes, and a step in to draw it would put the account in its reach.
    /** Casts from the nearest stand that sees the foe, and waits out its wandering when none does. */
    private async wait(foe: Npc): Promise<boolean> {
        const open = this.stands.filter(stand => openTo(stand, foe, this.cover));
        const stand = nearest(open.length > 0 ? open : this.stands);
        if (atCover(stand) && open.length > 0) return this.cast(stand, foe);
        if (atCover(stand) || !(await stepTo(stand, this.log))) await Execution.delayTicks(1);
        return true;
    }

    // Why: a foe that wanders out of sight of the stand comes to it once hit, and a splash turns it as well as a hit does.
    /** Steps out to where the foe can be shot, casts once and walks back to the stand. */
    private async draw(stand: Tile, foe: Npc, body: { x: number; z: number }): Promise<boolean> {
        const me = here();
        const open = me ? Reachability.routeProbe(me, LURE_STEPS) : () => false;
        const spot = lureTile(stand, tile => bodyGap(body, foe.size, tile), open, tile => castFromCover(tile, foe));
        if (!spot) {
            this.log(`no tile near ${stand} sees ${foe.name}`);
            await Execution.delayTicks(1);
            return true;
        }
        this.log(`drawing ${foe.name} to ${stand} from ${spot}`);
        const spell = this.spellFor(foe);
        if (!spell) return false;
        const target = await stepTo(spot, this.log) ? afresh(foe) : undefined;
        if (target && castFromCover(spot, target)) {
            const rune = spentRune(spell);
            const before = Inventory.count(rune);
            if (await Game.castOnNpc(spell, target)) {
                await Execution.delayUntilTicks(() => EventSignal.pending() || Inventory.count(rune) < before, TAG_TICKS);
            }
        }
        await stepTo(stand, this.log);
        return true;
    }
}

/** The foe of these kinds to shoot, the one on the account first, followed by its index until it is gone. */
export function followFoe(ids: readonly number[]): () => Npc | null {
    let followed: number | null = null;
    return () => {
        const foe = Npcs.all()
            .filter(npc => ids.includes(npc.id) && (followed === null || npc.index === followed)
                && !npc.targetsAnotherPlayer() && !(npc.health === 0 && npc.snap.totalHealth > 0))
            .sort((a, b) => Number(b.targetsMe()) - Number(a.targetsMe()) || a.distance() - b.distance())[0];
        followed ??= foe?.index ?? null;
        return foe ?? null;
    };
}

/** The one of a herd to shoot from its first stand: in sight, hurt before fresh, then the nearest. Null while one falls. */
export function pickFromHerd(cover: Cover): Npc | null {
    const { ids, stands } = cover;
    const stand = stands[0]!;
    const herd = Npcs.all().filter(npc => ids.includes(npc.id) && !npc.targetsAnotherPlayer());
    if (herd.some(npc => npc.health === 0 && npc.snap.totalHealth > 0)) return null;
    const wounds = (npc: Npc): number => npc.snap.totalHealth - npc.health;
    return herd.sort((a, b) => Number(openTo(stand, b, cover)) - Number(openTo(stand, a, cover))
        || wounds(b) - wounds(a) || gapFrom(stand, a) - gapFrom(stand, b))[0] ?? null;
}

export interface CoverFight {
    what: string;
    cover: Cover;
    /** The foe to shoot; one of the cover's own kind when absent. */
    foe?: () => Npc | null;
    /** Ticks before the fight counts as stuck. */
    guard: number;
    /** Breaks the fight off while it holds. */
    stop?: () => boolean;
    log: Log;
}

/** Looks with the foe gone before the fight counts as won. */
const MISSING_TO_WIN = 4;

/** Walks to where the fight starts: the best stand, or past a leash the nearest. */
async function approach({ stands, beyond }: Cover, log: Log): Promise<boolean> {
    const stand = beyond ? nearest(stands) : stands[0]!;
    return atCover(stand) || Traversal.walkResilient(stand, { ...APPROACH, log });
}

async function castDown({ what, cover, foe = followFoe(cover.ids), guard, stop = () => false, log }: CoverFight): Promise<boolean> {
    if (!foe() && !(await approach(cover, log))) return false;
    const caster = new CoverCaster(cover, log);
    const started = Game.tick();
    for (let missing = 0; Game.tick() - started < guard;) {
        if (EventSignal.pending() || stop()) return false;
        await Sustain.run();
        const target = foe();
        if (!target) {
            if (++missing >= MISSING_TO_WIN) break;
            await Execution.delayTicks(1);
            continue;
        }
        missing = 0;
        if (!(await caster.act(target))) {
            log(`${what}: no Strike left to cast after ${caster.casts}`);
            return false;
        }
    }
    const won = foe() === null && caster.casts > 0;
    log(`${what}: ${won ? 'down' : 'not finished'} after ${caster.casts} casts from cover`);
    return won;
}

/** Fights one foe to its death from cover. False when it could not be finished; the quest reads its stage and goes again. */
export async function fightFromCover(fight: CoverFight): Promise<boolean> {
    if (!(await readyStrikes(fight.log))) return false;
    holdProtection('none');
    try {
        return await castDown(fight);
    } finally {
        holdProtection(null);
    }
}
