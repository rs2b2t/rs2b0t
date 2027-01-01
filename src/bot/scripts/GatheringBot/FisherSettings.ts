import { FORGETFUL_BANK_SETTING, isFishingBaitPiece, TOOL_ACQUIRE_SETTING } from '../../api/acquisition/ToolAcquire.js';
import { FISHING_LOCATION_OPTIONS } from '../../data/fishingLocations.js';
import { FISHING_METHOD_OPTIONS, FISHING_METHODS } from '../../data/fishingMethods.js';
import { AUTO_LEGACY, NONE_LEGACY, USE_CLOSEST, USE_CUSTOM_POSITION, USE_START_POSITION } from '../../data/gatheringLocations.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { AFTER_COOK_OPTIONS, BURNT_POLICY_OPTIONS, COOK_FISH_OPTIONS, COOK_MODE_OPTIONS } from './FishCookLogic.js';
import { GATHERING_SETTINGS as shared } from './GatheringBot.js';

const advanced = { key: 'advanced', anyOf: ['true'] };
const camp = { key: 'location', anyOf: FISHING_LOCATION_OPTIONS.filter(name => name !== NONE_LEGACY) };
const banking = [camp, { key: 'bank', anyOf: ['true'] }];
const cooking = [...banking, { key: 'cookMode', anyOf: COOK_MODE_OPTIONS.slice(1) }];
const batch = [...banking, { key: 'cookMode', anyOf: ['Bank raw then cook'] }];

export const FISHER_SETTINGS: SettingsSchema = {
    fishMethod: {
        type: 'string', default: FISHING_METHOD_OPTIONS[0], options: FISHING_METHOD_OPTIONS, label: 'Fishing method'
    },
    location: {
        type: 'string', default: AUTO_LEGACY, options: [...camp.anyOf, NONE_LEGACY], label: 'Fishing location',
        optionLabels: { [NONE_LEGACY]: 'None (legacy, drops catches)' },
        help: 'Auto picks a local camp or stays near your starting tile. Use Closest selects the nearest camp.'
    },
    customLocation: { ...shared.customLocation, label: 'Fishing tile', help: 'Fish around this tile.' },
    threeTickFly: {
        type: 'boolean', default: false, label: '3-tick fishing (knife + log)',
        showIf: { key: 'fishMethod', anyOf: FISHING_METHODS.filter(m => m.threeTickCompatible).map(m => m.name) },
        help: 'Uses a knife and one regular log between fishing attempts, holding the cycle on fly fishing, bait pike, oily-rod lava eels and harpoon tuna/swordfish. The batch drops catches, so banking and cooking pause it.'
    },
    baitQty: {
        type: 'number', default: 1000, min: 1, label: 'Bait or feathers per restock',
        showIf: { key: 'fishMethod', anyOf: FISHING_METHODS.filter(m => m.gear.some(isFishingBaitPiece)).map(m => m.name) }
    },
    guildFeatherMinutes: {
        type: 'number', default: 0, min: 0, max: 120, label: 'Buy feathers every (minutes)',
        showIf: { key: 'location', anyOf: ['Fishing Guild', 'Shilo Village'] },
        help: 'Buy feathers on a schedule with any fishing method. Set 0 to disable scheduled buys. Fly fishing still restocks when out. Shilo trips also buy vials of water with leftover coins.'
    },
    toolAcquire: {
        ...TOOL_ACQUIRE_SETTING, group: undefined, label: 'Missing fishing gear',
        optionLabels: { Off: 'Bank only', 'Buy / repair': 'Buy from shops' },
        help: 'Check the bank first. Shops can supply fishing gear, bait and feathers.'
    },
    bank: {
        ...shared.bank, showIf: camp,
        help: 'Bank catches when full. Turning this off drops catches and disables cooking and trading.'
    },
    bankLocation: { ...shared.bankLocation, showIfAll: [camp], help: 'Auto uses the camp bank or the nearest bank.' },
    cookMode: {
        type: 'string', default: 'Off', options: [...COOK_MODE_OPTIONS], label: 'Cook mode', group: 'Cooking',
        showIfAll: banking, help: 'Cook each haul or bank raw fish until you have a batch. Requires a range near the bank.'
    },
    cookFish: {
        type: 'string', default: 'All raw', options: [...COOK_FISH_OPTIONS], label: 'Fish to cook', group: 'Cooking',
        showIfAll: cooking, help: 'Other catches are banked raw.'
    },
    cookFishCustom: {
        type: 'string', default: '', label: 'Custom cook filter', group: 'Cooking',
        showIfAll: [...cooking, { key: 'cookFish', anyOf: ['Custom'] }], help: 'Match part of the raw fish name.'
    },
    burntPolicy: {
        type: 'string', default: 'Drop', options: [...BURNT_POLICY_OPTIONS], label: 'Burnt fish', group: 'Cooking',
        showIfAll: cooking
    },
    bankRawBeforeCook: {
        type: 'number', default: 56, min: 1, label: 'Raw fish per batch', group: 'Cooking', showIfAll: batch
    },
    afterCookCycle: {
        type: 'string', default: 'Stop', options: [...AFTER_COOK_OPTIONS], label: 'After cooking a batch', group: 'Cooking',
        showIfAll: batch
    },
    advanced: {
        type: 'boolean', default: false, label: 'Show advanced settings', group: 'Advanced',
        help: 'Show saved travel, inventory and trading options. Hiding them keeps their values active.'
    },
    leashRadius: {
        ...shared.leashRadius, default: 18, label: 'Fishing radius (tiles)', group: 'Advanced',
        showIfAll: [advanced, { key: 'location', anyOf: [AUTO_LEGACY, USE_CLOSEST, USE_START_POSITION, USE_CUSTOM_POSITION, NONE_LEGACY] }],
        help: 'Search radius around your anchor when fishing outside a named camp.'
    },
    purgePackOnStart: {
        ...shared.purgePackOnStart, group: 'Advanced', showIfAll: [advanced, ...banking],
        help: 'Bank non-gear items before fishing.'
    },
    packJunk: {
        ...shared.packJunk, group: 'Advanced', showIfAll: [advanced, { key: 'bank', anyOf: ['false'] }],
        help: 'Manage event loot while dropping catches. Bank falls back to Drop in this mode.'
    },
    withdrawCoins: { ...shared.withdrawCoins, group: 'Advanced', showIfAll: [advanced, ...banking] },
    bankTeleport: { ...shared.bankTeleport, group: 'Advanced', showIfAll: [advanced, ...banking] },
    teleCasts: { ...shared.teleCasts, group: 'Advanced', showIfAll: [advanced, ...banking] },
    forgetfulBank: { ...FORGETFUL_BANK_SETTING, group: 'Advanced', showIf: advanced },
    muleMode: {
        ...shared.muleMode, group: 'Advanced', showIfAll: [advanced, ...banking],
        help: 'Gatherers trade catches to a Mule or Cooker. Suppliers bring banked raw fish to a Cooker.'
    },
    mulePartner: {
        ...shared.mulePartner, group: 'Advanced', showIfAll: [advanced, ...banking, { key: 'muleMode', anyOf: shared.muleMode.options!.slice(1) }],
        help: 'Separate partner names with commas.'
    }
};
