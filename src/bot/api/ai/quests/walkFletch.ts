/**
 * Fletching on the walk between quest steps: which two parts to put together, and which to draw from the bank for it.
 *
 * Why: arrows and darts are made a set at a time in the tick of the use, with no delay, so a walk goes on under them. Cutting and stringing
 * bows do have a delay, so they are left out.
 */

interface Part {
    id: number;
    name: string;
}

export interface FletchRecipe {
    parts: readonly [Part, Part];
    product: Part;
    level: number;
    /** Made by one use. */
    set: number;
    /** Experience of one piece. */
    xp: number;
}

const SHAFT: Part = { id: 52, name: 'Arrow shaft' };
const HEADLESS: Part = { id: 53, name: 'Headless arrow' };
const FEATHER: Part = { id: 314, name: 'Feather' };

const arrow = (metal: string, tips: number, product: number, level: number, xp: number): FletchRecipe =>
    ({ parts: [{ id: tips, name: `${metal} arrowtips` }, HEADLESS], product: { id: product, name: `${metal} arrow` }, level, set: 15, xp });
const dart = (metal: string, tips: number, product: number, level: number, xp: number): FletchRecipe =>
    ({ parts: [{ id: tips, name: `${metal} dart tip` }, FEATHER], product: { id: product, name: `${metal} dart` }, level, set: 10, xp });

export const FLETCH_RECIPES: readonly FletchRecipe[] = [
    { parts: [FEATHER, SHAFT], product: HEADLESS, level: 1, set: 15, xp: 1 },
    arrow('Bronze', 39, 882, 1, 1.3),
    arrow('Iron', 40, 884, 15, 2.5),
    arrow('Steel', 41, 886, 30, 5),
    arrow('Mithril', 42, 888, 45, 7.5),
    arrow('Adamant', 43, 890, 60, 10),
    arrow('Rune', 44, 892, 75, 12.5),
    dart('Bronze', 819, 806, 1, 1.8),
    dart('Iron', 820, 807, 22, 3.8),
    dart('Steel', 821, 808, 37, 7.5),
    dart('Mithril', 822, 809, 52, 11.2),
    dart('Adamant', 823, 810, 67, 15),
    dart('Rune', 824, 811, 81, 18.8)
];

const PARTS = FLETCH_RECIPES.flatMap(r => [...r.parts, r.product]);
export const FLETCH_IDS: ReadonlySet<number> = new Set(PARTS.map(p => p.id));
export const FLETCH_NAMES: ReadonlySet<string> = new Set(PARTS.map(p => p.name.toLowerCase()));

/** Why: Entrana's monk refuses darts, Glarial's tomb and Thorvald refuse arrows, so these quests carry no parts at all. */
const NO_KIT_QUESTS: ReadonlySet<string> = new Set(['grail', 'hero', 'viking', 'waterfall', 'zanaris']);

/** Of each part, for one quest. */
export const KIT_MAX = 600;
/** Feathers left in the bank for the quests and the fishing that use them. */
export const FEATHERS_KEPT = 200;
/** Two parts and the product. */
export const KIT_SLOTS = 3;
/** Free slots a quest keeps after the kit. */
export const KIT_LEAVES = 8;

const perUse = (r: FletchRecipe): number => r.set * r.xp;

/** The recipe to use now with these stacks, null when none makes a full set. */
export function walkFletchUse(have: (id: number) => number, level: number, freeSlots: number): FletchRecipe | null {
    let best: FletchRecipe | null = null;
    for (const r of FLETCH_RECIPES) {
        if (r.level > level || r.parts.some(p => have(p.id) < r.set)) continue;
        // Why: a full pack refuses the set, unless the use empties a stack.
        if (freeSlots < 1 && have(r.product.id) === 0 && r.parts.every(p => have(p.id) > r.set)) continue;
        if (!best || perUse(r) > perUse(best)) best = r;
    }
    return best;
}

/** What to draw for the walks of one quest, empty when the bank or the pack has no room for it. */
export function walkFletchKit(quest: string, bank: ReadonlyMap<string, number>, level: number, freeSlots: number): { name: string; qty: number }[] {
    if (NO_KIT_QUESTS.has(quest) || freeSlots < KIT_SLOTS + KIT_LEAVES) return [];
    const spare = (p: Part): number => (bank.get(p.name.toLowerCase()) ?? 0) - (p.id === FEATHER.id ? FEATHERS_KEPT : 0);
    let best: { recipe: FletchRecipe; qty: number } | null = null;
    for (const recipe of FLETCH_RECIPES) {
        const qty = Math.min(KIT_MAX, ...recipe.parts.map(spare));
        if (recipe.level > level || qty < recipe.set) continue;
        if (!best || qty * recipe.xp > best.qty * best.recipe.xp) best = { recipe, qty };
    }
    return best ? best.recipe.parts.map(p => ({ name: p.name, qty: best.qty })) : [];
}
