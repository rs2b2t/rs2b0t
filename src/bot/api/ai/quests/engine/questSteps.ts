import type { NpcStop } from '../exec/primitives.js';
import type { CustomStep, QuestSnapshot, QuestStep } from './types.js';

export function customStep(name: string, run: CustomStep['run']): CustomStep {
    return { kind: 'custom', name, run };
}

/** A leg that ends in a fight the account can lose. */
export function fightStep(name: string, run: CustomStep['run']): CustomStep {
    return { kind: 'custom', name, fight: true, run };
}

export function talkTo(stop: NpcStop): Extract<QuestStep, { kind: 'talk' }> {
    return { kind: 'talk', stop };
}

export function waitStep(reason: string): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason };
}

export function prepareItem(item: string, count = 1, reason = `gather ${item} for the quest`): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason, prepareItems: [{ item, count }] };
}

/** Coins, pack and bank together, a quest needs before its next step; the engine draws, earns or prepares them. */
export function needCoins(count: number, reason: string): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason, prepareItems: [{ item: 'Coins', count }] };
}

/** Levels the quest needs mid-way, trained by the host. */
export function needLevels(levels: Readonly<Record<string, number>>, reason: string): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason, prepareSkills: Object.entries(levels).map(([skill, level]) => ({ skill, level })) };
}

/** Nothing can move the quest on for now; `reason` names what it lacks. */
export function blockedStep(reason: string): Extract<QuestStep, { kind: 'wait' }> {
    return { kind: 'wait', reason, blocked: true };
}

export function waitForJournal() {
    return waitStep('quest journal not loaded');
}

export function journalStep(journal: QuestSnapshot['journal']): QuestStep | null {
    if (journal === 'complete') return { kind: 'done' };
    if (journal === 'unknown') return waitForJournal();
    return null;
}

export function decideJournalStage(
    snap: QuestSnapshot,
    decideStage: (snap: QuestSnapshot, stage: number) => QuestStep,
    missingStage = 'quest stage not readable'
): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;

    const stage = snap.progress?.stage ?? snap.stage;
    return stage === undefined ? waitStep(missingStage) : decideStage(snap, stage);
}
