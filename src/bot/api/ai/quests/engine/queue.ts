import { buildExperienceThresholds } from '#/shared/experience.js';
import type { PlayerState, QuestEligibility, QuestRecord } from '../types.js';

const XP_THRESHOLDS = buildExperienceThresholds();
const xpAtLevel = (level: number): number => XP_THRESHOLDS[level - 2] ?? 0;

export type QueueStatus = 'DONE' | 'RUNNING' | 'READY' | 'PARKED' | 'BLOCKED' | 'UNKNOWN';

export interface QueueRow {
    id: string;
    name: string;
    status: QueueStatus;
    reasons: string[];
}

export function nextQuest(
    order: string[],
    picked: Set<string>,
    elig: Map<string, QuestEligibility>,
    parked: Set<string>,
    invited?: (id: string) => boolean
): string | null {
    const ready = order.filter(id => picked.has(id) && elig.get(id)?.status === 'READY');
    const partnerQuest = invited && ready.find(invited);
    if (partnerQuest) return partnerQuest;
    return ready.find(id => !parked.has(id)) ?? ready[0] ?? null;
}

/** Experience the account still has to train before it meets the quest's own skill levels. */
export function trainingShort(record: QuestRecord, player: PlayerState): number {
    return (record.requirements.skills ?? []).reduce((sum, { skill, level }) =>
        sum + Math.max(0, xpAtLevel(level) - xpAtLevel(player.skillLevels.get(skill) ?? 1)), 0);
}

// Why: a quest's reward is often the training for a later one. In list order a new account trained 31,000 experience for Lost City while the Tourist Trap lacked 1,150 in Fletching and pays 9,300 in Agility, which opens The Grand Tree and Watchtower.
/** The quest to prepare when none is ready: the one that needs the least training, the first in the order among equals. */
export function nextToPrepare(
    order: string[],
    record: (id: string) => QuestRecord | undefined,
    player: PlayerState,
    canPrepare: (id: string) => boolean
): string | null {
    let best: { id: string; short: number } | null = null;
    for (const id of order) {
        const r = record(id);
        if (!r || !canPrepare(id)) continue;
        const short = trainingShort(r, player);
        if (best === null || short < best.short) best = { id, short };
    }
    return best?.id ?? null;
}

export function queueRows(
    order: string[],
    picked: Set<string>,
    elig: Map<string, QuestEligibility>,
    parked: Set<string>,
    runningId: string | null
): QueueRow[] {
    return order.filter(id => picked.has(id)).map(id => {
        const el = elig.get(id);
        if (id === runningId) {
            return { id, name: el?.name ?? id, status: 'RUNNING', reasons: [] };
        }
        if (!el) {
            return { id, name: id, status: 'UNKNOWN', reasons: ['eligibility not evaluated yet'] };
        }
        if (parked.has(id) && el.status === 'READY') {
            return { id, name: el.name, status: 'PARKED', reasons: ['no progress — parked'] };
        }
        return { id, name: el.name, status: el.status, reasons: el.reasons };
    });
}
