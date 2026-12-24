import { eligibleItems } from '../../data/eligibleItems.js';
import { GEMS, type GemDef } from '../../data/gems.js';

export { GEMS, gemByCutId, gemById, gemByUncutId, type GemDef } from '../../data/gems.js';

export const CHISEL_ID = 1755;
export const CRUSHED_GEMSTONE_ID = 1633;
export const GEM_OPTIONS = GEMS.map(g => g.name);

// Why: the list comes back lowest-level first, so cheap XP precedes expensive.

/** The gems the player can cut this run: those Crafting allows, restricted to `selected` when non-empty. */
export function eligibleGems(craftingLevel: number, selected: readonly string[]): GemDef[] {
    return eligibleItems(GEMS, craftingLevel, selected);
}

/** Why: a bank list can be stale right after opening or a level-up, so a gem is only retired after three settled checks in a row show no stock. */
export const EMPTY_CONFIRMATIONS = 3;

/** Tracks consecutive ready-bank checks with no stock for each gem; three in a row confirms it empty. */
export class EmptyConfirmations {
    private readonly misses = new Map<string, number>();
    private readonly confirmed = new Set<string>();

    constructor(private readonly needed: number = EMPTY_CONFIRMATIONS) {}

    /** Record one settled check where the gem was absent; returns the streak length. */
    miss(key: string): number {
        const streak = (this.misses.get(key) ?? 0) + 1;
        this.misses.set(key, streak);
        if (streak >= this.needed) {
            this.confirmed.add(key);
        }
        return streak;
    }

    /** Stock was seen or withdrawn: the miss streak resets, but a confirmation stands. */
    present(key: string): void {
        this.misses.delete(key);
    }

    streak(key: string): number {
        return this.misses.get(key) ?? 0;
    }

    isConfirmed(key: string): boolean {
        return this.confirmed.has(key);
    }
}

/** 1-based button op index matching `pattern`, or -1. */
export function opIndex(ops: readonly (string | null)[], pattern: RegExp): number {
    for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op !== null && pattern.test(op)) {
            return i + 1;
        }
    }
    return -1;
}
