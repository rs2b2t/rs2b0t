import Tile from '../../geometry/Tile.js';

/** The 3×3 cannon centre; the loc origin is one tile south-west of this. */
export const DEFAULT_CANNON = new Tile(2528, 3371, 0);
/** On the safe south tile, just outside the cage railing. */
export const DEFAULT_STAND = new Tile(2528, 3371, 0);
export const DEFAULT_BANK = new Tile(2616, 3332, 0);
export const CAMP_GATE = new Tile(2517, 3357, 0);
export const CAMP_GATE_LANDING = new Tile(2517, 3355, 0);
export const TARGET = 'Ogre';

export const CANNON_FULL = 6;
export const CANNON_BASE = 7;
export const CANNON_STAND = 8;
export const CANNON_BARRELS = 9;
export const CANNON_IDS: readonly number[] = [CANNON_FULL, CANNON_BASE, CANNON_STAND, CANNON_BARRELS];

export const CANNON_PARTS = ['Cannon base', 'Cannon stand', 'Cannon barrels', 'Cannon furnace'] as const;
export const CANNONBALL = 'Cannonball';

/** Shortbows first: speed matters more than a tier's extra damage for XP/hr. */
export const BOW_RANK: readonly string[] = [
    'Magic shortbow',
    'Yew shortbow',
    'Maple shortbow',
    'Willow shortbow',
    'Oak shortbow',
    'Shortbow',
    'Magic longbow',
    'Yew longbow',
    'Maple longbow',
    'Willow longbow',
    'Oak longbow',
    'Longbow'
];

export const ARROW_RANK: readonly string[] = [
    'Dragon arrow',
    'Rune arrow',
    'Adamant arrow',
    'Mithril arrow',
    'Steel arrow',
    'Iron arrow',
    'Bronze arrow'
];

export const DWARF_CANNON_QUEST = 'Dwarf Cannon';
export const BIOHAZARD_QUEST = 'Biohazard';
export const RAPID_MODE = 1;

/** Nulodion, the Dwarf Cannon engineer, in his hut north-east of Falador; the only source of a replacement. */
export const NULODION_TILE = new Tile(3011, 3453, 0);
export const NULODION_NAME = 'Nulodion';

/** Why: server reply when a base setup is refused because the player already owns a cannon somewhere. */
export const STALE_CANNON_CHAT = /cannot construct more than one cannon/i;
