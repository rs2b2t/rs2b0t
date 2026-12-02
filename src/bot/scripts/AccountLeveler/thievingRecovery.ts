import { requiredThieving, targetSpot } from '../../api/thieving/targets.js';
import { ARDOUGNE_PICKPOCKET_TARGETS } from '../../data/pickpocketTargets.js';
import type { ActivityPlan, LevelerSnapshot } from './types.js';

export const KNIGHT = 'Knight of Ardougne';
export const REFILL_BELOW = 100_000;
export const RECOVERY_GOAL = 1_000_000;

export interface ThievingRecovery {
    basis: 'bank';
    resume: string | null;
}

const stages = ARDOUGNE_PICKPOCKET_TARGETS.filter(target => requiredThieving(target) <= requiredThieving(KNIGHT));
export const thievingMilestones = stages.slice(1).map(requiredThieving);

export function pickpocketPlan(s: LevelerSnapshot, objective: string, requested?: string): ActivityPlan {
    const target = requested ?? stages.findLast(name => requiredThieving(name) <= s.levels.thieving) ?? 'Man';
    return { id: 'pickpocket-' + target.toLowerCase().replaceAll(' ', '-'), label: 'Pickpocket ' + target,
        script: 'ArdyThiever', objective, settings: { thieveTarget: target, solveClues: false },
        travel: targetSpot(target).anchor, needs: [] };
}

export function recoveryPlan(s: LevelerSnapshot, banked: number): ActivityPlan {
    const plan = pickpocketPlan(s, 'thieving');
    const next = thievingMilestones.find(level => level > s.levels.thieving);
    return { ...plan, label: next ? `${plan.label} to Thieving ${next}` : `${plan.label} (${banked.toLocaleString()} / 1,000,000 GP banked)`,
        prerequisiteLevels: next ? { thieving: next } : undefined };
}
