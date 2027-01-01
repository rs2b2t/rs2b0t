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

    /** Raw catches this method produces, so batch drops only clear its own haul. */
    products: readonly string[];

    /** True when the method's server attempt script re-arms its hidden op chain after the fletch delay. */
    threeTickCompatible: boolean;

    /** Fresh animation that starts a 3-tick batch; delay 0 sends on the roll, more schedules roll tick. */
    threeTickAnchorAnim: number;

    /** Ticks from the fresh anchor animation to send the batch (0 = same tick). */
    threeTickAnchorDelay: number;
}

export const WHIRLPOOL_IDS: Set<number> = new Set([403, 404, 405, 406]);

const tool = (name: string): FishingGearPiece => ({ name, min: 1, restock: 1 });
const bait = (name: string, restock = 100): FishingGearPiece => ({ name, min: 1, restock });

export const FISHING_METHODS: FishingMethod[] = [
    {
        name: 'Small net — shrimp/anchovy',
        op: 'Net',
        pair: 'Bait',
        gear: [tool('Small fishing net')],
        products: ['Raw shrimps', 'Raw anchovies'],
        threeTickCompatible: false,
        threeTickAnchorAnim: 621,
        threeTickAnchorDelay: 3
    },
    {
        name: 'Bait rod — sardine/herring',
        op: 'Bait',
        pair: 'Net',
        gear: [tool('Fishing rod'), bait('Fishing bait')],
        products: ['Raw sardine', 'Raw herring'],
        threeTickCompatible: false,
        threeTickAnchorAnim: 622,
        threeTickAnchorDelay: 4
    },
    {
        name: 'Fly fishing — trout/salmon',
        op: 'Lure',
        pair: 'Bait',
        gear: [tool('Fly fishing rod'), bait('Feather')],
        products: ['Raw trout', 'Raw salmon'],
        threeTickCompatible: true,
        threeTickAnchorAnim: 623,
        threeTickAnchorDelay: 0
    },
    {
        name: 'Bait rod — pike',
        op: 'Bait',
        pair: 'Lure',
        gear: [tool('Fishing rod'), bait('Fishing bait')],
        products: ['Raw pike'],
        threeTickCompatible: true,
        threeTickAnchorAnim: 623,
        threeTickAnchorDelay: 0
    },
    {
        name: 'Big net — mackerel/cod/bass',
        op: 'Net',
        pair: 'Harpoon',
        gear: [tool('Big fishing net')],
        products: ['Raw mackerel', 'Raw cod', 'Raw bass'],
        threeTickCompatible: false,
        threeTickAnchorAnim: 620,
        threeTickAnchorDelay: 3
    },
    {
        name: 'Lobster cage — lobster',
        op: 'Cage',
        pair: 'Harpoon',
        gear: [tool('Lobster pot')],
        products: ['Raw lobster'],
        threeTickCompatible: false,
        threeTickAnchorAnim: 619,
        threeTickAnchorDelay: 3
    },
    {
        name: 'Harpoon — tuna/swordfish',
        op: 'Harpoon',
        pair: 'Cage',
        gear: [tool('Harpoon')],
        products: ['Raw tuna', 'Raw swordfish'],
        threeTickCompatible: true,
        threeTickAnchorAnim: 618,
        threeTickAnchorDelay: 0
    },
    {
        name: 'Harpoon — sharks',
        op: 'Harpoon',
        pair: 'Net',
        gear: [tool('Harpoon')],
        products: ['Raw shark'],
        threeTickCompatible: true,
        threeTickAnchorAnim: 618,
        threeTickAnchorDelay: 0
    },
    {
        name: 'Oily rod — lava eel',
        op: 'Bait',
        pair: '',
        gear: [tool('Oily fishing rod'), bait('Fishing bait')],
        products: ['Raw lava eel'],
        threeTickCompatible: true,
        threeTickAnchorAnim: 622,
        threeTickAnchorDelay: 3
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

export const FISHING_METHOD_OPTIONS = FISHING_METHODS.map(m => m.name);

export const THREE_TICK_FLY_GEAR: FishingGearPiece[] = [tool('Knife'), tool('Logs')];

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
