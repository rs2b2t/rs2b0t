/** Print the fight table of docs/reference/quest-fight-survey.md: the lowest levels that win each quest fight, by the model the bot plans with.
 *  Why: a changed formula, cover or npc figure would leave that page wrong, so its test compares the two. */

//   bun tools/combat/quest-fight-survey.ts
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import type { CastFoe } from '#/bot/api/ai/quests/fight/casts.js';
import { COVERS, type Cover } from '#/bot/api/ai/quests/fight/covers.js';
import { foeByNpc, foePeakHit, type Zap } from '#/bot/api/ai/quests/fight/melee.js';
import { fightAccount, leastBites, wearing, type PlannedFight } from '#/bot/api/ai/quests/fight/plan.js';
import { PROTECT_LEVEL } from '#/bot/api/ai/quests/prayer.js';
import { strikeCasts } from '#/bot/api/ai/quests/strike.js';

const LOBSTER = 12;
/** Half a pack, which is what the bot goes by hand on before it casts. */
const PACKED = 14;
const TOP_LEVEL = 99;
const NEVER = 'never';

interface QuestFight {
    foe: string;
    npc: number;
    /** The combat level the content shows, which the npc data leaves out; absent where it hides it. */
    level?: number;
    /** Tiles within which it turns on a passer-by. */
    hunts?: number;
    /** Where Strikes are thrown from when that is not in `COVERS`, or what the quest does in their place. */
    from?: string;
    /** What it does besides melee. */
    zap?: Zap;
    /** Worn at every level, over the kit of that level. */
    wears?: string;
    /** What the quest takes off it before the fight is over. */
    weakened?: Partial<Record<'attack' | 'strength' | 'defence' | 'hitpoints', number>>;
    plan?: Omit<PlannedFight, 'foe'>;
    cast?: Omit<CastFoe, 'npc'>;
}

const HAND = 'by hand';
const REACH = 'its reach';
const PASSED = 'passed';
const SHIELD = 'Dragonfire shield';

