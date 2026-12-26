// Optional GatheringBot tick manipulation, using this revision's server timings (#160).
// The client cannot read %action_delay, so profiles infer it from XP, inventory, and tick edges.

/** Enables tick-manip settings after the methods are ready to ship. */
export const TICK_MANIP_SHIPPED = false;

/** Inventory delay item pair (knife + one fletchable log). */
export const TICK_MANIP_KNIFE = 'Knife';

/** Logs knife can fletch on this content pack (no teak/mahogany stocks). */
export const FLETCHABLE_LOG_NAMES = [
    'Logs',
    'Oak logs',
    'Willow logs',
    'Maple logs',
    'Yew logs',
    'Magic logs'
] as const;


// Why: Oak and above only offer bows, so armKnifeDelay falls back to the first product.
// Why: Make-X is never used for delay arming.

/** Soft product hint for Make-1 when the menu offers shafts (normal Logs only). */
export const KNIFE_DELAY_MAKE_MATCH = 'shaft';

/** Fishing roll animations across every spot type: lure/bait, harpoon, cage, big net, small net. */
export const THREE_TICK_ROLL_ANIMS: readonly number[] = [618, 619, 620, 621, 623];

/** Make-1 component: normal Logs open skill_multi3 (8889), other logs open skill_multi2 (8874). */
export function makeOneForCarrierLog(name: string | null | undefined): number {
    return (name ?? '').trim().toLowerCase() === 'logs' ? 8889 : 8874;
}

export function isThreeTickRollAnim(seq: number): boolean {
    return THREE_TICK_ROLL_ANIMS.includes(seq);
}

// Fishing profiles.

export const FISH_TICK_MANIP_OPTIONS = [
    'Off',
    '4t fly reclick',
    'Knife delay (+2)',
    'Tannerfishing'
] as const;

type FishTickManip = 'off' | '4t-fly' | 'knife-delay' | 'three-tick-fly' | 'tannerfish';

// Mining profiles.

export const MINE_TICK_MANIP_OPTIONS = ['Off', 'Iron cadence (pick-aware)'] as const;

type MineTickManip = 'off' | 'iron-cadence';

// Woodcutting profiles.

export const THREE_TICK_WOODCUT = '3-tick knife and log';

export const WC_TICK_MANIP_OPTIONS = [
    'Off',
    THREE_TICK_WOODCUT,
    'Knife delay (+2)',
    '2t retaliate oaks',
    '3t farmer willows',
    '3t willows shortbow rapid'
] as const;

type WcTickManip = 'three-tick-chop' | 'off' | 'knife-delay' | '2t-oaks' | '3t-farmer' | '3t-shortbow';

type TickManipMethod = FishTickManip | MineTickManip | WcTickManip;

/** Combat policy derived from the active method. */
type TickManipCombatPolicy = 'flee' | 'retaliate-may-die';

type TickManipSkill = 'fish' | 'mine' | 'wc';

export interface TickManipProfile {
    skill: TickManipSkill;
    method: TickManipMethod;
    /** Human label from settings. */
    label: string;
    combat: TickManipCombatPolicy;
    /** Gather while Game.inCombat() (retaliate methods). */
    allowCombat: boolean;
    /** Knife + single log between rolls. */
    useKnifeDelay: boolean;
    /** Re-click resource on a fixed native cycle (fly +4, mine pick-rate). */
    timedReclick: boolean;
    /** Empty shortbow + rapid style for WC retaliate. */
    shortbowRapid: boolean;
    /** Expected server cycle length, or null for inferred and variable methods. */
    nativeCycleTicks: number | null;
    /** Farmer willows 6-tick phase machine (tree / cut / drop). */
    farmerWillowCycle: boolean;
    threeTickFlyCycle: boolean;
    /** Interleave cook+eat during fishing (Tannerfishing). */
    cookEatInterleave: boolean;
    /** May die, same product risk as Location Auto. */
    mayDie: boolean;
}

