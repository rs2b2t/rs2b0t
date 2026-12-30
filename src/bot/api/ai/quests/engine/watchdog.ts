import type { QuestSnapshot } from './types.js';

export const NO_PROGRESS_WARN = 3;
export const NO_PROGRESS_PARK = 8;

/** The pack and the worn gear, which only a finished action changes. */
export function carriedSignature(snap: QuestSnapshot): string {
    const items = [...snap.inv.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([n, c]) => `${n}:${c}`);
    const itemIds = [...(snap.invIds?.entries() ?? [])].sort(([a], [b]) => a - b).map(([id, c]) => `${id}:${c}`);
    const worn = [...snap.worn].sort().join(',');
    const wornIds = [...(snap.wornIds ?? [])].sort((a, b) => a - b).join(',');
    return `inv:${items.join(',')}|invIds:${itemIds.join(',')}|worn:${worn}|wornIds:${wornIds}`;
}

export function progressSignature(snap: QuestSnapshot): string {
    const tile = snap.tile ? `${snap.tile.x},${snap.tile.z},${snap.tile.level}` : '?';
    // Why: journal sub-progress counts as progress, since reading a scroll or searching a lock moves nothing else.
    // Why: without it such a step burns the no-progress budget on its way to being parked.
    const flags = [...(snap.progress?.flags ?? [])].sort().join(',');
    return `${snap.journal}|stage:${snap.stage ?? '?'}|flags:${flags}|tile:${tile}|${carriedSignature(snap)}|combatXp:${snap.combatXp ?? 0}`;
}

export class ProgressWatchdog {
    private last = '';
    private count = 0;

    note(signature: string): number {
        if (signature !== this.last) {
            this.last = signature;
            this.count = 0;
        } else {
            this.count++;
        }
        return this.count;
    }

    noteFailure(before: string, after: string): number {
        if (before !== this.last) {
            this.count = 0;
        }
        this.last = after;
        this.count = before === after ? this.count + 1 : 0;
        return this.count;
    }

    reset(): void {
        this.last = '';
        this.count = 0;
    }
}
