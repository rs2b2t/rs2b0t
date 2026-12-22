import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { gunzipSync } from 'fflate';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { decide, resetGangCache, SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { BANK_LOCATIONS } from '#/bot/api/bank/BankLocations.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import Tile from '#/bot/geometry/Tile.js';
import { arravSnapshot } from './shieldofarrav-snapshot.fixture.js';

const pack = 'out/collision.lcnav.gz';
const wall = new Tile(2850, 9477);

afterEach(() => {
    mock.restore();
    ArravConfig.gang = 'random';
    ArravConfig.partner = '';
    resetGangCache();
});

test.skipIf(!existsSync(pack))('Katrine task can scan the bank from the Pothole with only coins and food', async () => {
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = 'Partner';
    resetGangCache();
    const step = decide(arravSnapshot(wall, SOA_STAGE.KATRINE_TASK, [], [[995, 70], [379, 5]], [], false));
    expect(step.kind).toBe('scanBank');

    const finder = new PathFinder(gunzipSync(readFileSync(pack)));
    loadDefaultNavEdges(finder);
    const state = { ...emptyWorldStateData(), items: { Coins: 70, Lobster: 5 }, freeSlots: 22, canSlashWeb: false };
    let here = wall;
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => finder.findPath(from, to, { state }));
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        if (!finder.findPath(here, dest, { state }).ok) return false;
        here = Tile.from(dest);
        return true;
    });
    spyOn(Reach, 'locOp').mockImplementation(async loc => {
        if (loc.name !== 'Hand holds' || loc.op !== 'Climb' || here.distanceTo(new Tile(2830, 9522)) > 2) return 'retry';
        here = new Tile(2823, 3120);
        return 'done';
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Bank, 'openBooth').mockImplementation(async stand => here.distanceTo(stand) <= 2);

    const logs: string[] = [];
    const ok = await executeStep(step, [], message => logs.push(message));
    expect(ok, logs.join('\n')).toBe(true);
    expect(BANK_LOCATIONS.some(bank => bank.tile.equals(here))).toBe(true);
});

test('a failed Pothole climb stops the scan before bank routing', async () => {
    spyOn(reader, 'worldTile').mockReturnValue(wall);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Reach, 'locOp').mockResolvedValue('retry');
    const route = spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, expanded: 0, reason: 'unreachable' });
    const open = spyOn(Banking, 'open').mockResolvedValue(false);
    expect(await executeStep({ kind: 'scanBank' }, [], () => {})).toBe(false);
    expect(route).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
});
