import type { SettingsSchema } from '../../runtime/Settings.js';
import GatheringBot, { GATHERING_SETTINGS } from './GatheringBot.js';
import { BURN_MODE_OPTIONS, FIRE_SPOT_OPTIONS } from '../../api/firemaking/Firemaking.js';
import { WC_TICK_MANIP_OPTIONS, tickManipUiOptions } from './TickManipLogic.js';
import { FORGETFUL_BANK_SETTING, TOOL_ACQUIRE_SETTING } from '../../api/acquisition/ToolAcquire.js';
import { WOODCUTTING_LOCATION_OPTIONS } from '../../data/woodcuttingLocations.js';

// Why: skill mode is selected by the presence of `treeName`, `burnMode` and `fireSpot` in the settings schema (see GatheringBot.onStart).
// Why: this class is the dedicated script entry, so Woodcutting stays separate from the Miner and Fisher registry presets that also use GatheringBot.

/** Woodcutter, GatheringBot preset for trees plus optional chop-then-burn. */
export const WOODCUTTER_SETTINGS: SettingsSchema = {
    treeName: {
        type: 'string',
        default: 'Tree',
        options: ['Tree', 'Oak', 'Willow', 'Maple tree', 'Yew', 'Magic tree'],
        label: 'Tree name',
        help: 'In-game scenery name to chop (exact match). Pick a common tree from the list.'
    },
    leashRadius: GATHERING_SETTINGS.leashRadius,
    location: {
        type: 'string',
        default: 'Auto',
        options: WOODCUTTING_LOCATION_OPTIONS,
        label: 'Location / full inventory',
        help:
            'Chop camp + full-pack behaviour. Auto = snap to a camp in your map square, otherwise stay at your start tile. Use Closest = nearest camp by distance. Use Start Position = freeform around your start tile. Use Custom Position = freeform around the custom tile. Named camps pin trees + bank. Bank=false or legacy None drops logs and disables burn mode.'
    },
    customLocation: GATHERING_SETTINGS.customLocation,
    bank: GATHERING_SETTINGS.bank,
    bankLocation: GATHERING_SETTINGS.bankLocation,
    tickManip: {
        type: 'string',
        default: 'Off',
        options: tickManipUiOptions(WC_TICK_MANIP_OPTIONS),
        label: 'Tick manip',
        group: 'Tick manip',
        help: 'Use a knife and one log you can fletch to chop every three server ticks.'
    },
    burnMode: {
        type: 'string',
        default: 'Off',
        options: [...BURN_MODE_OPTIONS],
        label: 'Burn mode',
        group: 'Firemaking',
        help:
            'Off = keep/bank logs (see Full inventory). Chop then burn = when the pack is full, walk to a fire plot and light the logs instead of banking them (needs tinderbox + Full inventory Auto). Choosing Chop then burn reveals Fire spot below.'
    },
    fireSpot: {
        type: 'string',
        default: 'Auto',
        options: ['Auto', ...FIRE_SPOT_OPTIONS],
        label: 'Fire spot',
        group: 'Firemaking',
        showIf: { key: 'burnMode', anyOf: ['Chop then burn'] },
        help:
            'Shown only when Burn mode is Chop then burn. Where to light fires. Auto = burn near where you started the script until the pack is empty (repaths/expands when tiles fill with fires). Named spots = fixed bank-side strips (Varrock East, Draynor, …).'
    },
    muleMode: GATHERING_SETTINGS.muleMode,
    mulePartner: GATHERING_SETTINGS.mulePartner,
    toolAcquire: TOOL_ACQUIRE_SETTING,
    forgetfulBank: FORGETFUL_BANK_SETTING,
    purgePackOnStart: GATHERING_SETTINGS.purgePackOnStart,
    packJunk: GATHERING_SETTINGS.packJunk,
    withdrawCoins: GATHERING_SETTINGS.withdrawCoins,
    bankTeleport: GATHERING_SETTINGS.bankTeleport,
    teleCasts: GATHERING_SETTINGS.teleCasts
};

export default class Woodcutter extends GatheringBot {}