const OFF_PROFILE = (skill: TickManipSkill): TickManipProfile => ({
    skill,
    method: 'off',
    label: 'Off',
    combat: 'flee',
    allowCombat: false,
    useKnifeDelay: false,
    timedReclick: false,
    shortbowRapid: false,
    nativeCycleTicks: null,
    farmerWillowCycle: false,
    threeTickFlyCycle: false,
    cookEatInterleave: false,
    mayDie: false
});

export function parseFishTickManip(label: string): FishTickManip {
    switch (label.trim().toLowerCase()) {
        case '4t fly reclick':
        case '4t fly':
        case '4t-fly':
            return '4t-fly';
        case 'knife delay (+2)':
        case 'knife delay':
        case 'knife-delay':
        case '3t knife':
            return 'knife-delay';
        case 'tannerfishing':
        case 'tannerfish':
        case 'gnome stronghold':
            return 'tannerfish';
        default:
            return 'off';
    }
}

export function parseMineTickManip(label: string): MineTickManip {
    switch (label.trim().toLowerCase()) {
        case 'iron cadence (pick-aware)':
        case 'iron cadence':
        case '4t iron':
        case '4t-iron':
        case 'iron-cadence':
            return 'iron-cadence';
        default:
            return 'off';
    }
}

export function parseWcTickManip(label: string): WcTickManip {
    switch (label.trim().toLowerCase()) {
        case THREE_TICK_WOODCUT: return 'three-tick-chop';
        case 'knife delay (+2)':
        case 'knife delay':
        case 'knife-delay':
            return 'knife-delay';
        case '2t retaliate oaks':
        case '2t oaks':
        case '2t-oaks':
            return '2t-oaks';
        case '3t farmer willows':
        case '3t farmer':
        case '3t-farmer':
            return '3t-farmer';
        case '3t willows shortbow rapid':
        case '3t shortbow':
        case '3t-shortbow':
        case 'shortbow rapid':
            return '3t-shortbow';
        default:
            return 'off';
    }
}

export function fishTickManipProfile(method: FishTickManip, label = methodLabel('fish', method)): TickManipProfile {
    switch (method) {
        case '4t-fly':
            return {
                ...OFF_PROFILE('fish'),
                method,
                label,
                timedReclick: true,
                nativeCycleTicks: 4
            };
        case 'knife-delay':
            return {
                ...OFF_PROFILE('fish'),
                method,
                label,
                useKnifeDelay: true,
                // Compress native +4 toward +2 delay arm + reclick.
                nativeCycleTicks: 4
            };
        case 'tannerfish':
            return {
                ...OFF_PROFILE('fish'),
                method,
                label,
                combat: 'retaliate-may-die',
                allowCombat: true,
                cookEatInterleave: true,
                mayDie: true,
                nativeCycleTicks: 4
            };
        default:
            return OFF_PROFILE('fish');
    }
}

export function threeTickFlyProfile(): TickManipProfile {
    return {
        ...OFF_PROFILE('fish'),
        method: 'three-tick-fly',
        label: '3-tick fishing (knife + log)',
        useKnifeDelay: true,
        timedReclick: true,
        threeTickFlyCycle: true,
        nativeCycleTicks: 3
    };
}

function mineTickManipProfile(method: MineTickManip, label = methodLabel('mine', method)): TickManipProfile {
    switch (method) {
        case 'iron-cadence':
            return {
                ...OFF_PROFILE('mine'),
                method,
                label,
                timedReclick: true,
                // Pick-dependent; caller supplies rate via miningRateForPickaxe.
                nativeCycleTicks: null
            };
        default:
            return OFF_PROFILE('mine');
    }
}

