import { BOW_TIERS } from '#/bot/data/bows.js';
import { ITEM_BONUS_DB } from '#/bot/data/itembonusdb.js';
import { ITEMS_BY_ID, ITEMS_BY_NAME } from '#/bot/data/itemIndex.js';
import { itemName } from '#/bot/data/itemName.js';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';
import { SPELL_DB, STAFF_RUNES } from '#/bot/data/spelldb.js';
import { runesPerCast } from '../../../../combat/CombatStyleLogic.js';
import { rollHit } from '../../fight/melee.js';
import { CAST_TICKS, PRAYER_DRAIN_TICKS, SPELL_MAX_HIT } from '../../fight/model.js';
import { MM_NPC } from './areas.js';
import { EXIT_CAST, RUNES, dosePoints, type KitLine } from './kit.js';

// Why: the squad cannot win (its hits are 0 or 1, and a killing one heals the demon 15% instead, mm_demon.rs2 ai_queue4) and only the account's own kill counts, so the account pays for all of it.

const DEMON = NPC_COMBAT_DB[MM_NPC.JUNGLE_DEMON]!;
export const DEMON_HP = DEMON.hitpoints;
/** Its defence rolls against an arrow and a spell (`npc_defence_roll_specific`). */
const ARROW_ROLL = (DEMON.defence + 9) * (DEMON.rangeDefence + 64);
const SPELL_ROLL = (DEMON.magic + 9) * (DEMON.magicDefence + 64);
/** One of the squad's heals, 15% of it, and the ticks an npc takes to regain a hitpoint. */
const SQUAD_HEAL = 25;
const REGEN_TICKS = 100;
/** Standard deviations under the mean a kill is priced at: one fight in a hundred takes longer. */
const BAD_LUCK = 2.33;
/** The longest kill the arena is entered for: the demon stands for 2000 ticks. */
const KILL_TICKS_MAX = 1700;
/** Ticks the prayer is held before the first shot: the sigil's delay, its cutscene and Garkor's line. */
const CUTSCENE_TICKS = 60;
/** Ticks a point of a renewed prayer is priced at. */
const RENEWED_POINT_TICKS = 20;
export const SPARE_DOSES = 4;
const DEFAULT_RATE = 4;

/** `arrows.obj` rangebonus and levelrequire; a bow shoots none above its own level. */
export const DEMON_ARROWS = [
    { id: 892, level: 40, strength: 49 },
    { id: 890, level: 30, strength: 31 },
    { id: 888, level: 20, strength: 22 },
    { id: 886, level: 5, strength: 16 },
    { id: 884, level: 1, strength: 10 },
    { id: 882, level: 1, strength: 7 }
] as const;

const STAVES = Object.keys(STAFF_RUNES).flatMap(name => {
    const id = ITEMS_BY_NAME.get(name.toLowerCase())?.[0]?.id;
    return id === undefined ? [] : [{ id, name, level: name.startsWith('Mystic') ? 40 : name.endsWith('battlestaff') ? 30 : 1 }];
}).sort((a, b) => a.level - b.level);

const RUNE_IDS = new Map(RUNES.map(id => [itemName(id).toLowerCase(), id]));

export interface ArmLevels {
    ranged: number;
    magic: number;
    attack: number;
}

/** One way to bring the demon down: a bow with its arrows, or a spell with or without a staff. */
export interface DemonArm {
    name: string;
    /** The bow or the staff; none for a spell cast with what is in hand. */
    wield?: number;
    arrow?: number;
    spell?: string;
    /** What a shot spends, by item id. */
    cost: ReadonlyMap<number, number>;
    /** Ticks from one shot to the next. */
    every: number;
    maxHit: number;
    /** What its attack roll is made of: the effective level, and its own attack bonus. */
    level: number;
    bonus: number;
    /** The chance a shot lands. */
    hit: number;
    /** Shots to the kill at the bad end, 0 when it is not down in time. */
    shots: number;
}

type Unpriced = Omit<DemonArm, 'hit' | 'shots'>;

/** The fewest shots whose damage covers the demon, a heal and its regeneration at the bad end; 0 when time runs out. */
function shotsToKill(hit: number, maxHit: number, every: number): number {
    const mean = hit * maxHit / 2;
    const deviation = Math.sqrt(hit * maxHit * (2 * maxHit + 1) / 6 - mean * mean);
    for (let n = 1; n * every <= KILL_TICKS_MAX; n++) {
        if (n * mean - BAD_LUCK * deviation * Math.sqrt(n) >= DEMON_HP + SQUAD_HEAL + n * every / REGEN_TICKS) return n;
    }
    return 0;
}

