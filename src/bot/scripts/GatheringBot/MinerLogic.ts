import { FOOD_OPTIONS, MIN_EAT_HP } from '../../api/combat/food.js';
import type { SettingsSchema } from '../../runtime/Settings.js';

export const MINER_FOOD_LIMIT = 4;

export const MINER_FOOD_SETTINGS = {
    food: {
        type: 'string',
        default: 'Lobster',
        options: FOOD_OPTIONS,
        label: 'Food',
        group: 'Food & healing',
        help: 'Eaten at the bank or mine when its full heal fits. Bank mode also eats for ore slots; power mode keeps food for healing.'
    },
    foodWithdraw: {
        type: 'number',
        default: 0,
        min: 0,
        max: MINER_FOOD_LIMIT,
        label: 'Food to withdraw',
        group: 'Food & healing',
        help: 'Carry up to four food per trip. Food withdrawn for bank healing counts toward the limit. Set to 0 to heal only at the bank.'
    }
} satisfies SettingsSchema;

export interface MinerFoodConfig {
    name: string;
    target: number;
}

export function desertCampFoodReservedSlots(routeSupplySlots: number): number {
    return Math.max(0, Math.floor(routeSupplySlots)) + 1;
}

export function desertCampFoodReserveDepleted(foodCount: number): boolean {
    return foodCount <= 1;
}

export function unsupportedCampOres(
    selected: readonly string[],
    supported: readonly string[] | null | undefined
): string[] {
    if (!supported) {
        return [];
    }
    const available = new Set(supported.map(name => name.trim().toLowerCase()));
    return selected.filter(name => !available.has(name.trim().toLowerCase()));
}

/** Resolve the opt-in Miner food settings into a usable trip configuration. */
export function minerFoodConfig(name: string, target: number): MinerFoodConfig | null {
    const normalizedName = name.trim();
    if (normalizedName.length === 0 || !Number.isFinite(target)) {
        return null;
    }
    const normalizedTarget = Math.max(0, Math.min(MINER_FOOD_LIMIT, Math.floor(target)));
    return normalizedTarget > 0 ? { name: normalizedName, target: normalizedTarget } : null;
}

export function shouldEatMinerFood(opts: {
    hp: number;
    maxHp: number;
    heal: number;
    foodCount: number;
    inventoryFull: boolean;
    retainForTravel?: boolean;
    hazardMaxHit?: number;
}): boolean {
    if (opts.foodCount <= 0) {
        return false;
    }
    if (opts.inventoryFull && !opts.retainForTravel) {
        return true;
    }
    if (opts.hp <= 0 || opts.maxHp <= 0 || opts.heal <= 0) {
        return false;
    }
    const hazardFloor = Math.min(opts.maxHp - 1, Math.max(0, Math.floor(opts.hazardMaxHit ?? 0)));
    if (opts.hp <= Math.max(MIN_EAT_HP, hazardFloor)) {
        return true;
    }
    return opts.hp + opts.heal <= opts.maxHp;
}

type MinerFoodWithdrawalPlan = { ok: true; withdraw: number } | { ok: false; withdraw: 0; reason: 'bank-stock' | 'pack-space'; missing: number };

/** Plan an exact top-up without silently accepting a short bank or a cramped pack. */
export function planMinerFoodWithdrawal(opts: {
    target: number;
    held: number;
    banked: number;
    freeSlots: number;
    reservedSlots?: number;
}): MinerFoodWithdrawalPlan {
    const target = Math.max(0, Math.min(MINER_FOOD_LIMIT, Math.floor(opts.target)));
    const held = Math.max(0, Math.floor(opts.held));
    const banked = Math.max(0, Math.floor(opts.banked));
    const rawFreeSlots = Math.max(0, Math.floor(opts.freeSlots));
    const reservedSlots = Math.max(0, Math.floor(opts.reservedSlots ?? 0));
    if (reservedSlots > rawFreeSlots) {
        return { ok: false, withdraw: 0, reason: 'pack-space', missing: reservedSlots - rawFreeSlots };
    }
    const freeSlots = rawFreeSlots - reservedSlots;
    const shortfall = Math.max(0, target - held);
    if (shortfall === 0) {
        return { ok: true, withdraw: 0 };
    }
    if (held + freeSlots < target) {
        return { ok: false, withdraw: 0, reason: 'pack-space', missing: target - held - freeSlots };
    }
    if (held + banked < target) {
        return { ok: false, withdraw: 0, reason: 'bank-stock', missing: target - held - banked };
    }
    return { ok: true, withdraw: shortfall };
}

/** Restock once at startup, then only after the carried food has been consumed. */
export function minerFoodRestockNeeded(opts: { configured: boolean; foodCount: number; startupPending: boolean }): boolean {
    return opts.configured && (opts.startupPending || opts.foodCount <= 0);
}