export function wcTickManipProfile(method: WcTickManip, label = methodLabel('wc', method)): TickManipProfile {
    switch (method) {
        case 'three-tick-chop': return { ...OFF_PROFILE('wc'), method, label, nativeCycleTicks: 3 };
        case 'knife-delay':
            return {
                ...OFF_PROFILE('wc'),
                method,
                label,
                useKnifeDelay: true,
                nativeCycleTicks: 3
            };
        case '2t-oaks':
            return {
                ...OFF_PROFILE('wc'),
                method,
                label,
                combat: 'retaliate-may-die',
                allowCombat: true,
                mayDie: true,
                nativeCycleTicks: 2
            };
        case '3t-farmer':
            return {
                ...OFF_PROFILE('wc'),
                method,
                label,
                combat: 'retaliate-may-die',
                allowCombat: true,
                farmerWillowCycle: true,
                mayDie: true,
                nativeCycleTicks: 6
            };
        case '3t-shortbow':
            return {
                ...OFF_PROFILE('wc'),
                method,
                label,
                combat: 'retaliate-may-die',
                allowCombat: true,
                shortbowRapid: true,
                mayDie: true,
                nativeCycleTicks: 3
            };
        default:
            return OFF_PROFILE('wc');
    }
}

function methodLabel(skill: TickManipSkill, method: TickManipMethod): string {
    if (method === 'off') {
        return 'Off';
    }
    if (skill === 'fish') {
        if (method === 'three-tick-fly') return '3-tick fishing (knife + log)';
        return FISH_TICK_MANIP_OPTIONS.find(o => parseFishTickManip(o) === method) ?? method;
    }
    if (skill === 'mine') {
        return MINE_TICK_MANIP_OPTIONS.find(o => parseMineTickManip(o) === method) ?? method;
    }
    return WC_TICK_MANIP_OPTIONS.find(o => parseWcTickManip(o) === method) ?? method;
}

export function tickManipUiOptions(full: readonly string[]): string[] {
    if (TICK_MANIP_SHIPPED) {
        return [...full];
    }
    return full.filter(label => label === 'Off' || label === THREE_TICK_WOODCUT);
}

export const TICK_MANIP_UNSHIPPED_HELP =
    'Tick methods are not shipped yet (WIP). Leave Off — AFK gather only. Non-Off values in saved settings are ignored.';

/** Resolves a settings label to a runtime profile. */
export function profileForSetting(
    skill: TickManipSkill,
    label: string
): TickManipProfile {
    if (skill === 'wc' && parseWcTickManip(label) === 'three-tick-chop') {
        return wcTickManipProfile('three-tick-chop');
    }
    if (!TICK_MANIP_SHIPPED) {
        return OFF_PROFILE(skill);
    }
    if (skill === 'fish') {
        const m = parseFishTickManip(label);
        return fishTickManipProfile(m, label.trim() || 'Off');
    }
    if (skill === 'mine') {
        const m = parseMineTickManip(label);
        return mineTickManipProfile(m, label.trim() || 'Off');
    }
    const m = parseWcTickManip(label);
    return wcTickManipProfile(m, label.trim() || 'Off');
}

/** Pickaxe mining_rate param from server pickaxes.obj. */
export function miningRateForPickaxe(pickName: string | null | undefined): number {
    const n = (pickName ?? '').toLowerCase();
    if (n.includes('rune')) {
        return 2;
    }
    if (n.includes('adamant')) {
        return 3;
    }
    if (n.includes('mithril')) {
        return 4;
    }
    if (n.includes('steel')) {
        return 5;
    }
    if (n.includes('iron')) {
        return 6;
    }
    if (n.includes('bronze') || n.includes('pickaxe')) {
        return 7;
    }
    // Unknown / bare hands, treat as slow bronze-class.
    return 7;
}

// Why: the server sets delay = map_clock + N when expired and rolls when equal.
// Why: the re-click lands on the roll tick (offset 0), or the following tick (offset 1) when the client is a beat late.

/** When to issue the next primary gather click after a resource roll at `rollTick`, for a fixed native cycle. */
export function nextGatherClickTick(rollTick: number, cycleTicks: number, lateSlack = 0): number {
    const c = Math.max(1, Math.floor(cycleTicks));
    const slack = Math.max(0, Math.floor(lateSlack));
    return Math.floor(rollTick) + c + slack;
}

// Why: t1 at armTick is knife+log with Make-1, which sets %action_delay = map_clock+2.
// Why: t2 at armTick+1 re-clicks gather while the delay is still live.
// Why: t3 at armTick+2 is when the delay expires and the gather roll window opens.
// Why: callers often stamp armTick at about the last gather roll, when the bot reacts on the same tick.

