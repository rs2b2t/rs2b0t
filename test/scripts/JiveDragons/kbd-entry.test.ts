import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import JiveDragons from '#/bot/scripts/JiveDragons/JiveDragons.js';
import { enterKbdLair } from '#/bot/scripts/JiveDragons/kbdEntry.js';
import { KBD_LAIR } from '#/bot/scripts/JiveDragons/sites.js';
import { KBD_ROUTE } from '#/bot/scripts/JiveDragons/kbdRoute.js';

afterEach(() => mock.restore());

test('a failed antipoison dose keeps the player above the spider ladder', async () => {
    const host = Object.assign(new JiveDragons(), { lastDoseTick: null, drinkAntipoison: async () => false });
    host.bindLog(() => {});
    const { ladder } = KBD_ROUTE;
    spyOn(Game, 'tile').mockReturnValue(ladder.tile);
    spyOn(Game, 'tick').mockReturnValue(100);
    spyOn(reader, 'players').mockReturnValue([]);
    spyOn(reader, 'locs').mockReturnValue([{ typecode: 0, id: ladder.locId, name: 'Ladder', ops: [ladder.op], tile: ladder.tile, distance: 0 }]);
    const click = spyOn(Loc.prototype, 'interact').mockReturnValue(false);

    expect(await enterKbdLair(host, KBD_LAIR, KBD_ROUTE)).toBe(false);
    expect(click).not.toHaveBeenCalled();
});
