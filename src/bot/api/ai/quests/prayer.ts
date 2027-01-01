// docs/reference/quest-provisioning.md
import { reader } from '../../../adapter/ClientAdapter.js';
import { Game } from '../../game/Game.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Prayer, pressPrayer } from '../../prayer/Prayer.js';
import { PrayerFlick } from '../../prayer/PrayerFlick.js';
import { Skills } from '../../skills/Skills.js';
import { Sustain } from '../../sustain/Sustain.js';
import { blowsComing } from './blows.js';
import type { QuestPrayer, ProtectionKind } from './engine/types.js';

/** Points at which a dose is worth more than the swing it costs. */
export const PRAYER_FLOOR = 25;
/** The same for a flicked prayer, which spends points only while it has to hold. */
export const FLICK_FLOOR = 8;

/** Level 43 gates Protect from Melee, the highest of the three. */
export const PROTECT_LEVEL: Record<ProtectionKind, number> = {
    magic: 37,
    missiles: 40,
    melee: 43
};

export const PROTECTION_NAME: Record<ProtectionKind, string> = {
    melee: 'Protect from Melee',
    magic: 'Protect from Magic',
    missiles: 'Protect from Missiles'
};

/** The dose the engine draws into the float; the smaller flasks are drunk if the bank only has those. */
export const PRAYER_POTION = 'Prayer potion(4)';

/** Every dose form, so a half-used flask still counts as a dose in the pack. */
export const PRAYER_POTION_IDS: readonly number[] = [2434, 139, 141, 143];

/** The `optional` of a quest whose fights an account of this Attack, Strength and Defence wins on food alone. */
export const sparedFrom = (level: number) => (): boolean => ['attack', 'strength', 'defence'].every(skill => Skills.level(skill) >= level);

/** The prayer of a quest that declares none: against the npcs it walks past, and only where they could kill. */
export const WALK_PRAYER: QuestPrayer = { protect: 'melee', optional: true };
/** Blows from death at which it goes up. */
const WALK_BLOWS = 5;

export type PrayerAction = 'none' | 'protect' | 'drink' | 'drop';

export interface PrayerUpkeepInput {
    inCombat: boolean;
    protectActive: boolean;
    protectAvailable: boolean;
    points: number;
    doses: number;
    /** A fight step holds the protection between swings, so it is never dropped for being out of combat. */
    held?: boolean;
    /** Points at which to drink; `PRAYER_FLOOR` when absent. */
    floor?: number;
}

/**
 * Why: the server runs one op per tick and drops the rest, so upkeep names a single action and the caller spends the tick on it.
 * Why: protection is dropped as soon as a fight ends; held through the walk out it empties the flask the next fight needed.
 */
export function prayerUpkeepAction(input: PrayerUpkeepInput): PrayerAction {
    if (!input.inCombat && !input.held) {
        return input.protectActive ? 'drop' : 'none';
    }
    if (input.points <= (input.floor ?? PRAYER_FLOOR) && input.doses > 0) {
        return 'drink';
    }
    if (!input.protectActive && input.protectAvailable) {
        return 'protect';
    }
    return 'none';
}

export function protectionName(pray: QuestPrayer): string {
    return PROTECTION_NAME[pray.protect];
}

export function protectionLevel(pray: QuestPrayer): number {
    return PROTECT_LEVEL[pray.protect];
}

/** Shared Prayer upkeep for one-shot steps, Sustain loops, and long-running fight loops. */
export const QuestPrayerState = {
    current: null as QuestPrayer | null,
    held: null as ProtectionKind | 'none' | null,
    steady: false,
    renewedAt: -Infinity,
    warned: false,
    log: null as ((m: string) => void) | null
};

/** Point the upkeep at a quest's declaration; null for a quest that declares none. */
export function setQuestPrayer(pray: QuestPrayer | null | undefined, log: ((m: string) => void) | null): void {
    QuestPrayerState.current = pray ?? null;
    QuestPrayerState.warned = false;
    QuestPrayerState.log = log;
    if (!pray) PrayerFlick.stop();
}

/** Why: the module-wide upkeep drops protection whenever combat pauses, so a fight step holds its own until it ends; null releases it. */
/** Why: each press drops a spell that is waiting to be cast, so a fight that casts its own spells keeps the prayer steady, and one from cover takes 'none'. */
export function holdProtection(kind: ProtectionKind | 'none' | null, steady = false): void {
    QuestPrayerState.held = kind;
    QuestPrayerState.steady = kind !== null && steady;
    if (kind === null) QuestPrayerState.renewedAt = -Infinity;
}

/** Ends a hold and puts its prayer down, unless the running quest declares the same one and keeps it up itself. */
export async function releaseProtection(): Promise<void> {
    const kind = QuestPrayerState.held;
    holdProtection(null);
    if (kind === null || kind === 'none' || QuestPrayerState.current?.protect === kind) return;
    const name = PROTECTION_NAME[kind];
    // Why: the button closes an open box, and a foe that gives in instead of dying opens one, so the flick ends the prayer once the box is gone.
    if (Prayer.active(name) && reader.modals().chat !== -1) PrayerFlick.start(name);
    if (PrayerFlick.running(name)) PrayerFlick.stop();
    else if (Prayer.active(name)) await Prayer.set(name, false);
}

