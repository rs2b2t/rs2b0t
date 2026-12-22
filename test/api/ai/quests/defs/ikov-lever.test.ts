import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { IKOV_LOC, IKOV_TILE } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { pullTrapLever } from '#/bot/api/ai/quests/defs/ikov/dungeon.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Locs, type Loc } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

// Why: another player's pull shows `ikov_leverdown` in the lever's place for 6 ticks.
const state = { tick: 0, upAt: 0, ops: [] as string[] };

beforeEach(() => {
    Object.assign(state, { tick: 0, upAt: 0, ops: [] });
    spyOn(Game, 'tile').mockImplementation(() => IKOV_TILE.TRAP_LEVER);
    spyOn(Equipment, 'contains').mockReturnValue(true);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.tick += ticks; });
    spyOn(Execution, 'delayUntil').mockImplementation(async (ready, ms = 6000) => {
        for (const end = state.tick + ms / 600; state.tick < end && !ready(); state.tick++);
        return ready();
    });
    spyOn(Locs, 'query').mockImplementation(() => {
        let test: (loc: Loc) => boolean = () => true;
        const lever = () => ({
            id: state.tick < state.upAt ? IKOV_LOC.LEVER_DOWN : IKOV_LOC.TRAP_LEVER,
            interact: async (op: string) => { state.ops.push(op); return true; }
        }) as unknown as Loc;
        const query = {
            where: (p: (loc: Loc) => boolean) => { test = p; return query; },
            within: () => query,
            nearest: () => test(lever()) ? lever() : null
        };
        return query as unknown as ReturnType<typeof Locs.query>;
    });
});
afterEach(() => mock.restore());

test('waits for a trap lever another pull has put down', async () => {
    state.upAt = 6;
    expect(await pullTrapLever(() => {})).toBe(true);
    expect(state.ops).toEqual(['Search for traps', 'Pull']);
});

test('names the missing lever once the wait is over', async () => {
    state.upAt = 10_000;
    const lines: string[] = [];
    expect(await pullTrapLever(line => lines.push(line))).toBe(false);
    expect(state.ops).toEqual([]);
    expect(lines.at(-1)).toContain('no trap lever');
});
