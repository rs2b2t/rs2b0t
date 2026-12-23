import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { driveUntilHeld } from '#/bot/api/ai/quests/defs/digsite/common.js';
import { HC_STAGE, decide } from '#/bot/api/ai/quests/defs/hazeelcult.js';
import { driveThroughBoxes } from '#/bot/api/ai/quests/defs/upass/bridge.js';
import { talkUntil } from '#/bot/api/ai/quests/exec/legs.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

type Log = (m: string) => void;

const TICK_MS = 600;
const HERE = new Tile(2573, 3267, 1);
const OPTIONS = ['Have you any interesting news?', 'Do you know where I could find any treasure?'];

let clock: number;
let ticks: number;
let landsAt: number;
let said: string[];

const landed = (): boolean => ticks >= landsAt;
const log: Log = m => { said.push(m); };

const cupboard = { within: () => cupboard, where: () => cupboard, nearest: () => ({}) };

const restore = [
    // Why: every read moves the clock, so a loop that never waits runs into its deadline here instead of hanging the test.
    stubProps(performance, { now: () => (clock += 5) }),
    stubProps(Execution, {
        delayTicks: async (n: number): Promise<void> => { ticks += n; clock += n * TICK_MS; },
        delayUntil: async (cond: () => boolean): Promise<boolean> => cond()
    }),
    stubProps(reader, { modals: () => ({ main: -1, side: -1, chat: 1 }) }),
    stubProps(ChatDialog, { isOpen: () => true, canContinue: () => false, options: () => OPTIONS, texts: () => [] }),
    stubProps(Game, { tile: () => HERE }),
    stubProps(Locs, { query: () => cupboard as never }),
    stubProps(Quests, { status: () => (landed() ? 'complete' : 'inProgress') }),
    stubProps(Reach, { npcDialog: async () => 'done', locOp: async () => 'done' })
];
afterAll(() => { for (const undo of restore.reverse()) undo(); });

beforeEach(() => {
    clock = 0;
    ticks = 0;
    landsAt = Infinity;
    said = [];
});

function accuseJones(): Promise<boolean> {
    const step = decide({
        journal: 'inProgress',
        inv: new Map(),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 0,
        stage: HC_STAGE.RETURNED_ARMOUR,
        progress: { stage: HC_STAGE.RETURNED_ARMOUR, flags: new Set() },
        freeSlots: 28
    });
    if (step.kind !== 'custom') throw new Error(`expected the cupboard search, got ${step.kind}`);
    return step.run(log);
}

const DRIVERS: [string, () => Promise<boolean>][] = [
    ['talkUntil', () => talkUntil({ npc: 'Curator', anchor: HERE, leash: 6, prefer: [] }, [], landed, log)],
    ['the Digsite driveUntilHeld', () => driveUntilHeld(landed, [], log)],
    ['the Underground Pass driveThroughBoxes', () => driveThroughBoxes(landed, [], log)],
    ['the Hazeel Cult accusation', accuseJones]
];

describe('an option list nothing matches', () => {
    test.each(DRIVERS)('%s waits a tick per look and still sees the goal land', async (_name, drive) => {
        landsAt = 5;

        expect(await drive()).toBe(true);
        expect(ticks).toBe(5);
    });

    test.each(DRIVERS)('%s keeps its whole budget, a tick at a time', async (_name, drive) => {
        expect(await drive()).toBe(false);
        expect(ticks).toBeGreaterThan(40);
        // One line per tick, and the one `talkUntil` writes while it opens the conversation.
        expect(said.filter(line => line.startsWith('no preferred option')).length).toBeLessThanOrEqual(ticks + 1);
    });
});
