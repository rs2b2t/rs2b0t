// Why: the solver reports the reason and abandons instead of walking until the navigator gives up.
// Why: the audit allowlists these instead of counting them as findings.
// Why: a clue belongs here only when a quest seals its destination; awkward walks don't count.
// Why: the journal is read at solve time, so an account that has finished the quest walks the clue instead of abandoning it.
// @see docs/reference/clues-gates.md#gated-clues

import type { QuestStatus } from '#/bot/api/ui/questlog/Quests.js';

export interface ClueGate {
    /** Quest-list display name, as `Quests.status` matches it. */
    quest: string;
    minStatus?: 'started' | 'complete';
    /** What the quest is holding shut. */
    reason: string;
}

/** Clues whose destination a quest seals off. */
export const CLUE_GATES: Record<number, ClueGate> = {
    2811: { quest: 'Waterfall Quest', minStatus: 'started', reason: 'start Waterfall Quest to board the Baxtorian log raft' },
    2815: { quest: 'Dragon Slayer', reason: 'dig site is on Crandor' },
    3582: { quest: 'Priest in Peril', reason: 'Morytania dig site is beyond the Salve barrier' },
    3584: { quest: 'Priest in Peril', reason: 'Mort Myre dig site is beyond the Salve barrier' },
    3614: { quest: 'Priest in Peril', reason: 'Ulizius is beyond the Salve barrier' },
    3615: { quest: 'Priest in Peril', reason: 'Roavar is beyond the Salve barrier' },
    // Isafdar and the elf camp open at Regicide; the seams themselves are REGICIDE_SEAMS, which the baked nav pack still doesn't carry.
    3564: { quest: 'Regicide', reason: 'Lord Iorwerth is in the elf camp' },
    3560: { quest: 'Regicide', reason: 'dig site is in Isafdar' },
    3562: { quest: 'Regicide', reason: 'dig site is in Isafdar' }
};

export function meetsClueQuest(id: number, quest: string, status: QuestStatus): boolean {
    const gate = CLUE_GATES[id];
    return status === 'complete' || (status === 'inProgress' && gate?.quest === quest && gate.minStatus === 'started');
}

export function clueGate(id: number, status: (quest: string) => QuestStatus): string | null {
    const gate = CLUE_GATES[id];
    if (gate === undefined) {
        return null;
    }
    const journal = status(gate.quest);
    return meetsClueQuest(id, gate.quest, journal) ? null : `${gate.reason} (${gate.quest} reads ${journal})`;
}
