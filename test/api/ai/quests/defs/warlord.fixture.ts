import { TG_TILE } from '#/bot/api/ai/quests/defs/treegnome/areas.js';
import { answerTicks, away, outOfReach, RING_EDGE, RING_OUTSIDE, RingFight, type RingLook } from '#/bot/api/ai/quests/defs/treegnome/ring.js';

export type Spot = { x: number; z: number };

/** The ground a fight is played on. */
export interface Ground {
    can: (at: Spot, dx: number, dz: number) => boolean;
    sight: (from: Spot, to: Spot) => boolean;
    /** Where an npc that is after `to` heads for: `findNaivePath`. */
    path: (at: Spot, to: Spot) => Spot;
}

const spawn: Spot = TG_TILE.WARLORD;
const HITPOINTS = 170;
const MAXRANGE = 10;
const WANDER = 9;
/** Fire Strike at Magic 13 against his Magic 1. */
const LANDS = 0.772;
const MAX_HIT = 8;
/** An hour of ticks. */
const NO_END = 6000;

/** A seeded generator: the same seed plays the same fight. */
function dice(seed: number): () => number {
    let state = seed + 1;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The Khazard warlord tick by tick, by `npc_combat.rs2`, `npc_retaliate.rs2` and `Npc.ts`. */
class Warlord {
    at = spawn;
    hp = HITPOINTS;
    blows = 0;
    mode: 'wanders' | 'comes' | 'runs' = 'wanders';
    private goal: Spot = spawn;
    private ready = 0;
    private stuck = 0;
    private spells: { tick: number; damage: number }[] = [];

    constructor(private readonly roll: () => number, private readonly ground: Ground) {}

    /** A spell on its way to him: it hurts and is answered on the same tick. */
    hit(tick: number, damage: number): void {
        this.spells.push({ tick, damage });
    }

    turn(clock: number, me: Spot): void {
        if (clock % 100 === 0) this.hp = Math.min(this.hp + 1, HITPOINTS);
        for (const { damage } of this.spells.filter(spell => spell.tick <= clock)) {
            this.hp -= damage;
            if (this.mode === 'comes' && this.ready + 8 >= clock) continue;
            this.ready = clock + 2;
            this.mode = outOfReach(me) ? 'runs' : 'comes';
        }
        this.spells = this.spells.filter(spell => spell.tick > clock);
        if (this.mode === 'wanders') {
            const off = (): number => Math.floor(this.roll() * (2 * WANDER + 1)) - WANDER;
            if (this.roll() < 0.125) this.goal = { x: spawn.x + off(), z: spawn.z + off() };
            this.walk();
        } else if (this.mode === 'runs') {
            this.run(me);
        } else if (outOfReach(me)) {
            // He keeps the way he was going: `resetDefaults` leaves the waypoints alone.
            this.mode = 'wanders';
        } else if (!this.strike(clock, me)) {
            this.goal = this.ground.path(this.at, me);
            this.walk();
            this.strike(clock, me);
        }
    }

    private step(dx: number, dz: number): boolean {
        if ((!dx && !dz) || !this.ground.can(this.at, dx, dz)) return false;
        this.at = { x: this.at.x + dx, z: this.at.z + dz };
        return true;
    }

    private walk(): void {
        const dx = Math.sign(this.goal.x - this.at.x), dz = Math.sign(this.goal.z - this.at.z);
        if (!this.step(dx, dz) && !this.step(dx, 0)) this.step(0, dz);
    }

    private strike(clock: number, me: Spot): boolean {
        const dx = me.x - this.at.x, dz = me.z - this.at.z;
        if (Math.abs(dx) + Math.abs(dz) !== 1 || !this.ground.can(this.at, dx, dz)) return false;
        if (this.ready <= clock) {
            this.ready = clock + 4;
            this.blows++;
        }
        return true;
    }

    private run(me: Spot): void {
        if (away(me, this.at) > 25) {
            this.mode = 'wanders';
            return;
        }
        const dx = me.x < this.at.x ? 1 : -1, dz = me.z < this.at.z ? 1 : -1;
        for (const [x, z] of [[dx, dz], [dx, 0], [0, dz]] as const) {
            if (away({ x: this.at.x + x, z: this.at.z + z }, spawn) > MAXRANGE || !this.step(x, z)) continue;
            this.stuck = 0;
            return;
        }
        if (++this.stuck < 5) return;
        this.stuck = 0;
        this.mode = 'wanders';
    }
}

/** Plays one fight to his death; a share `late` of the account's clicks is read a tick late. Null when it has no end. */
export function playWarlord(seed: number, ground: Ground, { late = 0, hurt = false } = {}): { ticks: number; casts: number; blows: number } | null {
    const roll = dice(seed);
    const lord = new Warlord(roll, ground);
    const fight = new RingFight(ground.sight);
    const looks: RingLook[] = [];
    let here: Spot = RING_OUTSIDE;
    let casts = 0;
    let ready = 0;
    for (let clock = 1; clock < NO_END; clock++) {
        lord.turn(clock, here);
        if (lord.hp <= 0) return { ticks: clock, casts, blows: lord.blows };
        const look = looks[looks.length - (roll() < late ? 2 : 1)];
        const move = look ? fight.next(look) : 'stay';
        if (move === 'in') here = RING_EDGE;
        if (move === 'out') here = RING_OUTSIDE;
        const far = away(here, lord.at);
        if (move === 'cast' && (far > 10 || far < 1 || !ground.sight(here, lord.at))) {
            // The server walks the account after a target it cannot cast at.
            const dx = Math.sign(lord.at.x - here.x), dz = Math.sign(lord.at.z - here.z);
            const step = [[dx, dz], [dx, 0], [0, dz]].find(([x, z]) => (x || z) && ground.can(here, x!, z!));
            if (step) here = { x: here.x + step[0]!, z: here.z + step[1]! };
        } else if (move === 'cast' && clock >= ready) {
            casts++;
            ready = clock + 5;
            fight.cast(clock, far);
            const lands = roll() < LANDS;
            // A splash is answered on the next tick, a hit when its flight is over.
            lord.hit(clock + (lands ? answerTicks(far) : 1), lands ? Math.floor(roll() * (MAX_HIT + 1)) : 0);
        }
        looks.push({ tick: clock, here, lord: lord.at, onMe: lord.mode !== 'wanders', hurt });
    }
    return null;
}

/** Plays `count` fights and tells what the middle one and nine in ten of them took. */
export function playMany(count: number, ground: Ground, options: { late?: number; hurt?: boolean } = {}) {
    const fights = Array.from({ length: count }, (_, seed) => playWarlord(seed, ground, options));
    const ended = fights.flatMap(fight => fight ? [fight] : []);
    const at = (key: 'ticks' | 'casts', share: number): number => ended.map(fight => fight[key]).sort((a, b) => a - b)[Math.floor(ended.length * share)] ?? Infinity;
    return {
        ended: ended.length, middle: at('ticks', 0.5), slow: at('ticks', 0.9), casts: at('casts', 0.99),
        blows: ended.reduce((sum, fight) => sum + fight.blows, 0)
    };
}
