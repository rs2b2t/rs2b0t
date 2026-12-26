import { WoodcutCycle } from './WoodcutCycle.js';
import { itemName } from '#/bot/data/itemName.js';
import {
    createReturnToAnchorTask,
    HOME_ARRIVE_RADIUS,
    resolveRunAnchor,
    shouldWalkHomeToGatherAnchor,
    tileWithinLeash
} from '../../api/tasks/Anchor.js';
import { actions, reader } from '../../adapter/ClientAdapter.js';
import { Input } from '../../input/Input.js';
import { BotHost } from '../../runtime/BotHost.js';
import { TaskBot } from '../../api/bot/Bot.js';
import { ShiloSupplyTrip } from './ShiloSupplyTrip.js';
import { Execution } from '../../api/execution/Execution.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import Tile from '../../geometry/Tile.js';
import { Bank, withdrawOp, type BackpackItem } from '../../api/bank/Bank.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { paintLevels, scriptFrame } from '../../paint/jive.js';
import type { SkillGain } from '../../paint/levelProgress.js';
import { Skills } from '../../api/skills/Skills.js';
import {
    foodCount as countFood,
    foodForms,
    foodHealAmount,
    isEdibleFood
} from '../../api/combat/food.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { Locs } from '../../api/locs/Locs.js';
import { GroundItems } from '../../api/grounditems/GroundItems.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { WalkExecutor } from '../../event/webwalk/WalkExecutor.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { cookSurfaceForFishCamp, resolveFishCampCookSurface } from '../../data/cookingRanges.js';
import { resolveFishingLocation, type FishingLocation } from '../../data/fishingLocations.js';
import type { BaitVendor, GatheringLocation } from '../../data/gatheringLocations.js';
import {
    DEFAULT_CHASE_RADIUS,
    NONE_LEGACY,
    resolveCampRadius,
    resolveChaseRadius
} from '../../data/gatheringLocations.js';
import { effectiveGatherLeash, isAutoLocation, isCustomLocation, spotAvoided, sweepStopFor, NAMED_CAMP_LEASH_FLOOR } from './GatherCamp.js';
import { Players } from '../../api/players/Players.js';
import {
    DEFAULT_TRADE_RANGE,
    muleCookerActive,
    muleGathererHandoffActive,
    muleNonGathererActive,
    muleReceiverActive,
    muleSupplierActive,
    parseMuleMode,
    parsePartnerList,
    type MuleMode,
    MULE_MODE_OPTIONS
} from '../../api/trade/PartnerTrade.js';
import { resolveMiningLocation } from '../../data/miningLocations.js';
import { resolveWoodcuttingLocation } from '../../data/woodcuttingLocations.js';
import { BROKEN_PICKAXE, ROCK_OPTIONS, resolveRockIds } from '../../data/miningRocks.js';
import {
    TINDERBOX,
    expandLocalFirePlot,
    firemakingLevelForLogs,
    localFirePlot,
    logsForTree,
    parseBurnMode,
    resolveFireSpot,
    shouldBurnFullLoad,
    type BurnMode,
    type FirePlot
} from '../../api/firemaking/Firemaking.js';
import {
    AXES,
    axeReq,
    exactTool,
    bestHeldToolNames,
    bestPickaxe,
    canWieldTool,
    hasAllTools,
    missingToolLabels,
    pickaxeReq,
    surplusHeldToolNames,
    tinderboxReq,
    toolAttackLevel,
    toolKeepNames,
    toolKitLabel,
    toolRestockPlan,
    toolsNeedingEquip,
    type ToolReq
} from '../../api/acquisition/Tools.js';
import { createChopBurnTasks } from './ChopBurnTasks.js';
import {
    FISHING_METHOD_OPTIONS,
    WHIRLPOOL_IDS,
    fishingRestockPlan,
    gearKeepNames,
    gearLabel as formatGearLabel,
    hasFishingGear,
    missingFishingGear,
    resolveFishMethod,
    spotMatchesMethod,
    withThreeTickFlyGear,
    type FishingGearPiece,
    type FishingMethod
} from '../../data/fishingMethods.js';
import {
    cookBatchAfterLoad,
    cookFilterLabel,
    countRawInBank,
    isBurntFishName,
    isCookedFishName,
    isRawFishName,
    lastMatchingIndex,
    parseAfterCookCycle,
    parseBurntPolicy,
    parseCookMode,
    parsePositiveInt,
    rawMatchesCookFilter,
    resolveCookFishFilter,
    shouldCookThenBank,
    shouldStartBankRawCookBatch,
    type AfterCookCycle,
    type BurntPolicy,
    type CookMode
} from './FishCookLogic.js';
import {
    FLETCHABLE_LOG_NAMES,
    KNIFE_DELAY_MAKE_MATCH,
    SHORTBOW_NAMES,
    TICK_MANIP_KNIFE,
    extraDelayLogsToDrop,
    isFletchableLogName,
    isShortbowName,
    isThreeTickRollAnim,
    makeOneForCarrierLog,
    miningRateForPickaxe,
    profileForSetting,
    threeTickFlyProfile,
    type TickManipProfile
} from './TickManipLogic.js';
import {
    Banking,
    bankPace,
    depositAllExcept,
    isDisposableGatherJunk,
    purgePackAtBank,
    seersCountersBlocked,
    waitBankReady,
    withdrawCoins,
    type BankDestination
} from '../../api/bank/Banking.js';
import {
    BANK_LOCATIONS,
    bankTile,
    bankUnlocked,
    nearestBank,
    type BankLocation
} from '../../api/bank/BankLocations.js';
import {
    fmtDuration,
    fmtXpHr as fmtXpHrPaint,
    gatherPaintAccent,
    paintClip
} from '../../paint/paintLogic.js';
import { driveDialog } from '../../api/ai/quests/exec/primitives.js';
import {
    AXE_BAR_FOR,
    BROKEN_AXE,
    COINS,
    FORGETFUL_BANK_ODDS,
    HAMMER as ACQUIRE_HAMMER,
    buyPlansCost,
    canFundPlan,
    fishingGearShopCart,
    parseToolAcquireMode,
    isFishingBaitPiece,
    planGatherToolAcquire,
    walkToToolVendor,
    withBaitTarget,
    type AcquireWorld,
    type FishingGearBuyPlan,
    type ToolAcquireMode,
    type ToolAcquirePlan,
    type ToolVendor
} from '../../api/acquisition/ToolAcquire.js';
import {
    executeFishingGearShopCart as execFishingGearShopCart,
    executeToolAcquirePlan as execToolAcquirePlan,
    type ToolAcquireHost
} from './ToolAcquireExec.js';
import {
    baitTripDue,
    gatheringCombatPolicy,
    hostileAttackerNearby,
    incomingPlayerAttacker,
    wildernessMinerAt,
    wildernessMinerStanceNeeded,
    type GatheringCombatPolicy
} from './GatheringBotLogic.js';
import {
    MINER_FOOD_LIMIT,
    minerFoodConfig,
    minerFoodRestockNeeded,
    planMinerFoodWithdrawal,
    shouldEatMinerFood,
    desertCampFoodReservedSlots,
    desertCampFoodReserveDepleted,
    unsupportedCampOres,
    type MinerFoodConfig
} from './MinerLogic.js';
import {
    BankCatch,
    ClearPackJunk,
    DesertMiningCampTravel,
    DropProduct,
    EnsureGatherToolEquipped,
    EnsureShortbowRapid,
    FishBankCooked,
    FishCookDialog,
    FishCookLoad,
    FishWithdrawCookBatch,
    FleeCombat,
    Gather,
    HandleGatherMuleTrade,
    MaintainWildernessMinerStance,
    MuleBankHaul,
    MuleGoMeet,
    MuleRequestOrWait,
    MinerEatFood,
    RepairBrokenGatherTool,
    BuyGuildFeathers,
    BuyShiloSupplies,
    RestockFishingGear,
    RestockGatherTool,
    StartupProvision,
    SupplierWithdrawRaw,
    TannerfishSustain,
    TrimKnifeDelayLogs,
    UpgradeGatherTool,
    WaitStickyCombat
} from './GatheringBotTasks.js';
import {
    desertCampBankCatchNeeded as shouldRunDesertCampBankCatch,
    desertCampBankTripDirection,
    desertCampDestinationFor,
    desertCampKeepNames,
    DesertMiningCampRoute,
    isDesertCampLocation,
    type DesertCampRouteDirection,
    type DesertCampSupplyPlan
} from './DesertMiningCampRoute.js';


/** Default half-size of the Auto (start) burn box around the script start tile. */
const LOCAL_BURN_HALF = 8;

/** Seers knife spawn and the axe spawn the 3-tick kit falls back to when the bank is empty. */
const THREE_TICK_KNIFE_SPAWN = new Tile(2704, 3475, 0);
const THREE_TICK_AXE_SPAWN = new Tile(2678, 3731, 0);

/** The family this script's paint signs itself with, the way the Jive scripts carry theirs. */
const GATHER_BYLINE = 'Gathering scripts';
/** The gap and the button row that follow every section. */
const CONTROL_ROWS = 2;
const PAINT_DIM = '#8a919a';

// Re-export pure policy from api/ so existing `#/bot/scripts/GatheringBot` imports keep working.
export {
    HOME_ARRIVE_RADIUS,
    shouldSoftHomeFromGatherMiss,
    shouldWalkHomeToGatherAnchor
} from '../../api/tasks/Anchor.js';
export {
    effectiveGatherLeash,
    gatherHuntRadius,
    gatherSpotRangeOrigin,
    isAutoLocation,
    NAMED_CAMP_LEASH_FLOOR,
    resourceWithinCamp,
    spotWithinGatherRange,
    START_TILE_LEASH_FLOOR
} from './GatherCamp.js';
export { DEFAULT_CHASE_RADIUS } from '../../data/gatheringLocations.js';
export {
    LOCAL_MINE_PREFER_RADIUS,
    pickNearestPreferLocal,
    shouldCooldownGatherTile
} from './TargetPick.js';

// Pure policy (also in GatheringBotLogic), re-export for existing test/import paths.
export {
    FEATHER_RESTOCK_MINUTES,
    FEATHER_BUYOUT_GP,
    FEATHER_STOCK,
    buyoutCost,
    BAIT_RETRY_MINUTES,
    baitTripDue,
    featherBuyoutDue,
    featherCoinsToDraw,
    shopBuyPrice,
    fishingSessionBroken,
    gatheringCombatPolicy,
    hostileAttackerNearby,
    incomingPlayerAttacker,
    locGatherShouldYield,
    entAbortAction,
    shouldFleeCombat,
    shouldYieldGathering,
    wildernessMinerAt,
    wildernessMinerStanceNeeded
} from './GatheringBotLogic.js';

/** Teleport destinations funded by the bank-provision rune top-up. */
export interface BankTeleport {
    name: string;
    level: number;
    runes: { rune: string; count: number }[];
}

/** Mirror of the FireGiant ESCAPE_TELES shape: destination → rune cost per cast. */
export const BANK_TELEPORTS: Record<string, BankTeleport> = {
    Varrock: { name: 'Varrock', level: 25, runes: [{ rune: 'Fire rune', count: 1 }, { rune: 'Air rune', count: 3 }, { rune: 'Law rune', count: 1 }] },
    Lumbridge: { name: 'Lumbridge', level: 31, runes: [{ rune: 'Earth rune', count: 1 }, { rune: 'Air rune', count: 3 }, { rune: 'Law rune', count: 1 }] },
    Falador: { name: 'Falador', level: 37, runes: [{ rune: 'Water rune', count: 1 }, { rune: 'Air rune', count: 3 }, { rune: 'Law rune', count: 1 }] },
    Camelot: { name: 'Camelot', level: 45, runes: [{ rune: 'Air rune', count: 5 }, { rune: 'Law rune', count: 1 }] },
    Ardougne: { name: 'Ardougne', level: 51, runes: [{ rune: 'Water rune', count: 2 }, { rune: 'Law rune', count: 2 }] },
    Watchtower: { name: 'Watchtower', level: 58, runes: [{ rune: 'Earth rune', count: 2 }, { rune: 'Law rune', count: 2 }] },
    Trollheim: { name: 'Trollheim', level: 61, runes: [{ rune: 'Fire rune', count: 2 }, { rune: 'Law rune', count: 2 }] }
};

export const BANK_TELEPORT_OPTIONS = ['Off', ...Object.keys(BANK_TELEPORTS)] as const;

export const BANK_TELEPORT_NON_ZERO = Object.keys(BANK_TELEPORTS);

/** Bank-open passes the startup provisioning tries before giving up. */
export const STARTUP_PROVISION_RETRIES = 3;

/** Persisted option value → dropdown label. */
export const BANK_TELEPORT_OPTION_LABELS: Record<string, string> = Object.fromEntries(
    Object.keys(BANK_TELEPORTS).map(key => [key, `${BANK_TELEPORTS[key].name} teleport`])
);

export const GATHERING_SETTINGS: SettingsSchema = {
    targetType: { type: 'string', default: 'loc', label: "Target type ('loc' or 'npc')", help: 'loc = scenery (rocks/trees), npc = fishing spots' },
    target: { type: 'string', default: 'Rocks', label: 'Target name', help: 'in-game name, e.g. Rocks / Tree / Fishing spot' },
    action: { type: 'string', default: 'Mine', label: 'Action', help: 'right-click op, e.g. Mine / Chop down / Net' },
    dropMatch: { type: 'string', default: 'ore', label: 'Drop items containing', help: 'when full, drop items whose name contains this (the gathered product)' },
    // Named camps floor membership to NAMED_CAMP_LEASH_FLOOR. Freeform (Use Closest / Use Start / Use Custom Position) keeps the setting.
    // Named-camp fishing hops use a separate player-relative chase disk (see DEFAULT_CHASE_RADIUS).
    leashRadius: {
        type: 'number',
        default: 10,
        min: 2,
        max: 64,
        label: 'Leash radius (tiles)',
        help:
            'Camp/start membership radius (ReturnToAnchor). Only Location Use Closest / Use Start Position / Use Custom Position use this as-is (freeform and unverified chunk snaps). Named camps floor to 64. Fishing spots at named camps chase from the player inside the camp, not from this pin disk alone.'
    },
    customLocation: {
        type: 'tile',
        default: new Tile(3200, 3200, 0),
        label: 'Custom position (x,z)',
        help: 'when Location is Use Custom Position, gather around this tile instead of your start tile — like AutoFighter Use Custom Position',
        showIf: { key: 'location', anyOf: ['Use Custom Position'] }
    },
    bank: {
        type: 'boolean',
        default: true,
        label: 'Bank haul',
        group: 'Banking',
        help: 'true = bank when full (uses Bank location below). false = power mode: drop the haul in a batch, keeping tools and food; bank for missing supplies. Legacy None location also power-mines.'
    },
    bankLocation: {
        type: 'string',
        default: 'Auto',
        options: ['Auto', 'Nearest', ...BANK_LOCATIONS.map(b => b.name)],
        label: 'Bank location',
        group: 'Banking',
        showIf: { key: 'bank', anyOf: ['true'] },
        help:
            'Shown only when Bank haul is on. Auto = the camp\'s own bank stand for Use Closest / named camps; the nearest bank for Use Start Position / Use Custom Position. Nearest = always the nearest usable bank. A named choice forces that exact bank (quest/skill locked choices fall back to the nearest).'
    },
    muleMode: {
        type: 'string',
        default: 'Off',
        options: [...MULE_MODE_OPTIONS],
        label: 'Mule mode',
        group: 'Mule',
        help:
            'Off = bank/drop. Gatherer = trade full haul at camp meet. Mule = accept→bank (demo for ore/logs). Cooker = accept raw fish→cook→bank cooked (Fisher + cook mode). Supplier = withdraw raw from bank→trade at meet (pairs with Cooker). Needs Partner. Disabled when Bank=false (power mode).'
    },
    mulePartner: {
        type: 'string',
        default: '',
        label: 'Mule partner name(s)',
        group: 'Mule',
        help:
            'Comma-separated names. Gatherer/Supplier → Cooker or Mule. Cooker/Mule → gatherer/supplier name(s).'
    },
    purgePackOnStart: {
        type: 'boolean',
        default: true,
        label: 'Bank junk on start',
        group: 'Banking',
        help:
            'Deposit non-tool stacks at the camp bank before gathering so you can start with a junk pack. Skipped when Bank=false (power mode), Cooker (raw pack), and Supplier.'
    },
    packJunk: {
        type: 'string',
        default: 'Bank',
        options: ['Bank', 'Drop', 'Off'],
        label: 'Event junk while gathering',
        group: 'Banking',
        help:
            'When random-event loot (caskets, fruit, gems, …) steals pack slots under chop-then-burn or power mode: Bank at the camp (default), Drop, or Off. Bank=false has no camp bank — Bank falls back to Drop. (Future: shared API helper for other scripts.)'
    },
    withdrawCoins: {
        type: 'number',
        default: 0,
        min: 0,
        label: 'Coins to withdraw at bank',
        group: 'Banking',
        help:
            'Top coins up to this many at each bank trip so the pack always has spending money (shops, cart rail). 0 = never withdraw. The coins are kept out of the deposit, so they carry from bank trip to bank trip.'
    },
    bankTeleport: {
        type: 'string',
        default: 'Off',
        options: [...BANK_TELEPORT_OPTIONS],
        optionLabels: BANK_TELEPORT_OPTION_LABELS,
        label: 'Teleport runes',
        group: 'Banking',
        help:
            'Withdraw and keep the runes needed for one chosen spell teleport, so a manual/bot escape is always funded. Off = never withdraw. The rune stack is kept out of the deposit.'
    },
    teleCasts: {
        type: 'number',
        default: 1,
        min: 1,
        label: 'Teleport casts to stock',
        group: 'Banking',
        showIf: { key: 'bankTeleport', anyOf: BANK_TELEPORT_NON_ZERO },
        help:
            'Shown when Teleport runes is not Off. How many casts worth of the chosen teleport runes to withdraw at once, but only when a single cast can no longer be made from the pack, so runes do not drain on partial top-ups.'
    }
};


export default class GatheringBot extends TaskBot {
    readonly shiloSupplyTrip = new ShiloSupplyTrip();
    override loopDelay = 600;

    private anchor: Tile | null = null;
    private gathered = 0;
    private gems = 0;
    private cooked = 0;
    private burnt = 0;
    private status = 'starting';
    private location: GatheringLocation | null = null;
    private banked = 0;
    private trips = 0;
    private startedAt = Date.now();

    private targetType = 'loc';
    private target = 'Rocks';
    private action = 'Mine';
    private pairOp = '';
    private dropMatch = 'ore';
    private leash = 10;
    /** Raw location setting, Use Start/Custom Position skips mob flee (expert / may-die). */
    private locationSetting = 'Auto';

    /** Bank location dropdown value; default 'Auto'. */
    private bankLocation = 'Auto';
    /** Named bank chosen in Bank location (null when Auto/Nearest/unknown). */
    private forcedBank: BankLocation | null = null;

    private rockIds = new Set<number>();
    private productKeywords: string[] = [];
    private selectedRockNames: string[] = [];
    private gearKeep: string[] = [];
    private fishMethod: FishingMethod | null = null;
    private fishing = false;
    private chopping = false;

    /** Coins target kept in the pack (0 = never withdraw). */
    private withdrawCoinsTarget = 0;
    /** Teleport funded by rune withdrawals; 'Off' keeps runes untouched. */
    private bankTeleport = 'Off';
    /** Casts worth of runes to restock when the pack drops below one cast. */
    private teleCasts = 1;

    private toolReqs: ToolReq[] = [];

