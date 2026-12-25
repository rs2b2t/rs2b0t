import { afterEach, expect, test } from 'bun:test';

import { PA_TILE } from '#/bot/api/ai/quests/defs/princeali/areas.js';
import { breakOut } from '#/bot/api/ai/quests/defs/princeali/jailbreak.js';
import { PRINCE_STAGE } from '#/bot/api/ai/quests/defs/princeali/journal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => {
    while (restores.length > 0) {
        restores.pop()?.();
    }
});

/** The account stands in the hall and Lady Keli is not there. */
function emptyHall() {
    const none = { name: () => none, within: () => none, nearest: () => null };
    const waits: number[] = [];
    const walks: Tile[] = [];
    restores.push(
        stubProps(Game, { tile: () => PA_TILE.KELI }),
        stubProps(Npcs, { query: () => none as never }),
        stubProps(Execution, {
            delayUntil: async (fn: () => boolean, timeoutMs = 0): Promise<boolean> => {
                waits.push(timeoutMs);
                return fn();
            }
        }),
        stubProps(Traversal, {
            walkResilient: async (dest: Tile): Promise<boolean> => {
                walks.push(dest);
                return false;
            }
        })
    );
    return { waits, walks };
}

test('an empty hall before the tie is waited in and never taken for a tied Keli', async () => {
    const { waits, walks } = emptyHall();
    const log: string[] = [];
    expect(await breakOut(PRINCE_STAGE.GUARD_DRUNK, m => log.push(m))).toBe(false);
    expect(waits).toEqual([90_000]);
    expect(walks).toEqual([]);
    expect(log.join()).toContain('did not come back');
});

test('an empty hall after the tie goes on to the cell door', async () => {
    const { waits, walks } = emptyHall();
    await breakOut(PRINCE_STAGE.TIED_KELI, () => {});
    expect(waits).toEqual([]);
    expect(walks).toEqual([PA_TILE.DOOR_STAND]);
});
