// docs/reference/quest-fight-model.md
import { ITEM_BONUS_DB } from '#/bot/data/itembonusdb.js';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';

export type MeleeStyle = 'stab' | 'slash' | 'crush';
export type DamageType = MeleeStyle | 'ranged';

/** A foe's attack that is not its melee: a spell, a thrown missile, dragonfire or a trap. */
export interface Zap {
    max: number;
    /** Share of the foe's attacks that are zaps, 0 to 1. */
    share: number;
    /** A magic or ranged roll against the account, a sure hit, or a fixed chance that ignores both rolls. */
    lands: 'magic' | 'ranged' | 'sure' | number;
}

export interface Foe {
    name: string;
    attack: number;
    strength: number;
    defence: number;
    magic: number;
    ranged: number;
    hitpoints: number;
    attackTicks: number;
    attackBonus: number;
    strengthBonus: number;
    /** The lowest of its stab, slash and crush defence. */
    defenceBonus: number;
    styleDefence?: Readonly<Record<MeleeStyle, number>>;
    rangeDefence?: number;
    magicDefence?: number;
    damageType: DamageType;
    zap?: Zap;
}

/** The account's levels and the totals of what it wears; a missing bonus is 0. */
export interface Fighter {
    attack: number;
    strength: number;
    defence: number;
    magic: number;
    attackBonus?: number;
    styleAttack?: Readonly<Record<MeleeStyle, number>>;
    strengthBonus?: number;
    /** Defence bonus against this foe's damage type. */
    defenceBonus?: number;
    magicDefenceBonus?: number;
    attackTicks?: number;
    /** It shoots: its attack and strength are its Ranged, and the foe's range defence answers. */
    shoots?: boolean;
}

/** Expected values of one exchange fought to the foe's death. */
export interface Exchange {
    ourHitChance: number;
    ourMaxHit: number;
    ourPerSwing: number;
    theirPerAttack: number;
    killTicks: number;
    damageTaken: number;
}

export const DEFAULT_ATTACK_TICKS = 4;
const STYLES: readonly MeleeStyle[] = ['stab', 'slash', 'crush'];

/** The chance randominc(attack) beats randominc(defence), the content's hit roll. */
export function rollHit(attack: number, defence: number): number {
    if (attack <= 0) return 0;
    const n = attack + 1;
    const m = defence + 1;
    return n > m ? 1 - (m + 1) / (2 * n) : (n - 1) / (2 * m);
}

/** `npc_melee_maxhit`: strength plus the style's 9, scaled by the strength bonus. */
export function foeMaxHit(foe: Foe): number {
    return Math.floor(((foe.strength + 9) * (foe.strengthBonus + 64) + 320) / 640);
}

/** The hardest single hit the foe can land, melee or zap. */
export function foePeakHit(foe: Foe): number {
    return Math.max(foeMaxHit(foe), foe.zap?.max ?? 0);
}

function defenceRoll(p: Fighter): number {
    return (p.defence + 8) * ((p.defenceBonus ?? 0) + 64);
}

/** The chance one of the foe's zaps lands on the account. */
export function foeZapHit(foe: Foe, p: Fighter): number {
    const lands = foe.zap?.lands ?? 'magic';
    if (typeof lands === 'number') return lands;
    if (lands === 'sure') return 1;
    if (lands === 'ranged') return rollHit((foe.ranged + 9) * 64, defenceRoll(p));
    const magicDefence = (Math.floor((7 * p.magic + 3 * p.defence) / 10) + 8) * ((p.magicDefenceBonus ?? 0) + 64);
    return rollHit((foe.magic + 9) * 64, magicDefence);
}

/** Expected damage of one foe attack, split so Protect from Melee can remove the melee part. */
export function foeAttackParts(foe: Foe, p: Fighter): { melee: number; zap: number } {
    const melee = rollHit((foe.attack + 9) * (foe.attackBonus + 64), defenceRoll(p)) * foeMaxHit(foe) / 2;
    if (!foe.zap || foe.zap.max <= 0 || foe.zap.share <= 0) return { melee, zap: 0 };
    const share = foe.zap.share;
    return { melee: (1 - share) * melee, zap: share * foeZapHit(foe, p) * foe.zap.max / 2 };
}

export function foePerAttack(foe: Foe, p: Fighter): number {
    const { melee, zap } = foeAttackParts(foe, p);
    return melee + zap;
}

/** The account's swing chance, in its best style when both sides carry per-style bonuses. */
export function ourHitChance(p: Fighter, foe: Foe): number {
    const roll = (bonus: number, defence: number): number => rollHit((p.attack + 8) * (bonus + 64), (foe.defence + 9) * (defence + 64));
    if (p.shoots) return roll(p.attackBonus ?? 0, foe.rangeDefence ?? 0);
    if (p.styleAttack && foe.styleDefence) {
        return Math.max(...STYLES.map(s => roll(p.styleAttack![s], foe.styleDefence![s])));
    }
    return roll(p.attackBonus ?? 0, foe.defenceBonus);
}

