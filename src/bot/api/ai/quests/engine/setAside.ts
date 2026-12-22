// docs/reference/quest-stuck.md#set-aside
const MINUTE = 60_000;

/** How long a quest that gave up is left before each further try; after the last it stays out for the session. */
export const RETRY_WAITS_MS: readonly number[] = [5 * MINUTE, 15 * MINUTE, 45 * MINUTE];

export interface Retry { id: string; at: number }

interface Aside {
    tries: number;
    /** When the quest is tried again; Infinity once its tries are used up. */
    until: number;
    lifted: boolean;
}

/** The quests the engine gave up on for now, and when each is tried again. */
export class SetAsideLedger {
    private readonly asides = new Map<string, Aside>();

    /**
     * Counts a give-up; the time of the next try, or null when there is none left.
     * Why: a quest that killed the account gets one more try after the longest wait, as each death costs the pack.
     */
    note(id: string, now: number, deadly = false): number | null {
        const last = RETRY_WAITS_MS.length - 1;
        const done = this.asides.get(id)?.tries ?? 0;
        const tries = deadly && done < last ? last : done;
        const wait = RETRY_WAITS_MS[tries];
        const until = wait === undefined ? Infinity : now + wait;
        this.asides.set(id, { tries: tries + 1, until, lifted: false });
        return wait === undefined ? null : until;
    }

    /** When a quest set aside is tried again; null for one that is not set aside or has no try left. */
    retryAt(id: string): number | null {
        const aside = this.asides.get(id);
        return aside && !aside.lifted && Number.isFinite(aside.until) ? aside.until : null;
    }

    /** The quest that is tried again first among some, or null when none of them is. */
    soonest(ids: Iterable<string>): Retry | null {
        let first: Retry | null = null;
        for (const id of ids) {
            const at = this.retryAt(id);
            if (at !== null && (first === null || at < first.at)) first = { id, at };
        }
        return first;
    }

    /** Lifts the quests whose wait is over; each is returned once and keeps its count of tries. */
    due(now: number): string[] {
        const ids = [...this.asides].filter(([, aside]) => !aside.lifted && aside.until <= now).map(([id]) => id);
        for (const id of ids) this.asides.get(id)!.lifted = true;
        return ids;
    }

    /** The quest moved on, so its earlier give-ups say nothing about the next stage. */
    forget(id: string): void {
        this.asides.delete(id);
    }
}
