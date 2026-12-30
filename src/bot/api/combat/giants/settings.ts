import { SPELL_DB } from '../../../data/spelldb.js';
import type { SettingsSchema } from '../../../runtime/Settings.js';
import { LOADOUT_SETTING } from '../../loadout/loadoutSetting.js';
import { COMBAT_STYLE_OPTIONS, RANGE_STYLE_OPTIONS } from '../CombatStyle.js';
import { STAFFS } from '../equipment.js';
import { RANGED_WEAPONS } from '../ranged.js';
import { CUSTOM_RANGED_SETTINGS } from '../rangedSettings.js';

export const SHOW_MAGE = { key: 'combatStyle', anyOf: ['mage'] };
export const SHOW_RANGE = { key: 'combatStyle', anyOf: ['range'] };
export const SHOW_MELEE = { key: 'combatStyle', anyOf: ['melee'] };

export const STYLE_SETTINGS = {
    combatStyle: { type: 'string', default: 'melee', options: ['melee', 'mage', 'range'], label: 'Combat style' },
    meleeStyle: { type: 'string', default: 'strength', options: COMBAT_STYLE_OPTIONS, label: 'Melee style', group: 'Combat', showIf: SHOW_MELEE, help: 'which melee stat to train; re-applied each login since com_mode is not saved' },
    staff: { type: 'string', default: 'Staff of air', options: STAFFS, label: 'Staff', group: 'Combat', showIf: SHOW_MAGE, help: 'wielded staff, withdrawn from bank when missing' },
    spell: { type: 'string', default: 'Wind Strike', options: Object.keys(SPELL_DB), label: 'Autocast spell', group: 'Combat', showIf: SHOW_MAGE },
    runesWithdraw: { type: 'number', default: 150, min: 1, max: 1000, label: 'Casts of runes per bank trip', group: 'Combat', showIf: SHOW_MAGE }
} satisfies SettingsSchema;

export const RANGED_SETTINGS = {
    bow: {
        type: 'string',
        default: 'Maple shortbow',
        options: [...RANGED_WEAPONS, 'Other'],
        label: 'Ranged weapon',
        group: 'Combat',
        showIf: SHOW_RANGE,
        help: 'bows use the selected ammo; darts are both the weapon and the projectile stack'
    },
    rangeStyle: { type: 'string', default: 'rapid', options: RANGE_STYLE_OPTIONS, label: 'Ranged style', group: 'Combat', showIf: SHOW_RANGE },
    ammo: {
        type: 'string',
        default: 'Iron arrow',
        options: ['Bronze arrow', 'Iron arrow', 'Steel arrow', 'Mithril arrow', 'Adamant arrow', 'Rune arrow', 'Other'],
        label: 'Ammo',
        group: 'Combat',
        showIf: SHOW_RANGE
    },
    ...CUSTOM_RANGED_SETTINGS,
    ammoWithdraw: {
        type: 'number',
        default: 500,
        min: 1,
        max: 5000,
        label: 'Projectiles per bank trip',
        group: 'Combat',
        showIf: SHOW_RANGE
    }
} satisfies SettingsSchema;

export const HEALING_SETTINGS = {
    loadout: { ...LOADOUT_SETTING, group: 'Food & healing' },
    foodWithdraw: { type: 'number', default: 20, min: 1, max: 27, label: 'Food to withdraw per bank run', group: 'Food & healing' },

    panicHp: { type: 'number', default: 25, min: 1, max: 98, label: 'Panic-to-bank below HP%', group: 'Food & healing', help: 'retreat to the bank when HP drops this low (out of food, or damage outpacing eating)' }
} satisfies SettingsSchema;

export const LOOT_SETTINGS = {
    bankCommonJunk: { type: 'boolean', default: true, label: 'Also grab shared gems/junk', group: 'Banking & loot' },
    buryBones: { type: 'boolean', default: false, label: 'Bury big bones', group: 'Banking & loot', help: 'bury Big bones for Prayer xp instead of banking them (always looted when on)' }
} satisfies SettingsSchema;
