// docs/reference/quest-kits-and-room.md#drop-guard
import type { QuestModule } from './types.js';

const guarded = new Map<number, string>();

// Why: a bank visit can be undone by the banked-item draw, but a drop cannot, and some half-made quest items can't be bought back.

/** Registers ids that no other quest's drop-junk step may shed. */
export function protectFromDrop(quest: string, ids: readonly number[]): void {
    for (const id of ids) {
        if (id > 0) guarded.set(id, quest);
    }
}

/** Registers every module's `keepFromDrop`. */
export function guardModules(modules: readonly QuestModule[]): void {
    for (const module of modules) {
        if (module.keepFromDrop) protectFromDrop(module.record.id, module.keepFromDrop);
    }
}

/** The quest that guards this id from a drop, or null; a quest may still drop its own. */
export function dropProtected(id: number, self?: string): string | null {
    const owner = guarded.get(id);
    return owner === undefined || owner === self ? null : owner;
}

/** Test seam. */
export function clearDropGuard(): void {
    guarded.clear();
}
