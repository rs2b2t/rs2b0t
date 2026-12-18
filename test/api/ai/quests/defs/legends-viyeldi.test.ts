import { expect, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { LQ_LOC, LQ_LOC_ID, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { legendsPocket } from '#/bot/api/ai/quests/defs/legends/pockets.js';
import { crossBarrier } from '#/bot/api/ai/quests/defs/legends/viyeldi.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const floor = new Tile(2399, 4726);
const upper = new Tile(2386, 4727);
const rocks = new Tile(2390, 4725);
const lower = new Tile(2390, 4719);
const field = new Tile(2421, 4690);

test.each([
    { scenario: 'from the main floor', start: floor, actions: ['Walk-through'] },
    { scenario: 'after falling to the floor', start: rocks, actions: ['Climb-over', 'Walk-through'] },
    { scenario: 'after skipping a ledge', start: upper, actions: ['Climb-over', 'Climb-over', 'Walk-through'] }
])('crosses the field in one step $scenario', async ({ start, actions }) => {
    let position = start;
    const clicks: string[] = [];
    const blocked: Tile[] = [];
    const loc = (id: number, name: string, tile: Tile, op: string) =>
        ({ id, typecode: id, name, tile, ops: [op], distance: tile.distanceTo(position) });
    const spies = [
        spyOn(reader, 'worldTile').mockImplementation(() => position),
        spyOn(reader, 'locs').mockImplementation(() => [
            loc(LQ_LOC_ID.CLIMB_ROCK_1, LQ_LOC.ROCKS, upper, 'Climb-over'),
            loc(LQ_LOC_ID.CLIMB_ROCK_2, LQ_LOC.ROCKS, rocks, 'Climb-over'),
            loc(LQ_LOC_ID.CLIMB_ROCK_3, LQ_LOC.ROCKS, lower, 'Climb-over'),
            loc(LQ_LOC_ID.BARRIER, LQ_LOC.BARRIER, field, 'Walk-through')
        ]),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate()),
        spyOn(ChatDialog, 'isOpen').mockReturnValue(false),
        spyOn(ChatDialog, 'canContinue').mockReturnValue(false),
        spyOn(Modals, 'isOpen').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
            if (legendsPocket(position) !== legendsPocket(tile)) {
                blocked.push(Tile.from(tile));
                return false;
            }
            position = Tile.from(tile);
            return true;
        }),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, action) {
            clicks.push(action);
            if (this.id === LQ_LOC_ID.BARRIER) position = LQ_TILE.BARRIER_SOUTH;
            else if (this.id === LQ_LOC_ID.CLIMB_ROCK_1) position = new Tile(2390, 4723);
            else position = floor;
            return true;
        })
    ];
    try {
        const crossed = await crossBarrier(() => {});
        expect(blocked).toEqual([]);
        expect(clicks).toEqual(actions);
        expect(crossed).toBe(true);
        expect(legendsPocket(position)).toBe('viyeldiSource');
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
});
