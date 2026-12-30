import { itemCounts, nameCounts } from '../../../../lib/questSteps.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

export interface ProgressSnapshotOptions {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    progress?: QuestSnapshot['progress'];
    inv?: string[];
    invIds?: number[];
    bank?: string[];
    bankKnown?: boolean;
}

export function progressSnapshot(options: ProgressSnapshotOptions, stage: number | undefined, flags?: string[]): QuestSnapshot {
    const fallback = stage === undefined ? undefined : { stage, flags: new Set(flags) };
    const progress = 'progress' in options ? options.progress : fallback;
    return {
        journal: options.journal ?? 'inProgress',
        inv: nameCounts(options.inv ?? []),
        invIds: itemCounts(options.invIds ?? []),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage: progress?.stage,
        progress,
        bank: nameCounts(options.bank ?? []),
        bankKnown: options.bankKnown ?? true,
        freeSlots: 28
    };
}
