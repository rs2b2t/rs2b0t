import { HEALING_SETTINGS, LOOT_SETTINGS, RANGED_SETTINGS, SHOW_RANGE, STYLE_SETTINGS } from '../../api/combat/giants/settings.js';
import { DROP_DB } from '../../data/dropdb.js';
import { ARROWS, BOLTS, CROSSBOWS } from '../../api/combat/equipment.js';
import { RANGED_WEAPONS } from '../../api/combat/ranged.js';
import { FOOD_OPTIONS } from '../../api/combat/food.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { TARGET, FIELD_TILE, BANK_TILE } from './config.js';

const DROPS: string[] = DROP_DB[TARGET] ?? [];
export const DEFAULT_LOOT = DROPS.filter(n => !/\barrow\b|^coal$|spinach roll/i.test(n));

export const SETTINGS: SettingsSchema = {
    ...STYLE_SETTINGS,
    ...RANGED_SETTINGS,
    bow: {
        ...RANGED_SETTINGS.bow,
        options: [...RANGED_WEAPONS, ...CROSSBOWS, 'Other'],
        help: 'bows use an arrow, crossbows use a bolt (see ammo); darts are both the weapon and the projectile stack'
    },
    ammo: {
        ...RANGED_SETTINGS.ammo,
        options: [...ARROWS, ...BOLTS, 'Other'],
        label: 'Ammo (arrows / bolts)',
        help: 'arrows for bows, bolts for crossbows; ignored when the ranged weapon is a dart'
    },
    lootAmmo: {
        type: 'boolean',
        default: true,
        label: 'Loot & re-equip ammo',
        group: 'Combat',
        showIf: SHOW_RANGE,
        help: 'pick up dropped arrows/bolts in the loot phase and re-equip them before fighting'
    },

    food: { type: 'string', default: 'Lobster', options: FOOD_OPTIONS, label: 'Food', group: 'Food & healing' },
    foodWithdraw: HEALING_SETTINGS.foodWithdraw,
    lootCake: { type: 'boolean', default: false, label: 'Loot & eat slice of cake', group: 'Food & healing', help: 'also grab and eat Slice of cake in addition to the selected food (looted when on)' },

    panicHp: HEALING_SETTINGS.panicHp,
    loot: { type: 'string[]', default: DEFAULT_LOOT, options: DROPS, label: 'Loot to pick up (drop table)', group: 'Banking & loot', help: 'the moss giant drop table; ticked drops get grabbed. Everything picked up is banked — the bank keeps only food/runes/ammo/weapon.' },
    ...LOOT_SETTINGS,
    fieldTile: { type: 'tile', default: FIELD_TILE, label: 'Field / fight tile (Brimhaven island)', group: 'Location' },
    bankTile: { type: 'tile', default: BANK_TILE, label: 'Bank stand tile (Ardougne S, by the pier)', group: 'Location' }
};
