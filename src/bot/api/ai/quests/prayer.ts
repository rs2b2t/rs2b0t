// docs/reference/quest-provisioning.md
import { itemName } from '../../../data/itemName.js';
import { reader } from '../../../adapter/ClientAdapter.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Prayer } from '../../prayer/Prayer.js';
import type { QuestPrayer, ProtectionKind } from './engine/types.js';

/** Points at which a dose is worth more than the swing it costs. */
export const PRAYER_FLOOR = 25;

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


/** Every dose form, fullest first, so a half-used flask still counts as a dose in the pack. */
export const PRAYER_POTION_IDS: readonly number[] = [2434, 139, 141, 143];

/** Flasks in the pack, whatever is left in them. */
export function flasksHeld(held: ReadonlyMap<number, number> | undefined): number {
    return PRAYER_POTION_IDS.reduce((total, id) => total + (held?.get(id) ?? 0), 0);
}

/** The banked flasks to draw, fullest first; a bank with none of the four-dose ones still has a fight's worth in the others. */
export function prayerFlaskDraw(banked: ReadonlyMap<number, number>, want: number): { name: string; id: number; qty: number }[] {
    const draw: { name: string; id: number; qty: number }[] = [];
    let short = want;
    for (const id of PRAYER_POTION_IDS) {
        const qty = Math.min(short, banked.get(id) ?? 0);
        if (qty <= 0) continue;
        draw.push({ name: itemName(id), id, qty });
        short -= qty;
    }
    return draw;
}

export type PrayerAction = 'none' | 'protect' | 'drink' | 'drop';

export interface PrayerUpkeepInput {
    inCombat: boolean;
    protectActive: boolean;
    protectAvailable: boolean;
    points: number;
    doses: number;
    /** A fight step holds the protection between swings, so it is never dropped for being out of combat. */
    held?: boolean;
}

/**
 * Why: the server runs one op per tick and drops the rest, so upkeep names a single action and the caller spends the tick on it.
 * Why: protection is dropped as soon as a fight ends; held through the walk out it empties the flask the next fight needed.
 */
export function prayerUpkeepAction(input: PrayerUpkeepInput): PrayerAction {
    if (!input.inCombat && !input.held) {
        return input.protectActive ? 'drop' : 'none';
    }
    if (input.points <= PRAYER_FLOOR && input.doses > 0) {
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
    held: null as ProtectionKind | null,
    warned: false,
    log: null as ((m: string) => void) | null
};

/** Point the upkeep at a quest's declaration; null for a quest that declares none. */
export function setQuestPrayer(pray: QuestPrayer | null | undefined, log: ((m: string) => void) | null): void {
    QuestPrayerState.current = pray ?? null;
    QuestPrayerState.warned = false;
    QuestPrayerState.log = log;
}

/** Why: the module-wide upkeep drops protection whenever combat pauses, so a fight step holds its own until it ends; null releases it. */
export function holdProtection(kind: ProtectionKind | null): void {
    QuestPrayerState.held = kind;
}

/** Spend at most one tick holding the running quest's protection prayer. True when a tick was spent. */
export async function prayerUpkeep(): Promise<boolean> {
    const held = QuestPrayerState.held;
    const pray = held ? { protect: held } : QuestPrayerState.current;
    if (!pray) {
        return false;
    }
    const name = protectionName(pray);
    if (Prayer.max() < protectionLevel(pray)) {
        if (!QuestPrayerState.warned) {
            QuestPrayerState.warned = true;
            QuestPrayerState.log?.(`Prayer ${Prayer.max()}, no ${name}, fighting on food alone`);
        }
        return false;
    }
    const doses = Inventory.items().filter(item => PRAYER_POTION_IDS.includes(item.id));
    switch (prayerUpkeepAction({
        inCombat: reader.inCombat(),
        protectActive: Prayer.active(name),
        protectAvailable: Prayer.available(name),
        points: Prayer.points(),
        doses: doses.length,
        held: held !== null
    })) {
        case 'drink':
            QuestPrayerState.log?.(`drinking a prayer dose (${Prayer.points()}/${Prayer.max()})`);
            return doses[0].interact('Drink');
        case 'protect':
            QuestPrayerState.log?.(`raising ${name} (${Prayer.points()}/${Prayer.max()})`);
            return Prayer.set(name, true);
        case 'drop':
            return Prayer.set(name, false);
        default:
            return false;
    }
}