function price(arm: Unpriced, gear: number): DemonArm {
    const hit = rollHit(arm.level * (arm.bonus + gear + 64), arm.spell ? SPELL_ROLL : ARROW_ROLL);
    return { ...arm, hit, shots: shotsToKill(hit, arm.maxHit, arm.every) };
}

/** True for a worn piece still on in the arena: the arm takes the weapon's hand, a bow the shield's too, and the sigil the neck. */
function staysOn(arm: Unpriced, id: number): boolean {
    const slot = ITEMS_BY_ID.get(id)?.slot;
    if (slot === 'righthand') return arm.wield === undefined;
    return slot !== 'front' && slot !== 'quiver' && (slot !== 'lefthand' || arm.arrow === undefined);
}

function accuracy(arm: Unpriced, id: number): number {
    return ITEM_BONUS_DB[id]?.[arm.spell ? 'magicAttack' : 'rangeAttack'] ?? 0;
}

/** Worn pieces that go into the pack before the fight: the shield whose hand a bow takes, and all that costs the arm accuracy. */
export function comesOff(arm: DemonArm, worn: ReadonlySet<number>): number[] {
    return [...worn].filter(id => (arm.arrow !== undefined && ITEMS_BY_ID.get(id)?.slot === 'lefthand') || (staysOn(arm, id) && accuracy(arm, id) < 0));
}

/** The arm with all that is still worn counted, for what would not come off. */
export function repriced(arm: DemonArm, worn: ReadonlySet<number>): DemonArm {
    return price(arm, [...worn].filter(id => staysOn(arm, id)).reduce((sum, id) => sum + accuracy(arm, id), 0));
}

/** Every bow with every arrow it takes, on Rapid, and every spell by every staff and by none, at these levels. */
function arms(levels: ArmLevels, worn: ReadonlySet<number>): DemonArm[] {
    const all: Unpriced[] = [];
    for (const bow of BOW_TIERS) {
        if (bow.level > levels.ranged) continue;
        for (const arrow of DEMON_ARROWS) {
            if (arrow.level > bow.level) continue;
            const level = levels.ranged + 8;
            all.push({
                name: `${bow.name} with ${itemName(arrow.id)}s`, wield: bow.id, arrow: arrow.id, cost: new Map([[arrow.id, 1]]),
                every: (ITEM_BONUS_DB[bow.id]?.attackRate ?? DEFAULT_RATE) - 1, maxHit: Math.floor((level * (arrow.strength + 64) + 320) / 640),
                level, bonus: ITEM_BONUS_DB[bow.id]?.rangeAttack ?? 0
            });
        }
    }
    const staves = STAVES.filter(staff => staff.level <= levels.magic && staff.level <= levels.attack);
    for (const [spell, { level }] of Object.entries(SPELL_DB)) {
        if (level > levels.magic) continue;
        for (const staff of [null, ...staves]) {
            const runes = runesPerCast(spell, staff ? [staff.name] : []) ?? [];
            all.push({
                name: staff ? `${spell} (${staff.name})` : spell, wield: staff?.id, spell,
                cost: new Map(runes.map(({ rune, count }) => [RUNE_IDS.get(rune.toLowerCase())!, count])),
                every: CAST_TICKS, maxHit: SPELL_MAX_HIT[spell]!, level: levels.magic + 9, bonus: staff ? ITEM_BONUS_DB[staff.id]?.magicAttack ?? 0 : 0
            });
        }
    }
    return all.map(arm => {
        const kept = [...worn].filter(id => staysOn(arm, id));
        return price(arm, kept.reduce((sum, id) => sum + Math.max(accuracy(arm, id), 0), 0));
    });
}

export function killTicks(arm: DemonArm): number {
    return arm.shots * arm.every;
}

/** Shots these counts pay for, one teleport's runes kept back. */
export function shotsPaid(arm: DemonArm, count: (id: number) => number): number {
    return Math.max(Math.min(...[...arm.cost].map(([id, each]) => Math.floor((count(id) - (EXIT_CAST.get(id) ?? 0)) / each))), 0);
}

/** The casts the corner fight begins with at the least, and takes along at the most: 25 win one visit in two, 90 three in four. */
export const CORNER_CASTS = 25;
const CORNER_CASTS_MOST = 90;
/** Fire Strike's: a weaker cast that lands has to find the demon nearly dead. */
const CORNER_HIT = 8;

