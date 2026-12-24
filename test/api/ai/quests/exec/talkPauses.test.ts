import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { talkThrough } from '#/bot/api/ai/quests/exec/primitives.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

/** When each page of the talk is on screen; the chat is shut outside them. */
let pages: { from: number; until: number }[];
let now: number;
let read: number;

const page = () => pages.find(p => now >= p.from && now < p.until);
const restores = [
    stubProps(EventSignal, { pending: () => false }),
    stubProps(ChatDialog, {
        isOpen: () => page() !== undefined,
        canContinue: () => page() !== undefined,
        options: () => [],
        continue: async () => {
            read++;
            page()!.until = now;
            return true;
        }
    }),
    stubProps(Execution, {
        delayTicks: async (ticks: number) => { now += ticks * 600; },
        delayUntil: async (cond: () => boolean, timeoutMs = 0) => {
            const end = now + timeoutMs;
            while (!cond() && now < end) now += 20;
            return cond();
        }
    })
];
afterAll(() => restores.forEach(restore => restore()));

beforeEach(() => { now = 0; read = 0; pages = [{ from: 0, until: Infinity }]; });

describe('the end of a talk', () => {
    test('is taken within the tick after the chat shut, not a page turn later', async () => {
        expect(await talkThrough('Reldo', [], () => {})).toBe(true);
        expect(read).toBe(1);
        expect(now).toBeLessThan(1200);
    });

    test('waits for a person whose script shuts the chat, holds the player and speaks again', async () => {
        // captain_rovin.rs2: `if_close; p_delay(...)` before he hands the key over.
        pages.push({ from: 1800, until: Infinity });
        expect(await talkThrough('Captain Rovin', [], () => {})).toBe(true);
        expect(read).toBe(2);
    });

    test("keeps a stop's own lull", async () => {
        pages.push({ from: 8000, until: Infinity });
        expect(await talkThrough('Reldo', [], () => {}, 20_000)).toBe(true);
        expect(read).toBe(2);
    });
});
