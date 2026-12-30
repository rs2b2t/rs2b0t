import type { SettingsSchema } from '../../runtime/Settings.js';
import { ARROW_RANK, BOW_RANK, DEFAULT_BANK, DEFAULT_CANNON, DEFAULT_STAND } from './data.js';

const BEST = 'Best available';

export const CANNON_RANGER_SETTINGS: SettingsSchema = {
    cannonTile: {
        type: 'tile',
        default: DEFAULT_CANNON,
        label: 'Cannon centre tile',
        group: 'Location',
        help: 'The player stands here to place the cannon. The 3x3 cannon origin is one tile south-west.'
    },
    standTile: {
        type: 'tile',
        default: DEFAULT_STAND,
        label: 'Safespot tile',
        group: 'Location',
        help: 'Outside the ogre cage. The cannon fires over the railing; keep the cannon centre within 14 tiles of the cage.'
    },
    bankTile: {
        type: 'tile',
        default: DEFAULT_BANK,
        label: 'Bank stand tile',
        group: 'Location',
        help: 'Ardougne West bank by default.'
    },
    bow: {
        type: 'string',
        default: BEST,
        options: [BEST, ...BOW_RANK],
        label: 'Bow',
        group: 'Ranged',
        help: 'Best available picks the highest shortbow in the bank first; it will withdraw and equip it.'
    },
    ammo: {
        type: 'string',
        default: BEST,
        options: [BEST, ...ARROW_RANK],
        label: 'Arrows',
        group: 'Ranged',
        help: 'Best available picks the highest arrow tier in the bank.'
    },
    ammoQuantity: {
        type: 'number',
        default: 5_000,
        min: 100,
        max: 100_000,
        label: 'Rune arrows per trip',
        group: 'Ranged',
        help: 'Only this many are carried; the rest stay in the bank if the account dies.'
    },
    cannonballs: {
        type: 'number',
        default: 5_000,
        min: 30,
        max: 100_000,
        label: 'Cannonballs per trip',
        group: 'Cannon',
        help: 'Only this many are carried; the rest stay in the bank if the account dies.'
    },
    rebuildMinutes: {
        type: 'number',
        default: 18,
        min: 5,
        max: 24,
        label: 'Rebuild cannon every N minutes',
        group: 'Cannon',
        help: 'Pick the cannon up and place it again to reset the 2500-tick decay timer.'
    },
    diagnostics: { type: 'boolean', default: false, label: 'Log cannon details', group: 'Debug' }
};
