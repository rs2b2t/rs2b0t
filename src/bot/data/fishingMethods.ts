import type { CookSurfaceKind } from './cookSurfaceTypes.js';
import { restockQuantity } from './restockQuantity.js';

export interface FishingGearPiece {

    name: string;

    min: number;

    restock: number;
}

export interface FishingMethod {
    name: string;

    op: string;

    pair: string;

    gear: FishingGearPiece[];
}

export const WHIRLPOOL_IDS: Set<number> = new Set([403, 404, 405, 406]);

const tool = (name: string): FishingGearPiece => ({ name, min: 1, restock: 1 });
const bait = (name: string, restock = 100): FishingGearPiece => ({ name, min: 1, restock });

export const FISHING_METHODS: FishingMethod[] = [
    {
        name: 'Small net — shrimp/anchovy',
        op: 'Net',
        pair: 'Bait',
        gear: [tool('Small fishing net')]
    },
    {
        name: 'Bait rod — sardine/herring',
        op: 'Bait',
        pair: 'Net',
        gear: [tool('Fishing rod'), bait('Fishing bait')]
    },
    {
        name: 'Fly fishing — trout/salmon',
        op: 'Lure',
        pair: 'Bait',
        gear: [tool('Fly fishing rod'), bait('Feather')]
    },
    {
        name: 'Bait rod — pike',
        op: 'Bait',
        pair: 'Lure',
        gear: [tool('Fishing rod'), bait('Fishing bait')]
    },
    {
        name: 'Big net — mackerel/cod/bass',
        op: 'Net',
        pair: 'Harpoon',
        gear: [tool('Big fishing net')]
    },
    {
        name: 'Lobster cage — lobster',
        op: 'Cage',
        pair: 'Harpoon',
        gear: [tool('Lobster pot')]
    },
    {
        name: 'Harpoon — tuna/swordfish',
        op: 'Harpoon',
        pair: 'Cage',
        gear: [tool('Harpoon')]
    },
    {
        name: 'Harpoon — sharks',
        op: 'Harpoon',
        pair: 'Net',
        gear: [tool('Harpoon')]
    },
    {


        name: 'Oily rod — lava eel',
        op: 'Bait',
        pair: '',
        gear: [tool('Oily fishing rod'), bait('Fishing bait')]
    }
];

export const FISH_RECIPES = [
    { level: 1, cooking: 1, food: 'Shrimps', method: 'Small net — shrimp/anchovy', location: 'Draynor Village', tool: 'Small fishing net' },
    { level: 20, cooking: 15, food: 'Trout', method: 'Fly fishing — trout/salmon', location: 'Barbarian Village', tool: 'Fly fishing rod' },
    { level: 30, cooking: 25, food: 'Salmon', method: 'Fly fishing — trout/salmon', location: 'Barbarian Village', tool: 'Fly fishing rod' },
    { level: 40, cooking: 40, food: 'Lobster', method: 'Lobster cage — lobster', location: 'Catherby', tool: 'Lobster pot' },
    { level: 50, cooking: 45, food: 'Swordfish', method: 'Harpoon — tuna/swordfish', location: 'Catherby', tool: 'Harpoon' },
    { level: 76, cooking: 80, food: 'Shark', method: 'Harpoon — sharks', location: 'Catherby', tool: 'Harpoon' }
] as const;

type FishFood = typeof FISH_RECIPES[number]['food'];

/** `successchance` in content `cooking_generic.dbrow`, out of 256 at Cooking 1 and 99, and `successchance_range` where an oven has its own. */
const COOK_ODDS: Readonly<Record<FishFood, { fire: readonly [number, number]; oven?: readonly [number, number] }>> = {
    Shrimps: { fire: [128, 512] },
    Trout: { fire: [88, 432] },
    Salmon: { fire: [68, 392] },
    Lobster: { fire: [38, 332] },
    Swordfish: { fire: [18, 292], oven: [30, 310] },
    Shark: { fire: [1, 202], oven: [1, 232] }
};

/** Share of the raw fish that cooks without burning, by the engine's `stat_random` roll. */
export function cookSuccessRate(food: FishFood, cooking: number, surface: CookSurfaceKind): number {
    const { fire, oven } = COOK_ODDS[food];
    const [low, high] = surface === 'oven' && oven ? oven : fire;
    const level = Math.min(cooking, 99);
    const value = Math.floor(low * (99 - level) / 98) + Math.floor(high * (level - 1) / 98) + 1;
    return Math.min(1, value / 256);
}

// Why: one more is asked for while any can burn, as a second trip costs more than one more catch.

/** Raw fish to cook for `cooked` good ones. */
export function rawFishFor(cooked: number, food: FishFood, cooking: number, surface: CookSurfaceKind): number {
    const rate = cookSuccessRate(food, cooking, surface);
    return rate === 1 ? cooked : Math.ceil(cooked / rate) + 1;
}

export const FISHING_METHOD_OPTIONS = FISHING_METHODS.map(m => m.name);

/** Knife + carrier log that the 3-tick fly method keeps alongside the rod and feathers. */
export const THREE_TICK_FLY_GEAR: FishingGearPiece[] = [tool('Knife'), tool('Logs')];

/** The rod/feather kit plus the knife and carrier log while 3-tick fly is on. */
export function withThreeTickFlyGear(method: Pick<FishingMethod, 'gear'>): FishingGearPiece[] {
    return [...method.gear, ...THREE_TICK_FLY_GEAR];
}

export const ALL_FISHING_GEAR_NAMES: string[] = [
    ...new Set(FISHING_METHODS.flatMap(m => m.gear.map(g => g.name)))
];

export function resolveFishMethod(name: string): FishingMethod {
    return FISHING_METHODS.find(m => m.name === name) ?? FISHING_METHODS[0];
}

export function gearKeepNames(method: Pick<FishingMethod, 'gear'>): string[] {
    return method.gear.map(g => g.name);
}

export function hasFishingGear(
    method: Pick<FishingMethod, 'gear'>,
    count: (name: string) => number
): boolean {
    return method.gear.every(g => count(g.name) >= g.min);
}

export function missingFishingGear(
    method: Pick<FishingMethod, 'gear'>,
    count: (name: string) => number
): FishingGearPiece[] {
    return method.gear.filter(g => count(g.name) < g.min);
}

export function gearLabel(method: Pick<FishingMethod, 'gear'>): string {
    return method.gear.map(g => g.name).join(' + ');
}

export function fishingRestockPlan(
    method: Pick<FishingMethod, 'gear'>,
    invCount: (name: string) => number,
    bankCount: (name: string) => number
): { name: string; qty: number }[] {
    const plan: { name: string; qty: number }[] = [];
    for (const g of method.gear) {
        const qty = restockQuantity(g.name, g.restock, invCount, bankCount);
        if (qty !== 0) {
            plan.push({ name: g.name, qty });
        }
    }
    return plan;
}

export function spotMatchesMethod(actions: readonly string[], method: Pick<FishingMethod, 'op' | 'pair'>): boolean {
    const ops = actions.map(a => a.toLowerCase());
    const primary = method.op.toLowerCase();
    if (!ops.includes(primary)) {
        return false;
    }
    const pair = method.pair.trim().toLowerCase();
    if (!pair || pair === primary) {

        return true;
    }
    return ops.includes(pair);
}
