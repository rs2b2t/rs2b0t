import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { gunzipSync } from 'fflate';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { decide, resetGangCache, SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { BANK_LOCATIONS } from '#/bot/api/bank/BankLocations.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import Tile from '#/bot/geometry/Tile.js';
import { arravSnapshot } from './shieldofarrav-snapshot.fixture.js';

const pack = 'out/collision.lcnav.gz';

afterEach(() => {
    mock.restore();
    ArravConfig.gang = 'random';
    ArravConfig.partner = '';
    resetGangCache();
});

test.skipIf(!existsSync(pack))('Katrine task can scan the bank from the Gnome course east platform', async () => {
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = 'Partner';
    resetGangCache();
    let here = new Tile(2484, 3419, 2);
    const step = decide(arravSnapshot(here, SOA_STAGE.KATRINE_TASK, [], [[385, 12], [995, 1340], [464, 1]], [], false));
    expect(step.kind).toBe('scanBank');

    const finder = new PathFinder(gunzipSync(readFileSync(pack)));
    loadDefaultNavEdges(finder);
    const state = { ...emptyWorldStateData(), items: { Shark: 12, Coins: 1340, 'Strange fruit': 1 }, freeSlots: 14, canSlashWeb: false };
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => finder.findPath(from, to, { state }));
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        const path = finder.findPath(here, dest, { state });
        if (!path.ok) return false;
        expect(path.waypoints.find(w => w.transport)).toMatchObject({
            x: 2487, z: 3420, level: 0,
            transport: { locId: 2314, locName: 'Tree branch', action: 'Climb-down', locX: 2486, locZ: 3419 }
        });
        here = Tile.from(dest);
        return true;
    });
    spyOn(Bank, 'openBooth').mockImplementation(async stand => here.equals(stand));

    const logs: string[] = [];
    expect(await executeStep(step, [], message => logs.push(message)), logs.join('\n')).toBe(true);
    expect(BANK_LOCATIONS.some(bank => bank.tile.equals(here))).toBe(true);
});
