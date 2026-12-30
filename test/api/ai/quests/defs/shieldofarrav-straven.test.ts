import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { SOA_LOC, SOA_TILE } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { enterStravenSide } from '#/bot/api/ai/quests/defs/shieldofarrav/hideout.js';
import { recoverStoreKey } from '#/bot/api/ai/quests/defs/shieldofarrav/phoenix.js';
import * as legs from '#/bot/api/ai/quests/exec/legs.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import type Tile from '#/bot/geometry/Tile.js';

const BESIDE_LADDER = SOA_TILE.PHOENIX_DOOR;
const BESIDE_CHEST = SOA_TILE.CHEST_STAND;
const quiet = (): void => {};

describe('Straven and the gang door', () => {
    let here: Tile;

    beforeEach(() => { spyOn(Game, 'tile').mockImplementation(() => here); });
    afterEach(() => mock.restore());

    test('the gang door is crossed first from the side of the chest', async () => {
        here = BESIDE_CHEST;
        const cross = spyOn(prompts, 'crossTeleportDoor').mockImplementation(async door => {
            here = BESIDE_LADDER;
            return door.isFar();
        });
        expect(await enterStravenSide(quiet)).toBe(true);
        expect(cross).toHaveBeenCalledTimes(1);
        expect(cross.mock.calls[0]![0]).toMatchObject({ id: SOA_LOC.PHOENIX_DOOR, stand: SOA_TILE.PHOENIX_DOOR_INNER });
    });

    test("no door is touched on Straven's side", async () => {
        here = BESIDE_LADDER;
        const cross = spyOn(prompts, 'crossTeleportDoor').mockResolvedValue(false);
        expect(await enterStravenSide(quiet)).toBe(true);
        expect(cross).not.toHaveBeenCalled();
    });

    test('the spare key is not asked for through a shut door', async () => {
        here = BESIDE_CHEST;
        spyOn(Inventory, 'countById').mockReturnValue(0);
        spyOn(prompts, 'crossTeleportDoor').mockResolvedValue(false);
        const talk = spyOn(legs, 'talkUntil').mockResolvedValue(true);
        expect(await recoverStoreKey(quiet)).toBe(false);
        expect(talk).not.toHaveBeenCalled();
    });
});
