// docs/reference/quest-death-guard.md

/** Near-deaths in one fight step inside the window before its quest is held out of the queue. */
export const NEAR_DEATHS_TO_HOLD = 2;
export const NEAR_DEATH_WINDOW_MS = 24 * 60 * 60_000;
/** Why: a quest at its cap is held this long from the last near-death, doubled for each one past the cap, up to the window. */
export const NEAR_DEATH_HOLD_MS = 2 * 60 * 60_000;

/** When a step with these near-deaths (epoch ms) may run again, or null below its cap; `cap` 0 or absent is the default. */
export function nearDeathHoldUntil(marks: readonly number[], now: number, cap?: number): number | null {
    const limit = cap && cap > 0 ? cap : NEAR_DEATHS_TO_HOLD;
    const recent = marks.filter(at => at > now - NEAR_DEATH_WINDOW_MS);
    if (recent.length < limit) return null;
    let hold = NEAR_DEATH_HOLD_MS;
    for (let i = limit; i < recent.length && hold < NEAR_DEATH_WINDOW_MS; i++) hold *= 2;
    return Math.max(...recent) + Math.min(hold, NEAR_DEATH_WINDOW_MS);
}

interface NearDeathNote {
    /** Near-deaths in this step inside the window, this one included. */
    count: number;
    cap: number;
    /** When the quest may run again; null below the cap. */
    until: number | null;
}

/** Lost fights, teleports out and deaths per quest step, and the holds they put on their quests. */
export class NearDeathLedger {
    private readonly marks = new Map<string, number[]>();
    private readonly holds = new Map<string, number>();

    note(quest: string, step: string, now: number, cap?: number): NearDeathNote {
        const key = `${quest}|${step}`;
        const marks = [...(this.marks.get(key) ?? []).filter(at => at > now - NEAR_DEATH_WINDOW_MS), now];
        this.marks.set(key, marks);
        const until = nearDeathHoldUntil(marks, now, cap);
        if (until !== null) this.holds.set(quest, Math.max(until, this.holds.get(quest) ?? 0));
        return { count: marks.length, cap: cap && cap > 0 ? cap : NEAR_DEATHS_TO_HOLD, until };
    }

    /** Whether a quest is held out of the queue at `now`; an ended hold is forgotten. */
    held(quest: string, now: number): boolean {
        const until = this.holds.get(quest);
        if (until === undefined) return false;
        if (until > now) return true;
        this.holds.delete(quest);
        return false;
    }
}
