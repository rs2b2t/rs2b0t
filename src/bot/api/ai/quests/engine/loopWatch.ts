// docs/reference/quest-stuck.md#loops

/** Times one state comes round, and for how long, before the rounds count as a loop. */
export const LOOP_ROUNDS = 20;
export const LOOP_MS = 10 * 60_000;

/** How long one stage may go on with only combat experience to show for it. */
export const GRIND_MS = 90 * 60_000;

/** States remembered at one stage; past it the watch starts over, which only delays a verdict. */
const MAX_STATES = 20_000;

interface Rounds { count: number; since: number }

/** A 32-bit FNV-1a hash, so a state that lists a full bank is remembered as one number. */
function hash(text: string): number {
    let value = 2166136261;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return value >>> 0;
}

/**
 * Notices a quest going round in circles.
 * Why: every step of a circle works and moves something, so a watchdog that waits for nothing to change never sees it.
 */
export class LoopWatch {
    private stage = '';
    private readonly seen = new Map<number, Rounds>();

    /** Notes one decision; why it is a loop, or null. `state` is the step with the pack, the worn set and the bank. */
    note(stage: string, state: string, combatXp: number, now: number): string | null {
        if (stage !== this.stage || this.seen.size >= MAX_STATES) {
            this.stage = stage;
            this.seen.clear();
        }
        return this.verdict(`${combatXp}|${state}`, now, LOOP_MS, 'the same steps') ?? this.verdict(`grind|${state}`, now, GRIND_MS, 'the same fight');
    }

    reset(): void {
        this.stage = '';
        this.seen.clear();
    }

    private verdict(state: string, now: number, limit: number, what: string): string | null {
        const key = hash(state);
        const rounds = this.seen.get(key) ?? { count: 0, since: now };
        rounds.count++;
        this.seen.set(key, rounds);
        const lasted = now - rounds.since;
        return rounds.count >= LOOP_ROUNDS && lasted >= limit
            ? `${what} came round ${rounds.count} times in ${Math.round(lasted / 60_000)} minutes without moving the quest on` : null;
    }
}
