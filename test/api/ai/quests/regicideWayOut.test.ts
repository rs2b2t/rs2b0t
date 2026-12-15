import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import * as journal from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { ARDOUGNE, planRoute, pocketAt } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import * as pockets from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { REGICIDE_POCKETS } from '#/bot/api/ai/quests/defs/regicide/seams.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { Game } from '#/bot/api/game/Game.js';
import Tile from '#/bot/geometry/Tile.js';

const pocket = regicide.pockets![0]!;
let here = RG_TILE.IORWERTH;
let walks: unknown[][] = [];
let teleports = false;

beforeEach(() => {
    here = RG_TILE.IORWERTH;
    walks = [];
    teleports = false;
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(WalkOut, 'teleportOut').mockImplementation(async () => teleports);
    spyOn(journal, 'readRegicideProgress').mockResolvedValue({ stage: journal.RG_STAGE.COMPLETE, flags: new Set() });
    spyOn(pockets, 'travelTirannwn').mockImplementation(async (...args) => {
        walks.push(args);
        here = RG_TILE.ARANDAR_NORTH;
        return true;
    });
});
afterEach(() => mock.restore());

test('the forest and its pits are the pocket, the mainland and the voyage temple are not', () => {
    expect(pocket.contains(RG_TILE.IORWERTH)).toBe(true);
    expect(pocket.contains(new Tile(2340, 9650, 0))).toBe(true);
    expect(pocket.contains(RG_TILE.ARANDAR_NORTH)).toBe(false);
    expect(pocket.contains(RG_TILE.VOYAGE_TEMPLE)).toBe(false);
});

test('a payable teleport goes before the trapped walk', async () => {
    teleports = true;
    expect(await pocket.leave(() => {})).toBe(true);
    expect(walks).toEqual([]);
});

test('without one it walks out past the palisade', async () => {
    expect(await pocket.leave(() => {})).toBe(true);
    expect(walks[0]!.slice(0, 3)).toEqual([RG_TILE.ARANDAR_NORTH, 1, journal.RG_STAGE.COMPLETE]);
});

test('once the quest is done every pocket has a chain to the palisade', () => {
    expect(pocketAt(RG_TILE.ARANDAR_NORTH)).toBeUndefined();
    const shut = REGICIDE_POCKETS.map(p => p.name).filter(name => planRoute(name, ARDOUGNE, journal.RG_STAGE.COMPLETE) === null);
    expect(shut).toEqual([]);
});
