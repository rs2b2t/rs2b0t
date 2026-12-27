import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests, type QuestStatus } from '../../../ui/questlog/Quests.js';
import { BARCRAWL_CARD } from './BarcrawlLogic.js';

export const BARCRAWL_QUEST = "Alfred Grimhand's Barcrawl";

// Why: the barcrawl has no row in the quest list and `%barcrawl` is not on the wire, so the gate guard's greeting is the only proof that it is done.
// Why: the answer is kept for each character, because asking again costs a walk to the outpost.

/** What the guard told each character this session, for when storage is unavailable. */
const told = new Set<string>();

function storageKey(): string | null {
    const name = Game.myName()?.trim().toLowerCase();
    return name ? `rs2b0t:barcrawl:${name}:done` : null;
}

/** Remember that the outpost guard lets this character through. */
export function noteBarcrawlDone(): void {
    const key = storageKey();
    if (!key) {
        return;
    }
    told.add(key);
    try {
        globalThis.localStorage?.setItem(key, '1');
    } catch {
        // Why: a full or closed store still leaves the answer for this session.
    }
}

function rememberedDone(): boolean {
    const key = storageKey();
    if (!key) {
        return false;
    }
    if (told.has(key)) {
        return true;
    }
    try {
        return globalThis.localStorage?.getItem(key) === '1';
    } catch {
        return false;
    }
}

/** How the barcrawl stands, from what the guard said, the card in the pack, or a finished quest that needed the open gate. */
export function barcrawlStatus(): QuestStatus {
    // Why: one of the scorpions sits behind the outpost gate, so a finished Scorpion Catcher proves the crawl.
    if (rememberedDone() || Quests.status('Scorpion Catcher') === 'complete') {
        return 'complete';
    }
    return Inventory.count(BARCRAWL_CARD) > 0 ? 'inProgress' : 'notStarted';
}