const FIGHTS: readonly QuestFight[] = [
    { foe: 'Vampire Slayer: Count Draynor, under garlic', npc: 757, level: 34, from: HAND, weakened: { attack: 10, strength: 10, defence: 40, hitpoints: 10 }, plan: { extraHit: 1, lasts: 480 } },
    { foe: 'Lost City: Tree spirit', npc: 655, level: 101, from: '(2859, 9731)' },
    { foe: 'Lost City: Entrana zombie', npc: 76, level: 25, hunts: 1 },
    { foe: 'Tree Gnome Village: Khazard warlord', npc: 477, level: 112, cast: { castTicks: 20 } },
    { foe: 'Fight Arena: Khazard Ogre', npc: 270, level: 63, hunts: 2, from: '(2594, 3167)' },
    { foe: 'Fight Arena: Khazard Scorpion', npc: 271, level: 44, hunts: 2, from: '(2594, 3167)' },
    { foe: 'Fight Arena: Bouncer', npc: 269, level: 137, hunts: 2, from: '(2594, 3167)' },
    { foe: 'Witch\'s House: first form', npc: 897, level: 19, from: '(2936, 3465)' },
    { foe: 'Witch\'s House: fourth form', npc: 900, level: 53, from: '(2936, 3465)' },
    { foe: 'Holy Grail: Black Knight Titan', npc: 221, level: 120, from: 'out of his reach' },
    { foe: 'Demon Slayer: Delrith', npc: 879, level: 27, cast: { castTicks: 6 } },
    { foe: 'The Grand Tree: Black demon', npc: 677, level: 172, from: '(2472, 9865)' },
    { foe: 'Family Crest: Chronozon', npc: 667, level: 170, hunts: 3, from: 'blasts from (3089, 9932)' },
    { foe: 'Family Crest: Hellhound', npc: 49, level: 122, hunts: 2, from: PASSED },
    { foe: 'Troll Stronghold: Dad, to 19 hitpoints', npc: 1125, level: 101, weakened: { hitpoints: 19 }, plan: { healTicks: 10, lasts: 1000 }, cast: { healTicks: 10, lasts: 1000 } },
    { foe: 'Troll Stronghold: Troll General', npc: 1116, level: 113, hunts: 1 },
    { foe: 'Troll Stronghold: Twig or Berry', npc: 1126, level: 71, from: HAND },
    { foe: 'Hero\'s Quest: Ice Queen', npc: 795, level: 111 },
    { foe: 'Hero\'s Quest: Jailer', npc: 201, level: 47 },
    { foe: 'Dragon Slayer: Melzar the Mad', npc: 753, level: 43, hunts: 1, from: HAND, zap: { max: 8, share: 0.2, lands: 'magic' } },
    { foe: 'Dragon Slayer: Elvarg', npc: 742, level: 83, hunts: 7, from: HAND, zap: { max: 10, share: 0.4, lands: 'sure' }, wears: SHIELD },
    { foe: 'Legends\' Quest: Nezikchened', npc: 934, level: 187, hunts: 5, from: HAND, plan: { lasts: 500 } },
    { foe: 'Legends\' Quest: San Tojalon', npc: 936, level: 106, hunts: 1, from: HAND },
    { foe: 'Legends\' Quest: Ranalph Devere', npc: 938, level: 92, hunts: 1, from: HAND },
    { foe: 'Temple of Ikov: Lucien', npc: 272, level: 14, from: HAND },
    { foe: 'Temple of Ikov: Hobgoblin', npc: 122, level: 28, hunts: 1, from: REACH },
    { foe: 'Underground Pass: Sir Jerro', npc: 988, level: 62 },
    { foe: 'Underground Pass: Othainian', npc: 998, level: 91, hunts: 3 },
    { foe: 'Underground Pass: Kalrag', npc: 997, level: 89, hunts: 5, from: HAND },
    { foe: 'Shilo Village: Nazastarool, first body', npc: 507, level: 91, hunts: 4, from: HAND, plan: { lasts: 500 } },
    { foe: 'Shilo Village: Nazastarool, last body', npc: 509, level: 93, hunts: 4, from: HAND, plan: { lasts: 500 } },
    { foe: 'The Fremennik Trials: Koschei, third form', npc: 1292, from: HAND, plan: { lasts: 1000 } },
    { foe: 'The Fremennik Trials: The Draugen', npc: 1279, level: 69, from: HAND, plan: { lasts: 1000 } },
    { foe: 'Watchtower: Blue dragon', npc: 55, level: 111, hunts: 4, zap: { max: 5, share: 1 / 4, lands: 'sure' }, wears: SHIELD },
    { foe: 'Watchtower: Gorad', npc: 856, level: 68 },
    { foe: 'Merlin\'s Crystal: Sir Mordred', npc: 247, level: 39, from: REACH },
    { foe: 'Merlin\'s Crystal: Giant bat', npc: 78, level: 27, hunts: 2, from: REACH },
    { foe: 'Big Chompy Bird Hunting: Wolf', npc: 95, level: 64, hunts: 2, cast: { castTicks: 10 } },
    { foe: 'Priest in Peril: Temple guardian', npc: 1047, level: 30, from: HAND },
    { foe: 'Priest in Peril: Monk of Zamorak', npc: 1046, level: 30, from: HAND, zap: { max: 8, share: 1 / 4, lands: 'magic' } },
    { foe: 'The Tourist Trap: Mercenary Captain', npc: 830, level: 47 },
    { foe: 'Observatory Quest: Goblin guard', npc: 489, level: 42, from: PASSED },
    { foe: 'Elemental Workshop: Earth elemental', npc: 1023, level: 35, plan: { lasts: 500 }, cast: { castTicks: 6, lasts: 480 } },
    { foe: 'Tai Bwo Wannai Trio: Jogre', npc: 113, level: 53, hunts: 2, cast: { castTicks: 10 } },
    { foe: 'Shades of Mort\'ton: Loar Shade', npc: 1241, level: 40, from: REACH },
    { foe: 'Regicide: Tyras guard', npc: 1203, level: 110, plan: { lasts: 480 }, cast: { castTicks: 6, lasts: 480 } },
    { foe: 'Hazeel Cult: Alomone', npc: 891, level: 13, cast: { castTicks: 8 } },
    { foe: 'Nature Spirit: Ghast', npc: 1053, level: 30, from: REACH },
    { foe: 'Druidic Ritual: Bear', npc: 105, level: 21, hunts: 1, cast: { castTicks: 7 } },
    { foe: 'Druidic Ritual: Suit of armour', npc: 453, level: 19, from: PASSED },
    { foe: 'Biohazard: Mourner', npc: 370, level: 13 },
    { foe: 'Shield of Arrav: Weaponsmaster', npc: 643, level: 23, from: REACH },
    { foe: 'Shield of Arrav: Jonny the Beard', npc: 645, level: 2, from: REACH },
    { foe: 'Pirate\'s Treasure: Gardener', npc: 1217, level: 3, from: REACH },
    { foe: 'Goblin Diplomacy: Goblin of the village', npc: 298, level: 5, from: HAND },
    { foe: 'Goblin Diplomacy: Goblin by Lumbridge', npc: 100, level: 2, from: HAND },
    { foe: 'Imp Catcher: Imp', npc: 708, level: 2, from: HAND },
    { foe: 'The Knight\'s Sword: Ice warrior', npc: 125, level: 57, hunts: 5, from: PASSED }
];

