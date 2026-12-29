import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import * as jungle from '#/bot/api/ai/quests/defs/junglepotion.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import Tile from '#/bot/geometry/Tile.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';

const wall = new Tile(2850, 9477);
const surface = new Tile(2823, 3120);

afterEach(() => mock.restore());

test('quest preparation climbs out of the Pothole before looking for a bank', async () => {
    const tile = spyOn(reader, 'worldTile').mockReturnValue(wall);
    spyOn(jungle, 'leavePothole').mockImplementation(async () => {
        tile.mockReturnValue(surface);
        return true;
    });
    spyOn(Banking, 'open').mockImplementation(async () => reader.worldTile() === surface);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined);
    const runtime = new QuestPreparation(() => {});
    try {
        const result = await runtime.tick({});
        expect(result, runtime.status).toBe('ready');
    } finally {
        runtime.stop();
    }
});

test('loadout restoration waits for a successful Pothole exit after preparation stops', async () => {
    const tile = spyOn(reader, 'worldTile').mockReturnValue(wall);
    spyOn(jungle, 'leavePothole').mockResolvedValueOnce(false).mockImplementation(async () => {
        tile.mockReturnValue(surface);
        return true;
    });
    const quester = new AIOQuester();
    await expect(quester.exitPreparation()).rejects.toThrow('Pothole');
    await quester.exitPreparation();
    expect(reader.worldTile()).toEqual(surface);
});
