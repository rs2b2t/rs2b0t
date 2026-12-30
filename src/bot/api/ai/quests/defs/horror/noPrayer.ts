// Why: the mother throws two rolls of up to 12 only in `applayer2`, and what puts her there is the content's (`horror_dagannoth.rs2`): any spell and an Attack clicked from afar (`apnpc2`), and one colour change in two.
// Why: an Attack clicked from beside her is `opnpc2`, which puts her back on blows of up to 9, so an account without Protect from Missiles stands beside her and turns her back after each spell before she may strike again.

import { SPELL_DB } from '../../../../../data/spelldb.js';
import Tile from '../../../../../geometry/Tile.js';
import { castsAvailable } from '../../../../combat/CombatStyleLogic.js';
import type { Spot } from '../../../../combat/hunting/logic.js';
import { SPELL_MAX_HIT } from '../../fight/model.js';

/** The levels the mother is fought at without Protect from Missiles: the bar takes a whole volley, and Fire Bolt is the last of the bolts. */
export const NO_PRAYER_LEVELS = { hitpoints: 40, defence: 40, magic: 35 } as const;

/** A pocket in the cavern's south-west corner. Bodies of 2 and 3 tiles cannot come beside it, and spells leave it. */
export const NOOK = new Tile(2512, 4635, 0);
/** The pocket's tile by its mouth, a step or two from where the mother waits. She cannot come beside it either, but the junior can. */
export const NOOK_MOUTH = new Tile(2512, 4636, 0);

const MOTHER_HITPOINTS = 120;
export const PHASE_TICKS = 30;
export const SPAWN_TICKS = 4;
export const VOLLEY_ROLL = 12;
export const BLOW_MAX = 9;
export const ATTACK_TICKS = 4;
/** (attack 78 + 9) * 64, and (magic 1 + 9) * (magic defence 50 + 64). */
const BLOW_ROLL = 5568;
const MAGIC_DEFENCE_ROLL = 1140;
const STAFF_BONUS = 10;

/** One spell to the next when each waits for a blow of hers: the spell's 5 ticks against her 4. */
const CAST_EVERY = 6;
/** Hitpoints a tick her volleys take all the same, on the walk to her and at the changes of colour. */
const LEAK = 0.25;
const FOOD_MARGIN = 1.6;

/** Eat and rest at or under this: a whole volley and 2. */
export const EAT_AT = 2 * VOLLEY_ROLL + 2;
/** At or under two of her blows the bite goes before everything else. */
const DIRE = 2 * BLOW_MAX;

export type Element = 'Wind' | 'Water' | 'Earth' | 'Fire';
const TIERS = ['Blast', 'Bolt', 'Strike'] as const;
/** The colours in the order her timers change them; null for orange and green, which no spell hurts. */
export const MOTHER_CYCLE: readonly (Element | null)[] = ['Wind', 'Water', null, 'Earth', 'Fire', null];

/** The strongest spell of an element the level and the runes allow. */
export function elementSpell(
    element: Element,
    magic: number,
    count: (rune: string) => number = () => Infinity,
    wielded: string[] = []
): string | null {
    for (const tier of TIERS) {
        const name = `${element} ${tier}`;
        const spell = SPELL_DB[name];
        if (spell && spell.level <= magic && castsAvailable(name, wielded, count) > 0) return name;
    }
    return null;
}

/** The content's roll: randominc(attack) > randominc(defence). */
function rollChance(att: number, def: number): number {
    return att > def ? 1 - (def + 2) / (2 * (att + 1)) : att / (2 * (def + 1));
}

/** The chance of a spell to land on her with a plain elemental staff. */
export function landChance(magic: number): number {
    return rollChance((magic + 9) * (64 + STAFF_BONUS), MAGIC_DEFENCE_ROLL);
}

/** The chance of her blow to land on an account in robes. */
export function blowChance(defence: number): number {
    return rollChance(BLOW_ROLL, (defence + 8) * 64);
}

/** What a spell of her colour takes when it lands: its whole maximum (`pvm_magic_damage`). */
export function motherDamage(magic: number, element: Element | null): number {
    const spell = element && elementSpell(element, magic);
    return spell ? SPELL_MAX_HIT[spell] ?? 0 : 0;
}

/** Her colour's place in the cycle at a tick of the fight. */
export function phaseAt(tick: number): number {
    return Math.floor((tick - SPAWN_TICKS) / PHASE_TICKS) % MOTHER_CYCLE.length;
}

function fightTicks(magic: number): number {
    let dealt = 0;
    let next = SPAWN_TICKS;
    for (let t = SPAWN_TICKS; t < 6000; t++) {
        const damage = motherDamage(magic, MOTHER_CYCLE[phaseAt(t)]!);
        if (damage > 0 && t >= next) {
            dealt += landChance(magic) * damage;
            next = t + CAST_EVERY;
            if (dealt >= MOTHER_HITPOINTS) return t;
        }
    }
    return Infinity;
}

/** The healing the pack should hold for her: blows and stray volleys over the average fight and a margin, less what the bar gives above the eat line. */
export function healNeeded(magic: number, defence: number, hitpoints: number): number {
    const perTick = blowChance(defence) * BLOW_MAX / 2 / ATTACK_TICKS + LEAK;
    return Math.max(0, Math.ceil(perTick * fightTicks(magic) * FOOD_MARGIN) - (hitpoints - EAT_AT));
}