const TIERS = [[40, 'Rune'], [30, 'Adamant'], [20, 'Mithril'], [10, 'Black'], [5, 'Steel'], [1, 'Iron']] as const;
const ARMOUR = ['full helm', 'chainbody', 'platelegs', 'kiteshield'];

interface Kit {
    armour?: boolean;
    prayer?: number;
    wears?: string;
}

/** An account with one level in attack, strength and defence, three more hitpoints and a scimitar of that level. */
function accountAt(level: number, { armour, prayer = 1, wears }: Kit): QuestSnapshot {
    const tier = TIERS.find(([least]) => least <= level)![1];
    const levels = { attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer, prayerLevel: prayer };
    const kit = [`${tier} scimitar`, ...(armour ? ARMOUR.map(piece => `${tier} ${piece}`) : []), ...(wears ? [wears] : [])];
    return wearing(levels as unknown as QuestSnapshot, kit);
}

/** The level from which every account wins the fight on a pack of lobsters. */
function lowest(plan: PlannedFight, kit: Kit): number | string {
    let low: number | string = NEVER;
    for (let level = TOP_LEVEL; level >= 1; level--) {
        const me = fightAccount(accountAt(level, kit), plan.foe);
        if (!me || leastBites(plan, me, LOBSTER, PACKED) === null) break;
        low = level;
    }
    return low;
}

function row({ foe: name, npc, level, hunts, from, zap, wears, weakened, plan, cast }: QuestFight): string {
    const base = foeByNpc(npc, zap)!;
    const { attack = 0, strength = 0, defence = 0, hitpoints = 0 } = weakened ?? {};
    const foe = { ...base, attack: base.attack - attack, strength: base.strength - strength, defence: Math.max(0, base.defence - defence), hitpoints: base.hitpoints - hitpoints };
    const fight: PlannedFight = { foe, ...plan };
    const cover: Cover | undefined = Object.values(COVERS).find(({ ids }: Cover) => ids.includes(npc));
    const stand = from ?? (cover ? `(${cover.stands[0]!.x}, ${cover.stands[0]!.z})` : NEVER);
    const shot = stand === REACH || stand.startsWith('(');
    const casts = [1, 13].map(magic => strikeCasts({ magic }, [{ npc, hitpoints: foe.hitpoints, ...cast }]) ?? NEVER).join(' / ');
    return `| ${[
        name, level ?? 'hidden', foe.hitpoints, `${foePeakHit(foe)} / ${foe.attackTicks}`, hunts ?? 'no',
        lowest(fight, { wears }), lowest(fight, { wears, armour: true }), lowest({ ...fight, flick: true }, { wears, prayer: PROTECT_LEVEL.melee }),
        shot ? casts : 'none', stand
    ].join(' | ')} |`;
}

/** The table, headings and all. */
export function fightTable(): string[] {
    return [
        '| Foe | Level | Hitpoints | Hit / ticks | Hunts | By hand | In armour | Flicked | Strikes | From |',
        '|---|---|---|---|---|---|---|---|---|---|',
        ...FIGHTS.map(row)
    ];
}

if (import.meta.main) console.log(fightTable().join('\n'));
