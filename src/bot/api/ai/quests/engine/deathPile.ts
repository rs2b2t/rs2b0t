// docs/reference/quest-death-guard.md#the-dropped-pile
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import { ITEMS_BY_ID } from '../../../../data/itemIndex.js';
import { UNTRADEABLE_IDS } from '../../../../data/untradeable.js';
import { wildernessLevelAt } from '../../../../event/webwalk/wilderness.js';

// Why: `death.rs2` drops all but the three priciest items for `^lootdrop_duration`, 200 ticks, and what is still there after them is gone.

/** How long a death pile lies on the ground. */
export const PILE_MS = 120_000;

/** The longest path from the respawn that still leaves time to pick the pile up. */
export const PILE_PATH_TILES = 160;

/** What a pile without a quest item in it must be worth in coins to go back for. */
const PILE_WORTH = 500;

/** A death noticed later than this belongs to an older one. */
const FRESH_MS = 60_000;

const COINS_ID = 995;
const UNTRADEABLE: ReadonlySet<number> = new Set(UNTRADEABLE_IDS);

export interface PileItem {
    id: number;
    name: string | null;
    count: number;
}

/** Where the account stood when its hitpoints ran out, and what it carried and wore. */
export interface DeathPile {
    tile: WorldTile;
    at: number;
    pack: readonly PileItem[];
    worn: readonly PileItem[];
}

/**
 * Keeps the last moment before a death.
 * Why: the pack, the hitpoints and the tile all change in the tick that says the account died, while it lies at 0 for four ticks before.
 */
export class DeathWitness {
    private pile: DeathPile | null = null;

    /** Called every game tick; `read` is asked only while the account lies dead. */
    watch(hitpoints: number, now: number, read: () => Omit<DeathPile, 'at'> | null): void {
        if (hitpoints > 0) return;
        if (this.pile && now - this.pile.at < FRESH_MS) {
            this.pile = { ...this.pile, at: now };
            return;
        }
        const seen = read();
        if (seen) this.pile = { ...seen, at: now };
    }

    /** The pile of the last death, once. */
    take(now: number): DeathPile | null {
        const pile = this.pile;
        this.pile = null;
        return pile && now - pile.at < FRESH_MS ? pile : null;
    }
}

function worth(item: PileItem): number {
    return item.id === COINS_ID ? item.count : (ITEMS_BY_ID.get(item.id)?.cost ?? 0) * item.count;
}

/** What to pick up, the quest's own and other one-of-a-kind items first, then by value; empty when the pile is not worth the run. */
export function pileWanted(pile: DeathPile, kept: ReadonlyMap<number, number>, ownIds: readonly number[] = []): PileItem[] {
    const lost = new Map<number, PileItem>();
    for (const item of [...pile.pack, ...pile.worn]) {
        lost.set(item.id, { ...item, count: (lost.get(item.id)?.count ?? 0) + item.count });
    }
    const unique = (item: PileItem): boolean => UNTRADEABLE.has(item.id) || ownIds.includes(item.id);
    const wanted = [...lost.values()]
        .map(item => ({ ...item, count: item.count - (kept.get(item.id) ?? 0) }))
        .filter(item => item.count > 0 && (unique(item) || worth(item) > 0))
        .sort((a, b) => Number(unique(b)) - Number(unique(a)) || worth(b) - worth(a));
    const total = wanted.reduce((sum, item) => sum + worth(item), 0);
    return total >= PILE_WORTH || wanted.some(unique) ? wanted : [];
}

export interface PileRun {
    /** Deaths at this stage of the quest, this one included. */
    deaths: number;
    /** Tiles of path from the respawn, or null when no walk leads there. */
    pathTiles: number | null;
    /** The tile is one no walk leaves, such as an arena or a cave behind a rope. */
    enclosed: boolean;
}

/** Why the account must not go back for its pile, or null when it can. */
export function pileRefusal(pile: DeathPile, now: number, run: PileRun): string | null {
    if (run.deaths > 1) return 'it died there before';
    if (wildernessLevelAt(pile.tile) > 0) return 'it lies in the Wilderness';
    if (run.enclosed) return 'no walk leaves that place';
    if (run.pathTiles === null) return 'no walk leads back there';
    if (run.pathTiles > PILE_PATH_TILES) return `${run.pathTiles} tiles are too far for the two minutes it lies there`;
    return now - pile.at >= PILE_MS / 2 ? 'too much of its two minutes has gone' : null;
}