/** The hardest spell `count` holds the casts for, whatever its odds to land: the one that lands has to be the demon's last. */
export function cornerArm(levels: ArmLevels, worn: ReadonlySet<number>, count: (id: number) => number): DemonArm | null {
    return arms(levels, worn)
        .filter(arm => arm.spell !== undefined && arm.maxHit >= CORNER_HIT && (arm.wield === undefined || count(arm.wield) > 0) && shotsPaid(arm, count) >= CORNER_CASTS)
        .sort((a, b) => b.maxHit - a.maxHit || spends(a) - spends(b) || b.hit - a.hit)[0] ?? null;
}

const spends = (arm: DemonArm): number => [...arm.cost.values()].reduce((sum, each) => sum + each, 0);

/** The arm that kills in the fewest ticks among those `count` holds whole, or null when none does it in time. */
export function bestArm(levels: ArmLevels, worn: ReadonlySet<number>, count: (id: number) => number): DemonArm | null {
    return arms(levels, worn)
        .filter(arm => arm.shots > 0 && (arm.wield === undefined || count(arm.wield) > 0) && shotsPaid(arm, count) >= arm.shots)
        .sort((a, b) => killTicks(a) - killTicks(b) || spends(a) - spends(b))[0] ?? null;
}

/** The corner fight's lines: the staff if there is one, the casts' runes, and a teleport's. */
export function cornerLines(arm: DemonArm, count: (id: number) => number): KitLine[] {
    return shotLines(arm, Math.min(CORNER_CASTS_MOST, shotsPaid(arm, count)));
}

/** The kit's lines for an arm: its weapon, a quarter more shots than priced while `count` has them, and a teleport's runes. */
export function armLines(arm: DemonArm, count: (id: number) => number): KitLine[] {
    return shotLines(arm, Math.min(Math.ceil(arm.shots / 8) * 10, shotsPaid(arm, count)));
}

function shotLines(arm: DemonArm, shots: number): KitLine[] {
    const lines = new Map(EXIT_CAST);
    for (const [id, each] of arm.cost) lines.set(id, (lines.get(id) ?? 0) + each * shots);
    if (arm.wield !== undefined) lines.set(arm.wield, 1);
    return [...lines].map(([id, qty]) => ({ id, qty, stack: id !== arm.wield }));
}

const plenty = (): number => Infinity;

/** What would bring the demon down at these levels, for the wait that asks for it. */
export function armWanted(levels: ArmLevels, worn: ReadonlySet<number>): string {
    const all = arms(levels, worn).filter(arm => arm.shots > 0).sort((a, b) => killTicks(a) - killTicks(b) || spends(a) - spends(b));
    const bow = all.find(arm => arm.arrow !== undefined);
    const spell = all.find(arm => arm.spell !== undefined);
    return [
        ...bow ? [`a ${itemName(bow.wield!)} and ${bow.shots} ${itemName(bow.arrow!)}s`] : [],
        ...spell ? [`the runes for ${spell.shots} casts of ${spell.name}`] : []
    ].join(', or ');
}

export function couldWin(levels: ArmLevels): boolean {
    return bestArm(levels, new Set(), plenty) !== null;
}

let lowest: { ranged: number; magic: number } | undefined;

/** The lowest Ranged, and the lowest Magic, at which something brings the demon down in time. */
export function lowestLevels(): { ranged: number; magic: number } {
    const first = (skill: 'ranged' | 'magic'): number => {
        for (let level = 1; level < 99; level++) if (couldWin({ ranged: 1, magic: 1, attack: 1, [skill]: level })) return level;
        return 99;
    };
    return lowest ??= { ranged: first('ranged'), magic: first('magic') };
}

// Why: the prayer is renewed through the fight and costs nothing while the ticks are kept, so the kill is priced at a point every 20 ticks for the ones that are not; before the first shot it is held plainly.

/** Prayer potion doses that hold Protect from Magic through a kill of `ticks`: what it drains over the bar, and a potion spare. */
export function demonDoses(prayerLevel: number, ticks: number): number {
    const points = Math.ceil(ticks / RENEWED_POINT_TICKS) + Math.ceil(CUTSCENE_TICKS / PRAYER_DRAIN_TICKS) - prayerLevel;
    return Math.max(Math.ceil(points / dosePoints(prayerLevel)), 0) + SPARE_DOSES;
}
