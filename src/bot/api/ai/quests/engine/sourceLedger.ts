// docs/reference/quest-sourcing.md#failed-sources

export type SourceKind = 'shop' | 'spawn' | 'gather' | 'earn' | 'prepare';

/** One way to get an item: `key` tells it from the item's other ways, `label` names it in a report. */
export interface ItemSource {
    item: string;
    kind: SourceKind;
    key: string;
    label: string;
}

// Why: one failure may be another player's doing, so a source gets a second try, while the host has already tried three times by itself.

/** Failures in a row before a source is passed over for the next one. */
const STRIKES: Readonly<Record<SourceKind, number>> = { shop: 2, spawn: 2, gather: 3, earn: 3, prepare: 1 };

// Why: shelves refill in minutes and spawns sooner, so a failure is worth remembering only that long.

/** How long a failed source is passed over, and how long its strikes count. */
const HOLD_MS: Readonly<Record<SourceKind, number>> = {
    shop: 10 * 60_000, spawn: 5 * 60_000, gather: 10 * 60_000, earn: 10 * 60_000, prepare: 20 * 60_000
};

interface Strikes { source: ItemSource; count: number; at: number }

/** Remembers which source of an item failed, so the next one is tried and the failure is forgotten in time. */
export class SourceLedger {
    private readonly strikes = new Map<string, Strikes>();

    private live(source: ItemSource, now: number): Strikes | null {
        const key = ledgerKey(source);
        const entry = this.strikes.get(key);
        if (!entry) return null;
        if (now - entry.at < HOLD_MS[entry.source.kind]) return entry;
        this.strikes.delete(key);
        return null;
    }

    /** Counts a failure; true when it uses the source up for now. */
    fail(source: ItemSource, now: number): boolean {
        const count = (this.live(source, now)?.count ?? 0) + 1;
        this.strikes.set(ledgerKey(source), { source, count, at: now });
        return count >= STRIKES[source.kind];
    }

    succeed(source: ItemSource): void {
        this.strikes.delete(ledgerKey(source));
    }

    spent(source: ItemSource, now: number): boolean {
        return (this.live(source, now)?.count ?? 0) >= STRIKES[source.kind];
    }

    /** The sources of an item that failed and are still held, in the order they failed. */
    tried(item: string, now: number): string[] {
        const wanted = item.toLowerCase();
        return [...this.strikes.values()]
            .filter(entry => entry.source.item.toLowerCase() === wanted && this.spent(entry.source, now))
            .map(entry => entry.source.label);
    }
}

function ledgerKey(source: ItemSource): string {
    return `${source.item.toLowerCase()}|${source.key}`;
}
