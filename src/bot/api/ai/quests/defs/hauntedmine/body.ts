import { actions } from '../../../../../adapter/ClientAdapter.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { FreeHold } from '../../../../prayer/freeHold.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { PRAYER_DOSES } from '../horror/prayer.js';
import { HM_LEVEL } from './areas.js';

type Log = (m: string) => void;

/** The foods the quest carries and eats, best first; a cake is three bites. */
export const HM_FOODS: readonly { id: number; name: string; bites: number }[] = [
    { id: 385, name: 'Shark', bites: 1 }, { id: 373, name: 'Swordfish', bites: 1 }, { id: 379, name: 'Lobster', bites: 1 },
    { id: 365, name: 'Bass', bites: 1 }, { id: 361, name: 'Tuna', bites: 1 }, { id: 329, name: 'Salmon', bites: 1 },
    { id: 1891, name: 'Cake', bites: 3 }, { id: 1893, name: '2/3 cake', bites: 2 }, { id: 1895, name: 'Slice of cake', bites: 1 },
    { id: 333, name: 'Trout', bites: 1 }, { id: 2309, name: 'Bread', bites: 1 }, { id: 2142, name: 'Cooked meat', bites: 1 }
];

export const HM_FOOD_IDS: readonly number[] = HM_FOODS.map(f => f.id);

/** Each bite's heal, best first, from a pack by id. */
export function bitesOf(pack: ReadonlyMap<number, number> | undefined): number[] {
    const out: number[] = [];
    for (const food of HM_FOODS) {
        const n = (pack?.get(food.id) ?? 0) * food.bites;
        const heal = foodHealAmount(food.name);
        for (let i = 0; i < n; i++) out.push(heal);
    }
    return out;
}

export function packIds(): Map<number, number> {
    const out = new Map<number, number>();
    for (const item of Inventory.items()) out.set(item.id, (out.get(item.id) ?? 0) + item.count);
    return out;
}

export function hitpoints(): { hp: number; max: number } {
    return { hp: Skills.effective('hitpoints'), max: Skills.level('hitpoints') };
}

/** Eats the best food once when at or under `line`; true when a bite was taken. */
export async function eatAt(line: number): Promise<boolean> {
    const { hp } = hitpoints();
    if (hp <= 0 || hp > line) return false;
    for (const food of HM_FOODS) {
        const item = Inventory.items().find(i => i.id === food.id);
        if (!item) continue;
        const before = Inventory.countById(food.id);
        if (!(await item.interact('Eat'))) return false;
        await Execution.delayUntil(() => Inventory.countById(food.id) < before || hitpoints().hp > hp, 1800);
        return true;
    }
    return false;
}

// Why: an account the carts push about leaves while it still has food rather than eat the last of it on the track.

/** A walk's floor: at half the hitpoints or under with two bites or fewer left, the leg stops. */
export function legFloor(log: Log): boolean {
    const { hp, max } = hitpoints();
    if (max <= 0 || hp * 2 > max) return true;
    if (bitesOf(packIds()).length > 2) return true;
    log(`hauntedmine: ${hp}/${max} hitpoints with two bites or fewer left: the leg stops here`);
    return false;
}

/** Run on, after waiting a bounded while for `floor` energy. */
export async function runOn(floor = 0): Promise<void> {
    if (floor > 0) await Execution.delayUntil(() => Game.energy() >= floor, 240_000);
    if (!Game.runEnabled()) {
        actions.setRun(true);
        await Execution.delayUntil(() => Game.runEnabled(), 1200);
    }
}

export const PROTECT_MISSILES = 'protect from missiles';

export function canPray(): boolean {
    return Prayer.max() >= HM_LEVEL.PROTECT;
}

/** Protect from Missiles is up. */
export const protectedNow = (): boolean => FreeHold.up(PROTECT_MISSILES);

/** Protect from Missiles on when it can be prayed; true when it is on. */
export async function protect(): Promise<boolean> {
    if (protectedNow()) return true;
    if (!canPray() || Prayer.points() < 1) return false;
    return Prayer.set(PROTECT_MISSILES, true);
}

/** A prayer potion when the bar is at or under a quarter of the level, never under 8. */
export async function topUpPrayer(): Promise<boolean> {
    if (!canPray() || Prayer.points() > Math.max(8, Math.floor(Prayer.max() / 4))) return false;
    for (const dose of [...PRAYER_DOSES].reverse()) {
        const item = Inventory.items().find(i => i.id === dose.id);
        if (item) return item.interact('Drink');
    }
    return false;
}