    /** Opt-in Miner trip food; null keeps every pre-#521 mining path unchanged. */
    private minerFood: MinerFoodConfig | null = null;
    private minerFoodStartupPending = false;
    private minerFoodEaten = 0;

    private desertCampRoute: DesertMiningCampRoute | null = null;
    private desertCampStartupBankPending = false;
    private desertCampBankTrip = false;

    private cookMode: CookMode = 'off';
    private burntPolicy: BurntPolicy = 'drop';
    private afterCook: AfterCookCycle = 'stop';
    private bankRawTarget = 56;
    /** How to clear random-event junk that steals slots under burn/power. */
    private packJunkPolicy: 'bank' | 'drop' | 'off' = 'bank';

    private bankRawInBank = 0;

    private cookFishFilter = '';

    private cookingLoad = false;

    private inCookBatch = false;
    private rangeStand: Tile | null = null;
    /** Optional waypoint before rangeStand (e.g. exterior of a Large door). */
    private rangeApproach: Tile | null = null;
    /** Map loc SW of the oven when known (helps findRange after multi-step walk). */
    private rangeLocTile: Tile | null = null;
    private rangeName = 'Range';
    private cookObstacles: string[] = ['door', 'gate'];
    private rangeSearchRadius = 14;
    private powerMode = false;

    private burnMode: BurnMode = 'off';
    private burnPlot: FirePlot | null = null;
    private burnSpotName = '';
    private burnLogs = 'Logs';
    private burningLoad = false;
    private firesLit = 0;
    private burnLaneRemain = 0;
    /** True when fireSpot=Auto: burn near start and expand/repath instead of bank strips. */
    private burnLocal = false;

    private tickManip: TickManipProfile = profileForSetting('mine', 'Off');
    woodcutCycle: WoodcutCycle | null = null;
    private threeTickFishing = false;
    private fishingTickTarget: number | null = null;
    private fishingTickState: 'native' | 'sent' | 'armed' = 'native';
    private fishingTickSent = -1;
    private fishingTickRollDue = -1;
    private fishingTickLastSerial = -1;
    private stopFishingTick: (() => void) | null = null;
    private threeTickBatchTicks: number[] = [];
    private threeTickLandingTicks: number[] = [];
    private threeTickLandingSeq: number[] = [];
    private threeTickRollGaps: number[] = [];
    private threeTickFallbacks = 0;
    private threeTickLastRoll = -1;
    private fishingTickNativeDue = -1;
    /** Last inventory-used mark used to detect a resource roll for tick manip. */
    private lastRollTick = -1;
    /** Farmer willows 6-tick cycle anchor (Game.tick at cycle start). */
    private farmerCycleStart = -1;

    /** Off | Buy/repair, shop/repair/smith missing gather tools. */
    private toolAcquire: ToolAcquireMode = 'off';
    /** Game tick when acquire backoff ends (not wall-clock). */
    private acquireBackoffUntilTick = 0;
    // Why: chop-then-burn never hits BankCatch, and a cold start can have bronze equipped with steel in the bank.

    /** One-shot bank trip at run start when Buy/repair is on: withdraw a better banked axe or pick, then an optional shop upgrade. */
    private startupToolBankSyncPending = false;
    /** One-shot bank trip at run start to withdraw the configured coins/teleport runes before the first camp walk. */
    private startupProvisionPending = false;
    /**
     * When true, ~1/{@link FORGETFUL_BANK_ODDS} bank closes walk out and re-open
     * as if something was forgotten. Off by default (settings: forgetfulBank).
     */
    private forgetfulBank = false;
    /** Buy/withdraw target for bait & feathers when the method needs them. */
    private baitQty = 1000;
    private guildFeatherMinutes = 0;
    private lastGuildFeatherAt: number | null = null;
    private sweepIndex = 0;

    /** Off / gatherer (handoff) / mule (bank-side). See muleMode settings. */
    private muleMode: MuleMode = 'off';
    private mulePartners: string[] = [];
    private muleTrades = 0;

    private xpStart: Record<string, number> = {};

    private rejected = new Set<string>();
    private cooldownUntil = new Map<string, number>();
    // Why: after FleeCombat kites off a multi-combat pack, ReturnToAnchor and gather re-entry are suppressed so the bot does not walk straight back onto spiders.

    /** Game tick when camp re-entry hold ends after combat kite. */
    private combatClearUntilTick = 0;
    private facingThreat: { index: number; since: number } | null = null;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        this.startedAt = Date.now();
        this.targetType = this.settings.str('targetType', 'loc').toLowerCase();
        this.target = this.settings.str('target', 'Rocks');
        this.action = this.settings.str('action', 'Mine');
        this.dropMatch = this.settings.str('dropMatch', 'ore').toLowerCase();
        // Final leash applied after location is resolved (named camps + Bank=false floor; Use Closest keeps setting).
        this.leash = this.settings.num('leashRadius', 10);

        if ('rocks' in this.settings.raw()) {
            const chosen = this.settings.list('rocks');
            this.selectedRockNames = chosen;
            const rocks = chosen.length > 0 ? chosen : ROCK_OPTIONS;
            this.targetType = 'loc';
            this.target = 'Rocks';
            this.action = 'Mine';
            this.rockIds = resolveRockIds(rocks);
            this.productKeywords = rocks.map(r => r.trim().toLowerCase());
            this.toolReqs = [pickaxeReq()];
            this.minerFood = minerFoodConfig(
                this.settings.str('food', 'Lobster'),
                this.settings.num('foodWithdraw', 0)
            );
            this.minerFoodStartupPending =
                this.minerFood !== null && this.minerFoodCount() < this.minerFood.target;
            if (this.minerFood) {
                this.log(
                    `food: ${this.minerFood.name} x${this.minerFood.target}; eat to heal; bank mode also eats for ore slots`
                );
            }
            // Empty multi-select falls back to every ROCK_OPTIONS entry; log so a
            // wrong ore type (e.g. Copper at tin-only SW Varrock) is obvious.
            this.log(
                `rocks: ${rocks.join(', ') || '(none)'} → ${this.rockIds.size} loc id(s)`
                    + (chosen.length === 0 ? ' [defaulted — multi-select empty]' : '')
            );
        } else if ('fishMethod' in this.settings.raw()) {
            const method = resolveFishMethod(this.settings.str('fishMethod', FISHING_METHOD_OPTIONS[0]));
            this.targetType = 'npc';
            this.target = 'Fishing spot';
            this.action = method.op;
            this.pairOp = method.pair;
            this.baitQty = Math.max(1, Math.floor(this.settings.num('baitQty', 1000)));
            this.guildFeatherMinutes = Math.max(0, Math.floor(this.settings.num('guildFeatherMinutes', 0)));
            // Apply bait/feather target only to pieces that need them; tools stay min=1.
            this.fishMethod = { ...method, gear: withBaitTarget(method, this.baitQty).gear };
            this.fishing = true;
            this.productKeywords = ['raw'];
            this.cookMode = parseCookMode(this.settings.str('cookMode', 'Off'));
            this.burntPolicy = parseBurntPolicy(this.settings.str('burntPolicy', 'Drop'));
            this.afterCook = parseAfterCookCycle(this.settings.str('afterCookCycle', 'Stop'));
            this.bankRawTarget = parsePositiveInt(
                this.settings.raw()['bankRawBeforeCook'] ?? this.settings.num('bankRawBeforeCook', 56),
                56
            );
            this.cookFishFilter = resolveCookFishFilter(
                this.settings.str('cookFish', 'All raw'),
                this.settings.str('cookFishCustom', '')
            );
        } else if ('treeName' in this.settings.raw()) {
            // Every tree uses "Chop down", no per-script action setting.
            this.chopping = true;
            this.targetType = 'loc';
            this.target = this.settings.str('treeName', 'Tree');
            this.action = 'Chop down';
            this.dropMatch = 'log';
            this.toolReqs = [axeReq()];
            this.productKeywords = ['log'];
        } else {
            this.productKeywords = [this.dropMatch];
            const act = this.action.toLowerCase();
            const tgt = this.target.toLowerCase();
            if (act.includes('chop') || tgt.includes('tree') || this.dropMatch.includes('log')) {
                this.chopping = true;
                this.targetType = 'loc';
                this.action = 'Chop down';
                this.toolReqs = [axeReq()];
                this.productKeywords = this.dropMatch.includes('log') ? [this.dropMatch] : ['log'];
            } else if (act.includes('mine') || tgt.includes('rock')) {
                this.toolReqs = [pickaxeReq()];
            }
        }

        const here = Game.tile()!;
        const locSetting = this.settings.str('location', 'Auto');
        this.locationSetting = locSetting;
        // Skill-branched location tables, Miner/WC must not resolve fishing piers.
        if (this.fishing) {
            this.location = resolveFishingLocation(locSetting, here);
        } else if (this.mining()) {
            this.location = resolveMiningLocation(locSetting, here);
        } else if (this.woodcutting()) {
            this.location = resolveWoodcuttingLocation(locSetting, here);
        } else {
            this.location = null;
        }

        // Why: a resolved camp, named or Use Start Position-snap, takes camp geography (campRadius or the floor of 64), never the freeform UI leash, which clips the camp scan to as little as 18.
        // Why: freeform Use Start Position / Use Custom Position and power None take the start/custom-tile leash from the UI, plus the None floor.
        // Why: fishing discovery for named camps is any matching spot inside membership, while freeform uses the player-relative hunt in Gather.findFishSpot.
        if (this.location?.spot) {
            this.anchor = resolveRunAnchor(new Tile(here.x, here.z, here.level), this.location.spot);
            this.leash = resolveCampRadius(this.location.campRadius, NAMED_CAMP_LEASH_FLOOR);
        } else if (isCustomLocation(locSetting)) {
            const fallback = Tile.from(here) ?? new Tile(here.x, here.z, here.level);
            const custom = this.settings.tile('customLocation', fallback);
            this.anchor = new Tile(custom.x, custom.z, custom.level);
            this.leash = effectiveGatherLeash(this.leash, locSetting);
            this.log(`location: Use Custom Position ${this.anchor.x},${this.anchor.z} r${this.leash}; bank nearest to custom`);
        } else {
            this.anchor = new Tile(here.x, here.z, here.level);
            this.leash = effectiveGatherLeash(this.leash, locSetting);
        }

        const desertCamp = isDesertCampLocation(this.location?.name) ? this.location : null;
        if (desertCamp) {
            const camp = desertCamp.name;
            const supported = desertCamp.resources;
            if (!supported) {
                throw new Error(`${camp} has no configured ore types`);
            }
            const unsupported = unsupportedCampOres(this.selectedRockNames, supported);
            if (unsupported.length > 0) {
                const message = `${camp} supports ${supported.join(', ')}; ` + `selected ${unsupported.join(', ')}`;
                this.setStatus(`${message} — stopped`);
                this.log(message);
                this.requestFinish(message);
                return;
            }
        }

        // Why: after ::tele or a zone load, Locs and Npcs are briefly empty; blank is not absent, so wait instead of idling on a false no-target result.
        if (this.fishing) {
            await Execution.delayUntilTicks(() => Npcs.query().results().length > 0, 9);
        } else {
            await Execution.delayUntilTicks(() => Locs.query().results().length > 0, 9);
        }

        this.powerMode = !this.settings.bool('bank', true);
        if (locSetting.trim().toLowerCase() === NONE_LEGACY.toLowerCase()) {
            this.log(`location: legacy '${locSetting}' — power mode (drop); set Bank=false from now on`);
            this.powerMode = true;
        }

        this.bankLocation = this.settings.str('bankLocation', 'Auto').trim() || 'Auto';
        const forced = BANK_LOCATIONS.find(b => b.name.toLowerCase() === this.bankLocation.toLowerCase());
        this.forcedBank = forced && !this.powerMode && bankUnlocked(forced) ? forced : null;
        if (forced && !this.forcedBank) {
            this.log(`bank: ${forced.name} ${this.powerMode ? 'disabled in power mode' : 'locked (quest/skill) — using auto/nearest'}`);
        }

        // Mule / partner trade (NatureCrafter-style). Power mode forces Off.
        {
            this.muleMode = parseMuleMode(this.settings.str('muleMode', 'Off'));
            this.mulePartners = parsePartnerList(this.settings.str('mulePartner', ''));
            if (desertCamp && this.muleMode !== 'off') {
                const message = `${desertCamp.name} does not support Mule mode '${this.muleMode}'`;
                this.setStatus(`${message} — stopped`);
                this.log(message);
                this.requestFinish(message);
                return;
            }
            if (this.muleMode !== 'off' && this.powerMode) {
                this.log(`mule: '${this.muleMode}' disabled when Bank=false (drop-only)`);
                this.muleMode = 'off';
            } else if (this.muleMode !== 'off' && this.mulePartners.length === 0) {
                this.log('mule: no partner names — falling back to Off (bank/drop)');
                this.muleMode = 'off';
            } else if (this.muleMode !== 'off') {
                this.log(
                    `mule: ${this.muleMode} with [${this.mulePartners.join(', ')}] ` +
                        `meet=${this.getMeetTile()}`
                );
                // Cooker needs a cook path + range; default cook-then-bank when Off.
                if (this.isMuleCooker() && this.fishing) {
                    if (this.cookMode === 'off') {
                        this.cookMode = 'cook-then-bank';
                        this.log('mule: cooker forced cookMode=cook-then-bank');
                    }
                    if (!this.rangeStand) {
                        this.resolveCookScene();
                    }
                    if (!this.rangeStand) {
                        this.log('mule: cooker has no range — falling back to Off');
                        this.muleMode = 'off';
                    }
                }
                if (this.isMuleSupplier() && !this.fishing) {
                    this.log('mule: supplier is Fisher-only — falling back to Off');
                    this.muleMode = 'off';
                }
            }
            if (this.minerFood && this.muleMode !== 'off') {
                this.log('food: disabled while Miner mule mode owns the haul/bank loop');
                this.minerFood = null;
                this.minerFoodStartupPending = false;
            }
        }

        {
            const skill = this.fishing ? 'fish' : this.mining() ? 'mine' : this.woodcutting() ? 'wc' : null;
            const rawLabel =
                skill && 'tickManip' in this.settings.raw()
                    ? this.settings.str('tickManip', 'Off')
                    : 'Off';
            const wantsThreeTick = this.fishing && this.settings.bool('threeTickFly', false);
            if (wantsThreeTick && this.fishMethod && !this.fishMethod.threeTickCompatible) {
                this.log(`3-tick: ${this.fishMethod.name} cannot hold the knife + log cycle on this server — fishing normally`);
            }
            this.threeTickFishing = wantsThreeTick
                && this.fishMethod?.threeTickCompatible === true
                && !this.isMuleNonGatherer();
            this.tickManip = this.threeTickFishing
                ? threeTickFlyProfile()
                : skill ? profileForSetting(skill, rawLabel) : profileForSetting('mine', 'Off');
            if (this.tickManip.method === 'three-tick-chop' && !this.isMuleNonGatherer()) {
                this.toolReqs.push(exactTool(TICK_MANIP_KNIFE));
                this.woodcutCycle = new WoodcutCycle(this);
            } else if (this.tickManip.method !== 'off' && this.powerMode && !this.threeTickFishing) {
                this.log(`tick manip: '${this.tickManip.label}' disabled under Bank=false (power)`);
                this.tickManip = profileForSetting(skill ?? 'mine', 'Off');
            } else if (this.tickManip.method !== 'off') {
                this.log(
                    `tick manip: ${this.tickManip.label}` +
                        (this.tickManip.mayDie ? ' (may die — retaliate / no flee)' : '') +
                        (this.tickManip.useKnifeDelay ? ' [knife+log delay]' : '') +
                        (this.tickManip.timedReclick ? ' [timed reclick]' : '') +
                        (this.tickManip.shortbowRapid ? ' [shortbow rapid]' : '') +
                        (this.tickManip.farmerWillowCycle ? ' [farmer 6t]' : '') +
                        (this.tickManip.cookEatInterleave ? ' [cook/eat interleave]' : '')
                );
            }
        }

        if (this.threeTickFishing) {
            this.fishingTickState = 'native';
            this.fishingTickNativeDue = -1;
            this.stopFishingTick = BotHost.addTickListener(() => this.onFishingTick());
            this.log('3-tick fishing controller: waiting for a fresh roll');
        }

        if (this.cookMode !== 'off' && this.powerMode) {
            this.log('cook: disabled under Bank=false (power mode — drop only)');
            this.cookMode = 'off';
        }
        if (this.cookMode !== 'off' && this.fishing) {
            this.resolveCookScene();
            if (!this.rangeStand) {
                this.log('cook: no Range in scene/location — disabled until one is nearby');
            } else {
                const filterNote = `; cook ${cookFilterLabel(this.cookFishFilter)}`;
                const batchNote =
                    this.cookMode === 'bank-raw-then-cook'
                        ? `; bank ${this.bankRawTarget} raw then cook; after=${this.afterCook}`
                        : '';
                this.log(
                    `cook: ${this.cookMode} @ ${this.rangeName} ${this.rangeStand}; burnt=${this.burntPolicy}${filterNote}${batchNote}`
                );
            }
        }


        if (this.chopping && 'burnMode' in this.settings.raw()) {
            this.burnMode = parseBurnMode(this.settings.str('burnMode', 'Off'));
            this.burnLogs = logsForTree(this.target);
            if (this.burnMode !== 'off' && this.powerMode) {
                this.log('burn: disabled under Bank=false (power mode — drop only)');
                this.burnMode = 'off';
            }
            if (this.burnMode !== 'off') {
                const needFm = firemakingLevelForLogs(this.burnLogs) ?? 1;
                const haveFm = Skills.level('firemaking');
                if (haveFm < needFm) {
                    this.log(`burn: ${this.burnLogs} need FM ${needFm} (have ${haveFm}) — disabled`);
                    this.burnMode = 'off';
                } else {
                    const spotSetting = this.settings.str('fireSpot', 'Auto');
                    if (spotSetting.toLowerCase() === 'auto') {
                        // Burn near where the script started; repath/expand when tiles fill.
                        const half = Math.max(LOCAL_BURN_HALF, Math.min(this.leash, 12));
                        this.burnSpotName = 'Auto (start)';
                        this.burnPlot = localFirePlot(here, half);
                        this.burnLocal = true;
                        if (!this.toolReqs.some(r => r.kind === 'exact' && r.name === TINDERBOX)) {
                            this.toolReqs = [...this.toolReqs, tinderboxReq()];
                        }
                        this.log(
                            `burn: chop-then-burn ${this.burnLogs} near start ${here.x},${here.z} r=${half} (need tinderbox + FM ${needFm})`
                        );
                    } else {
                        const resolved = resolveFireSpot(spotSetting);
                        if (!resolved) {
                            this.log(`burn: unknown fire spot '${spotSetting}' — disabled`);
                            this.burnMode = 'off';
                        } else {
                            this.burnSpotName = resolved.name;
                            this.burnPlot = resolved.plot;
                            this.burnLocal = false;
                            if (!this.toolReqs.some(r => r.kind === 'exact' && r.name === TINDERBOX)) {
                                this.toolReqs = [...this.toolReqs, tinderboxReq()];
                            }
                            this.log(
                                `burn: chop-then-burn ${this.burnLogs} @ ${this.burnSpotName} (need tinderbox + FM ${needFm})`
                            );
                        }
                    }
                }
            }
        }

