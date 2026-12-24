import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { KS_ID } from '#/bot/api/ai/quests/defs/knightssword/areas.js';
import { pie } from '#/bot/api/ai/quests/defs/knightssword/supplies.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { COINS, knightsSwordSnapshot } from './knightssword-snapshot.fixture.js';

let clock: number;
let uses: number;
let dough: number;
let menu: boolean;
/** The use the server answers; every earlier one is dropped. */
let landsOn: number;
/** Whether an answered use opens the menu or has already made the dough. */
let opensMenu: boolean;
let restores: { mockRestore(): void }[];

beforeEach(() => {
    clock = 0;
    uses = 0;
    dough = 0;
    menu = false;
    landsOn = 1;
    opensMenu = false;
    const item = {
        useOn: async () => {
            uses++;
            if (uses === landsOn) {
                if (opensMenu) menu = true;
                else dough = 1;
            }
            return true;
        }
    };
    restores = [
        spyOn(performance, 'now').mockImplementation(() => clock),
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { clock += ticks * 600; return true; }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (cond, ms = 0) => {
            if (cond()) return true;
            clock += ms;
            return cond();
        }),
        spyOn(Inventory, 'first').mockImplementation(() => item as never),
        spyOn(Inventory, 'countById').mockImplementation(id => (id === KS_ID.PASTRY_DOUGH ? dough : 0)),
        spyOn(ChatDialog, 'isOpen').mockImplementation(() => menu),
        spyOn(ChatDialog, 'canContinue').mockImplementation(() => false),
        spyOn(ChatDialog, 'options').mockImplementation(() => (menu ? ['Bread dough', 'Pastry dough', 'Pizza dough'] : [])),
        spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => {
            if (option === 'Pastry dough') dough = 1;
            menu = false;
            return true;
        })
    ];
});

afterEach(() => restores.forEach(restore => restore.mockRestore()));

async function mix(): Promise<boolean> {
    const step = pie(knightsSwordSnapshot({
        journal: 'inProgress',
        defaultCoins: 1000,
        invIds: [
            [COINS, 1000], [KS_ID.PIE_DISH, 1], [KS_ID.POT_OF_FLOUR, 1], [KS_ID.REDBERRIES, 1], [KS_ID.BUCKET_OF_WATER, 1]
        ]
    }));
    if (step.kind !== 'custom') throw new Error(`expected the dough step, got ${step.kind}`);
    expect(step.name).toBe('mix pastry dough');
    return step.run(() => {});
}

describe('mixing the pastry dough', () => {
    test('one use and one choice when the menu opens', async () => {
        opensMenu = true;
        expect(await mix()).toBe(true);
        expect(uses).toBe(1);
        expect(dough).toBe(1);
    });

    test('a use the server dropped is sent again within seconds', async () => {
        landsOn = 2;
        expect(await mix()).toBe(true);
        expect(uses).toBe(2);
        expect(clock).toBeLessThan(10_000);
    });

    test('three unanswered uses end the step', async () => {
        landsOn = 99;
        expect(await mix()).toBe(false);
        expect(uses).toBe(3);
    });
});
