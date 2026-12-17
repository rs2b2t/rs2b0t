import { requiredThieving, targetSpot } from '../../api/thieving/targets.js';
import { ARDOUGNE_PICKPOCKET_TARGETS } from '../../data/pickpocketTargets.js';
import type { ActivityPlan, LevelerSnapshot } from './types.js';

export const KNIGHT = 'Knight of Ardougne';
const stages = ARDOUGNE_PICKPOCKET_TARGETS.filter(target => requiredThieving(target) <= requiredThieving(KNIGHT));
export const thievingMilestones = stages.slice(1).map(requiredThieving);

export function pickpocketPlan(s: LevelerSnapshot, objective: string, requested?: string): ActivityPlan {
    const target = requested ?? stages.findLast(name => requiredThieving(name) <= s.levels.thieving) ?? 'Man';
    return { id: 'pickpocket-' + target.toLowerCase().replaceAll(' ', '-'), label: 'Pickpocket ' + target,
        script: 'ArdyThiever', objective, settings: { thieveTarget: target, solveClues: false },
        travel: targetSpot(target).anchor, needs: [] };
}
