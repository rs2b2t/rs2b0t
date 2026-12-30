import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_LOC, MM_NPC, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { unjail } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

const CELL = new Tile(2771, 2794, 0);
const YARD = new Tile(2771, 2796, 0);

interface Jail {
    /** Ticks from the pick to the account's step through the door. */
    late?: number;
    /** A guard passes the door while the account steps out. */
    guard?: boolean;
    /** The tick another prisoner's open door is a door again. */
    shutAt?: number;
}

/** The knock-out cell: every pick works, and a door that was opened is no loc for three ticks (`open_and_close_door2`). */
function jail({ late = 2, shutAt = 0, guard = false }: Jail) {
    const state = { tick: 0, tile: CELL, shutAt, outAt: Infinity, picks: 0 };
    const pass = (ticks: number): void => {
        for (let i = 0; i < ticks; i++) {
            if (++state.tick !== state.outAt) continue;
            state.tile = YARD;
            state.shutAt = state.tick + 3;
        }
    };
    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delay').mockImplementation(async ms => pass(Math.ceil(ms / 600)));
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => pass(ticks));
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) pass(1);
        return done();
    });
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue([] as InvItemSnapshot[]);
    spyOn(reader, 'npcs').mockImplementation(() => guard && Math.abs(state.tick - state.outAt) <= 1
        ? [{ index: 1, id: MM_NPC.JAIL_TREFAJI, name: 'Trefaji', ops: [], tile: MM_TILE.jailDoor, distance: 1, size: 1 } as never] : []);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(reader, 'locs').mockImplementation((): LocSnapshot[] => state.tick < state.shutAt ? [] : [
        { id: MM_LOC.JAIL_DOOR, typecode: 1, name: 'Jail Door', ops: ['Pick-lock'], tile: MM_TILE.jailDoor, distance: 1 }
    ]);
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        state.picks++;
        state.outAt = state.tick + late;
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        pass(5);
        if (!state.tile.equals(CELL)) state.tile = Tile.from(dest);
        return !state.tile.equals(CELL);
    });
    return state;
}

describe("the jail's door is no door for the three ticks it stands open", () => {
    test('another prisoner opened it: waited for and picked', async () => {
        const state = jail({ shutAt: 8 });
        expect(await unjail(() => {})).toBeNull();
        expect(state).toMatchObject({ picks: 1, tile: MM_TILE.jailYardExit });
    });

    test('its own pick opened it late, behind a passing guard: out, and on out of the yard', async () => {
        const state = jail({ late: 6, guard: true });
        expect(await unjail(() => {})).toBeNull();
        expect(state).toMatchObject({ picks: 1, tile: MM_TILE.jailYardExit });
    });

    test('no door in any look: said after a bounded wait', async () => {
        const state = jail({ shutAt: Infinity });
        expect(await unjail(() => {})).toContain('no Jail Door');
        expect(state.picks).toBe(0);
        expect(state.tick).toBeLessThan(40);
    });
});