/** Knife-delay phase relative to the delay-arm tick (Make-1 confirm). */
type KnifeDelayPhase = 'delay-action' | 'reclick' | 'wait';

export function knifeDelayPhase(nowTick: number, armTick: number): KnifeDelayPhase {
    const now = Math.floor(nowTick);
    const arm = Math.floor(armTick);
    if (now <= arm) {
        return 'delay-action';
    }
    if (now === arm + 1) {
        return 'reclick';
    }
    // Missed the reclick window, re-arm rather than idle.
    if (now > arm + 1) {
        return 'delay-action';
    }
    return 'wait';
}

/** Farmer willow phase: t1 click, t5 process, t6 drop; index 0 is t1. */
type FarmerWillowPhase = 'click-tree' | 'wait' | 'cut-log' | 'drop-log';

export function farmerWillowPhase(nowTick: number, cycleStartTick: number): FarmerWillowPhase {
    const phase = ((Math.floor(nowTick) - Math.floor(cycleStartTick)) % 6 + 6) % 6;
    // t1 → index 0, t5 → index 4, t6 → index 5
    if (phase === 0) {
        return 'click-tree';
    }
    if (phase === 4) {
        return 'cut-log';
    }
    if (phase === 5) {
        return 'drop-log';
    }
    return 'wait';
}

/** Whether combat should interrupt a gather wait for the active profile. */
export function combatBreaksGather(inCombat: boolean, allowCombat: boolean): boolean {
    return inCombat && !allowCombat;
}

/**
 * Fletching level needed to knife a log into its first product.
 * Normal logs offer shafts at 1; oak and above only offer bows.
 */
export function fletchingLevelForLog(name: string | null | undefined): number {
    switch ((name ?? '').trim().toLowerCase()) {
        case 'oak logs':
            return 20;
        case 'willow logs':
            return 35;
        case 'maple logs':
            return 50;
        case 'yew logs':
            return 65;
        case 'magic logs':
            return 80;
        default:
            return 1;
    }
}

/** True when name is a fletchable log on this content pack. */
export function isFletchableLogName(name: string | null | undefined): boolean {
    const n = (name ?? '').trim().toLowerCase();
    return FLETCHABLE_LOG_NAMES.some(l => l.toLowerCase() === n);
}

/** Number of extra delay logs to drop while keeping one. */
export function extraDelayLogsToDrop(logCount: number, keep = 1): number {
    const k = Math.max(0, Math.floor(keep));
    const c = Math.max(0, Math.floor(logCount));
    return Math.max(0, c - k);
}

/** Shortbow names suitable for empty-bow rapid retaliate WC. */
export const SHORTBOW_NAMES = [
    'Shortbow',
    'Oak shortbow',
    'Willow shortbow',
    'Maple shortbow',
    'Yew shortbow',
    'Magic shortbow'
] as const;

export function isShortbowName(name: string | null | undefined): boolean {
    const n = (name ?? '').toLowerCase();
    return n.includes('shortbow');
}

/** Eat cooked catch during Tannerfishing when HP fraction is below this. */
export const TANNERFISH_EAT_HP = 0.55;

/** True when Tannerfishing should spend a beat eating cooked fish. */
export function shouldEatForTannerfish(hpFraction: number, hasCooked: boolean): boolean {
    return hasCooked && hpFraction < TANNERFISH_EAT_HP;
}

/** Whether to cook a raw catch for space or a small food buffer. */
export function shouldCookForTannerfish(opts: {
    rawCount: number;
    cookedCount: number;
    freeSlots: number;
    hpFraction: number;
}): boolean {
    if (opts.rawCount <= 0) {
        return false;
    }
    // Always cook at least one when we have raw and room is tight.
    if (opts.freeSlots <= 2) {
        return true;
    }
    // Build a small cooked buffer when HP is not full.
    if (opts.cookedCount < 2 && opts.hpFraction < 0.9) {
        return true;
    }
    // Otherwise cook opportunistically when we have several raw.
    return opts.rawCount >= 3 && opts.cookedCount < 4;
}
