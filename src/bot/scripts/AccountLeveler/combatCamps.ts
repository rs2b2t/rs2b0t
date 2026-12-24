import { herbCamps } from './herbCamps.js';
import { TRAINING_CAMPS } from './trainingCamps.js';
import { ADVANCED_CAMPS } from './advancedCamps.js';
import type { Requirement } from './types.js';

export interface CombatCamp {
    id: string;
    region: string;
    target: string;
    x: number;
    z: number;
    level?: number;
    leashRadius?: number;
    hp: number;
    offence: number;
    defence: number;
    minCombat?: number;
    trainingTier?: number;
    wilderness?: boolean;
    herbs?: boolean;
    herbPriority?: number;
    ranged?: { level: number; defence: number; hp: number };
    talisman?: boolean;
    quests?: readonly string[];
    skills?: Readonly<Record<string, number>>;
    supplies?: readonly Requirement[];
    coins?: number;
    food?: string;
    prayer?: boolean;
    styles?: readonly ('melee' | 'range' | 'mage')[];
}

export const COMBAT_CAMPS: readonly CombatCamp[] = [
    { id: 'lumbridge-chickens', region: 'lumbridge', target: 'Chicken', x: 3230, z: 3298, hp: 10, offence: 1, defence: 1 },
    { id: 'falador-chickens', region: 'falador', target: 'Chicken', x: 3018, z: 3289, hp: 10, offence: 1, defence: 1 },
    { id: 'lumbridge-goblins', region: 'lumbridge', target: 'Goblin', x: 3252, z: 3228, hp: 10, offence: 1, defence: 1, talisman: true },
    { id: 'goblin-village', region: 'falador', target: 'Goblin', x: 2956, z: 3500, hp: 12, offence: 5, defence: 5, talisman: true },
    { id: 'lumbridge-west-goblins', region: 'lumbridge', target: 'Goblin', x: 3185, z: 3245, hp: 10, offence: 1, defence: 1, talisman: true },
    { id: 'lumbridge-west-giant-spiders', region: 'lumbridge', target: 'Giant spider', x: 3202, z: 3239, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'lumbridge-castle-rats', region: 'lumbridge', target: 'Rat', x: 3229, z: 3223, hp: 10, offence: 1, defence: 1, prayer: false },
    ...herbCamps.filter(camp => camp.trainingTier === undefined),
    { id: 'rimmington-rats', region: 'rimmington', target: 'Rat', x: 2957, z: 3204, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'port-sarim-goblins', region: 'port-sarim', target: 'Goblin', x: 3000, z: 3207, hp: 10, offence: 1, defence: 1, talisman: true },
    { id: 'draynor-goblins', region: 'draynor', target: 'Goblin', x: 3144, z: 3230, hp: 10, offence: 1, defence: 1, talisman: true },
    { id: 'lumbridge-west-chickens', region: 'lumbridge', target: 'Chicken', x: 3188, z: 3278, hp: 10, offence: 1, defence: 1 },
    { id: 'lumbridge-cows', region: 'lumbridge', target: 'Cow', x: 3255, z: 3278, hp: 12, offence: 5, defence: 5 },
    { id: 'falador-cows', region: 'falador', target: 'Cow', x: 3030, z: 3300, hp: 12, offence: 5, defence: 5 },
    { id: 'monastery', region: 'edgeville', target: 'Monk', x: 3050, z: 3491, hp: 15, offence: 10, defence: 10 },
    { id: 'barbarian-village', region: 'edgeville', target: 'Barbarian', x: 3078, z: 3419, hp: 16, offence: 10, defence: 10, herbs: true },
    { id: 'taverley-druids', region: 'taverley', target: 'Chaos druid', x: 2931, z: 9846, hp: 25, offence: 20, defence: 15, herbs: true },
    { id: 'seers-men', region: 'seers', target: 'Man', x: 2695, z: 3493, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'seers-women', region: 'seers', target: 'Woman', x: 2696, z: 3496, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'catherby-men', region: 'catherby', target: 'Man', x: 2804, z: 3430, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'ardougne-men', region: 'ardougne', target: 'Man', x: 2614, z: 3318, hp: 25, offence: 20, defence: 20 },
    { id: 'ardougne-cows', region: 'ardougne', target: 'Cow', x: 2664, z: 3347, hp: 25, offence: 20, defence: 20 },
    { id: 'ardougne-monks', region: 'ardougne', target: 'Monk', x: 2608, z: 3213, hp: 25, offence: 20, defence: 20 },
    { id: 'ardougne-guards', region: 'ardougne', target: 'Guard', x: 2659, z: 3308, hp: 30, offence: 25, defence: 25 },
    { id: 'ardougne-goblins', region: 'ardougne', target: 'Goblin', x: 2580, z: 3413, hp: 25, offence: 20, defence: 20, talisman: true },
    { id: 'khazard-troopers', region: 'khazard', target: 'Khazard trooper', x: 2528, z: 3241, hp: 30, offence: 25, defence: 25 },
    { id: 'yanille-men', region: 'yanille', target: 'Man', x: 2596, z: 3105, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'yanille-cows', region: 'yanille', target: 'Cow', x: 2585, z: 3119, hp: 25, offence: 20, defence: 20 },
    { id: 'yanille-soldiers', region: 'yanille', target: 'Soldier', x: 2544, z: 3094, hp: 35, offence: 30, defence: 30 },
    { id: 'lumbridge-swamp-giant-rats', region: 'lumbridge', target: 'Giant rat', x: 3195, z: 3205, hp: 10, offence: 1, defence: 1 },
    { id: 'lumbridge-south-giant-rats', region: 'lumbridge', target: 'Giant rat', x: 3209, z: 3177, hp: 12, offence: 5, defence: 5 },
    { id: 'port-sarim-giant-rats', region: 'port-sarim', target: 'Giant rat', x: 2997, z: 3193, hp: 12, offence: 5, defence: 5 },
    { id: 'varrock-east-giant-rats', region: 'varrock', target: 'Giant rat', x: 3265, z: 3382, hp: 12, offence: 5, defence: 5 },
    { id: 'varrock-spiders', region: 'varrock', target: 'Spider', x: 3243, z: 3395, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'lumbridge-giant-spiders', region: 'lumbridge', target: 'Giant spider', x: 3244, z: 3234, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'edgeville-giant-spiders', region: 'edgeville', target: 'Giant spider', x: 3147, z: 3481, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'al-kharid-spiders', region: 'al-kharid', target: 'Spider', x: 3322, z: 3140, hp: 10, offence: 1, defence: 1, prayer: false },
    { id: 'falador-dwarves', region: 'falador', target: 'Dwarf', x: 3019, z: 3338, hp: 18, offence: 10, defence: 10 },
    { id: 'ice-mountain-dwarves', region: 'ice-mountain', target: 'Dwarf', x: 3015, z: 3428, hp: 25, offence: 20, defence: 20 },
    { id: 'ice-mountain-west-dwarves', region: 'ice-mountain', target: 'Dwarf', x: 2999, z: 3449, hp: 25, offence: 20, defence: 20 },
    { id: 'lumbridge-women', region: 'lumbridge', target: 'Woman', x: 3218, z: 3205, hp: 10, offence: 1, defence: 1, herbs: true },
    { id: 'lumbridge-east-women', region: 'lumbridge', target: 'Woman', x: 3243, z: 3211, hp: 10, offence: 1, defence: 1, herbs: true },
    { id: 'port-sarim-women', region: 'port-sarim', target: 'Woman', x: 3011, z: 3236, hp: 10, offence: 1, defence: 1, herbs: true },
    { id: 'falador-women', region: 'falador', target: 'Woman', x: 2970, z: 3389, hp: 10, offence: 1, defence: 1, herbs: true },
    { id: 'varrock-northeast-women', region: 'varrock', target: 'Woman', x: 3278, z: 3499, hp: 10, offence: 1, defence: 1, herbs: true },
    { id: 'catherby-women', region: 'catherby', target: 'Woman', x: 2817, z: 3443, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'yanille-women', region: 'yanille', target: 'Woman', x: 2566, z: 3084, hp: 25, offence: 20, defence: 20, herbs: true },
    { id: 'barbarian-women', region: 'edgeville', target: 'Barbarian woman', x: 3079, z: 3423, hp: 16, offence: 10, defence: 10, herbs: true },
    { id: 'varrock-barbarian-woman', region: 'varrock', target: 'Barbarian woman', x: 3225, z: 3395, hp: 16, offence: 10, defence: 10, herbs: true },
    { id: 'al-kharid-warriors', region: 'al-kharid', target: 'Al-Kharid warrior', x: 3287, z: 3172, hp: 18, offence: 10, defence: 10, herbs: true },
    { id: 'falador-highwaymen', region: 'falador', target: 'Highwayman', x: 3008, z: 3276, hp: 15, offence: 10, defence: 10 },
    { id: 'draynor-highwayman', region: 'draynor', target: 'Highwayman', x: 3110, z: 3295, hp: 15, offence: 10, defence: 10 },
    { id: 'varrock-unicorns', region: 'varrock', target: 'Unicorn', x: 3284, z: 3352, hp: 25, offence: 20, defence: 20 },
    { id: 'edgeville-unicorns', region: 'edgeville', target: 'Unicorn', x: 3087, z: 3452, hp: 25, offence: 20, defence: 20 },
    { id: 'al-kharid-scorpions', region: 'al-kharid', target: 'Scorpion', x: 3299, z: 3303, hp: 25, offence: 20, defence: 20 },
    { id: 'khazard-gnomes', region: 'khazard', target: 'Gnome', x: 2532, z: 3219, hp: 30, offence: 25, defence: 25 },
    { id: 'wilderness-skeletons', region: 'wilderness', target: 'Skeleton', x: 3106, z: 3548, hp: 30, offence: 20, defence: 20, wilderness: true },
    ...TRAINING_CAMPS,
    ...ADVANCED_CAMPS
];
