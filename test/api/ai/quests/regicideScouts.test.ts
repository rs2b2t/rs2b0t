import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { RG_LOC, RG_TILE, regicideArea } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { meetScouts } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import { pocketAt } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

function forest(spawnAt = Infinity, retryDelay = 30 * 600) {
    let tile: WorldTile = RG_TILE.ISAFDAR_ENTRY;
    let elapsed = 0;
    const speaking = () => elapsed >= spawnAt;
    spyOn(reader, 'worldTile').mockImplementation(() => tile);
    spyOn(reader, 'npcs').mockReturnValue([]);
    const pending = spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockImplementation(speaking);
    spyOn(ChatDialog, 'canContinue').mockImplementation(speaking);
    spyOn(ChatDialog, 'options').mockReturnValue([]);
    const advance = spyOn(ChatDialog, 'continue').mockImplementation(async () => {
        spawnAt = Infinity;
        return true;
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
        elapsed = Math.min(spawnAt, elapsed + timeout);
        return ready();
    });
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        expect(elapsed).toBeGreaterThanOrEqual(30 * 600);
        expect(pocketAt(dest)).toBe('isafdar-entry');
        expect((dest.x + opts.radius) >> 6).toBe(35);
        expect(dest.z >> 6).toBe(50);
        tile = dest;
        spawnAt = elapsed + retryDelay;
        return true;
    });
    return { walk, advance, pending, elapsed: () => elapsed };
}

test('stage 2 recovers a missed scout spawn at (2312,3216) by entering mapsquare 35_50', async () => {
    const scene = forest();
    let met = false;
    for (let attempt = 0; attempt < 4 && !met; attempt++) {
        met = await meetScouts(() => {});
    }
    expect(scene.elapsed()).toBeLessThan(360_000);
    expect(met).toBe(true);
    expect(scene.walk).toHaveBeenCalledTimes(1);
    expect(scene.advance).toHaveBeenCalledTimes(1);
});

test('stays put when the original scout timer fires on its last tick', async () => {
    const scene = forest(30 * 600);
    expect(await meetScouts(() => {})).toBe(true);
    expect(scene.walk).not.toHaveBeenCalled();
    expect(scene.advance).toHaveBeenCalledTimes(1);
});

test('an interrupt during the scout wait prevents a recovery walk', async () => {
    const scene = forest();
    scene.pending.mockImplementation(() => scene.elapsed() > 0);
    expect(await meetScouts(() => {})).toBe(false);
    expect(scene.walk).not.toHaveBeenCalled();
    expect(scene.advance).not.toHaveBeenCalled();
});

test('crossing the boundary alone does not complete the scout step', async () => {
    const scene = forest(Infinity, Infinity);
    expect(await meetScouts(() => {})).toBe(false);
    expect(await meetScouts(() => {})).toBe(false);
    expect(scene.walk).toHaveBeenCalledTimes(1);
    expect(scene.advance).not.toHaveBeenCalled();
});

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