        this.toolAcquire = parseToolAcquireMode(this.settings.str('toolAcquire', 'Off'));
        this.forgetfulBank = this.settings.bool('forgetfulBank', false);
        this.withdrawCoinsTarget = Math.max(0, Math.floor(this.settings.num('withdrawCoins', 0)));
        this.bankTeleport = this.settings.str('bankTeleport', 'Off').trim();
        this.teleCasts = Math.max(1, Math.floor(this.settings.num('teleCasts', 1)));
        if (this.bankTeleport !== 'Off' && !(this.bankTeleport in BANK_TELEPORTS)) {
            this.log(`bank: unknown teleport '${this.bankTeleport}' - treating as Off`);
            this.bankTeleport = 'Off';
        }
        if (this.bankTeleport !== 'Off') {
            const tele = BANK_TELEPORTS[this.bankTeleport];
            this.log(
                `bank: keeping ${tele.name} teleport runes (magic ${tele.level}, ${this.teleCasts} cast(s)); ` +
                    `coins target ${this.withdrawCoinsTarget.toLocaleString()}gp`
            );
        } else if (this.withdrawCoinsTarget > 0) {
            this.log(`bank: coins target ${this.withdrawCoinsTarget.toLocaleString()}gp`);
        }
        this.startupToolBankSyncPending = false;
        if (desertCamp && this.toolAcquire === 'on') {
            const message = `${desertCamp.name} does not support Tool acquire Buy/repair`;
            this.setStatus(`${message} — stopped`);
            this.log(message);
            this.requestFinish(message);
            return;
        }
        if (this.toolAcquire === 'on') {
            this.log('tools: acquire Buy/repair enabled (shops + broken repair + mith+ axe smith when bars ready)');
            if (this.fishing && this.fishMethod?.gear.some(g => isFishingBaitPiece(g))) {
                this.log(`tools: bait/feather buy-up-to ${this.baitQty} when bank+inv are short`);
            }
            // WC/mining: one bank check at start so banked steel beats equipped bronze
            // even when chop-then-burn never deposits (no BankCatch upgrade hook).
            if ((this.mining() || this.woodcutting()) && this.toolReqs.length > 0) {
                this.startupToolBankSyncPending = true;
                this.log('tools: will check bank once for a better axe/pick before gathering');
            }
        }

        if (desertCamp) {
            const camp = desertCamp.name;
            if (!this.minerFood) {
                const message = `${camp} requires Food to withdraw greater than 0`;
                this.setStatus(`${message} — stopped`);
                this.log(message);
                this.requestFinish(message);
                return;
            }
            if (desertCampFoodReserveDepleted(this.minerFood.target)) {
                const message = `${camp} requires Food to withdraw of at least 2`;
                this.setStatus(`${message} — stopped`);
                this.log(message);
                this.requestFinish(message);
                return;
            }
            const destination = desertCampDestinationFor(camp);
            this.desertCampRoute = new DesertMiningCampRoute(
                {
                    log: message => this.log(message),
                    setStatus: message => this.setStatus(message),
                    stop: reason => this.requestFinish(reason),
                    foodCount: () => this.minerFoodCount()
                },
                destination
            );
            this.desertCampStartupBankPending = true;
            this.anchor = desertCamp.spot;
            this.log(`desert camp: dedicated gated route enabled; dest=${destination}; initial provisioning bank required`);

            Sustain.set(async () => {
                if (!Bank.isOpen() && !EventSignal.pending() && reader.modals().main === -1 && !ChatDialog.isOpen() && !ChatDialog.canContinue() && this.shouldEatMinerFood()) {
                    await this.eatMinerFood();
                }
            });
        }
        if (this.forgetfulBank) {
            this.log(`bank: forgetful exits on (~1/${FORGETFUL_BANK_ODDS} chance after close)`);
        }

        this.gearKeep = this.rebuildGearKeep();
        this.captureXpStart();

        {
            const raw = this.settings.str('packJunk', 'Bank').trim().toLowerCase();
            this.packJunkPolicy = raw === 'drop' ? 'drop' : raw === 'off' ? 'off' : 'bank';
            if (this.packJunkPolicy !== 'off' && (this.burnEnabled() || this.powerMode)) {
                this.log(
                    `pack junk: ${this.packJunkPolicy}` +
                        (this.powerMode && this.packJunkPolicy === 'bank' ? ' (Bank=false → drop if no bank)' : '')
                );
            }
        }

        // #170, bank junk so gather can start with a full pack of trash.
        // Skip power drop-only (Bank=false), Cooker (raw pack to cook), Supplier (empty/feeder).
        this.startupProvisionPending =
            !this.powerMode && this.muleMode === 'off' && !this.strictDesertCampBanking() && this.bankProvisionNeeded();
        const purgePackOnStart = this.settings.bool('purgePackOnStart', true);
        const deferDesertPurge = purgePackOnStart && this.desertCampRoute !== null;
        if (
            purgePackOnStart
            && !this.startupProvisionPending
            && !this.powerMode
            && !this.isMuleCooker()
            && !this.isMuleSupplier()
            && !deferDesertPurge
        ) {
            const keep = new Set(this.gearKeep.map(n => n));
            const carrier = this.woodcutCycle?.carrier();
            if (carrier?.name) keep.add(carrier.name);
            for (const n of toolKeepNames(this.toolReqs)) {
                keep.add(n);
            }
            for (const g of this.fishMethod?.gear ?? []) {
                keep.add(g.name);
            }
            const bp = this.scriptBankTarget();
            await purgePackAtBank({
                keep: [...keep],
                stand: bp.stand,
                destination: bp.destination ?? undefined,
                preferNearby: !this.forcedBank,
                boothName: this.location?.boothName,
                boothOp: this.location?.boothOp,
                obstacles: this.location?.obstacles ?? ['door', 'gate'],
                log: m => this.log(m)
            });
        }

        // Why: tick-manip retaliate methods run Auto Retaliate ON with no FleeCombat, and may die.
        // Why: Wilderness Miner holds ground against NPCs so an aggressive camp stays mineable, but a detectable player attack still yields to FleeCombat.
        // Why: Location Use Start Position / Use Custom Position is expert and may-die, so combat is left alone with no flee babysitting.
        // Why: named and None AFK run Auto Retaliate off with FleeCombat walking hits off.
        if (this.tickManip.allowCombat) {
            if (Game.setAutoRetaliate(true)) {
                this.log('combat: Auto Retaliate ON (tick manip — may die)');
            } else {
                this.log('combat: could not enable Auto Retaliate (controls missing?)');
            }
        } else if (wildernessMinerAt({ isMiner: this.mining(), tile: Game.tile() })) {
            // MaintainWildernessMinerStance owns the one OFF toggle and waits for
            // its varp, including after later zone entry or relogin.
            this.log(
                'combat: Wilderness Miner holds ground against NPCs; player attacks still flee'
            );
        } else if (this.desertCampRoute) {
            this.log(
                'combat: Desert Camp Miner holds ground against NPCs; player attacks still flee'
            );
        } else if (!isAutoLocation(this.locationSetting)) {
            if (Game.setAutoRetaliate(false)) {
                this.log('combat: Auto Retaliate off (gather — flee, do not fight)');
            } else {
                this.log('combat: could not toggle Auto Retaliate (controls missing?)');
            }
        } else {
            this.log(`combat: Location ${this.locationSetting} — mob flee off (may die)`);
        }

        if (this.location) {
            const auto = isAutoLocation(locSetting) ? ` (${locSetting})` : '';
            this.log(`location: ${this.location.name}${auto}; bank ${this.location.bankStand}`);
            if (!this.location.verified) {
                this.log(`location: ${this.location.name} coords unverified — watch first bank run`);
            }
        } else if (!this.powerMode) {
            this.log('location: no preset — nearest bank');
        }
        if (this.forcedBank) {
            this.log(`bank: Bank location = ${this.forcedBank.name}`);
        } else if (this.bankLocation.toLowerCase() === 'nearest') {
            this.log('bank: Bank location = Nearest');
        }
        if (this.powerMode) {
            this.log(
                this.minerFood
                    ? 'location: Bank=false (power): batch-drop ore, keep food for healing; restock when empty'
                    : 'location: Bank=false (power) — drop haul; bank only to fetch missing tools (nearest bank)'
            );
        }
        const pairNote = this.pairOp ? ` + pair '${this.pairOp}'` : '';
        this.log(
            `gather: '${this.target}' (${this.action}${pairNote}) leash ${this.leash} @ ${this.anchor}; ${this.fullInventoryNote()}`
        );

        this.on('inventory.changed', e => {
            if (e.id === -1 || Bank.isOpen()) {
                return;
            }
            // Count gains only (new stack or count up). Bank open is ignored so withdraws don't inflate stats.
            const gained =
                e.previousId !== e.id
                    ? Math.max(1, e.count)
                    : Math.max(0, e.count - e.previousCount);
            if (gained <= 0) {
                return;
            }
            if (this.cookEnabled() && isBurntFishName(e.name)) {
                this.burnt += gained;
                this.log(`burnt: ${e.name} (+${gained}, ${this.burnt} this run)`);
                return;
            }
            if (this.cookEnabled() && isCookedFishName(e.name)) {
                this.cooked += gained;
                return;
            }
            if (this.isProduct(e.name)) {
                this.gathered += gained;
                // Stamp roll tick for knife-delay / timed reclick planners (#160).
                if (this.tickManip.method !== 'off') {
                    this.noteGatherRoll();
                }
            } else if (this.mining() && (e.name ?? '').toLowerCase().startsWith('uncut ')) {
                this.gems += gained;
                this.log(`gem: ${e.name} (${this.gems} this run)`);
            }
        });

