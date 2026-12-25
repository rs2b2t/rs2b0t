import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { decide } from '#/bot/api/ai/quests/defs/restlessghost.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TICK = 600;

let now: number;
/** When the lid's loc is swapped after the click; null while nobody has opened it. */
let opensAt: number | null;
let boxes: number;
let skullHeld: boolean;
let usesOnShutLid: number;

const isOpen = () => opensAt !== null && now >= opensAt;
const lid = {
    get op() { return isOpen() ? 'Close' : 'Open'; },
    // Why: four ticks stand for the walk up, the animation and the script's own delay.
    interact: async () => { opensAt ??= now + 4 * TICK; return true; }
};
const lidQuery = (op?: string): object => ({
    name: () => lidQuery(op),
    within: () => lidQuery(op),
    action: (wanted: string) => lidQuery(wanted),
    nearest: () => op === undefined || op === lid.op ? lid : null
});
const skull = {
    useOn: async () => {
        if (!isOpen()) usesOnShutLid++;
        else boxes = 3;
        return true;
    }
};

const restores = [
    stubProps(Game, { tile: () => ({ x: 3250, z: 3193, level: 0 }) as never }),
    stubProps(Locs, { query: (() => lidQuery()) as never }),
    stubProps(Inventory, {
        first: (() => skullHeld ? skull : null) as never,
        contains: () => skullHeld
    }),
    stubProps(ChatDialog, {
        isOpen: () => boxes > 0,
        canContinue: () => boxes > 0,
        options: () => [],
        // quest_priest.rs2 [oplocu,restless_ghost_altar]: the skull goes when the first of the three boxes is clicked away.
        continue: async () => { boxes--; skullHeld = false; return true; }
    }),
    stubProps(performance, { now: () => now }),
    stubProps(Execution, {
        delayTicks: async (ticks: number) => { now += ticks * TICK; },
        delayUntil: async (cond: () => boolean, timeoutMs = 0) => {
            const end = now + timeoutMs;
            while (!cond() && now < end) now += 100;
            return cond();
        }
    })
];
afterAll(() => restores.forEach(restore => restore()));
beforeEach(() => { now = 0; opensAt = null; boxes = 0; skullHeld = true; usesOnShutLid = 0; });

async function returnSkull(): Promise<boolean> {
    const step = decide({
        journal: 'inProgress', inv: new Map([['skull', 1]]), worn: new Set(['ghostspeak amulet']), noProgress: 0,
        bankCoins: 0, bankKnown: true, bank: new Map(), bankIds: new Map()
    });
    if (step.kind !== 'custom') throw new Error(`expected a custom step, got ${step.kind}`);
    return step.run(() => {});
}

describe('The Restless Ghost: the skull goes back', () => {
    test('is used on the open coffin, not on the lid that is still rising', async () => {
        expect(await returnSkull()).toBe(true);
        expect(usesOnShutLid).toBe(0);
    });

    test('its boxes are clicked away instead of waited out', async () => {
        opensAt = 0;
        expect(await returnSkull()).toBe(true);
        expect(boxes).toBe(0);
        expect(now).toBeLessThan(8000);
    });
});
