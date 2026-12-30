import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';

const MELEE = 'Protect from Melee';
const MELEE_VARP = 97;
const POLL_MS = 600;

const originals = { varp: reader.varp, ifButton: actions.ifButton, delayUntil: Execution.delayUntil };

let base = 0;
let now = 0;
let varp = 0;
let sent: number[] = [];

/** The server: each click flips the varp `lagMs` after it was sent, or never when refused. */
function serve(lagMs: number | null): void {
    Object.assign(reader, { varp: (i: number) => (i === MELEE_VARP ? varp : originals.varp(i)) });
    Object.assign(actions, { ifButton: () => { sent.push(now); return true; } });
    const answered = new Set<number>();
    const tick = (): void => {
        for (const at of sent) {
            if (lagMs !== null && !answered.has(at) && now - at >= lagMs) {
                answered.add(at);
                varp = varp === 1 ? 0 : 1;
            }
        }
    };
    Object.assign(Execution, {
        delayUntil: async (cond: () => boolean, ms: number) => {
            const end = now + ms;
            while (now < end) {
                if (cond()) {
                    return true;
                }
                now += POLL_MS;
                tick();
            }
            return cond();
        }
    });
}

beforeEach(() => {
    base += 1_000_000;
    now = base;
    varp = 0;
    sent = [];
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(Prayer, 'available').mockReturnValue(true);
});

afterEach(() => {
    mock.restore();
    Object.assign(reader, { varp: originals.varp });
    Object.assign(actions, { ifButton: originals.ifButton });
    Object.assign(Execution, { delayUntil: originals.delayUntil });
});

describe('the prayer toggle', () => {
    test('a slow answer is waited for, never clicked again', async () => {
        serve(2_700);
        expect(await Prayer.set(MELEE, true)).toBe(false);
        expect(await Prayer.set(MELEE, true)).toBe(true);
        expect(sent).toHaveLength(1);
        expect(varp).toBe(1);
    });

    test('a refused click is clicked again once the settle window has passed', async () => {
        serve(null);
        expect(await Prayer.set(MELEE, true)).toBe(false);
        const first = sent[0]!;
        await Prayer.set(MELEE, true);
        expect(sent).toHaveLength(2);
        expect(sent[1]! - first).toBeGreaterThanOrEqual(3_000);
    });

    test('an answered click frees the button at once', async () => {
        serve(1_200);
        expect(await Prayer.set(MELEE, true)).toBe(true);
        const answered = now;
        expect(await Prayer.set(MELEE, false)).toBe(true);
        expect(sent).toEqual([base, answered]);
        expect(varp).toBe(0);
    });

    test('a switch-off right after a switch-on waits for the on to land', async () => {
        serve(2_700);
        await Prayer.set(MELEE, true);
        await Prayer.set(MELEE, false);
        expect(sent).toHaveLength(2);
        expect(sent[1]! - base).toBeGreaterThanOrEqual(2_700);
    });
});
