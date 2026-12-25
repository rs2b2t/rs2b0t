import { afterEach, beforeEach, expect, test } from 'bun:test';

import { DIG_ID, DIG_ZONE } from '#/bot/api/ai/quests/defs/digsite/areas.js';
import { digUntil } from '#/bot/api/ai/quests/defs/digsite/supplies.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

let digs: number;
let ticks: number;
let said: string[];
/** What the site answers the nth dig with. */
let answer: (dig: number) => string[];
let restores: (() => void)[];

beforeEach(() => {
    digs = 0;
    ticks = 0;
    said = [];
    answer = () => ['You dig through the earth...', 'You find nothing.'];
    const trowel = {
        id: DIG_ID.TROWEL,
        name: 'Trowel',
        useOn: async () => {
            digs++;
            said = answer(digs);
            return true;
        }
    };
    const soil = { tile: () => DIG_ZONE.LEVEL3.stand };
    const query = { where: () => query, within: () => query, nearest: () => soil };
    restores = [
        stubProps(Game, { tile: () => DIG_ZONE.LEVEL3.stand }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Inventory, { items: () => [trowel], free: () => 20 } as never),
        stubProps(Locs, { query: () => query } as never),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] } as never),
        stubProps(Modals, { isOpen: () => false, closeIfOpen: async () => {} } as never),
        stubProps(GameMessages, {
            mark: () => { said = []; return 0; },
            since: () => said.map(text => ({ text })),
            sawSince: (_mark: number, pattern: RegExp) => said.some(text => pattern.test(text))
        } as never),
        stubProps(Execution, {
            delayTicks: async (n: number) => { ticks += n; return true; },
            delayUntil: async (check: () => boolean) => check()
        } as never)
    ];
});

afterEach(() => {
    for (const restore of restores.reverse()) restore();
});

test('twenty digs on one tile wait for the scene once, not twenty times', async () => {
    expect(await digUntil(DIG_ZONE.LEVEL3, () => digs >= 20, () => {})).toBe(true);
    expect(digs).toBe(20);
    // Two ticks to settle, then one after every dig.
    expect(ticks).toBe(2 + 20);
});

test('a dig the site did not answer settles again, and three of them still end the step', async () => {
    answer = dig => (dig === 1 ? ['You dig through the earth...', 'You find nothing.'] : ['Nothing interesting happens.']);
    expect(await digUntil(DIG_ZONE.LEVEL3, () => false, () => {})).toBe(false);
    expect(digs).toBe(4);
    // The first dig settles; the second goes out at once; the third and fourth follow a refusal.
    expect(ticks).toBe(3 * 2 + 3);
});
