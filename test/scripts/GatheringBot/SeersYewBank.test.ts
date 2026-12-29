import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, SCENE_SIZE } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { BANK_LOCATIONS } from '#/bot/api/bank/BankLocations.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import { resolveWoodcuttingLocation } from '#/bot/data/woodcuttingLocations.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { BankCatch } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import { WoodcutCycle } from '#/bot/scripts/GatheringBot/WoodcutCycle.js';
import Woodcutter from '#/bot/scripts/GatheringBot/Woodcutter.js';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import { fullMapFinder, hasCollisionPack } from '../../lib/navCollision.js';

afterEach(() => mock.restore());

const cemetery = { location: 'Seers Yews (cemetery)', tree: 'Yew', logId: 1515, x: 2726, expected: 26 };

test.skipIf(!hasCollisionPack).each([
    ...['blocked', 'reachable', 'count prompt', 'forced Seers'].map(scenario => ({ ...cemetery, scenario })),
    { location: 'Seers Maples', tree: 'Maple tree', logId: 1517, x: 2725, expected: 25, scenario: 'blocked' }
])('Woodcutter only banks the $location haul at Catherby for blocked Seers counters ($scenario)', async ({ location, tree, logId, x, expected, scenario }) => {
    const finder = fullMapFinder();
    const start = new Tile(x, 3488);
    let here = start;
    const catherby = new Tile(2809, 3442);
    const booths = [...[2721, 2722, 2724, 2727, 2728, 2729].map(x => new Tile(x, 3494)), catherby];
    const center = SCENE_SIZE / 2;
    const tick = BotHost.tickCount;
    const previous = WalkExecutor.lastOutcome;
    const missing = WalkExecutor.lastMissingGateItems;
    const logs: string[] = [];
    let open = false;
    let banked = 0;
    const item = (id: number, slot: number) => ({ name: itemName(id), id, slot, count: 1, comId: 3214, ops: ['Drop'] });
    let pack = Array.from({ length: 28 }, (_, slot) => item(slot === 1 ? 946 : logId, slot));
    if (location === 'Seers Maples') {
        pack[2] = item(464, 2);
        spyOn(reader, 'equipment').mockReturnValue([{ ...item(1359, 3), comId: 1688, ops: ['Remove'] }]);
    }
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'locs').mockImplementation(() => booths.filter(t => t.distanceTo(here) < center).map(tile => ({
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
    })));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - here.x + center, lz: z - here.z + center }));
    spyOn(reader, 'collisionFlags').mockImplementation((x, z) => {
        if (x < 0 || z < 0 || x >= SCENE_SIZE || z >= SCENE_SIZE) return null;
        return here.z + z - center >= (scenario === 'reachable' ? 3494 : 3490) ? CollisionFlag.WALK_SCENERY : 0;
    });
    spyOn(reader, 'countDialogOpen').mockImplementation(() => scenario === 'count prompt' && BotHost.tickCount > tick);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to, opts) => finder.findPath(from, to, {
        ...opts, avoidDoors: new Set(opts?.avoidDoors?.map(t => `${t.x}|${t.z}`))
    }));
    spyOn(Input, 'walk').mockImplementation((x, z) => {
        if (scenario === 'reachable' && z > center) return false;
        here = here.translate(x - center, z - center);
        return true;
    });
    spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
        open = this.tile().equals(catherby) && this.distance() <= 2;
        return open;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { BotHost.tickCount += n; });
    spyOn(Execution, 'delayUntil').mockImplementation(async check => { await Promise.resolve(); return check(); });
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
        expect(Bank.ready()).toBe(true);
        const kept = pack.filter(item => !match(item.name, item.id));
        banked += pack.filter(i => i.id === logId && !kept.includes(i)).length;
        pack = kept;
    });
    spyOn(Bank, 'count').mockImplementation(name => name === itemName(logId) ? banked : 0);
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, count) => {
        if (name !== itemName(logId) || count !== 1 || !banked) return false;
        banked--;
        pack.push(item(logId, 0));
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(BotHost, 'addTickListener').mockReturnValue(() => {});
    const bot = new Woodcutter();
    bot.bindLog(message => logs.push(message.trim()));
    bot['location'] = resolveWoodcuttingLocation(location, here);
    if (location === 'Seers Maples') bot['gearKeep'] = ['Knife', 'Rune axe'];
    if (scenario === 'forced Seers') {
        bot['forcedBank'] = BANK_LOCATIONS.find(bank => bank.name === 'Seers')!;
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            WalkExecutor.lastOutcome = 'failed';
            return false;
        });
    }
    bot['target'] = tree;
    bot['chopping'] = true;
    bot['productKeywords'] = ['log'];
    bot.woodcutCycle = new WoodcutCycle(bot);
    spyOn(bot, 'closeScriptBank').mockImplementation(async () => { open = false; return true; });
    spyOn(bot, 'walkHomeIfNeeded').mockResolvedValue(true);
    try {
        const task = new BankCatch(bot);
        expect(task.validate()).toBe(true);
        await task.execute();
        if (scenario !== 'blocked') {
            expect(here).toEqual(start);
            expect(pack).toHaveLength(28);
            expect(banked).toBe(0);
            return;
        }
        expect(logs).toContain('giving up after 5 repaths');
        expect(banked, [...logs.slice(-10), bot.stallDetails()].join('\n')).toBe(expected);
        expect(pack.map(i => i.name)).toEqual(['Knife', itemName(logId)]);
        expect(here.distanceTo(catherby)).toBeLessThanOrEqual(2);
        expect(open).toBe(false);
    } finally {
        bot.woodcutCycle.stop();
        bot.disposeSubscriptions();
        BotHost.tickCount = tick;
        WalkExecutor.lastOutcome = previous;
        WalkExecutor.lastMissingGateItems = missing;
    }
});
