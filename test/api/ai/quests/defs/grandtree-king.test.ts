import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { decide } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { GT_STAGE, NARNODE, NARNODE_UNDER } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { talkThrough } from '#/bot/api/ai/quests/exec/primitives.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { itemCounts } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TICK = 600;
/** king_narnode.rs2 at the demon's stage: how long the chat is shut before each speech. */
const SPEECHES = [0, 0, 1, 7, 5, 0, 0, 0].map(ticks => ticks * TICK);

let now: number;
let read: number;
let shownAt: number;

const open = () => read < SPEECHES.length && now >= shownAt;
const restores = [
    stubProps(EventSignal, { pending: () => false }),
    stubProps(ChatDialog, {
        isOpen: open,
        canContinue: open,
        options: () => [],
        continue: async () => {
            read++;
            shownAt = now + (SPEECHES[read] ?? 0);
            return true;
        }
    }),
    stubProps(Execution, {
        delayTicks: async (ticks: number) => { now += ticks * TICK; },
        delayUntil: async (cond: () => boolean, timeoutMs = 0) => {
            const end = now + timeoutMs;
            while (!cond() && now < end) now += 20;
            return cond();
        }
    })
];
afterAll(() => restores.forEach(restore => restore()));
beforeEach(() => { now = 0; read = 0; shownAt = 0; });

const afterDemon: QuestSnapshot = {
    journal: 'inProgress', inv: new Map(), invIds: itemCounts([]), worn: new Set(), noProgress: 0, bankCoins: 0,
    bank: new Map(), bankIds: new Map(), bankKnown: true, stage: GT_STAGE.DEFEATED_BLACK_DEMON,
    tile: { x: 2464, z: 9890, level: 0 }, freeSlots: 20
};

describe('The Grand Tree: the King after the Black Demon', () => {
    test('is heard out through both of his silences, so the quest moves in one talk', async () => {
        const step = decide(afterDemon);
        if (step.kind !== 'talk') throw new Error(`expected a talk, got ${step.kind}`);

        expect(await talkThrough(step.stop.npc, step.stop.prefer, () => {}, step.stop.gapMs)).toBe(true);
        expect(read).toBe(SPEECHES.length);
    });

    test('is the only King who is waited on: upstairs a talk ends as soon as it did', () => {
        expect(NARNODE_UNDER.gapMs).toBeGreaterThan(7 * TICK);
        expect(NARNODE.gapMs).toBeUndefined();
    });
});