        const cookOn = this.fishing && this.cookMode !== 'off' && this.rangeStand !== null;
        const burnOn = this.burnEnabled();
        // Non-gatherer partner roles skip gather / tool restock thrash.
        const muleSide = this.isMuleNonGatherer();
        const cooker = this.isMuleCooker();
        const supplier = this.isMuleSupplier();
        const bankMule = this.isMuleReceiver();
        const gatherTools =
            !muleSide && (this.mining() || this.woodcutting() || this.toolReqs.length > 0) && !this.fishing;
        // Why: Miner always carries the combat tasks, so its live wilderness policy can switch from holding NPC aggro to fleeing a detectable player attack.
        // Why: other gatherers keep the named/None-only registration policy.
        const mobFlee =
            !muleSide &&
            (this.mining() ||
                (!isAutoLocation(this.locationSetting) && !this.tickManip.allowCombat));
        // Tannerfishing is a power-train (cook/eat on the pier), drop haul, no bank loop.
        const tannerPower = this.tickManip.cookEatInterleave;
        // Cooker always runs cook tasks; gatherer/solo use cookOn when enabled.
        const cookTasks = cookOn || cooker;
        const bankCatch = new BankCatch(this);
        const minerFoodLoop = this.minerFoodEnabled();
        this.add(
            new ContinueDialog(),
            ...(minerFoodLoop ? [new MinerEatFood(this)] : []),
            // Why: a sticky combatCycle with no face target waits rather than thrash-walking.
            // Why: named and None only break multi-combat pulls, such as wildy spiders, by walking off.
            // Why: Auto and retaliate tick-manip are may-die, so there is no mob flee.
            ...(mobFlee ? [new WaitStickyCombat(this), new FleeCombat(this)] : []),
            // Entry/relogin can restore Auto Retaliate. Re-assert the Wilderness
            // Miner stance after dialog/eating/player flee, before any gather work.
            new MaintainWildernessMinerStance(this),
            new StartupProvision(this),
            ...(this.desertCampRoute ? [new DesertMiningCampTravel(this)] : []),
            ...(!muleSide && this.tickManip.shortbowRapid ? [new EnsureShortbowRapid(this)] : []),
            ...(!muleSide && this.tickManip.cookEatInterleave ? [new TannerfishSustain(this)] : []),
            ...(!muleSide && this.tickManip.useKnifeDelay ? [new TrimKnifeDelayLogs(this)] : []),
            ...(!muleSide && (this.mining() || this.woodcutting()) ? [new RepairBrokenGatherTool(this)] : []),
            ...(!muleSide && this.fishing ? [new BuyGuildFeathers(this), new RestockFishingGear(this)] : []),
            ...(gatherTools
                ? [new EnsureGatherToolEquipped(this), new RestockGatherTool(this), new UpgradeGatherTool(this)]
                : []),
            ...(cookTasks
                ? [new FishCookDialog(this), new FishCookLoad(this), new FishBankCooked(this), new FishWithdrawCookBatch(this)]
                : []),
            // Random-event junk steals log slots under chop-then-burn (BankCatch deferred).
            ...(!muleSide ? [new ClearPackJunk(this)] : []),
            ...(!muleSide && burnOn ? createChopBurnTasks(this) : []),
            // Mule trade owns the loop while the modal is open (movement cancels trade).
            ...(this.muleMode !== 'off' ? [new HandleGatherMuleTrade(this)] : []),
            ...(!muleSide && this.fishing ? [new BuyShiloSupplies(this)] : []),
            ...(bankMule ? [new MuleBankHaul(this), new MuleGoMeet(this), new MuleRequestOrWait(this)] : []),
            ...(cooker ? [new MuleGoMeet(this), new MuleRequestOrWait(this)] : []),
            ...(supplier
                ? [new SupplierWithdrawRaw(this), new MuleGoMeet(this), new MuleRequestOrWait(this)]
                : []),
            ...(this.isMuleGatherer() ? [new MuleGoMeet(this), new MuleRequestOrWait(this)] : []),
            ...(minerFoodLoop ? [bankCatch] : []),
            ...(this.powerMode || tannerPower
                ? [new DropProduct(this)]
                : minerFoodLoop
                    ? []
                    : [bankCatch]),
            // Partner bank/cook/supplier sides do not gather.
            ...(muleSide ? [] : [new Gather(this)]),

            createReturnToAnchorTask(this, {
                slack: 4,
                // Long bank→camp legs (Varrock W → SW mine ≈ 60+) need web path first.
                longRangeTiles: 24,
                suppress: () =>
                    (this.burnEnabled() && this.isBurningLoad()) ||
                    this.shouldSuppressCampReentry() ||
                    this.muleMode !== 'off'
            })
        );
    }

    /** Mark a recent combat kite, hold camp re-entry for `holdTicks` game ticks. */
    noteCombatFlee(holdTicks = 24): void {
        this.combatClearUntilTick = Math.max(
            this.combatClearUntilTick,
            Game.tick() + Math.max(0, holdTicks)
        );
    }

    /**
     * True while we should not walk back onto the gather anchor after fleeing
     * multi-combat (Lava Maze spiders) or while a hostile is still in our face.
     */
    shouldSuppressCampReentry(): boolean {
        const combat = this.combatPolicy();
        // Preserve a player-attack kite hold even after the face-target signal clears.
        if (Game.tick() < this.combatClearUntilTick) {
            return true;
        }
        // Aggressive wilderness NPCs are expected camp occupants. Their presence
        // alone must not keep Miner away from its rocks.
        if (combat.mode === 'wilderness-miner-npc') {
            return false;
        }
        if (!combat.flee) {
            return false;
        }
        if (process.env.RS2B0T_TARGET !== 'nextgen') {
            const inCombat = Game.inCombat();
            return hostileAttackerNearby(
                Npcs.query().action('Attack').within(10).where(n => inCombat || n.inCombat).results(),
                10
            );
        }
        const nearby = Npcs.query().action('Attack').within(10).results();
        const hostile = hostileAttackerNearby(nearby, 10);
        if (!hostile || Game.inCombat() || hostileAttackerNearby(nearby.filter(n => n.inCombat), 10)) {
            this.facingThreat = null;
            return hostile;
        }
        const facing = nearby.find(n => n.targetsMe());
        if (!facing) return false;
        if (this.facingThreat?.index !== facing.index) {
            this.facingThreat = { index: facing.index, since: Game.tick() };
        }
        return Game.tick() - this.facingThreat.since < 10;
    }

    private rebuildGearKeep(): string[] {
        const names = new Set<string>(toolKeepNames(this.toolReqs));
        if (this.desertCampRoute) {
            for (const name of desertCampKeepNames(this.desertCampRoute.destination)) {
                names.add(name);
            }
        }
        if (this.minerFood) {
            for (const form of foodForms(this.minerFood.name)) {
                names.add(form);
            }
        }
        if (this.fishMethod) {
            for (const n of gearKeepNames({ gear: this.fishingGearPieces() })) {
                names.add(n);
            }
        }
        // Why: the 3-tick carrier log needs an axe only when the bank has no log;
        // keep it once acquired so a restock deposit cannot strand the kit.
        if (this.threeTickFishing) {
            for (const axe of AXES) {
                names.add(axe.name);
            }
        }
        // Knife + one delay log for knife-delay / farmer 6t (#160).
        if (this.tickManip.useKnifeDelay || this.tickManip.farmerWillowCycle) {
            names.add(TICK_MANIP_KNIFE);
            // Prefer the log type matching the tree when chopping; else keep any fletchable.
            if (this.chopping) {
                names.add(logsForTree(this.target));
            } else {
                for (const log of FLETCHABLE_LOG_NAMES) {
                    names.add(log);
                }
            }
        }
        if (this.tickManip.shortbowRapid) {
            for (const bow of SHORTBOW_NAMES) {
                names.add(bow);
            }
        }
        // Tannerfishing is power-train: cooked catch is eaten, not banked, no gearKeep names.
        if (this.toolAcquire === 'on') {
            names.add(COINS);
            names.add(BROKEN_PICKAXE);
            names.add(BROKEN_AXE);
            names.add(ACQUIRE_HAMMER);
            // Smith materials must survive restock deposit, otherwise a Draynor
            // camp bank dumps the Runite bar before executeSmithPlan can use it.
            for (const bar of Object.values(AXE_BAR_FOR)) {
                names.add(bar);
            }
        }
        if (this.withdrawCoinsTarget > 0) {
            names.add(COINS);
        }
        if (this.bankTeleport !== 'Off') {
            for (const r of this.teleportRunes()) {
                names.add(r.rune);
            }
        }
        return [...names];
    }

    /** Rune requirements for the configured bank teleport; empty when Off. */
    teleportRunes(): { rune: string; count: number }[] {
        return BANK_TELEPORTS[this.bankTeleport]?.runes ?? [];
    }

    bankTeleportEnabled(): boolean {
        return this.bankTeleport !== 'Off';
    }

    /**
     * Whether the pack can make one teleport cast, mirroring the FireGiant hasEscapeRunes gate.
     * The restock fires only when this is false, never as a partial top-up.
     */
    teleportOneCastReady(): boolean {
        if (!this.bankTeleportEnabled()) {
            return true;
        }
        return this.teleportRunes().every(r => Inventory.count(r.rune) >= r.count);
    }

    /** True when the pack is short of the configured coins. */
    coinsProvisionNeeded(): boolean {
        return this.withdrawCoinsTarget > 0 && Inventory.count(COINS) < this.withdrawCoinsTarget;
    }

    /** True when the pack is short of the configured coins or teleport runes. */
    bankProvisionNeeded(): boolean {
        return this.coinsProvisionNeeded() || (this.bankTeleportEnabled() && !this.teleportOneCastReady());
    }

    startupProvisionNeeded(): boolean {
        return this.startupProvisionPending;
    }

    async runStartupProvision(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<void> {
        if (!(await Banking.open({ log })) || !(await this.waitBankReady(log))) {
            log('bank: could not load startup bank - will retry');
            return;
        }
        await Bank.depositAllMatching(this.restockDepositMatcher(), log);
        for (let tried = 0; tried < STARTUP_PROVISION_RETRIES && this.bankProvisionNeeded(); tried++) {
            await this.withdrawTripProvisionsAtBank(log);
        }
        if (Bank.isOpen() && !(await this.closeScriptBank(log, { allowForgetful: false }))) {
            log('bank: startup provision left the bank open - will retry');
            return;
        }
        if (this.bankProvisionNeeded()) {
            await this.giveUpStartupProvision(log);
        } else {
            this.startupProvisionPending = false;
        }
    }

    /** Final give-up once the open-once retries and the task-level open budget are exhausted. */
    async giveUpStartupProvision(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<void> {
        this.startupProvisionPending = false;
        if (Bank.isOpen()) {
            this.stopStrictBankFailure('startup provisioning could not close the bank');
            return;
        }
        if (this.coinsProvisionNeeded()) {
            const need = this.withdrawCoinsTarget - Inventory.count(COINS);
            this.stopMissingGear(
                `could not withdraw ${this.withdrawCoinsTarget}gp of startup coins after ${STARTUP_PROVISION_RETRIES} tries`,
                [`${need} gp`]
            );
            return;
        }
        log('bank: giving up on startup teleport runes - continuing without');
    }

    toolAcquireEnabled(): boolean {
        return this.toolAcquire === 'on';
    }

    acquireWorld(): AcquireWorld {
        return {
            skillLevel: this.skillLevel,
            heldCount: this.heldCount,
            invCount: name => Inventory.count(name),
            bankCount: name => (Bank.isOpen() || Bank.loaded() ? Bank.count(name) : 0),
            worn: name => Equipment.contains(name)
        };
    }

    /** Bank counts need an open/loaded bank. Call only after openScriptBank. */
    acquireWorldWithBank(): AcquireWorld {
        return {
            skillLevel: this.skillLevel,
            heldCount: this.heldCount,
            invCount: name => Inventory.count(name),
            bankCount: name => Bank.count(name),
            worn: name => Equipment.contains(name)
        };
    }

    hasBrokenGatherTool(): boolean {
        return (
            this.heldCount(BROKEN_PICKAXE) > 0 ||
            this.heldCount(BROKEN_AXE) > 0 ||
            Equipment.contains(BROKEN_PICKAXE) ||
            Equipment.contains(BROKEN_AXE)
        );
    }

    // Why: an existing longer cooldown is never shortened, so inner scarcity is not clobbered by an outer upgrade-fail.

    /** Defer tool acquire for `ticks` game ticks. */
    markAcquireBackoff(ticks = 25): void {
        this.acquireBackoffUntilTick = Math.max(
            this.acquireBackoffUntilTick,
            Game.tick() + Math.max(0, ticks)
        );
    }

    acquireReady(): boolean {
        return this.toolAcquire === 'on' && Game.tick() >= this.acquireBackoffUntilTick;
    }

    /** @see walkToToolVendor in api/acquisition/ToolAcquire, Nurmof surface hop included. */
    async walkToToolVendor(vendor: ToolVendor, log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        return walkToToolVendor(vendor, log);
    }

    /** @see waitBankReady in api/bank/Banking */
    async waitBankReady(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        const open = await waitBankReady(log);
        if (!open || !this.desertCampRoute) {
            return open;
        }
        await Execution.delayUntil(() => !Bank.isOpen() || Bank.snapshotReady(), 4000);
        if (Bank.snapshotReady()) {
            return true;
        }
        log('bank: Shantay item snapshot did not arrive — refusing to read stock');
        return false;
    }

    async shantayBackpackBeforeOpen(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<BackpackItem[] | null> {
        if (Bank.isOpen() && !(await this.closeScriptBank(log, { allowForgetful: false }))) {
            log('bank: could not close Shantay bank before capturing the backpack');
            return null;
        }
        await Execution.delayUntil(() => Bank.isOpen() || Bank.normalBackpackSnapshot() !== null, 4000);
        const snapshot = Bank.normalBackpackSnapshot();
        if (snapshot === null) {
            log('bank: normal 28-slot backpack did not become readable before opening Shantay bank');
        }
        return snapshot;
    }

    async withdrawCoinsFor(need: number, log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        return withdrawCoins(need, {
            invCoins: Inventory.count(COINS),
            bankCoins: Bank.isOpen() ? Bank.count(COINS) : 0,
            coinName: COINS,
            log
        });
    }

    /**
     * Deposit worse tiered tools (and any extra names) while the bank is open.
     * Keeps the best held tier per req + coins + optional extras (hammer/bar/broken).
     */
    async depositSurplusGatherTools(
        log: (m: string) => void = m => this.log(`  ${m}`),
        extraKeep: readonly string[] = []
    ): Promise<void> {
        if (!Bank.isOpen() || this.toolReqs.length === 0) {
            return;
        }
        const surplus = surplusHeldToolNames(this.toolReqs, this.skillLevel, this.heldCount);
        if (surplus.length === 0 && extraKeep.length === 0) {
            // Still may need to bank displaced non-tool gear after equip, handled separately.
        }
        const keep = new Set<string>([
            ...bestHeldToolNames(this.toolReqs, this.skillLevel, this.heldCount).map(n => n.toLowerCase()),
            ...extraKeep.map(n => n.toLowerCase()),
            COINS.toLowerCase()
        ]);
        // Exact tool reqs (tinderbox, etc.) stay in pack.
        for (const r of this.toolReqs) {
            if (r.kind === 'exact') {
                keep.add(r.name.toLowerCase());
            }
        }
        const toBank = surplus.filter(n => Inventory.first(n) !== null || Equipment.contains(n));
        if (toBank.length === 0) {
            // Check inventory for any tiered tool not in keep (covers worn→inv after equip).
            const tierNames = new Set(
                this.toolReqs
                    .filter((r): r is Extract<ToolReq, { kind: 'tiered' }> => r.kind === 'tiered')
                    .flatMap(r => r.tiers.map(t => t.name.toLowerCase()))
            );
            const invSurplus = Inventory.items()
                .map(i => i.name ?? '')
                .filter(n => n.length > 0 && tierNames.has(n.toLowerCase()) && !keep.has(n.toLowerCase()));
            if (invSurplus.length === 0) {
                return;
            }
            log(`bank: depositing surplus tools (${[...new Set(invSurplus)].join(', ')})`);
        } else {
            log(`bank: depositing surplus tools (${toBank.join(', ')})`);
        }

        await Bank.depositAllMatching(name => {
            if (!name) {
                return false;
            }
            const key = name.toLowerCase();
            if (keep.has(key)) {
                return false;
            }
            // Only auto-deposit known tiered gather tools, never random loot here.
            return this.toolReqs.some(
                r => r.kind === 'tiered' && r.tiers.some(t => t.name.toLowerCase() === key)
            );
        });
    }

    // Why: wielding a tool can shove whatever was equipped, whether an old axe or pick, a weapon or a shield, into the inventory, and it must be deposited so users do not lose gear mid-run.
    // Why: prefer {@link prepareWornSurplusForDeposit} plus a deposit while the bank is already open, so the happy path never needs this recovery reopen.

    /** Re-opens the bank when needed and deposits gear displaced by a wield. */
    async bankDisplacedAfterEquip(
        displaced: readonly string[],
        log: (m: string) => void = m => this.log(`  ${m}`)
    ): Promise<void> {
        const names = [...new Set(displaced.map(n => n.trim()).filter(n => n.length > 0))];
        const stillInInv = names.filter(n => Inventory.first(n) !== null);
        // Also bank any worse tiered tools now sitting in the pack.
        const surplus = surplusHeldToolNames(this.toolReqs, this.skillLevel, name => Inventory.count(name));
        const depositNames = [...new Set([...stillInInv, ...surplus])];
        if (depositNames.length === 0) {
            return;
        }

        if (!Bank.isOpen()) {
            log(`bank: re-open to store displaced (${depositNames.join(', ')})`);
            if (!(await this.openScriptBank(log))) {
                log(`bank: could not re-open — leaving ${depositNames.join(', ')} in pack`);
                return;
            }
            if (!(await this.waitBankReady(log))) {
                return;
            }
        }

        const want = new Set(depositNames.map(n => n.toLowerCase()));
        log(`bank: depositing displaced (${depositNames.join(', ')})`);
        await Bank.depositAllMatching(name => want.has((name ?? '').toLowerCase()));
    }

    // Why: Equipment.unequip does not require the bank to be closed, so the surplus can be deposited in the same session.

    /** Unequips worse worn tiered tools, and optional extras, into the pack while the bank is open. */
    async prepareWornSurplusForDeposit(
        log: (m: string) => void = m => this.log(`  ${m}`),
        extraKeep: readonly string[] = []
    ): Promise<void> {
        if (this.toolReqs.length === 0) {
            return;
        }
        const keep = new Set(
            bestHeldToolNames(this.toolReqs, this.skillLevel, this.heldCount).map(n => n.toLowerCase())
        );
        for (const n of extraKeep) {
            keep.add(n.toLowerCase());
        }
        for (const r of this.toolReqs) {
            if (r.kind === 'exact') {
                keep.add(r.name.toLowerCase());
            }
        }
        for (const item of Equipment.items()) {
            const name = item.name ?? '';
            if (!name) {
                continue;
            }
            const key = name.toLowerCase();
            if (keep.has(key)) {
                continue;
            }
            const isTiered = this.toolReqs.some(
                r => r.kind === 'tiered' && r.tiers.some(t => t.name.toLowerCase() === key)
            );
            if (!isTiered) {
                continue;
            }
            if (Inventory.isFull()) {
                log(`bank: pack full — cannot unequip surplus ${name}`);
                break;
            }
            log(`bank: unequip surplus ${name} for deposit`);
            await Equipment.unequip(name);
            await Execution.delayUntilTicks(() => Inventory.first(name) !== null, 5);
        }
    }

    /**
     * Close the bank once. When forgetfulBank is on, ~1/FORGETFUL_BANK_ODDS chance
     * to walk a few tiles out and re-open briefly as if something was forgotten.
     */
    async closeScriptBank(
        log: (m: string) => void = m => this.log(`  ${m}`),
        opts: { allowForgetful?: boolean } = {}
    ): Promise<boolean> {
        if (!Bank.isOpen()) {
            return true;
        }

        if (!(await Bank.close())) {
            log('bank: close did not dismiss the bank modal');
            return false;
        }

        const allowForgetful = opts.allowForgetful !== false;
        if (!allowForgetful || !this.forgetfulBank) {
            return true;
        }
        if (Math.floor(Math.random() * FORGETFUL_BANK_ODDS) !== 0) {
            return true;
        }

        const here = Game.tile();
        if (!here) {
            return true;
        }
        log(`bank: forgot something — stepping out then back (1/${FORGETFUL_BANK_ODDS})`);
        const t = this.scriptBankTarget();
        const stand = t.stand ?? t.destination?.tile ?? here;
        // A few tiles off the booth, not a full trip home.
        const away = new Tile(here.x + (Math.random() < 0.5 ? -3 : 3), here.z + (Math.random() < 0.5 ? -2 : 2), here.level);
        await Traversal.walkResilient(away, { radius: 1, timeoutMs: 12_000, log });
        await Execution.delayTicks(1);
        if (await this.openScriptBank(log)) {
            await this.waitBankReady(log);
            // Glance only, no withdraw; the double-take.
            await bankPace();
            if (Bank.isOpen() && !(await Bank.close())) {
                log('bank: forgetful close did not dismiss the bank modal');
                return false;
            }
        }
        // Nudge back toward the booth stand so callers that walk home aren't stranded sideways.
        if (stand) {
            await Traversal.walkResilient(stand, { radius: 3, timeoutMs: 12_000, log });
        }
        return true;
    }

    /** Host surface for api/acquisition/ToolAcquireExec (buy / repair / smith). */
    private toolAcquireHost(): ToolAcquireHost {
        return {
            setStatus: s => this.setStatus(s),
            log: m => this.log(m),
            openBankAt: (stand, log) => this.openBankAt(stand, log),
            waitBankReady: log => this.waitBankReady(log),
            closeScriptBank: (log, opts) => this.closeScriptBank(log, opts),
            walkToToolVendor: (vendor, log) => this.walkToToolVendor(vendor, log),
            heldCount: name => this.heldCount(name),
            gearKeepNamesList: () => this.gearKeepNamesList(),
            prepareWornSurplusForDeposit: (log, extra) => this.prepareWornSurplusForDeposit(log, extra),
            depositSurplusGatherTools: (log, extra) => this.depositSurplusGatherTools(log, extra),
            withdrawCoinsFor: (need, log) => this.withdrawCoinsFor(need, log),
            equipTools: (names, log, opts) => this.equipTools(names, log, opts),
            markAcquireBackoff: ticks => this.markAcquireBackoff(ticks),
            attackLevel: () => Skills.level('attack'),
            miningLevel: () => Skills.level('mining'),
            driveDialog: (prefer, log) => driveDialog([...prefer], log)
        };
    }

    async executeToolAcquirePlan(
        plan: ToolAcquirePlan,
        log: (m: string) => void = m => this.log(`  ${m}`),
        opts: { bankPrepared?: boolean } = {}
    ): Promise<boolean> {
        return execToolAcquirePlan(this.toolAcquireHost(), plan, log, opts);
    }

    /**
     * Buy several fishing gear lines at one vendor in a single bank fund + shop visit.
     * Fly rod + feathers at Gerrant must not bank between pieces.
     */
    async executeFishingGearShopCart(
        plans: readonly FishingGearBuyPlan[],
        log: (m: string) => void = m => this.log(`  ${m}`),
        opts: { bankPrepared?: boolean } = {}
    ): Promise<boolean> {
        return execFishingGearShopCart(this.toolAcquireHost(), plans, log, opts);
    }

    async openBankAt(stand: Tile, log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        return Banking.open({
            stand,
            boothName: this.location?.boothName,
            boothOp: this.location?.boothOp,
            obstacles: this.cookEnabled() ? this.cookObstacles : (this.location?.obstacles ?? []),
            log
        });
    }

    /** The stand / destination the Bank location setting points at: camp stand, nearest bank, or the forced named bank. */
    private scriptBankTarget(): { stand: Tile | null; destination: BankDestination | null } {
        if (this.forcedBank) {
            const b = this.forcedBank;
            return {
                stand: b.tile,
                destination: { name: b.name, tile: b.tile, access: b.access, npcAccess: b.npcAccess }
            };
        }
        const nearestOnly = this.bankLocation.toLowerCase() === 'nearest';
        if (nearestOnly || !this.location?.bankStand) {
            return { stand: null, destination: null };
        }
        return { stand: this.location.bankStand, destination: null };
    }

    woodcutBankFallback(): Tile | null {
        if (!this.woodcutCycle || this.forcedBank || WalkExecutor.lastOutcome !== 'failed') return null;
        const here = Game.tile();
        return here && seersCountersBlocked(here) ? bankTile('Catherby') : null;
    }

    async openScriptBank(log: (m: string) => void = m => this.log(`  ${m}`), onWalkInterrupted?: () => void): Promise<boolean> {
        const loc = this.location;
        const t = this.scriptBankTarget();
        return Banking.open({
            onWalkInterrupted,
            stand: t.stand,
            destination: t.destination ?? undefined,
            preferNearby: !this.forcedBank,
            boothName: loc?.boothName,
            boothOp: loc?.boothOp,
            obstacles: this.cookEnabled() ? this.cookObstacles : (loc?.obstacles ?? []),
            log
        });
    }

    private resolveCookScene(): void {
        const fishLoc = this.fishingLocation();
        // bank-raw-then-cook → bank surface; cook-then-bank → pier, unless the player
        // is already much closer to a distinct bank oven (Seers village vs Sinclair).
        let role: 'pier' | 'bank' = this.cookMode === 'bank-raw-then-cook' ? 'bank' : 'pier';
        if (fishLoc && role === 'pier') {
            const pier = cookSurfaceForFishCamp(fishLoc.name, 'pier');
            const bank = cookSurfaceForFishCamp(fishLoc.name, 'bank');
            const here = Game.tile();
            if (here && pier && bank && (pier.stand.x !== bank.stand.x || pier.stand.z !== bank.stand.z)) {
                const dp = Math.max(Math.abs(here.x - pier.stand.x), Math.abs(here.z - pier.stand.z));
                const db = Math.max(Math.abs(here.x - bank.stand.x), Math.abs(here.z - bank.stand.z));
                if (db + 12 < dp) {
                    role = 'bank';
                }
            }
        }
        const origin =
            role === 'bank' && fishLoc?.bankStand
                ? fishLoc.bankStand
                : (fishLoc?.spot ?? this.anchor);
        if (fishLoc && origin) {
            const curated = resolveFishCampCookSurface(fishLoc.name, origin, 64, role);
            if (curated) {
                this.rangeStand = curated.stand;
                this.rangeApproach = curated.approach ?? null;
                this.rangeLocTile = curated.loc ?? null;
                this.rangeName = curated.locName;
                this.cookObstacles = fishLoc.obstacles ?? ['door', 'gate'];
                this.log(
                    `cook: ${role} surface ${curated.label ?? curated.locName} ` +
                        `stand=${curated.stand}` +
                        (curated.approach ? ` approach=${curated.approach}` : '')
                );
                return;
            }
        }
        this.rangeApproach = null;
        this.rangeLocTile = null;
        if (fishLoc?.rangeStand) {
            this.rangeStand = fishLoc.rangeStand;
            this.rangeName = fishLoc.rangeName ?? 'Range';
            this.cookObstacles = fishLoc.obstacles ?? ['door', 'gate'];
            return;
        }

        const range = Locs.query().name('Range', 'Cooking range', 'Fire', 'Fireplace').nearest();
        if (range) {
            this.rangeStand = range.tile();
            this.rangeLocTile = range.tile();
            this.rangeName = range.name ?? 'Range';
            this.cookObstacles = this.location?.obstacles ?? ['door', 'gate'];
            this.log(`cook: found ${this.rangeName} @ ${this.rangeStand}`);
        }
    }

    /** Narrow location to fishing camp when cook presets (rangeStand) are needed. */
    private fishingLocation(): FishingLocation | null {
        if (!this.fishing || !this.location) {
            return null;
        }
        return this.location as FishingLocation;
    }

    override recoveryAnchor(): Tile | null {
        return this.anchor;
    }

    protected paintKind(): string {
        if (this.fishing) {
            return 'Fisher';
        }
        if (this.mining()) {
            return 'Miner';
        }
        if (this.woodcutting()) {
            return 'Woodcutter';
        }
        return 'Gathering';
    }

    private paintAccent(): string {
        if (this.fishing) {
            return gatherPaintAccent('fish');
        }
        if (this.mining()) {
            return gatherPaintAccent('mine');
        }
        if (this.woodcutting()) {
            return gatherPaintAccent('wc');
        }
        return gatherPaintAccent('other');
    }

    private paintProductLabel(): string {
        if (this.mining()) {
            return 'Ore';
        }
        if (this.woodcutting()) {
            return 'Logs';
        }
        if (this.fishing) {
            return 'Fish';
        }
        return this.productLabel() || this.target;
    }

    private paintCookMode(): string {
        if (this.cookMode === 'cook-then-bank') {
            return 'cook→bank';
        }
        if (this.cookMode === 'bank-raw-then-cook') {
            return 'bank→cook';
        }
        return this.cookMode;
    }

    private paintTitleStatus(): string {
        return paintClip(this.status.trim() || 'idle', 40);
    }

    private paintModeLabel(): string {
        if (this.powerMode) {
            return 'Bank=false (drop)';
        }
        if (this.tickManip.cookEatInterleave) {
            return 'tanner drop';
        }
        if (this.burnMode === 'chop-then-burn') {
            return 'burn';
        }
        if (this.fishing && this.cookMode === 'cook-then-bank') {
            return 'cook→bank';
        }
        if (this.fishing && this.cookMode === 'bank-raw-then-cook') {
            return 'bank→cook';
        }
        return this.location ? 'bank' : 'nearest bank';
    }

    private paintLocLabel(): string {
        if (this.location) {
            return this.location.name;
        }
        return this.powerMode ? 'Bank=false (power)' : 'nearest bank';
    }

    private trackedSkills(): string[] {
        const skills: string[] = [];
        if (this.fishing) {
            skills.push('fishing');
        }
        if (this.mining()) {
            skills.push('mining');
        }
        if (this.woodcutting()) {
            skills.push('woodcutting');
        }
        if (this.fishing && this.cookMode !== 'off') {
            skills.push('cooking');
        }
        if (this.chopping && this.burnMode !== 'off') {
            skills.push('firemaking');
        }
        return skills;
    }

    private captureXpStart(): void {
        this.xpStart = {};
        for (const skill of this.trackedSkills()) {
            this.xpStart[skill] = Skills.xp(skill);
        }
    }

    private xpGained(skill: string): number {
        const start = this.xpStart[skill];
        if (start === undefined) {
            return 0;
        }
        return Math.max(0, Skills.xp(skill) - start);
    }

    private fmtXpHr(skill: string, mins: number): string {
        if (this.xpStart[skill] === undefined) {
            return '—';
        }
        return fmtXpHrPaint(this.xpGained(skill), mins);
    }

    private fullInventoryNote(): string {
        if (this.burnMode === 'chop-then-burn') {
            return `burning ${this.burnLogs} when full`;
        }
        if (this.powerMode) {
            return `Bank=false: batch dropping ${this.productLabel()} when full`;
        }
        if (this.minerFood) {
            if (this.desertCampRoute) {
                return `banking when full; retaining ${this.minerFood.name} for Desert Camp travel`;
            }
            return `eating ${this.minerFood.name} for ore slots, then banking to restock`;
        }
        if (this.tickManip.cookEatInterleave) {
            return 'tannerfishing: cook/eat on pier; drop haul when full (may die)';
        }
        if (this.fishing && this.cookMode === 'cook-then-bank') {
            const filter = cookFilterLabel(this.cookFishFilter);
            if (this.cookFishFilter) {
                return `cook ${filter} then bank (other raw banked as-is) when full`;
            }
            return 'cook then bank when full';
        }
        if (this.fishing && this.cookMode === 'bank-raw-then-cook') {
            const filter = cookFilterLabel(this.cookFishFilter);
            return `bank ${filter} to ${this.bankRawTarget} then cook batches`;
        }
        return `banking ${this.productLabel()} when full`;
    }

    /** Compact full-pack policy for the chatbox paint (must stay ≤ ~48 chars). */
    private paintFullNote(): string {
        if (this.burnMode === 'chop-then-burn') {
            return `Full: burn ${this.burnLogs}`;
        }
        if (this.powerMode) {
            return `Full: Bank=false drop ${this.productLabel()}`;
        }
        if (this.minerFood) {
            return `Full: eat ${this.minerFood.name} → bank`;
        }
        if (this.tickManip.cookEatInterleave) {
            return 'Full: tanner cook/eat · drop';
        }
        if (this.fishing && this.cookMode === 'cook-then-bank') {
            if (this.cookFishFilter) {
                return `Full: cook ${cookFilterLabel(this.cookFishFilter)} → bank`;
            }
            return 'Full: cook → bank';
        }
        if (this.fishing && this.cookMode === 'bank-raw-then-cook') {
            return `Full: bank ${cookFilterLabel(this.cookFishFilter)}→${this.bankRawTarget} cook`;
        }
        return `Full: bank ${this.productLabel()}`;
    }

    private paintClip(text: string, max = 52): string {
        return paintClip(text, max);
    }

    private cookPhaseLabel(): string {
        if (this.cookMode !== 'bank-raw-then-cook') {
            return this.cookingLoad ? 'cooking' : 'idle';
        }
        if (this.inCookBatch) {
            return this.cookingLoad ? 'cooking' : 'draining';
        }
        return 'fishing';
    }

    // Why: the sections are built per run rather than fixed, because a fisher that is not cooking and a chopper that is not burning have nothing to put on those rails.
    private paintSections(): string[] {
        const sections = ['Overview', 'Levels'];
        if (this.fishing && this.cookMode !== 'off') {
            sections.push('Cook');
        }
        if (this.chopping && this.burnMode !== 'off') {
            sections.push('Burn');
        }
        return sections;
    }

    /** Every tracked skill as a level bar's worth of progress, off the same baseline the XP rows read. */
    private skillGains(): SkillGain[] {
        return this.trackedSkills().map(skill => ({
            skill,
            level: Skills.level(skill),
            xp: Skills.xp(skill),
            gained: this.xpGained(skill)
        }));
    }

    override onStop(): void {
        this.woodcutCycle?.stop();
        this.stopFishingTick?.();
        this.stopFishingTick = null;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const { frame: p, page, section } = scriptFrame(ctx, {
            script: this.paintKind(),
            status: this.paintTitleStatus(),
            pages: ['Statistics', 'Options'],
            sections: this.paintSections(),
            accent: this.paintAccent(),
            byline: GATHER_BYLINE,
            key: 'gb'
        });

        const mins = (Date.now() - this.startedAt) / 60_000;
        const rate = mins > 0.5 ? `${Math.round((this.gathered / mins) * 60)}/hr` : '—/hr';
        const product = this.paintProductLabel();
        const cookOn = this.fishing && this.cookMode !== 'off';
        const burnOn = this.chopping && this.burnMode !== 'off';

        if (page === 'Options') {
            const loc = this.anchor
                ? `${this.paintLocLabel()} (${this.anchor.x},${this.anchor.z})`
                : this.paintLocLabel();
            // Why: the camp name runs past a half-width cell, so it takes a row of its own.
            p.statGrid([[{ text: `Loc: ${this.paintClip(loc, 40)}` }]], 1);
            p.statGrid([
                [{ text: `Mode: ${this.paintModeLabel()}` }, { text: `Leash: ${this.leash}` }],
                [{ text: `Action: ${this.action}` }, { text: `Target: ${this.paintClip(this.target, 18)}` }],
                [{ text: `Gear: ${this.paintClip(this.gearLabel(), 18)}` }, { text: `Tick: ${this.tickManip.method === 'off' ? 'off' : this.paintClip(this.tickManip.label, 18)}` }]
            ]);
            p.text(this.paintFullNote(), PAINT_DIM);
        } else if (section === 'Overview') {
            const third = this.mining() && this.gems > 0
                ? `Gems: ${this.gems}`
                : this.minerFood
                    ? `Food: ${this.minerFoodCount()}/${this.minerFood.target}`
                    : cookOn
                        ? `Ok ${this.cooked} · Burnt ${this.burnt}`
                        : burnOn
                            ? `Burned: ${this.firesLit}`
                            : `Trips: ${this.trips}`;
            p.statGrid([
                [{ text: `Runtime: ${fmtDuration(mins)}` }, { text: `${product}: ${this.gathered}` }],
                [{ text: `Rate: ${rate}` }, { text: `Banked: ${this.banked}` }],
                [{ text: `Trips: ${this.trips}` }, { text: third }]
            ]);
            p.bar('Pack', Inventory.used() / 28);
            p.text(this.paintClip(`${this.action} · ${this.target} · ${this.paintLocLabel()}`), PAINT_DIM);
        } else if (section === 'Levels') {
            paintLevels(p, this.skillGains(), mins, CONTROL_ROWS, 'no tracked skills');
        } else if (section === 'Cook') {
            p.statGrid([
                [{ text: `Mode: ${this.paintCookMode()}` }, { text: `Phase: ${this.cookPhaseLabel()}` }],
                [{ text: `Cooked: ${this.cooked}` }, { text: `Burnt: ${this.burnt}` }],
                [{ text: `Filter: ${this.cookFishFilter || 'all raw'}` }, { text: `Policy: ${this.burntPolicy}` }],
                ...(this.cookMode === 'bank-raw-then-cook'
                    ? [[{ text: `Raw bank: ${this.bankRawInBank}/${this.bankRawTarget}` }, { text: `After: ${this.afterCook}` }]]
                    : [])
            ]);
            p.text(
                this.rangeStand
                    ? this.paintClip(`Range: ${this.rangeName} @ (${this.rangeStand.x}, ${this.rangeStand.z})`)
                    : 'Range: not resolved',
                PAINT_DIM
            );
        } else {
            p.statGrid([
                [{ text: `Mode: ${this.burnMode}` }, { text: `Spot: ${this.burnSpotName || '—'}` }],
                [{ text: `Burned: ${this.firesLit}` }, { text: `Logs: ${this.burnLogs}` }],
                [{ text: `FM/hr: ${this.fmtXpHr('firemaking', mins)}` }, { text: this.hasTinderbox() ? 'Tinderbox: yes' : 'Tinderbox: missing' }]
            ]);
            p.text(this.paintFullNote(), PAINT_DIM);
        }

        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    setStatus(s: string): void {
        this.status = s;
    }
    override stallDetails(): string {
        if (this.mining()) {
            const rocks = Locs.query().action('Mine').where(rock => this.matchesRock(rock.id)).results();
            const nearest = rocks.sort((a, b) => a.distance() - b.distance())[0];
            return `${this.status}, mineable=${rocks.length}, nearest=${nearest?.tile() ?? 'none'}, animating=${Game.animating()}, combat=${Game.inCombat()}`;
        }
        return this.woodcutCycle ? `${this.status}, ${this.woodcutCycle.stallDetails()}` : this.status;
    }
    getAnchor(): Tile {
        return this.anchor!;
    }
    /**
     * Camp membership / wander bound (ReturnToAnchor, rock disk from home).
     * Named camps floor to {@link NAMED_CAMP_LEASH_FLOOR}; Auto freeform uses UI leash.
     */
    leashRadius(): number {
        return this.leash;
    }
    /** True when a named (or Auto-snapped) camp preset is active. */
    isNamedCamp(): boolean {
        return this.location !== null;
    }
    // Why: named camps take location.chaseRadius or {@link DEFAULT_CHASE_RADIUS}.
    // Why: freeform takes the same value as the membership leash, from the UI or the floor.

    /** Player-relative fishing primary disk. */
    chaseRadius(): number {
        if (this.location) {
            return resolveChaseRadius(this.location.chaseRadius, DEFAULT_CHASE_RADIUS);
        }
        return this.leash;
    }
    targetName(): string {
        return this.target;
    }
    actionName(): string {
        return this.action;
    }
    isNpc(): boolean {
        return this.targetType === 'npc';
    }
    isFishing(): boolean {
        return this.fishing;
    }
    pairAction(): string {
        return this.pairOp;
    }

    isProduct(name: string | null | undefined): boolean {
        const n = (name ?? '').toLowerCase();
        if (this.mining()) {
            return this.productKeywords.some(ore => n === (ore === 'clay' || ore === 'coal' ? ore : `${ore} ore`));
        }
        return this.productKeywords.some(k => n.includes(k));
    }
    matchesRock(id: number): boolean {
        return this.rockIds.size === 0 || this.rockIds.has(id);
    }
    mining(): boolean {
        return this.rockIds.size > 0;
    }

    matchesSpot(actions: readonly string[]): boolean {
        return spotMatchesMethod(actions, { op: this.action, pair: this.pairOp });
    }
    fishMethodDef(): FishingMethod | null {
        return this.fishMethod;
    }

    /** Bait/feather restock + shop buy-up-to target (Fisher setting). */
    baitTargetQty(): number {
        return this.baitQty;
    }

    /**
     * Tile used to pick Harry vs Gerrant (spot/anchor preferred over current tile).
     * Catherby lobster → Harry; Port Sarim / Draynor → Gerrant.
     */
    fishingVendorNear(): { x: number; z: number } {
        const t = this.location?.spot ?? this.anchor ?? Game.tile();
        if (!t) {
            return { x: 0, z: 0 };
        }
        return { x: t.x, z: t.z };
    }

    /** Options for fishingGearShopCart / planFishingGearBuys (proximity vendor + bait qty). */
    fishingAcquireOpts(): { near: { x: number; z: number }; baitQty: number } {
        return { near: this.fishingVendorNear(), baitQty: this.baitQty };
    }

    /**
     * True when a bait/feather stack is below its restock target and we can
     * top up from bank or (with acquire) the fishing shop.
     */
    needsFishingBaitTopUp(): boolean {
        const method = this.fishMethod;
        if (!method) {
            return false;
        }
        for (const g of method.gear) {
            if (!isFishingBaitPiece(g)) {
                continue;
            }
            const inv = Inventory.count(g.name);
            if (inv >= g.restock) {
                continue;
            }
            // Bank may be closed, treat unknown bank as "maybe" when acquire is on,
            // or when we already know bank has stock (open/loaded).
            if (Bank.isOpen() || Bank.loaded()) {
                if (Bank.count(g.name) > 0 || (this.toolAcquire === 'on' && inv + Bank.count(g.name) < g.restock)) {
                    return true;
                }
            } else if (inv < g.min || this.toolAcquire === 'on') {
                // Missing min bait, or acquire may buy up to target.
                return inv < g.min || inv < g.restock;
            }
        }
        return false;
    }

    isPowerMode(): boolean {
        return this.powerMode;
    }

    setFishingTickTarget(index: number | null): void {
        if (this.fishingTickTarget === index) return;
        this.fishingTickTarget = index;
        this.fishingTickState = 'native';
        this.fishingTickNativeDue = -1;
        this.threeTickLastRoll = -1;
    }

    threeTickDebug(): { batches: number[]; landings: number[]; landingSeq: number[]; rollGaps: number[]; fallbacks: number } {
        return {
            batches: [...this.threeTickBatchTicks],
            landings: [...this.threeTickLandingTicks],
            landingSeq: [...this.threeTickLandingSeq],
            rollGaps: [...this.threeTickRollGaps],
            fallbacks: this.threeTickFallbacks
        };
    }

    private onFishingTick(): void {
        const method = this.fishMethod;
        const roll = method?.threeTickCompatible === true ? method.threeTickAnchorAnim : undefined;
        if (!method || roll === undefined || this.fishingTickTarget === null) return;
        if (Bank.isOpen() || (!this.powerMode && Inventory.isFull()) || !this.hasGear() || this.awayFromGatherSpot(6)) {
            this.setFishingTickTarget(null);
            return;
        }
        const state = reader.selfAnimState();
        if (!state) return;
        const tick = Game.tick();
        const fresh = state.serial !== this.fishingTickLastSerial;
        this.fishingTickLastSerial = state.serial;

        const harpoon = this.action === 'Harpoon';
        const freshRoll = fresh && state.seq === roll;
        const elapsed = tick - this.fishingTickSent;
        if (this.fishingTickState === 'native') {
            if (freshRoll) {
                if (method.threeTickAnchorDelay > 0) {
                    this.fishingTickNativeDue = tick + method.threeTickAnchorDelay;
                    return;
                }
                this.fishingTickNativeDue = -1;
            } else if (this.fishingTickNativeDue < 0 || tick < this.fishingTickNativeDue) {
                return;
            } else {
                this.fishingTickNativeDue = -1;
            }
        }
        if (!harpoon && this.fishingTickState === 'armed' && tick < this.fishingTickRollDue) return;
        if (this.fishingTickState === 'sent' && elapsed <= 1 && !(harpoon && freshRoll)) {
            if (elapsed === 1 && fresh && (state.seq === 1248 || isThreeTickRollAnim(state.seq))) {
                this.fishingTickState = 'armed';
                this.fishingTickRollDue = tick + 2;
                this.threeTickLandingTicks.push(tick);
                this.threeTickLandingSeq.push(state.seq);
            }
            return;
        }

        const spot = Npcs.query().where(n => n.index === this.fishingTickTarget).nearest();
        if (!spot || WHIRLPOOL_IDS.has(spot.id) || spot.distance() > 1 || !this.matchesSpot(spot.actions())) {
            this.setFishingTickTarget(null);
            return;
        }
        // Why: the first Harpoon animation can precede its roll by four ticks instead of three.
        if (harpoon && !freshRoll && elapsed <= 3) {
            void spot.interact(this.action);
            if (elapsed === 3) this.threeTickFallbacks++;
            return;
        }
        if (!harpoon && this.fishingTickState === 'sent') {
            void spot.interact(this.action);
            this.threeTickFallbacks++;
            this.fishingTickState = 'native';
            this.fishingTickNativeDue = -1;
            this.setStatus('3-tick fishing: fallback click');
            return;
        }
        if (harpoon && state.seq !== roll && state.seq !== 1248) {
            this.setFishingTickTarget(null);
            return;
        }

        const knife = Inventory.first('Knife');
        const log = this.delayLogItem();
        if (!knife || !log) return;
        if (this.powerMode) {
            for (const item of this.threeTickDroppable().slice(0, 2)) void item.interact('Drop');
        }
        if (!ChatDialog.isMakeMenu()) {
            Input.useItemOnItem(knife.id, knife.slot, knife.snap.comId, log.id, log.slot, log.snap.comId);
        }
        actions.ifButton(makeOneForCarrierLog(log.name));
        void spot.interact(this.action);
        this.fishingTickState = 'sent';
        this.fishingTickSent = tick;
        this.threeTickBatchTicks.push(tick);
        if (this.threeTickLastRoll >= 0) this.threeTickRollGaps.push(tick - this.threeTickLastRoll);
        this.threeTickLastRoll = tick;
        this.setStatus(`3-tick fishing: batch @${tick}`);
    }

    /** Raw catches from the active fishing method to clear between batches. */
    private threeTickDroppable() {
        const products = new Set((this.fishMethod?.products ?? []).map(name => name.toLowerCase()));
        return Inventory.items().filter(i => products.has((i.name ?? '').toLowerCase()));
    }

    tickManipProfile(): TickManipProfile {
        return this.tickManip;
    }

    threeTickFishingMode(): boolean {
        return this.threeTickFishing;
    }

    /** Fishing kit pieces that must survive a bank deposit and be restocked. */
    fishingGearPieces(): FishingGearPiece[] {
        if (!this.fishMethod) {
            return [];
        }
        return this.threeTickFishing ? withThreeTickFlyGear(this.fishMethod) : this.fishMethod.gear;
    }

    /** Gather while in combat (retaliate methods). */
    allowCombatGather(): boolean {
        return this.combatPolicy().allowGather;
    }

    /** Whether WaitStickyCombat / FleeCombat own the current combat state. */
    mobFleeEnabled(): boolean {
        return this.combatPolicy().flee;
    }

    /** Player-attack signal for Miner modes that normally hold ground against NPCs. */
    wildernessMinerPlayerAttack(): boolean {
        const mode = this.combatPolicy().mode;
        return mode === 'wilderness-miner-player' || mode === 'desert-camp-miner-player';
    }

    wildernessMinerStanceNeeded(): boolean {
        return wildernessMinerStanceNeeded({
            isMiner: this.mining(),
            tile: Game.tile(),
            tickManipAllowCombat: this.tickManip.allowCombat,
            autoRetaliateOn: Game.autoRetaliateOn(),
            desertCampMiner: this.desertCampRoute !== null
        });
    }

    private combatPolicy(): GatheringCombatPolicy {
        return gatheringCombatPolicy({
            isMiner: this.mining(),
            tile: Game.tile(),
            incomingPlayerAttacker: incomingPlayerAttacker(Players.query().results()),
            autoLocation: isAutoLocation(this.locationSetting),
            tickManipAllowCombat: this.tickManip.allowCombat,
            desertCampMiner: this.desertCampRoute !== null
        });
    }

    /** Mark a resource roll tick for knife-delay / timed reclick planners. */
    noteGatherRoll(tick = Game.tick()): void {
        this.lastRollTick = Math.floor(tick);
    }

    lastGatherRollTick(): number {
        return this.lastRollTick;
    }

    farmerCycleStartTick(): number {
        return this.farmerCycleStart;
    }

    noteFarmerCycleStart(tick = Game.tick()): void {
        this.farmerCycleStart = Math.floor(tick);
    }

    /**
     * Native gather cycle length in ticks for timed reclick methods.
     * Mining uses pickaxe mining_rate; fly/WC use profile defaults.
     */
    gatherCycleTicks(): number | null {
        if (this.tickManip.method === 'iron-cadence') {
            const pick = bestPickaxe(this.skillLevel('mining'), n => this.heldCount(n) > 0);
            return miningRateForPickaxe(pick);
        }
        return this.tickManip.nativeCycleTicks;
    }

    /** Knife + one fletchable log available for delay arm. */
    hasKnifeDelayKit(): boolean {
        if (!this.tickManip.useKnifeDelay) {
            return false;
        }
        if (Inventory.count(TICK_MANIP_KNIFE) < 1) {
            return false;
        }
        return this.delayLogItem() !== null;
    }

    /** Prefer tree-matched log, else any fletchable log in pack. */
    delayLogItem() {
        if (this.woodcutCycle) return this.woodcutCycle.carrier();
        if (this.chopping) {
            const want = logsForTree(this.target);
            const exact = Inventory.first(want);
            if (exact) {
                return exact;
            }
        }
        for (const name of FLETCHABLE_LOG_NAMES) {
            const item = Inventory.first(name);
            if (item) {
                return item;
            }
        }
        // Loose match (case / partial).
        return (
            Inventory.items().find(i => isFletchableLogName(i.name)) ?? null
        );
    }

    /**
     * Bank-first failed: take the knife/axe from the Seers spawns and chop one carrier log.
     * Mirrors the bank restock so the 3-tick kit never needs a separate provisioner.
     */
    async acquireThreeTickKit(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        if (!this.threeTickFishing) {
            return false;
        }
        if (!this.heldHas(TICK_MANIP_KNIFE)) {
            if (!(await this.takeThreeTickGround([TICK_MANIP_KNIFE], THREE_TICK_KNIFE_SPAWN, 'knife', log))) {
                return false;
            }
        }
        if (this.delayLogItem() === null) {
            if (!AXES.some(axe => this.heldHas(axe.name))) {
                if (!(await this.takeThreeTickGround(AXES.map(axe => axe.name), THREE_TICK_AXE_SPAWN, 'axe', log))) {
                    return false;
                }
            }
            if (!(await this.chopThreeTickLog(log))) {
                return false;
            }
        }
        return this.heldHas(TICK_MANIP_KNIFE) && this.delayLogItem() !== null;
    }

    private async takeThreeTickGround(
        names: readonly string[],
        spawn: Tile,
        label: string,
        log: (m: string) => void
    ): Promise<boolean> {
        const here = GroundItems.query().name(...names).within(12).nearest();
        if (here) {
            log(`kit: taking the ${label} from the ground`);
            await here.interact('Take');
            if (await Execution.delayUntilTicks(() => names.some(n => this.heldHas(n)), 6)) {
                return true;
            }
        }
        log(`kit: walking to the ${label} spawn`);
        if (!(await Traversal.walkResilient(spawn, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
            return false;
        }
        const drop = GroundItems.query().name(...names).within(8).nearest();
        if (!drop) {
            log(`kit: no ${label} at the spawn point`);
            return false;
        }
        await drop.interact('Take');
        return Execution.delayUntilTicks(() => names.some(n => this.heldHas(n)), 6);
    }

    hasCarrierLog(): boolean {
        return this.delayLogItem() !== null;
    }

    hasAxe(): boolean {
        return AXES.some(axe => this.heldHas(axe.name));
    }

    async chopThreeTickLog(log: (m: string) => void): Promise<boolean> {
        // The axe spawn is far from camp; return to the gather anchor and chop any
        // normal or dead tree there instead of chasing scene trees across obstacles.
        if (this.awayFromGatherSpot(12)) {
            log('kit: returning to camp for a tree');
            await this.walkHomeIfNeeded(log);
        }
        const trees = Locs.query()
            .name('Tree', 'Dead tree')
            .action('Chop down')
            .results()
            .sort((a, b) => a.distance() - b.distance())
            .slice(0, 6);
        for (const tree of trees) {
            const tile = tree.tile();
            log(`kit: chopping a carrier log at ${tile.x},${tile.z}`);
            if (!(await Traversal.walkTo(tile, { radius: 2, timeoutMs: 90_000, log }))) {
                continue;
            }
            await tree.interact('Chop down');
            if (await Execution.delayUntilTicks(() => this.delayLogItem() !== null, 20)) {
                return true;
            }
        }
        return false;
    }

    // Why: the server only sets %action_delay after a Make confirm (process_fletch_logs).
    // Why: the Make-X count dialog is a failure mode for tick manip, so this always uses Make-1.
    // Why: product completion is incidental, gather is re-clicked on the next tick.

    /** Arms the knife+log delay (+2 server). */
    async armKnifeDelay(): Promise<boolean> {
        if (ChatDialog.isMakeMenu()) {
            return this.confirmKnifeDelayMake();
        }
        const knife = Inventory.first(TICK_MANIP_KNIFE);
        const log = this.delayLogItem();
        if (!knife || !log) {
            return false;
        }
        this.setStatus('tick: knife delay');
        if (!(await knife.useOn(log))) {
            return false;
        }
        // Wait briefly for the skill-multi menu (not a full fletch).
        await Execution.delayUntilTicks(() => ChatDialog.isMakeMenu() || ChatDialog.canContinue(), 2);
        if (ChatDialog.isMakeMenu()) {
            return this.confirmKnifeDelayMake();
        }
        // No menu, use-on may have no-op'd; treat as failed arm.
        return false;
    }

    /** Make-1 only (shafts when offered, else first product). Never Make-X. */
    private async confirmKnifeDelayMake(): Promise<boolean> {
        if (await ChatDialog.makeOne(KNIFE_DELAY_MAKE_MATCH)) {
            return true;
        }
        const products = ChatDialog.makeProducts();
        if (products[0] && (await ChatDialog.makeOne(products[0]))) {
            return true;
        }
        // Last resort: first product Make-1 without name match already tried;
        // do not fall back to ChatDialog.make (largest qty) or makeX.
        this.log(
            `tick: knife Make-1 failed (menu: [${products.join(', ')}]) — never Make-X`
        );
        return false;
    }

    /**
     * Drop surplus fletchable logs so knife-delay keeps one delay log.
     * Prefer dropping non-tree-matched logs first when chopping.
     */
    async trimDelayLogs(keep = 1): Promise<number> {
        if (!this.tickManip.useKnifeDelay) {
            return 0;
        }
        const prefer =
            this.chopping ? logsForTree(this.target).toLowerCase() : '';
        let dropped = 0;
        for (let guard = 0; guard < 12; guard++) {
            const logs = Inventory.items().filter(i => isFletchableLogName(i.name));
            const total = logs.reduce((s, i) => s + Math.max(1, i.count), 0);
            const extra = extraDelayLogsToDrop(total, keep);
            if (extra <= 0) {
                break;
            }
            // Prefer dropping a log that is not the tree-matched delay type.
            const item =
                (prefer
                    ? logs.find(i => (i.name ?? '').toLowerCase() !== prefer)
                    : null) ??
                logs.find(i => (i.name ?? '').toLowerCase() !== prefer) ??
                logs[logs.length - 1];
            if (!item) {
                break;
            }
            const before = Inventory.used();
            await item.interact('Drop');
            if (await Execution.delayUntilTicks(() => Inventory.used() < before, 5)) {
                dropped += before - Inventory.used();
            } else {
                break;
            }
        }
        if (dropped > 0) {
            this.log(`tick: dropped ${dropped} extra delay log(s)`);
        }
        return dropped;
    }

    /** Best shortbow held or worn for 3t rapid retaliate. */
    heldShortbowName(): string | null {
        for (const n of SHORTBOW_NAMES) {
            if (Equipment.contains(n)) {
                return n;
            }
        }
        for (const n of SHORTBOW_NAMES) {
            if (Inventory.count(n) > 0) {
                return n;
            }
        }
        const loose = Inventory.items().find(i => isShortbowName(i.name));
        return loose?.name ?? null;
    }

    async ensureShortbowEquipped(): Promise<boolean> {
        if (!this.tickManip.shortbowRapid) {
            return true;
        }
        const worn = Equipment.items().some(i => isShortbowName(i.name));
        if (worn) {
            return true;
        }
        const name = this.heldShortbowName();
        if (!name) {
            return false;
        }
        this.setStatus('tick: equip shortbow');
        return Equipment.equip(name);
    }

    /**
     * Tannerfishing: cook one raw on nearest Fire/Range (scene-local).
     * Does not walk to a bank range, stays near the pier.
     */
    async tannerCookOne(): Promise<boolean> {
        if (!this.tickManip.cookEatInterleave) {
            return false;
        }
        if (ChatDialog.isMakeMenu()) {
            const raw = this.lastRawFish();
            const hint = raw?.name ?? undefined;
            if (!(await ChatDialog.make(hint))) {
                await ChatDialog.make();
            }
            await Execution.delayTicks(1);
            return true;
        }
        const raw = this.lastRawFish();
        if (!raw) {
            return false;
        }
        const oven =
            Locs.query()
                .name('Fire', 'Range', 'Cooking range')
                .where(l => l.distance() <= 8)
                .nearest() ??
            Locs.query().name('Fire', 'Range', 'Cooking range').nearest();
        if (!oven) {
            this.log('tick: tannerfish — no Fire/Range in scene (light a fire or stand near one)');
            return false;
        }
        this.setStatus(`tick: cook ${raw.name}`);
        const before = this.cookableRawCount();
        if (!(await raw.useOn(oven))) {
            return false;
        }
        await Execution.delayUntilTicks(
            () =>
                this.cookableRawCount() < before
                || ChatDialog.isMakeMenu()
                || ChatDialog.canContinue(),
            9
        );
        if (ChatDialog.isMakeMenu()) {
            const hint = raw.name ?? undefined;
            if (!(await ChatDialog.make(hint))) {
                await ChatDialog.make();
            }
            await Execution.delayTicks(1);
        }
        return true;
    }

    /** Tannerfishing: eat one cooked fish when HP is low. */
    async tannerEatOne(): Promise<boolean> {
        if (!this.tickManip.cookEatInterleave) {
            return false;
        }
        const food = Inventory.items().find(i => isCookedFishName(i.name));
        if (!food) {
            return false;
        }
        this.setStatus(`tick: eat ${food.name}`);
        const before = Skills.effective('hitpoints');
        if (!(await food.interact('Eat'))) {
            return false;
        }
        await Execution.delayUntilTicks(() => Skills.effective('hitpoints') > before, 5);
        return true;
    }

    minerFoodEnabled(): boolean {
        return this.minerFood !== null;
    }

    protected keepMinerFood(): boolean {
        return this.powerMode || this.desertCampRoute !== null;
    }

    fullHaulNeedsBank(): boolean {
        return !this.powerMode && Inventory.isFull() && this.hasDepositable();
    }

    minerFoodCount(): number {
        return this.minerFood ? countFood(Inventory.items(), this.minerFood.name) : 0;
    }

    minerFoodRestockNeeded(): boolean {
        return minerFoodRestockNeeded({
            configured: this.minerFood !== null,
            foodCount: this.minerFoodCount(),
            startupPending: this.minerFoodStartupPending || (this.powerMode && Inventory.isFull() && this.products().length === 0)
        });
    }

    shouldEatMinerFood(): boolean {
        const config = this.minerFood;
        if (!config) {
            return false;
        }
        return shouldEatMinerFood({
            hp: Skills.effective('hitpoints'),
            maxHp: Skills.level('hitpoints'),
            heal: foodHealAmount(config.name),
            foodCount: this.minerFoodCount(),
            inventoryFull: Inventory.isFull(),
            retainForTravel: this.keepMinerFood(),
            hazardMaxHit: this.desertCampRoute ? 9 : undefined
        });
    }

    async eatMinerFood(foodName = this.minerFood?.name): Promise<boolean> {
        if (!foodName || Bank.isOpen()) {
            return false;
        }
        if (this.desertCampRoute && this.fullHaulNeedsBank()) {
            this.desertCampBankTrip = true;
        }
        const food = Inventory.items().find(i => isEdibleFood(i, foodName));
        if (!food) {
            return false;
        }
        const before = {
            hp: Skills.effective('hitpoints'),
            used: Inventory.used(),
            count: this.minerFoodCount(),
            slot: food.slot,
            id: food.id,
            name: food.name
        };
        const reason = Inventory.isFull() && !this.keepMinerFood() ? 'ore room' : 'full heal';
        this.setStatus(`food: eating ${food.name} (${reason})`);
        this.log(
            `food: eat ${food.name} (${reason}; hp ${before.hp}/${Skills.level('hitpoints')}, pack ${before.used}/28)`
        );
        if (!(await food.interact('Eat'))) {
            this.log(`food: '${food.name}' has no usable Eat action`);
            return false;
        }
        const consumed = await Execution.delayUntilTicks(() => {
            const sameSlot = Inventory.items().find(i => i.slot === before.slot);
            return (
                Skills.effective('hitpoints') > before.hp
                || Inventory.used() < before.used
                || this.minerFoodCount() < before.count
                || sameSlot?.id !== before.id
                || sameSlot?.name !== before.name
            );
        }, 6);
        if (consumed) {
            this.minerFoodEaten++;
        } else {
            this.log(`food: ${food.name} did not change the pack or HP — will retry`);
        }
        return consumed;
    }

    async healMinerAtBank(log: (message: string) => void): Promise<number | false> {
        if (!this.mining()) return 0;
        const name = this.settings.str('food', 'Lobster').trim();
        if (!name) return 0;
        const heal = foodHealAmount(name);
        const missingHp = () => Skills.level('hitpoints') - Skills.effective('hitpoints');
        const bites = Math.floor(missingHp() / heal);
        if (bites <= 0 || Skills.effective('hitpoints') <= 0) return 0;
        const fail = (reason: string): false => {
            this.setStatus(`${reason} - stopped`);
            log(reason);
            this.requestFinish(reason);
            return false;
        };
        const reopen = async (): Promise<boolean> => {
            if (Bank.isOpen()) return this.waitBankReady(log);
            await Execution.delayUntilTicks(() => Bank.normalBackpackSnapshot() !== null, 6);
            const expected = Bank.normalBackpackSnapshot();
            if (!expected || !(await this.openScriptBank(log))) return false;
            return await this.waitBankReady(log) && await Bank.backpackReady(expected, log);
        };
        const reserve = this.strictDesertCampBanking() ? 2 : this.minerFood ? 1 : 0;
        let withdrawn = 0;
        for (let eaten = 0; eaten < bites && missingHp() >= heal; eaten++) {
            if (!Inventory.items().some(item => isEdibleFood(item, name))) {
                if (withdrawn >= MINER_FOOD_LIMIT - reserve) break;
                if (!(await reopen())) return fail('food: bank did not open for healing');
                const form = foodForms(name).find(form => Bank.count(form) > 0);
                if (!form) return fail(`food: no ${name} available for bank healing`);
                if (Inventory.free() === 0 || !(await Bank.withdrawX(form, 1))) {
                    return fail(`food: could not withdraw ${name} for bank healing`);
                }
                withdrawn++;
                if (!(await Execution.delayUntilTicks(() => Inventory.items().some(item => isEdibleFood(item, name)), 7))) {
                    return fail(`food: ${name} withdrawal did not reach the backpack`);
                }
            }
            const expectedFood = Inventory.items().filter(item => isEdibleFood(item, name));
            if (!(await this.closeScriptBank(log, { allowForgetful: false }))) {
                return fail('food: bank did not close for healing');
            }
            if (!(await Execution.delayUntilTicks(() => Bank.normalBackpackSnapshot() !== null
                && expectedFood.every(food => Inventory.items().some(item => item.slot === food.slot && item.id === food.id)), 6))) {
                return fail('food: normal backpack did not update after closing the bank');
            }
            if (missingHp() < heal) break;
            const hp = Skills.effective('hitpoints');
            const food = Inventory.items().find(item => isEdibleFood(item, name))!;
            const held = countFood(Inventory.items(), name);
            if (!(await this.eatMinerFood(name)) || !(await Execution.delayUntilTicks(() => Skills.effective('hitpoints') > hp
                && (countFood(Inventory.items(), name) < held
                    || !Inventory.items().some(item => item.slot === food.slot && item.id === food.id && item.name === food.name)), 6))) {
                return fail(`food: ${name} did not restore HP at the bank`);
            }
            await Execution.delayTicks(3);
        }
        if (!(await reopen())) return fail('food: bank did not reopen after healing');
        await Bank.depositAllMatching(item => this.shouldDeposit(item), log);
        if (!(await Execution.delayUntilTicks(() => !Inventory.items().some(item => this.shouldDeposit(item.name ?? '')), 6))) {
            return fail('food: bank did not accept healing leftovers');
        }
        return withdrawn;
    }

    /** Top up the configured Miner food while BankCatch already has the bank open. */
    async topUpMinerFoodAtBank(log: (m: string) => void, reservedSlots: number, withdrawn = 0): Promise<boolean> {
        const config = this.minerFood;
        if (!config) {
            return true;
        }
        if (!(await this.waitBankReady(log))) return false;

        const held = this.minerFoodCount();
        const target = Math.min(config.target, held + MINER_FOOD_LIMIT - withdrawn);
        const bankForms = this.desertCampRoute ? foodForms(config.name) : [config.name];
        const banked = bankForms.reduce((sum, form) => sum + Bank.count(form), 0);
        const reserved = Math.max(reservedSlots, this.powerMode ? 1 : 0);
        const plan = planMinerFoodWithdrawal({
            target,
            held,
            banked,
            freeSlots: Inventory.free(),
            reservedSlots: reserved
        });
        if (!plan.ok) {
            const detail =
                plan.reason === 'bank-stock'
                    ? `bank + pack are short by ${plan.missing}`
                    : reserved > 0
                        ? `pack needs ${plan.missing} more free slot(s) after reserving ${reserved} for supplies and gathering`
                        : `pack needs ${plan.missing} more free slot(s)`;
            const message = `food: cannot prepare ${target} ${config.name} (${detail})`;
            this.setStatus(`${message} — stopped`);
            this.log(`${message}; stopping`);
            if (Bank.isOpen()) {
                await this.closeScriptBank(log, { allowForgetful: false });
            }
            this.requestFinish(message);
            return false;
        }

        if (plan.withdraw > 0) {
            this.setStatus(`food: withdrawing ${plan.withdraw} ${config.name}`);
            log(`food: withdraw ${plan.withdraw} ${config.name} (${held} → ${target})`);
            let remaining = plan.withdraw;
            for (const form of bankForms) {
                const take = Math.min(remaining, Bank.count(form));
                if (take <= 0) {
                    continue;
                }
                if (!(await Bank.withdrawX(form, take))) {
                    remaining = -1;
                    break;
                }
                remaining -= take;
                if (remaining === 0) {
                    break;
                }
            }
            if (remaining !== 0) {
                const message = `food: withdraw failed for ${plan.withdraw} ${config.name}`;
                this.setStatus(`${message} — stopped`);
                this.log(`${message}; stopping`);
                if (Bank.isOpen()) {
                    await this.closeScriptBank(log, { allowForgetful: false });
                }
                this.requestFinish(message);
                return false;
            }
            await Execution.delayUntilTicks(() => this.minerFoodCount() >= target, 7);
        }

        const after = this.minerFoodCount();
        if (after < target) {
            const message = `food: restock verification failed (${after}/${target} ${config.name})`;
            this.setStatus(`${message} — stopped`);
            this.log(`${message}; stopping`);
            if (Bank.isOpen()) {
                await this.closeScriptBank(log, { allowForgetful: false });
            }
            this.requestFinish(message);
            return false;
        }
        this.minerFoodStartupPending = false;
        this.log(`food: trip ready with ${after} ${config.name}`);
        return true;
    }

    desertCampFoodReservedSlots(routeSupplySlots: number): number {
        return desertCampFoodReservedSlots(routeSupplySlots);
    }

    /** Drop one product log (farmer t6 / power-style). */
    async dropOneProductLog(): Promise<boolean> {
        const item =
            Inventory.items().find(i => this.isProduct(i.name) && isFletchableLogName(i.name)) ??
            Inventory.items().find(i => this.isProduct(i.name));
        if (!item) {
            return false;
        }
        this.setStatus(`tick: drop ${item.name}`);
        const before = Inventory.used();
        await item.interact('Drop');
        return Execution.delayUntilTicks(() => Inventory.used() < before, 5);
    }

    /** True when standing outside the gather leash (startup / after bank). */
    awayFromGatherSpot(slack = 4): boolean {
        return !tileWithinLeash(this, Game.tile() ?? this.getAnchor(), slack);
    }

    // Why: the skip uses the soft arrive disk ({@link HOME_ARRIVE_RADIUS}), not the full gather leash.
    // Why: bank stands at named camps often sit inside the leash but far from resources, the Catherby bank is ~36 from the pier.

    baitVendor(): BaitVendor | null {
        return this.location?.baitVendor ?? null;
    }

    avoidsSpot(tile: Tile): boolean {
        return spotAvoided(tile, this.location?.avoidSpots ?? []);
    }

    nextSweepStop(): Tile | null {
        const next = sweepStopFor(this.location?.sweep ?? [], this.sweepIndex, Game.tile());
        this.sweepIndex = next.index;
        return next.stop === null ? null : Tile.from(next.stop);
    }

    guildFeatherTripDue(): boolean {
        const vendor = this.baitVendor();
        return this.isFishing() && baitTripDue({
            hasVendor: vendor !== null,
            outOfBait: vendor !== null && this.fishMethod?.gear.some(gear => gear.name === vendor.item) === true && Inventory.count(vendor.item) === 0,
            lastAtMs: this.lastGuildFeatherAt,
            intervalMinutes: this.guildFeatherMinutes,
            nowMs: Date.now()
        });
    }

    noteGuildFeatherTrip(): void {
        this.lastGuildFeatherAt = Date.now();
    }

    /** Soft return toward the gather anchor after bank, shop or repair. */
    async walkHomeIfNeeded(
        log: (m: string) => void = m => this.log(`  ${m}`),
        arriveRadius = HOME_ARRIVE_RADIUS
    ): Promise<boolean> {
        if (this.desertCampRoute) {
            return this.runDesertMiningCampTravel();
        }
        const here = Game.tile();
        const anchor = this.getAnchor();
        if (here && !shouldWalkHomeToGatherAnchor(anchor.distanceTo(here), arriveRadius)) {
            return true;
        }
        this.setStatus('returning to camp');
        return Traversal.walkResilient(anchor, { radius: arriveRadius, log });
    }

    private desertCampDirection(): DesertCampRouteDirection {
        const needsBank = this.fullHaulNeedsBank()
            || this.minerFoodRestockNeeded()
            || this.desertCampRoute?.needsPassRestock()
            || (this.desertCampRoute !== null && desertCampFoodReserveDepleted(this.minerFoodCount()))
            || this.desertCampStartupBankPending
            || this.startupToolBankSyncNeeded()
            || !hasAllTools(this.toolReqs, this.skillLevel, this.heldCount);
        const state = desertCampBankTripDirection(this.desertCampBankTrip, needsBank);
        this.desertCampBankTrip = state.bankTrip;
        return state.direction;
    }

    desertMiningCampTravelNeeded(): boolean {
        if (!this.desertCampRoute || Bank.isOpen() || EventSignal.pending()) {
            return false;
        }
        const direction = this.desertCampDirection();
        if (direction === 'enter' && this.shouldSuppressCampReentry()) {
            return false;
        }
        return this.desertCampRoute.needsStep(direction);
    }

    async runDesertMiningCampTravel(): Promise<boolean> {
        if (!this.desertCampRoute) {
            throw new Error('Desert Mining Camp travel ran without an initialized route');
        }
        const direction = this.desertCampDirection();
        if (direction === 'enter' && this.shouldSuppressCampReentry()) {
            this.setStatus('combat: holding outside camp after player attack');
            return false;
        }
        return this.desertCampRoute.runStep(direction);
    }

    desertCampBankCatchNeeded(): boolean {
        return shouldRunDesertCampBankCatch(this.desertCampBankTrip, this.desertCampStartupBankPending, this.minerFoodRestockNeeded(), this.fullHaulNeedsBank());
    }

    completeDesertCampBankTrip(): void {
        this.desertCampStartupBankPending = false;
        this.desertCampBankTrip = false;
    }

    desertCampDepositResidue(): string[] {
        if (!this.desertCampRoute) {
            return [];
        }
        return Inventory.items()
            .filter(item => this.shouldDeposit(item.name ?? ''))
            .map(item => itemName(item.id, item.name));
    }

    desertCampSupplyPlanAtOpenBank(): DesertCampSupplyPlan | null {
        return this.desertCampRoute?.planSuppliesAtOpenBank() ?? null;
    }

    async desertCampWithdrawSuppliesAtOpenBank(plan: DesertCampSupplyPlan): Promise<boolean> {
        if (!this.desertCampRoute) {
            throw new Error('Desert Mining Camp supplies requested without an initialized route');
        }
        return this.desertCampRoute.withdrawPlannedSuppliesAtOpenBank(plan);
    }

    strictDesertCampBanking(): boolean {
        return this.desertCampRoute !== null;
    }

    stopStrictBankFailure(reason: string): void {
        this.setStatus(`${reason} — stopped`);
        this.log(reason);
        this.requestFinish(reason);
    }

    // Why: the Draynor bank is inside ReturnToAnchor slack, so "away from spot" alone could pull a cold-start bot off its resources for a tool upgrade.

    /** True when already at or near the script bank, or the bank UI is open. */
    nearScriptBank(radius = 8): boolean {
        if (Bank.isOpen()) {
            return true;
        }
        const t = this.scriptBankTarget();
        const here = Game.tile();
        const stand = t.stand ?? t.destination?.tile ?? (here ? nearestBank(here)?.tile : null);
        if (!stand || !here) {
            return false;
        }
        // Keep tight: Draynor willows are ~12 from the bank stand, must not count as "at bank".
        return Tile.from(here).distanceTo(stand) <= radius;
    }

    /** Clear the one-shot startup bank tool check (success, fail, or nothing to do). */
    clearStartupToolBankSync(): void {
        this.startupToolBankSyncPending = false;
    }

    startupToolBankSyncNeeded(): boolean {
        return this.startupToolBankSyncPending && this.toolAcquire === 'on';
    }

    // Why: the worse tier is deposited in the same bank open, and nothing is equipped here. The caller closes once then wields offline, so one upgrade never opens and closes the bank three times.
    // Why: the bank must already be open and loaded.
    // Why: the returned names are what should be equipped after the bank closes.

    /** Withdraws better banked tiered tools, steel while bronze is held. */
    async withdrawBetterGatherToolsFromBank(
        log: (m: string) => void = m => this.log(`  ${m}`)
    ): Promise<{ withdrew: boolean; toEquip: string[] }> {
        if (!Bank.isOpen() || this.toolReqs.length === 0) {
            return { withdrew: false, toEquip: [] };
        }
        const plan = this.gatherToolRestockPlan();
        const upgrades = plan.filter(step =>
            this.toolReqs.some(
                r =>
                    r.kind === 'tiered' &&
                    r.tiers.some(t => t.name.toLowerCase() === step.name.toLowerCase())
            )
        );
        if (upgrades.length === 0) {
            return { withdrew: false, toEquip: [] };
        }

        for (const step of upgrades) {
            const before = this.heldCount(step.name);
            const item = Bank.items().find(i => (i.name ?? '').toLowerCase() === step.name.toLowerCase());
            if (!item) {
                continue;
            }
            log(`bank: withdraw better ${step.name}`);
            const one = withdrawOp(item.ops, '1') ?? 'Withdraw-1';
            await Bank.withdraw(step.name, one);
            await Execution.delayUntilTicks(() => this.heldCount(step.name) > before, 7);
        }

        // Unequip bronze (etc.) into pack while bank stays open, then deposit.
        await this.prepareWornSurplusForDeposit(log);
        await this.depositSurplusGatherTools(log);

        const attack = Skills.level('attack');
        const toEquip = [
            ...upgrades.filter(s => s.equip && canWieldTool(s.name, attack)).map(s => s.name),
            ...this.toolsToEquip()
        ];
        this.log(`tools: banked better gear ready (${this.gearLabel()})`);
        return { withdrew: true, toEquip: [...new Set(toEquip)] };
    }

    // Why: a bank withdraw, steel in bank with bronze held, is preferred before shop or smith.
    // Why: it runs as one bank session: withdraw, unequip surplus, deposit, optional coins, close once, equip.
    // Why: true means a bank or shop trip was attempted, whether it succeeded or failed with backoff.

    /** Takes a better banked or affordable tool when Buy/repair is on. */
    async tryUpgradeGatherToolAtBank(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        const startup = this.startupToolBankSyncNeeded();
        if (!this.toolAcquireEnabled()) {
            return false;
        }
        // Startup sync may run even during acquire backoff so cold-start bank steel is used.
        if (!startup && !this.acquireReady()) {
            return false;
        }
        if (this.isFishing() || this.toolReqs.length === 0) {
            if (startup) {
                this.clearStartupToolBankSync();
            }
            return false;
        }
        if (this.hasBrokenGatherTool()) {
            return false;
        }
        // Missing gear is RestockGatherTool's job, except startup still opens bank once.
        if (!this.hasGear() && !startup) {
            return false;
        }

        this.setStatus(startup ? 'tools: startup bank check' : 'acquire: checking tool upgrades');
        this.log(startup ? 'tools: startup bank check for better axe/pick' : 'acquire: checking tool upgrades at bank');
        if (!Bank.isOpen()) {
            if (!(await this.openScriptBank(log))) {
                if (startup) {
                    this.clearStartupToolBankSync();
                }
                this.markAcquireBackoff(35);
                return true;
            }
        }
        if (!(await this.waitBankReady(log))) {
            if (startup) {
                this.clearStartupToolBankSync();
            }
            this.markAcquireBackoff(35);
            return true;
        }

        // Banked steel while bronze is held: withdraw + deposit surplus (equip after close).
        const { withdrew: withdrewBetter, toEquip } = await this.withdrawBetterGatherToolsFromBank(log);
        if (startup) {
            this.clearStartupToolBankSync();
        }

        // While we're here: bank worse tools and only then plan the shop upgrade (needs bank GP).
        if (!withdrewBetter) {
            await this.prepareWornSurplusForDeposit(log);
            await this.depositSurplusGatherTools(log);
        }

        const finishEquipAndHome = async (didWork: boolean): Promise<boolean> => {
            if (Bank.isOpen()) {
                await this.closeScriptBank(log);
            }
            if (toEquip.length > 0) {
                // Surplus already banked in-session, do not reopen for displaced tools.
                await this.equipTools(toEquip, log, { bankDisplaced: false });
            }
            if (didWork || withdrewBetter) {
                await this.walkHomeIfNeeded(log);
            }
            return didWork || withdrewBetter;
        };

        if (!this.acquireReady()) {
            return finishEquipAndHome(withdrewBetter);
        }

        const plan = planGatherToolAcquire(this.toolReqsList(), this.acquireWorldWithBank(), {
            upgrade: true
        });
        if (!plan || plan.kind === 'repair') {
            // Nothing better in shop, cool down so we do not re-check every bank trip.
            this.markAcquireBackoff(200);
            if (withdrewBetter) {
                this.log('acquire: bank tool upgraded; no better shop tool right now');
            } else {
                this.log('acquire: no better tool affordable right now');
            }
            return finishEquipAndHome(withdrewBetter);
        }

        // Same bank open: pull shop GP before closing for the vendor walk.
        if (plan.kind === 'buy') {
            if (!canFundPlan(plan, Inventory.count(COINS), Bank.count(COINS))) {
                log(`acquire: not enough coins for ${plan.name} (${plan.cost}gp)`);
                this.markAcquireBackoff(100);
                return finishEquipAndHome(withdrewBetter);
            }
            if (!(await this.withdrawCoinsFor(plan.cost, log))) {
                this.markAcquireBackoff(50);
                return finishEquipAndHome(withdrewBetter);
            }
        }

        if (Bank.isOpen()) {
            await this.closeScriptBank(log, { allowForgetful: false });
        }
        if (toEquip.length > 0) {
            await this.equipTools(toEquip, log, { bankDisplaced: false });
        }
        this.log(`acquire: upgrade opportunity — ${plan.reason}`);
        // Coins + surplus already handled, skip the second bank open in executeBuyPlan.
        const ok = await this.executeToolAcquirePlan(plan, log, {
            bankPrepared: plan.kind === 'buy'
        });
        this.markAcquireBackoff(ok ? 150 : 75);
        // Always head home after an upgrade attempt so BankCatch early-return is safe.
        await this.walkHomeIfNeeded(log);
        return true;
    }

    /**
     * Withdraw bait/feathers toward baitQty from an already-open bank.
     * If bank is short and Buy/repair is on, buy the remainder from Harry/Gerrant.
     */
    async topUpFishingBaitAtBank(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<boolean> {
        const method = this.fishMethod;
        if (!method || !Bank.isOpen()) {
            return false;
        }
        if (!(await this.waitBankReady(log))) {
            return false;
        }

        const plan = fishingRestockPlan(
            method,
            name => Inventory.count(name),
            name => Bank.count(name)
        ).filter(step => {
            const g = method.gear.find(x => x.name.toLowerCase() === step.name.toLowerCase());
            return g != null && isFishingBaitPiece(g);
        });

        for (const step of plan) {
            const before = Inventory.count(step.name);
            const item = Bank.items().find(i => (i.name ?? '').toLowerCase() === step.name.toLowerCase());
            if (!item) {
                continue;
            }
            log(`bait: withdraw ${step.qty}× ${step.name}`);
            if (step.qty === 1) {
                const one = withdrawOp(item.ops, '1') ?? 'Withdraw-1';
                await Bank.withdraw(step.name, one);
            } else {
                await Bank.withdrawX(step.name, step.qty);
            }
            await Execution.delayUntilTicks(() => Inventory.count(step.name) > before, 7);
        }

        // Shop buy when still under target and acquire is enabled.
        // Same-vendor cart so multi-bait lines (if any) share one shop visit.
        if (this.toolAcquireEnabled() && this.acquireReady()) {
            const cart = fishingGearShopCart(method, this.acquireWorldWithBank(), this.fishingAcquireOpts()).filter(
                p => isFishingBaitPiece({ name: p.name, restock: this.baitQty })
            );
            if (cart.length > 0) {
                const cartCost = buyPlansCost(cart);
                const invFunded = Inventory.count(COINS) >= cartCost;
                if (Bank.isOpen()) {
                    await this.closeScriptBank(log, { allowForgetful: false });
                }
                const ok = await this.executeFishingGearShopCart(cart, log, {
                    bankPrepared: invFunded
                });
                if (!ok) {
                    this.markAcquireBackoff(35);
                }
                return ok;
            }
        }
        return true;
    }

    /**
     * Same-bank top up for coins and the chosen teleport runes (BankCatch end-of-trip); never throws.
     * Runes restock only when a single cast can no longer be made; coins top up whenever under target.
     */
    async withdrawTripProvisionsAtBank(log: (m: string) => void = m => this.log(`  ${m}`)): Promise<void> {
        if (!Bank.isOpen()) {
            return;
        }
        if (!(await Bank.waitReady(4000, log))) {
            return;
        }

        if (this.withdrawCoinsTarget > 0) {
            const have = Inventory.count(COINS);
            if (have < this.withdrawCoinsTarget) {
                const ok = await this.withdrawCoinsFor(this.withdrawCoinsTarget, log);
                log(
                    ok
                        ? `bank: coins ${have.toLocaleString()} → ${Inventory.count(COINS).toLocaleString()}gp`
                        : `bank: coins under ${this.withdrawCoinsTarget.toLocaleString()}gp but bank has none`
                );
            }
        }

        if (this.bankTeleportEnabled() && !this.teleportOneCastReady()) {
            await this.withdrawEscapeRunes(log);
        }
    }

    /** FireGiant-style escape restock: top each teleport rune back to the cast budget. */
    private async withdrawEscapeRunes(log: (m: string) => void): Promise<void> {
        for (const { rune, count } of this.teleportRunes()) {
            const target = count * this.teleCasts;
            if (Inventory.count(rune) < target) {
                const got = await this.withdrawTo(rune, target);
                log(`bank: withdrew ${got} ${rune} (${Inventory.count(rune)}/${target}) for ${this.bankTeleport} teleport`);
            }
        }
    }

    /** Guarded withdraw to a target count, mirroring the FireGiant withdrawTo helper. */
    private async withdrawTo(name: string, target: number): Promise<number> {
        const start = Inventory.count(name);
        for (let guard = 0; guard < 40 && Inventory.count(name) < target && (!Inventory.isFull() || Inventory.count(name) > 0) && Bank.isOpen(); guard++) {
            const before = Inventory.count(name);
            const need = target - before;
            if (need > 10 && (await Bank.withdrawX(name, need))) {
                if (Inventory.count(name) > before) {
                    continue;
                }
                break;
            }
            if (!Bank.isOpen()) {
                break;
            }
            await Bank.withdraw(name, need >= 10 ? 'Withdraw-10' : need >= 5 ? 'Withdraw-5' : 'Withdraw-1');
            if (!(await Execution.delayUntil(() => Inventory.count(name) > before, 2500))) {
                break;
            }
        }
        return Inventory.count(name) - start;
    }

    /**
     * Power-mode tool trips clear the pack first (keep only gear names), then withdraw.
     * Bank mode keeps the same deposit-except-gear behaviour.
     */
    restockDepositMatcher(): (name: string) => boolean {
        return depositAllExcept(this.gearKeepNamesList());
    }

    stopMissingGear(reason: string, missing: string[]): void {
        const need = missing.join(' + ') || this.gearLabel();
        this.setStatus(`restock: stop — ${need}`);
        this.requestFinish(`restock: ${reason} — need ${need}`);
    }

    heldItemNames(): string[] {
        return [...Equipment.items(), ...Inventory.items()].map(i => i.name ?? '').filter(n => n.length > 0);
    }
    private heldHas(name: string): boolean {
        const want = name.toLowerCase();
        for (const item of Equipment.items()) {
            if ((item.name ?? '').toLowerCase() === want) {
                return true;
            }
        }
        return Inventory.count(name) > 0;
    }
    woodcutting(): boolean {
        return this.chopping;
    }
    private skillLevel = (skill: string): number => Skills.level(skill);

    private heldCount = (name: string): number => {
        const want = name.toLowerCase();
        let n = 0;
        for (const item of Equipment.items()) {
            if ((item.name ?? '').toLowerCase() === want) {
                n += item.count;
            }
        }
        n += Inventory.count(name);
        return n;
    };

    hasGear(): boolean {
        if (this.fishMethod) {
            return hasFishingGear({ gear: this.fishingGearPieces() }, name => Inventory.count(name));
        }
        if (this.toolReqs.length > 0) {
            return hasAllTools(this.toolReqs, this.skillLevel, this.heldCount);
        }
        if (this.gearKeep.length === 0) {
            return true;
        }
        return this.gearKeep.every(g => this.heldHas(g));
    }
    gearLabel(): string {
        if (this.fishMethod) {
            return formatGearLabel({ gear: this.fishingGearPieces() });
        }
        if (this.toolReqs.length > 0) {
            return toolKitLabel(this.toolReqs, this.skillLevel, this.heldCount);
        }
        return this.gearKeep.join(' + ') || 'gear';
    }
    missingGearNames(): string[] {
        if (this.fishMethod) {
            return missingFishingGear({ gear: this.fishingGearPieces() }, name => Inventory.count(name)).map(g => g.name);
        }
        if (this.toolReqs.length > 0) {
            return missingToolLabels(this.toolReqs, this.skillLevel, this.heldCount);
        }
        if (this.hasGear()) {
            return [];
        }
        return this.gearKeep.filter(g => !this.heldHas(g));
    }

    /** Cached gear-keep names from onStart (toolReqs / tick-manip kit do not change mid-run). */
    gearKeepNamesList(): string[] {
        return this.gearKeep;
    }

    /**
     * True when inventory already holds what executeBuy/Smith needs so restock can
     * pass bankPrepared and skip a second bank open (or a wrong-camp bank hop).
     */
    acquireMaterialsHeld(plan: ToolAcquirePlan): boolean {
        if (plan.kind === 'buy') {
            return Inventory.count(COINS) >= plan.cost;
        }
        if (plan.kind === 'smith') {
            return Inventory.count(ACQUIRE_HAMMER) >= 1 && Inventory.count(plan.bar) >= 1;
        }
        // repair: broken tool must be held; coins optional float handled in executeRepairPlan
        return this.heldCount(plan.brokenName) > 0;
    }

    gatherToolRestockPlan() {
        return toolRestockPlan(this.toolReqs, this.skillLevel, this.heldCount, name => Bank.count(name));
    }
    toolReqsList(): readonly ToolReq[] {
        return this.toolReqs;
    }

    /** Axes/picks that are held but not worn (wieldable tools on this pack). */
    toolsToEquip(): string[] {
        if (this.toolReqs.length === 0) {
            return [];
        }
        return toolsNeedingEquip(
            this.toolReqs,
            this.skillLevel,
            this.heldCount,
            name => Equipment.contains(name)
        );
    }

    // Why: this must not run while the bank is open, since backpack ops become Deposit-*.
    // Why: opts.bankDisplaced defaults to true and reopens the bank to deposit gear shoved into the pack by the wield; pass false when the surplus was already unequipped and deposited in the same bank session.

    /** Closes the bank if open, then Wields each tool. False when any equip failed. */
    async equipTools(
        names: readonly string[],
        log: (m: string) => void = m => this.log(`  ${m}`),
        opts: { bankDisplaced?: boolean } = {}
    ): Promise<boolean> {
        const attack = Skills.level('attack');
        // Drop tools we cannot wield, backpack use is still valid for mining/wc.
        const unique = [
            ...new Set(
                names.filter(n => {
                    if (!n || n.length === 0) {
                        return false;
                    }
                    if (!canWieldTool(n, attack)) {
                        log(`equip: skip ${n} (need Attack ${toolAttackLevel(n)}, have ${attack})`);
                        return false;
                    }
                    return true;
                })
            )
        ];
        if (unique.length === 0) {
            return true;
        }
        const bankDisplaced = opts.bankDisplaced !== false && this.desertCampRoute === null;
        if (Bank.isOpen() && !(await Bank.close())) {
            log('equip: could not close bank');
            return false;
        }
        if (ChatDialog.isMainMakePanel() || ChatDialog.isOpen()) {
            if (!(await Execution.delayUntilTicks(() => !ChatDialog.isMainMakePanel() && !ChatDialog.isOpen(), 5))) return false;
        }
        if (!(await Game.openSideTab(3))) return false;

        // Snapshot worn gear before wield, equipping an axe/pick can shove the
        // previous weapon (or worse axe) into the inventory.
        const wornBefore = new Set(
            Equipment.items()
                .map(i => i.name ?? '')
                .filter(n => n.length > 0)
                .map(n => n.toLowerCase())
        );

        let ok = true;
        for (const name of unique) {
            if (Equipment.contains(name)) {
                continue;
            }
            if (!(await Execution.delayUntilTicks(() => Inventory.first(name)?.actions().some(op => /wield|wear|equip/i.test(op)) === true, 5))) {
                log(`equip: ${name} has no equip action in the backpack`);
                ok = false;
                continue;
            }
            let equipped = await Equipment.equip(name);
            // One immediate retry, first click often races smith/shop close.
            if (!equipped && Inventory.first(name) !== null && !Equipment.contains(name)) {
                await Execution.delayTicks(1);
                await Game.openSideTab(3);
                equipped = await Equipment.equip(name);
            }
            if (!equipped) {
                const item = Inventory.first(name);
                const ops = item ? item.actions().join(',') : 'missing';
                log(`equip failed: ${name} (ops=[${ops}])`);
                ok = false;
            } else {
                log(`equipped ${name}`);
            }
        }

        if (!bankDisplaced) {
            return ok;
        }

        const removed = [...wornBefore].filter(name => !Equipment.contains(name));
        if (removed.length) await Execution.delayUntilTicks(() => removed.every(name => Inventory.contains(name)), 5);
        const keepWorn = new Set(unique.map(n => n.toLowerCase()));
        const displaced: string[] = [];
        for (const item of Inventory.items()) {
            const n = item.name ?? '';
            if (!n) {
                continue;
            }
            const key = n.toLowerCase();
            if (keepWorn.has(key)) {
                continue;
            }
            // Previously worn item now in pack, or a surplus tiered tool.
            if (wornBefore.has(key)) {
                displaced.push(n);
            }
        }
        for (const n of surplusHeldToolNames(this.toolReqs, this.skillLevel, name => Inventory.count(name))) {
            displaced.push(n);
        }
        if (displaced.length > 0) {
            await this.bankDisplacedAfterEquip(displaced, log);
            if (Bank.isOpen()) {
                await this.closeScriptBank(log, { allowForgetful: false });
            }
        }
        return ok;
    }

    tryExpandBurnPlot(): boolean {
        if (!this.burnLocal || !this.burnPlot) {
            return false;
        }
        const next = expandLocalFirePlot(this.burnPlot, 4, 24);
        if (!next) {
            return false;
        }
        this.burnPlot = next;
        const half = Math.floor((next.x1 - next.x0) / 2);
        this.log(`burn: expanded local plot to r=${half} around ${next.bank.x},${next.bank.z}`);
        return true;
    }

    shouldDeposit(name: string): boolean {
        if (this.gearKeep.length > 0 && !depositAllExcept(this.gearKeep)(name)) {
            return false;
        }
        // Why: cooked fish, and banked burnt, must stay depositable through BankCatch as a safety net when FishBankCooked never ran because cookingLoad was cleared or interrupted.
        // Why: mid-cook BankCatch is blocked separately.
        if (
            this.cookEnabled()
            && !this.cookingLoad
            && !this.inCookBatch
            && (this.cookMode === 'cook-then-bank' || this.cookMode === 'bank-raw-then-cook')
        ) {
            if (isCookedFishName(name) || isBurntFishName(name)) {
                return this.shouldDepositCookResult(name);
            }
            // Non-cookable raw (filter leftover) still banks as-is.
            if (isRawFishName(name) && !rawMatchesCookFilter(name, this.cookFishFilter)) {
                return true;
            }
        }
        if (this.gearKeep.length > 0) {
            return depositAllExcept(this.gearKeep)(name);
        }
        if (this.mining()) {
            return this.isProduct(name) || name.toLowerCase().startsWith('uncut ');
        }
        return this.isProduct(name);
    }
    productLabel(): string {
        return this.productKeywords.join('/');
    }

    async dropProducts(): Promise<void> {
        this.setStatus('dropping');
        const droppable = () => {
            const keep = this.woodcutCycle ? this.woodcutCycle.carrier()?.slot : this.tickManipProfile().useKnifeDelay
                ? Inventory.items().find(item => isFletchableLogName(item.name))?.slot
                : undefined;
            return this.products().filter(item => item.slot !== keep);
        };
        for (let attempt = 0; attempt < 3; attempt++) {
            const items = droppable();
            if (items.length === 0) return;
            await Promise.all(items.map(item => item.interact('Drop')));
            if (await Execution.delayUntil(() => droppable().length === 0, 6000)) {
                this.log('drop: haul cleared');
                return;
            }
        }
        throw new Error('Gathering bot could not clear the haul after three drop batches');
    }

    products() {
        return Inventory.items().filter(i => this.isProduct(i.name));
    }
    hasDepositable(): boolean {
        if (Inventory.items().some(i => this.shouldDeposit(i.name ?? ''))) {
            return true;
        }
        // Cooked haul after a cook load (product keywords are "raw" only).
        if (
            this.cookEnabled()
            && !this.cookingLoad
            && !this.inCookBatch
            && Inventory.items().some(i => this.shouldDepositCookResult(i.name ?? ''))
        ) {
            return true;
        }
        return false;
    }

    /**
     * Random-event / common junk that should not permanently occupy pack slots
     * during chop-then-burn (BankCatch is blocked while a fire load is pending).
     */
    isPackJunk(name: string | null | undefined, id: number = -1): boolean {
        if (!name) {
            return false;
        }
        const n = name.toLowerCase();
        if (this.gearKeep.length > 0 && !depositAllExcept(this.gearKeep)(name)) {
            return false;
        }
        if (n === TINDERBOX.toLowerCase()) {
            return false;
        }
        if (this.burnEnabled() && n === this.burnLogs.toLowerCase()) {
            return false;
        }
        if (this.fishMethod?.gear.some(g => g.name.toLowerCase() === n)) {
            return false;
        }
        // Keep intentional product (ore/raw) in bank mode, only drop true junk.
        if (!this.powerMode && !this.burnEnabled() && this.isProduct(name)) {
            return false;
        }
        return isDisposableGatherJunk(name, id);
    }

    packJunkItems() {
        return Inventory.items().filter(i => this.isPackJunk(i.name, i.id));
    }

    packJunkPolicyMode(): 'bank' | 'drop' | 'off' {
        return this.packJunkPolicy;
    }

    getLocation(): GatheringLocation | null {
        return this.location;
    }

    // Why: the fisher spot search is player-relative, and the start tile still bounds wander through ReturnToAnchor.
    // Why: named camps also chase fish from the player, but fence spots to camp membership.

    /** True when there is no named camp preset: Auto freeform or power None. */
    isFreeformCamp(): boolean {
        return this.location === null;
    }

    /** Meet tile for mule handoff, camp spot when set, else run anchor. */
    getMeetTile(): Tile {
        return this.location?.spot ?? this.getAnchor();
    }

    getMuleMode(): MuleMode {
        return this.muleMode;
    }

    getMulePartners(): readonly string[] {
        return this.mulePartners;
    }

    isMuleGatherer(): boolean {
        return muleGathererHandoffActive(this.muleMode, this.mulePartners, this.powerMode);
    }

    isMuleReceiver(): boolean {
        return muleReceiverActive(this.muleMode, this.mulePartners);
    }

    isMuleCooker(): boolean {
        return muleCookerActive(this.muleMode, this.mulePartners);
    }

    isMuleSupplier(): boolean {
        return muleSupplierActive(this.muleMode, this.mulePartners, this.powerMode);
    }

    /** Bank mule / cooker / supplier, no Gather task. */
    isMuleNonGatherer(): boolean {
        return muleNonGathererActive(this.muleMode, this.mulePartners);
    }

    atMuleMeet(radius = 2): boolean {
        const here = Game.tile();
        if (!here) {
            return false;
        }
        return this.getMeetTile().distanceTo(here) <= radius;
    }

    nearestMulePartner() {
        if (this.mulePartners.length === 0) {
            return null;
        }
        return Players.query().name(...this.mulePartners).within(DEFAULT_TRADE_RANGE + 6).nearest();
    }

    noteMuleTrade(): void {
        this.muleTrades++;
    }

    muleTradeCount(): number {
        return this.muleTrades;
    }

    /** Product names currently held that should go to the mule / bank. */
    depositableProductNames(): string[] {
        const names = new Set<string>();
        for (const i of Inventory.items()) {
            const n = i.name ?? '';
            if (n && this.shouldDeposit(n)) {
                names.add(n);
            }
        }
        return [...names];
    }

    countTrip(n: number): void {
        this.trips++;
        this.banked += n;
    }

    cookEnabled(): boolean {
        return this.fishing && this.cookMode !== 'off' && this.rangeStand !== null;
    }

    getCookMode(): CookMode {
        return this.cookMode;
    }
    getBurntPolicy(): BurntPolicy {
        return this.burntPolicy;
    }
    getAfterCook(): AfterCookCycle {
        return this.afterCook;
    }
    getBankRawTarget(): number {
        return this.bankRawTarget;
    }
    getBankRawInBank(): number {
        return this.bankRawInBank;
    }
    getCookFishFilter(): string {
        return this.cookFishFilter;
    }

    refreshBankRawTotal(): number {
        if (this.cookMode !== 'bank-raw-then-cook') {
            return this.bankRawInBank;
        }
        const total = countRawInBank(Bank.items(), this.cookFishFilter);
        this.bankRawInBank = total;

        if (!this.inCookBatch && shouldStartBankRawCookBatch(this.cookMode, total, this.bankRawTarget)) {
            this.inCookBatch = true;
            this.log(
                `cook: bank holds ${total} ${cookFilterLabel(this.cookFishFilter)} (target ${this.bankRawTarget}) — starting batch`
            );
        }
        return total;
    }

    forceBankRawEmpty(): void {
        this.bankRawInBank = 0;
    }

    isCookBatchReady(): boolean {
        return this.inCookBatch;
    }
    clearCookBatchReady(): void {
        this.inCookBatch = false;
    }
    isCookingLoad(): boolean {
        return this.cookingLoad;
    }
    beginCookingLoad(): void {
        this.cookingLoad = true;
    }
    endCookingLoad(): void {
        this.cookingLoad = false;
    }
    /** @deprecated cooked/burnt now tracked via inventory.changed (raw→product). */
    recordCook(_n: number): void {
        // no-op, kept so cook tasks still compile; counts come from inventory gains
    }

    burntTotal(): number {
        return this.burnt;
    }

    cookedTotal(): number {
        return this.cooked;
    }

    finishCookCycle(): void {
        this.cookingLoad = false;
        const outcome = cookBatchAfterLoad(this.bankRawInBank, this.afterCook);
        if (outcome === 'drain-more') {

            this.inCookBatch = true;
            this.log(
                `cook: load done; bank still has ${this.bankRawInBank} ${cookFilterLabel(this.cookFishFilter)} — withdraw next`
            );
            this.setStatus('cook: withdrawing next load');
            return;
        }
        this.inCookBatch = false;
        if (outcome === 'stop') {
            this.setStatus('cook: batch complete — stopped');
            this.requestFinish(`cook: batch drained (bank raw ${this.bankRawInBank}/${this.bankRawTarget})`);
            return;
        }
        this.log(
            `cook: batch drained (bank raw ${this.bankRawInBank}/${this.bankRawTarget}) — fish for next +${this.bankRawTarget}`
        );
        this.setStatus('cook: batch done — fishing');
    }
    rangeTile(): Tile | null {
        return this.rangeStand;
    }
    /** Intermediate waypoint before {@link rangeTile} (building entrances). */
    rangeApproachTile(): Tile | null {
        return this.rangeApproach;
    }
    rangeLocMapTile(): Tile | null {
        return this.rangeLocTile;
    }
    rangeLocName(): string {
        return this.rangeName;
    }
    cookObstacleList(): string[] {
        return this.cookObstacles;
    }
    rangeLeash(): number {
        return this.rangeSearchRadius;
    }

    rawFishCount(): number {
        return Inventory.items().filter(i => isRawFishName(i.name)).length;
    }

    cookableRawCount(): number {
        return Inventory.items().filter(i => rawMatchesCookFilter(i.name, this.cookFishFilter)).length;
    }

    bankOnlyRawCount(): number {
        return Inventory.items().filter(i => isRawFishName(i.name) && !rawMatchesCookFilter(i.name, this.cookFishFilter)).length;
    }
    cookedFishCount(): number {
        return Inventory.items().filter(i => isCookedFishName(i.name)).length;
    }
    burntFishCount(): number {
        return Inventory.items().filter(i => isBurntFishName(i.name)).length;
    }

    lastRawFish() {
        const items = Inventory.items();
        const idx = lastMatchingIndex(items, n => rawMatchesCookFilter(n, this.cookFishFilter));
        return idx >= 0 ? items[idx] : null;
    }
    isCookableRaw(name: string | null | undefined): boolean {
        return rawMatchesCookFilter(name, this.cookFishFilter);
    }

    shouldDepositCookResult(name: string): boolean {
        if (this.gearKeep.length > 0 && !depositAllExcept(this.gearKeep)(name)) {
            return false;
        }
        if (isRawFishName(name)) {
            // Filter leftovers (e.g. Raw shrimps while cooking Lobster only).
            return !rawMatchesCookFilter(name, this.cookFishFilter);
        }
        if (isBurntFishName(name)) {
            return this.burntPolicy === 'bank';
        }
        // Cooked fish only, do not call shouldDeposit (that routes cooked back here).
        return isCookedFishName(name);
    }
    shouldDepositRawCatch(name: string): boolean {
        if (this.gearKeep.length > 0 && !depositAllExcept(this.gearKeep)(name)) {
            return false;
        }
        return isRawFishName(name);
    }

    bankCatchBlockedByCook(): boolean {
        if (!this.cookEnabled()) {
            return false;
        }
        if (this.cookingLoad || this.inCookBatch) {
            return true;
        }
        if (
            this.cookMode === 'cook-then-bank' &&
            shouldCookThenBank(this.cookMode, Inventory.isFull(), this.cookableRawCount())
        ) {
            return true;
        }
        return false;
    }


    burnEnabled(): boolean {
        return this.chopping && this.burnMode === 'chop-then-burn' && this.burnPlot !== null;
    }
    isBurningLoad(): boolean {
        return this.burningLoad;
    }
    beginBurningLoad(): void {
        this.burningLoad = true;
    }
    endBurningLoad(): void {
        this.burningLoad = false;
        this.burnLaneRemain = 0;
    }
    recordFire(n = 1): void {
        if (n > 0) {
            this.firesLit += n;
            this.log(`burn: lit fire (+${n}, ${this.firesLit} this run)`);
        }
    }
    burnPlotOrNull(): FirePlot | null {
        return this.burnPlot;
    }
    burnLogName(): string {
        return this.burnLogs;
    }
    burnLaneLeft(): number {
        return this.burnLaneRemain;
    }
    setBurnLaneLeft(n: number): void {
        this.burnLaneRemain = Math.max(0, n);
    }
    hasTinderbox(): boolean {
        return this.heldCount(TINDERBOX) > 0;
    }
    logCount(): number {
        return Inventory.count(this.burnLogs) - (this.woodcutCycle?.carrier()?.name === this.burnLogs ? 1 : 0);
    }

    bankCatchBlockedByBurn(): boolean {
        if (!this.burnEnabled()) {
            return false;
        }
        if (this.burningLoad) {
            return true;
        }
        return shouldBurnFullLoad(this.burnMode, Inventory.isFull(), this.logCount(), this.hasTinderbox());
    }

    reject(key: string): void {
        if (!this.rejected.has(key)) {
            this.rejected.add(key);
            this.log(`skipping ${this.target} at ${key} (can't ${this.action.toLowerCase()} it)`);
        }
    }
    cooldown(key: string, ticks = 8): void {
        this.cooldownUntil.set(key, Game.tick() + ticks);
    }
    usable(key: string): boolean {
        if (this.rejected.has(key)) {
            return false;
        }
        const until = this.cooldownUntil.get(key);
        return until === undefined || Game.tick() >= until;
    }
}
