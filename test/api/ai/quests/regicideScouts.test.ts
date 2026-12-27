import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_LOC, RG_TILE, regicideArea } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { meetScouts } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

/** The forest landing and the temple below it, with nobody about. */
function landing(start: Tile = RG_TILE.ISAFDAR_ENTRY) {
    let tile = start;
    const ops: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'locs').mockImplementation(() => (regicideArea(tile) === 'voyage'
        ? [{ id: RG_LOC.TEMPLE_EXIT, name: 'Cave exit', ops: ['Exit'], tile: RG_TILE.VOYAGE_EXIT, distance: 1 }]
        : [{ id: RG_LOC.TEMPLE_ENTRANCE, name: 'Cave entrance', ops: ['Enter'], tile: RG_TILE.VOYAGE_ENTRANCE, distance: 2 }]) as never);
    spyOn(Loc.prototype, 'interact').mockImplementation(op => {
        ops.push(op);
        tile = op === 'Enter' ? RG_TILE.VOYAGE_TEMPLE : RG_TILE.ISAFDAR_ENTRY;
        return true;
    });
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Execution, 'delayUntil').mockImplementation(async goal => goal());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined as never);
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        tile = dest as Tile;
        return true;
    });
    return { ops, walk, at: () => tile };
}

test('scouts who do not come are called again through the cave beside the landing', async () => {
    const scene = landing();
    expect(await meetScouts(() => {})).toBe(true);
    expect(scene.ops).toEqual(['Enter', 'Exit']);
    expect(regicideArea(scene.at())).toBe('tirannwn');
});

test('a landing out of reach leaves the cave alone', async () => {
    const scene = landing(new Tile(2300, 3220, 0));
    scene.walk.mockResolvedValue(false);
    expect(await meetScouts(() => {})).toBe(false);
    expect(scene.ops).toEqual([]);
});
