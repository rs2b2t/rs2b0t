import type { SettingsSchema } from '../../runtime/Settings.js';
import Tile from '../../geometry/Tile.js';
import { BANK_LOCATION_OPTIONS, CAMPS, DEFAULT_CAMP, DEFAULT_LEASH, DEFAULT_ROAM, DEFAULT_SPOT, DEFAULT_TARGET, TARGET_OPTIONS } from './data.js';
import { LOADOUT_SETTING } from '../../api/loadout/loadoutSetting.js';

export const MAGIC_AXE_HUT_SETTINGS: SettingsSchema = {
    spot: {
        type: 'string',
        default: DEFAULT_CAMP,
        options: [...Object.keys(CAMPS), 'Start position', 'Custom'],
        label: 'Camp',
        help: 'Magic axe hut (nine axes, Wilderness), Taverley Dungeon (seven non-aggressive axes) or the Waterfall Dungeon fire giants; presets also choose the monster'
    },
    target: {
        type: 'string',
        default: DEFAULT_TARGET,
        options: [...TARGET_OPTIONS],
        label: 'Monster (custom only)',
        help: 'Used when Camp is Start position or Custom; the two presets pick their own monster',
        showIf: { key: 'spot', anyOf: ['Start position', 'Custom'] }
    },
    coordinates: {
        type: 'tile',
        default: new Tile(DEFAULT_SPOT.x, DEFAULT_SPOT.z, 0),
        label: 'Custom spot (x,z)',
        showIf: { key: 'spot', anyOf: ['Custom'] }
    },
    leashRadius: { type: 'number', default: DEFAULT_LEASH, min: 1, max: 30, label: 'Leash radius (tiles)' },
    roamRadius: {
        type: 'number',
        default: DEFAULT_ROAM,
        min: 0,
        max: 20,
        label: 'Roam radius when the leash is empty',
        help: '0 stands still and waits for a respawn; otherwise the run walks to the nearest live axe within this radius'
    },
    meleeStyle: {
        type: 'string',
        default: 'minimum',
        options: ['minimum', 'attack', 'strength', 'defence', 'controlled'],
        label: 'Melee style',
        help: 'minimum trains the lowest of Attack, Strength and Defence; the others pin one skill'
    },
    prayerFlick: {
        type: 'string',
        default: 'Protect',
        options: ['Protect', 'Always', 'Off', 'Same tick', 'Two-tick'],
        label: 'Prayer mode',
        help: 'Protect keeps Ultimate Strength, Incredible Reflexes and Protect from Melee up with the timer-clear reset and no prayer loss; Always leaves them on and drinks potions'
    },
    usePotions: { type: 'boolean', default: true, label: 'Drink super attack/strength' },
    useSpecial: { type: 'boolean', default: false, label: 'Use special attacks' },
    loadout: LOADOUT_SETTING,
    banking: {
        type: 'string',
        default: 'Auto',
        options: ['Off', 'Auto', 'Ardougne'],
        label: 'Bank when out of supplies',
        help: 'Auto uses the nearest/forced bank, or the Deserted Keep lever at the Magic Axe Hut; Ardougne always takes the lever route'
    },
    bankLocation: {
        type: 'string',
        default: 'Nearest',
        options: [...BANK_LOCATION_OPTIONS],
        label: 'Bank location',
        help: 'Nearest = closest reachable unlocked bank; a named bank forces that stand and falls back to nearest when locked'
    },
    bankEveryMinutes: {
        type: 'number',
        default: 0,
        min: 0,
        max: 120,
        label: 'Bank every N minutes',
        help: '0 = never; a timed trip clears the pack even when supplies are not low'
    },
    food: {
        type: 'string',
        default: '',
        label: 'Emergency food',
        help: 'Exact item name; blank uses the loadout food. Withdrawn at the bank and eaten at the HP threshold'
    },
    foodQuantity: {
        type: 'number',
        default: 6,
        min: 0,
        max: 20,
        label: 'Food quantity',
        help: 'Food items to carry after a bank trip'
    },
    eatAtHp: { type: 'number', default: 50, min: 10, max: 90, label: 'Eat at HP %' },
    superQuantity: {
        type: 'number',
        default: 5,
        min: 0,
        max: 9,
        label: 'Super potion quantity',
        help: 'Vials to carry of each super attack and super strength potion'
    },
    prayerQuantity: {
        type: 'number',
        default: 1,
        min: 0,
        max: 8,
        label: 'Prayer potion quantity',
        help: 'Prayer potion vials to carry'
    },
    diagnostics: { type: 'boolean', default: false, label: 'Timing diagnostics' }
};
