import { journalStep, talkTo } from '../engine/questSteps.js';
import Tile from '../../../../geometry/Tile.js';
import type { NpcStop } from '../exec/primitives.js';
import { buyWool, gatherWool, type WoolSites } from '../exec/wool.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';

const FRED: NpcStop = {
    npc: 'Fred the Farmer', anchor: new Tile(3189, 3273, 0), leash: 6,
    prefer: ["I'm looking for a quest.", 'Yes okay. I can do that.']
};
const BALLS_NEEDED = 20;

const SITES: WoolSites = {
    pen: new Tile(3197, 3266, 0),
    wheelStand: new Tile(3209, 3213, 1),
    shearsSpawn: new Tile(3152, 3306, 0),
    spinLabel: 'spin wool at Lumbridge Castle'
};

export function gatherBalls(snap: QuestSnapshot, need: number): QuestStep {
    const buy = buyWool(snap, need, SITES.pen);
    if (buy) {
        return (snap.freeSlots ?? need) < need
            ? { kind: 'deposit', keep: ['coins', 'ball of wool', 'shears'], reason: `room for ${need} balls of wool` }
            : buy;
    }
    return gatherWool(snap, need, SITES);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkTo(FRED); }
    if ((snap.inv.get('ball of wool') ?? 0) > 0) {
        return talkTo(FRED);
    }
    return gatherBalls(snap, BALLS_NEEDED);
}

export const sheepshearer: QuestModule = {
    record: questRecord('sheep'),
    bank: 'nearest',
    coinFloat: 0,
    tools: ['shears', 'wool', 'coins'],
    gather: { 'ball of wool': gatherBalls },
    decide
};