export function meleeExchange(p: Fighter, foe: Foe): Exchange {
    const ourTicks = p.attackTicks && p.attackTicks > 0 ? p.attackTicks : DEFAULT_ATTACK_TICKS;
    const theirTicks = foe.attackTicks > 0 ? foe.attackTicks : DEFAULT_ATTACK_TICKS;
    const ourHit = ourHitChance(p, foe);
    const ourMaxHit = Math.floor(((p.strength + 8) * ((p.strengthBonus ?? 0) + 64) + 320) / 640);
    const ourPerSwing = ourHit * ourMaxHit / 2;
    const theirPerAttack = foePerAttack(foe, p);
    if (ourPerSwing <= 0) {
        return { ourHitChance: ourHit, ourMaxHit, ourPerSwing, theirPerAttack, killTicks: Infinity, damageTaken: Infinity };
    }
    const killTicks = foe.hitpoints / ourPerSwing * ourTicks;
    return { ourHitChance: ourHit, ourMaxHit, ourPerSwing, theirPerAttack, killTicks, damageTaken: killTicks / theirTicks * theirPerAttack };
}

/** The content's stats for an npc id, with any zap the config cannot express; null when it has none. */
export function foeByNpc(id: number, zap?: Zap): Foe | null {
    const row = NPC_COMBAT_DB[id];
    if (!row) return null;
    const styleDefence = { stab: row.stabDefence, slash: row.slashDefence, crush: row.crushDefence };
    return {
        name: row.name,
        attack: row.attack,
        strength: row.strength,
        defence: row.defence,
        magic: row.magic,
        ranged: row.ranged,
        hitpoints: row.hitpoints,
        attackTicks: row.attackRate,
        attackBonus: row.attackBonus,
        strengthBonus: row.strengthBonus,
        defenceBonus: Math.min(row.stabDefence, row.slashDefence, row.crushDefence),
        styleDefence,
        rangeDefence: row.rangeDefence,
        magicDefence: row.magicDefence,
        damageType: row.damageType,
        zap
    };
}

export interface WornBonuses {
    attack: Record<MeleeStyle, number>;
    rangeAttack: number;
    defence: Record<DamageType | 'magic', number>;
    strength: number;
    prayer: number;
    attackTicks: number;
}

/** Sums the equipment bonuses of every worn item id; an unknown id adds nothing. */
export function wornBonuses(ids: Iterable<number>): WornBonuses {
    const out: WornBonuses = {
        attack: { stab: 0, slash: 0, crush: 0 },
        rangeAttack: 0,
        defence: { stab: 0, slash: 0, crush: 0, ranged: 0, magic: 0 },
        strength: 0,
        prayer: 0,
        attackTicks: DEFAULT_ATTACK_TICKS
    };
    for (const id of ids) {
        const row = ITEM_BONUS_DB[id];
        if (!row) continue;
        out.attack.stab += row.stabAttack;
        out.attack.slash += row.slashAttack;
        out.attack.crush += row.crushAttack;
        out.rangeAttack += row.rangeAttack;
        out.defence.stab += row.stabDefence;
        out.defence.slash += row.slashDefence;
        out.defence.crush += row.crushDefence;
        out.defence.ranged += row.rangeDefence;
        out.defence.magic += row.magicDefence;
        out.strength += row.strength;
        out.prayer += row.prayer;
        if (row.attackRate !== undefined) out.attackTicks = row.attackRate;
    }
    return out;
}

/** Whether a worn piece takes magic attack away, as metal armour does. */
export const spoilsSpells = (id: number): boolean => (ITEM_BONUS_DB[id]?.magicAttack ?? 0) < 0;

/** The account as this foe meets it: its armour against the foe's damage type, its weapon in every style. */
export function fighterVs(levels: { attack: number; strength: number; defence: number; magic: number }, worn: WornBonuses, foe: Foe): Fighter {
    return {
        ...levels,
        attackBonus: Math.max(worn.attack.stab, worn.attack.slash, worn.attack.crush),
        styleAttack: worn.attack,
        strengthBonus: worn.strength,
        defenceBonus: worn.defence[foe.damageType],
        magicDefenceBonus: worn.defence.magic,
        attackTicks: worn.attackTicks
    };
}

/** The account behind the bow it wears: Ranged makes both of its rolls, and the rapid style shoots a tick sooner. */
export function archerVs({ ranged, ...levels }: { ranged: number; defence: number; magic: number }, worn: WornBonuses, arrows: number, foe: Foe): Fighter {
    return {
        ...fighterVs({ ...levels, attack: ranged, strength: ranged }, worn, foe),
        attackBonus: worn.rangeAttack,
        strengthBonus: arrows,
        attackTicks: worn.attackTicks - 1,
        shoots: true
    };
}