/** Side by side with a body whose south-west tile is `sw`: not under it, and not at a corner. */
export function besideBody(at: Spot, sw: Spot, size: number): boolean {
    const inX = at.x >= sw.x && at.x < sw.x + size;
    const inZ = at.z >= sw.z && at.z < sw.z + size;
    return (inX && (at.z === sw.z - 1 || at.z === sw.z + size)) || (inZ && (at.x === sw.x - 1 || at.x === sw.x + size));
}

const DIRECTIONS = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** The tile beside the body that takes the fewest steps, or null when none is within `reach`. */
export function nearestBeside(from: Spot, sw: Spot, size: number, canStep: (a: Spot, b: Spot) => boolean, reach = 15): Spot | null {
    const seen = new Set([`${from.x},${from.z}`]);
    let edge: Spot[] = [from];
    for (let steps = 0; steps <= reach && edge.length > 0; steps++) {
        const found = edge.find(tile => besideBody(tile, sw, size));
        if (found) return found;
        const next: Spot[] = [];
        for (const tile of edge) {
            for (const [dx, dz] of DIRECTIONS) {
                const to = { x: tile.x + dx, z: tile.z + dz };
                const key = `${to.x},${to.z}`;
                if (seen.has(key) || !canStep(tile, to)) continue;
                seen.add(key);
                next.push(to);
            }
        }
        edge = next;
    }
    return null;
}

/**
 * `attack` turns her back to blows. `approach` is a plain walk to her side, since an Attack from afar makes her throw.
 * `hold` drops the attack with a click on the own tile before the staff swings and puts the next spell off; `rest` goes to the nook.
 */
export type MotherAct = 'wait' | 'eat' | 'cast' | 'attack' | 'approach' | 'hold' | 'rest' | 'leave';

/** What one tick shows. */
export interface MotherLook {
    tick: number;
    hp: number;
    maxHp: number;
    /** Pieces of food left, and what the next one heals. */
    bites: number;
    bite: number;
    /** A spell hurts her present colour, and there are runes for it. */
    castable: boolean;
    beside: boolean;
    /** In the nook, where her blows do not come. */
    sheltered: boolean;
}

const NEVER = -99;

/** The fight beside her, one action a tick. */
export class MotherTurn {
    private struckAt = NEVER;
    private castAt = NEVER;
    private bitAt = NEVER;
    private attackedAt = NEVER;
    /** What last may have made her throw. */
    private turnedAt = NEVER;
    private stoppedAt = NEVER;
    private walkedAt = NEVER;
    /** The next spell goes off from this tick. */
    private ready = 0;
    /** An Attack from off her side that has not come to it yet. */
    private far = false;
    private resting = false;

    /** A blow or a volley of hers was seen. */
    struck(tick: number, volley: boolean): void {
        this.struckAt = tick;
        // An Attack clicked since answers the volley already.
        if (volley) this.turnedAt = Math.max(this.turnedAt, tick - 1);
    }

    /** She changed colour, and one change in two makes her throw. */
    changed(tick: number, sheltered: boolean): void {
        // In the nook a volley tells it, and there is no need to go out for the other half.
        if (!sheltered) this.turnedAt = Math.max(this.turnedAt, tick - 1);
    }

    next(look: MotherLook): MotherAct {
        const { tick, hp, maxHp, bites, bite, castable, beside, sheltered } = look;
        this.far &&= !beside;
        const fits = hp + bite <= maxHp;
        const low = hp <= EAT_AT;
        // Why: a shark does not fit a bar of 40 at the eat line, and waiting until it does would wait for good in the nook.
        const canEat = bites > 0 && tick - this.bitAt >= 3 && (fits || low);
        if (!castable || low) this.resting = true;
        else if (bites === 0 || !fits) this.resting = false;

        if (low && bites === 0) return 'leave';
        // Before a bite: a volley takes three of them.
        if (this.turnedAt > NEVER && this.turnedAt >= this.attackedAt) return tick > this.castAt ? 'attack' : 'wait';
        if (this.far) return tick - this.attackedAt >= 2 ? 'attack' : 'wait';
        if (hp <= DIRE && canEat) return 'eat';
        if (this.resting) {
            if (sheltered) return canEat ? 'eat' : 'wait';
            return tick > this.attackedAt && (beside || tick - this.attackedAt >= 2) ? 'rest' : 'wait';
        }
        if (!beside) return tick - this.walkedAt >= 2 ? 'approach' : 'wait';
        // Why: the spell goes off on the next tick and the Attack on the one after, so she is ready to throw for one of her turns only, two ticks from now; no spell when her next strike is due then.
        if (tick - this.struckAt !== ATTACK_TICKS - 2 && tick >= this.ready && tick > this.attackedAt) return 'cast';
        if (this.attackedAt > this.stoppedAt && tick > this.attackedAt) return 'hold';
        return 'wait';
    }

    /** The action went out. */
    did(act: MotherAct, look: Pick<MotherLook, 'tick' | 'beside'>): void {
        const { tick } = look;
        switch (act) {
            case 'eat':
                this.bitAt = tick;
                // `consume.rs2` adds 3 ticks to the action delay.
                this.ready += 3;
                break;
            case 'cast':
                this.castAt = this.turnedAt = tick;
                this.ready = tick + 5;
                break;
            case 'attack':
                this.attackedAt = tick;
                this.far = !look.beside;
                break;
            case 'approach':
                this.walkedAt = this.stoppedAt = tick;
                break;
            case 'hold':
            case 'rest':
                this.stoppedAt = tick;
                break;
        }
    }
}