/** Ticks between two renewals; the server charges a prayer once it has been up for five. */
const RENEW_TICKS = 3;

// Why: `prayer_deactivate` clears the drain timer and `prayer_activate` starts a new one, both as the buttons are read and before any npc's turn, so a prayer pressed down and up in one tick stops every blow and is never charged.
/** Presses a steadily held prayer down and up again. Only for a tick with no spell waiting, which the button would drop. */
export function renewProtection(): void {
    const { held, steady, renewedAt } = QuestPrayerState;
    if (!steady || held === null || held === 'none') return;
    const tick = Game.tick();
    const name = PROTECTION_NAME[held];
    if (tick - renewedAt < RENEW_TICKS || !Prayer.active(name)) return;
    QuestPrayerState.renewedAt = tick;
    pressPrayer(name);
    pressPrayer(name);
}

// Why: a renewed prayer reads as down for a moment while the server's two answers come in, and a press then would put it down for good.
const steadyUp = (name: string): boolean => Prayer.active(name) || Game.tick() - QuestPrayerState.renewedAt < 2;

/** Raises a protection at once and holds it steadily, for a fight that casts. False with no level or points for it. */
export async function raiseProtection(kind: ProtectionKind): Promise<boolean> {
    holdProtection(kind, true);
    return steadyUp(PROTECTION_NAME[kind]) || Prayer.set(PROTECTION_NAME[kind], true);
}

/** Runs a leg with one protection prayer kept up by the upkeep its loop calls. */
export async function underProtection<T>(kind: ProtectionKind, leg: () => Promise<T>): Promise<T> {
    holdProtection(kind);
    try {
        return await leg();
    } finally {
        await releaseProtection();
    }
}

/** Runs a leg with the upkeep's prayers off: a fight from where no blow lands, or one whose next click a press would drop. */
export async function unprayed<T>(leg: () => Promise<T>): Promise<T> {
    holdProtection('none');
    try {
        return await leg();
    } finally {
        holdProtection(null);
    }
}

// Why: the walker pumps `Sustain` every pass, so borrowing the hook for the walk gives a per-tick check: up while the threat stands near, down when it does not, with points left for what comes after.
// Why: the host's own hook eats, drinks and presses the prayer that is held, so the walk only names it.

/** Run `walk` with a protection prayer that tracks the threat. */
export async function protectedWalk(kind: ProtectionKind, threat: () => boolean, walk: () => Promise<boolean>): Promise<boolean> {
    const host = Sustain.hook;
    Sustain.set(async () => {
        if (threat()) holdProtection(kind);
        else if (QuestPrayerState.held === kind) await releaseProtection();
        await (host ?? prayerUpkeep)();
    });
    try {
        return await walk();
    } finally {
        Sustain.set(host);
        await releaseProtection();
    }
}

const outmatched = (): boolean => reader.inCombat() && Skills.effective('hitpoints') <= WALK_BLOWS * blowsComing();

/** Spend at most one tick holding the running quest's protection prayer. True when a tick was spent. */
export async function prayerUpkeep(): Promise<boolean> {
    const held = QuestPrayerState.held;
    if (held === 'none') {
        PrayerFlick.stop();
        return false;
    }
    const pray = held ? { protect: held } : QuestPrayerState.current;
    if (!pray) {
        return false;
    }
    const name = protectionName(pray);
    // Why: a press drops the click that waits on a door, so a strong account walks past weak foes without one.
    if (pray === WALK_PRAYER && !PrayerFlick.running(name) && !outmatched()) {
        return false;
    }
    if (Prayer.max() < protectionLevel(pray)) {
        if (!QuestPrayerState.warned) {
            QuestPrayerState.warned = true;
            QuestPrayerState.log?.(`Prayer ${Prayer.max()}, no ${name}, fighting on food alone`);
        }
        return false;
    }
    const inCombat = reader.inCombat();
    const flick = !QuestPrayerState.steady && !QuestPrayerState.current?.steady && (inCombat || held !== null);
    if (!flick) {
        PrayerFlick.stop();
    }
    const doses = Inventory.items().filter(item => PRAYER_POTION_IDS.includes(item.id));
    switch (prayerUpkeepAction({
        inCombat,
        protectActive: flick ? PrayerFlick.running(name) : steadyUp(name) && !PrayerFlick.ending(),
        protectAvailable: Prayer.available(name),
        points: Prayer.points(),
        doses: doses.length,
        held: held !== null,
        floor: flick ? FLICK_FLOOR : PRAYER_FLOOR
    })) {
        case 'drink':
            QuestPrayerState.log?.(`drinking a prayer dose (${Prayer.points()}/${Prayer.max()})`);
            return doses[0].interact('Drink');
        case 'protect':
            QuestPrayerState.log?.(`${flick ? 'flicking' : 'raising'} ${name} (${Prayer.points()}/${Prayer.max()})`);
            if (flick) {
                PrayerFlick.start(name);
                return false;
            }
            return Prayer.set(name, true);
        case 'drop':
            return Prayer.set(name, false);
        default:
            return false;
    }
}
