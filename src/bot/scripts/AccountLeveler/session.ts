import { restCourse, RESTING_COURSES } from './agility.js';
import type { ActivityPlan, SessionMemory } from './types.js';

export function usesActivityCooldown(plan: ActivityPlan): boolean { return plan.objective === 'economy' || plan.combat === true || !!plan.quest || plan.script === 'ReclaimLawTalisman' || plan.script === 'RoguesPurse' || plan.script === 'RangingGuild' || RESTING_COURSES.has(plan.id) || plan.id.startsWith('stock-super-'); }

export class LevelerSession {
    plan: ActivityPlan | null = null;
    remainingMs = 0;
    private progress = '';
    private progressAt = 0;
    private sampledAt: number | null = null;
    private failures: Record<string, number> = {};

    constructor(readonly memory: SessionMemory) {}

    start(plan: ActivityPlan, now: number): void {
        this.plan = plan;
        this.memory.objective = plan.objective;
        this.memory.attempted[plan.objective] = now;
        this.remainingMs = 10 * 60 * 60_000;
        this.resetProgress(now);
        this.sampledAt = null;
    }

    resetProgress(now: number): void {
        this.progressAt = now;
        this.progress = '';
    }

    observe(signature: string, now: number): boolean {
        if (signature === this.progress) return false;
        const changed = this.progress !== '';
        this.progress = signature;
        this.progressAt = now;
        return changed;
    }

    stalled(now: number, timeout = 180000): boolean { return now - this.progressAt > timeout; }

    excludeHold(now: number, heldMs: number): void {
        this.progressAt = Math.min(now, this.progressAt + heldMs);
    }

    work(elapsedMs: number): void { this.remainingMs -= Math.max(0, elapsedMs); }

    sampleWork(now: number, training: boolean): void {
        if (this.plan && training && this.sampledAt !== null) this.work(Math.min(2000, now - this.sampledAt));
        this.sampledAt = now;
    }

    resupply(now: number): void {
        const plan = this.plan;
        if (!plan) return;
        this.memory.objective = plan.objective;
        this.memory.attempted[plan.objective] = now;
        delete this.failures[plan.id];
        this.plan = null;
    }

    failure(now: number): 'reset' | 'rotate' {
        const plan = this.plan;
        if (!plan) return 'reset';
        const count = (this.failures[plan.id] ?? 0) + 1;
        this.failures[plan.id] = count;
        if (!usesActivityCooldown(plan)) {
            if (count < 3) return 'reset';
            delete this.failures[plan.id];
            this.plan = null;
            return 'rotate';
        }
        if (count === 1) return 'reset';
        this.rest(plan, now);
        this.memory.objective = null;
        this.plan = null;
        return 'rotate';
    }

    rest(plan: ActivityPlan, now: number): void {
        if (!restCourse(plan, this.memory, now)) this.memory.cooldowns[plan.id] = now + 15 * 60000;
    }

    death(now: number): 'reset' | 'rotate' {
        this.memory.deaths++;
        if (this.plan?.deathWalk) {
            this.resupply(now);
            return 'reset';
        }
        return this.failure(now);
    }

    complete(now: number, objectiveMet: boolean): void {
        const plan = this.plan;
        if (!plan) return;
        this.memory.recent = [...this.memory.recent, plan.id].slice(-6);
        this.memory.attempted[plan.objective] = now;
        this.memory.objective = objectiveMet && (plan.output || plan.quest || plan.prerequisiteLevels) ? plan.objective : null;
        delete this.failures[plan.id];
        this.plan = null;
    }
}
