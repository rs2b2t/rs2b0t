import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { MINING_LOCATIONS } from '#/bot/data/miningLocations.js';
import { DESERT_CAMP_SURFACE_NAME, desertCampRouteArea, DesertMiningCampRoute } from '#/bot/scripts/GatheringBot/DesertMiningCampRoute.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';
import { BankCatch, DesertMiningCampTravel } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import { minerFoodConfig } from '#/bot/scripts/GatheringBot/MinerLogic.js';
import { fullMapFinder, hasCollisionPack } from '../../lib/navCollision.js';

const upstairs = { x: 2651, z: 3163, level: 1 };
const camp = MINING_LOCATIONS.find(location => location.name === DESERT_CAMP_SURFACE_NAME)!;
const items = { 'Shantay disclaimer': 1, Lobster: 4, 'Iron ore': 2, 'Metal key': 1 };
const worn = { 'Rune pickaxe': 1, 'Desert shirt': 1, 'Desert robe': 1, 'Desert boots': 1 };

afterEach(() => mock.restore());

function item(slot: number, id: number, name: string, count = 1): InvItemSnapshot {
    return { slot, id, name, count, comId: 3214, ops: [] };
}

test('only the mapped ladder room is supported upstairs near Port Khazard', () => {
    expect(desertCampRouteArea(upstairs)).toBe('mainland');
    expect(desertCampRouteArea({ ...upstairs, z: 3165 })).toBe('mainland');
    expect(desertCampRouteArea({ ...upstairs, x: 2665 })).toBe('unsupported');
    expect(desertCampRouteArea({ ...upstairs, level: 2 })).toBe('unsupported');
});

test('surface miner displaced upstairs with a spent pass hands the trip to Shantay banking', async () => {
    const bot = new GatheringBot();
    const stops: string[] = [];
    bot['location'] = camp;
    bot['minerFood'] = minerFoodConfig('Lobster', 4);
    bot['desertCampRoute'] = new DesertMiningCampRoute({ log() {}, setStatus() {}, stop: reason => stops.push(reason), foodCount: () => 4 }, 'campSurface');
    const pack = [
        item(0, 1848, 'Shantay disclaimer'),
        ...Array.from({ length: 4 }, (_, i) => item(i + 1, 379, 'Lobster')),
        item(5, 440, 'Iron ore'), item(6, 440, 'Iron ore'), item(7, 1839, 'Metal key')
    ];
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'equipment').mockReturnValue([
        item(3, 1275, 'Rune pickaxe'), item(4, 1833, 'Desert shirt'), item(7, 1835, 'Desert robe'), item(10, 1837, 'Desert boots')
    ]);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    const tile = spyOn(reader, 'worldTile').mockReturnValue(camp.spot);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Quests, 'status').mockReturnValue('complete');
    spyOn(bot, 'shouldSuppressCampReentry').mockReturnValue(false);

    const travel = new DesertMiningCampTravel(bot);
    const bank = new BankCatch(bot);
    expect(travel.validate()).toBe(false);
    expect(bank.validate()).toBe(false);
    tile.mockReturnValue(upstairs);
    if (travel.validate()) await travel.execute();
    expect(stops).toEqual([]);
    expect(travel.validate()).toBe(false);
    expect(bank.validate()).toBe(true);

    tile.mockReturnValue(camp.bankStand!);
    expect(travel.validate()).toBe(false);
    expect(bank.validate()).toBe(true);
    pack.push(item(8, 1854, 'Shantay pass'));
    bot.completeDesertCampBankTrip();
    expect(bank.validate()).toBe(false);
    expect(travel.validate()).toBe(true);

    tile.mockReturnValue(upstairs);
    expect(travel.validate()).toBe(true);
    expect(bank.validate()).toBe(false);
    pack[8] = item(8, 995, 'Coins', 5);
    expect(travel.validate()).toBe(true);
    expect(bank.validate()).toBe(false);
});

test.skipIf(!hasCollisionPack)('the Shantay walk starts by descending the nearby ladder without a pass or coins', () => {
    const path = fullMapFinder().findPath(upstairs, camp.bankStand!, {
        state: { members: true, skills: {}, quests: { 'The Tourist Trap': 'complete' }, items, worn, freeSlots: 20, canSlashWeb: false, entranaRestrictedGear: true },
        policy: { useTeleports: false }
    });
    expect(path.ok).toBe(true);
    if (path.ok) expect(path.hops[0]).toMatchObject({ locName: 'Ladder', action: 'Climb-down', to: { x: 2651, z: 3165, level: 0 } });
});
