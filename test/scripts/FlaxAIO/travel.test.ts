import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import FlaxPicker from '#/bot/scripts/FlaxPicker/FlaxPicker.js';

afterEach(() => mock.restore());

test('two stalled local walks fall back to a bounded route to the flax gate', async () => {
    const gate = new Tile(2736, 3443);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2741, 3444));
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 20, lz: 21 });
    const walk = spyOn(actions, 'walkTo').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const route = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    expect(await new FlaxPicker().travelTo(gate, 0)).toBe(false);
    expect(walk).toHaveBeenCalledTimes(2);
    expect(route).toHaveBeenCalledWith(gate, expect.objectContaining({ radius: 2, attempts: 4, timeoutMs: 180_000 }));
});
