// docs/reference/quest-fight-model.md

/** How long a fight runs before its pace is believed. */
export const RACE_WARMUP_MS = 20_000;
/** How long the foe's bar may sit still once a third of what the account can spend is gone. */
export const RACE_NO_PROGRESS_MS = 60_000;
/** The hitpoints and food must cover this many times the projected cost. */
export const RACE_MARGIN = 1.15;
/** Why: a big foe's first few hits are noise, so its pace counts after this long or this share of its bar. */
export const RACE_SETTLE_MS = 45_000;
export const RACE_SAMPLE_PERCENT = 15;

/** Koschei's fourth form: the trial is passed by losing, so no race is judged against it. */
const SCRIPTED_LOSSES: ReadonlySet<number> = new Set([1293]);

/** Whether the content scripts the fight against this npc id to be lost. */
export function scriptedLoss(npcId: number): boolean {
    return SCRIPTED_LOSSES.has(npcId);
}

/** Why: a bite landing in the same tick as a hit hides the hit, so the sum is a floor on the damage taken. */
export class FightRace {
    private startMs = -1;
    private hpPrev = 0;
    private lost = 0;

    /** Folds one poll in; HP 0 means not read yet. */
    observe(nowMs: number, hp: number): void {
        if (this.startMs < 0) this.startMs = nowMs;
        if (hp <= 0) return;
        if (this.hpPrev > 0 && hp < this.hpPrev) this.lost += this.hpPrev - hp;
        this.hpPrev = hp;
    }

    elapsedMs(nowMs: number): number {
        return this.startMs < 0 ? 0 : nowMs - this.startMs;
    }

    taken(): number {
        return this.lost;
    }
}

export interface RaceReading {
    elapsedMs: number;
    /** Hitpoints the account has lost since the fight began. */
    taken: number;
    /** The foe's bar as its last hitmark drew it; total 0 until one has landed. */
    foeHealth: number;
    foeTotal: number;
    hp: number;
    /** What the food still held restores in all. */
    foodHeal: number;
    /** The foe's hardest hit, kept back for the walk out; 0 when unknown. */
    peakHit: number;
}

const seconds = (ms: number): string => `${Math.round(ms / 1000)}s`;

/** Whether the fight so far says it is being lost, from its own pace and no model. */
export function raceLost(r: RaceReading): { lost: boolean; why: string } {
    const no = { lost: false, why: '' };
    if (r.elapsedMs < RACE_WARMUP_MS) return no;
    const reserve = Math.max(r.peakHit, 3);
    if (r.taken < reserve) return no;
    const pool = r.hp + r.foodHeal;
    const usable = pool - reserve;
    const progress = r.foeTotal > 0 ? r.foeTotal - r.foeHealth : 0;
    if (progress <= 0) {
        if (r.elapsedMs >= RACE_NO_PROGRESS_MS && r.taken * 3 >= pool) {
            return { lost: true, why: `${r.taken.toFixed(0)} hitpoints lost in ${seconds(r.elapsedMs)} and the target's health bar has not moved (the account has ${r.hp} hitpoints and food worth ${r.foodHeal} more)` };
        }
        return no;
    }
    const settled = r.elapsedMs >= RACE_SETTLE_MS || progress * 100 >= RACE_SAMPLE_PERCENT * r.foeTotal || r.taken * 2 >= usable;
    if (!settled) return no;
    const secs = r.elapsedMs / 1000;
    const cost = r.taken / secs * (r.foeHealth / (progress / secs));
    if (cost * RACE_MARGIN <= usable) return no;
    return {
        lost: true,
        why: `at this pace (${r.taken.toFixed(0)} hitpoints lost and ${progress} of the target's ${r.foeTotal} taken off in ${seconds(r.elapsedMs)}) the other ${r.foeHealth} cost about ${cost.toFixed(0)} more, and the account has ${r.hp} hitpoints and food worth ${r.foodHeal}`
    };
}
