import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { gunzipSync } from 'fflate';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { executeStep, openBankLeg } from '#/bot/api/ai/quests/exec/steps.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { BANK_LOCATIONS } from '#/bot/api/bank/BankLocations.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import { resolveDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import Tile from '#/bot/geometry/Tile.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';

const pack = 'out/collision.lcnav.gz';

afterEach(() => mock.restore());

function fromGnomeCourse(here = new Tile(2472, 3424, 1), items: Record<string, number> = { Shark: 12, Coins: 1320 }) {
    const finder = new PathFinder(gunzipSync(readFileSync(pack)));
    loadDefaultNavEdges(finder);
    const state = { ...emptyWorldStateData(), items, canSlashWeb: false };
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => finder.findPath(from, to, { state }));
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        const path = finder.findPath(here, dest, { state, avoidZones: resolveDangerZones(opts.avoidZones) });
        if (!path.ok) return false;
        expect(path.waypoints.filter(w => w.transport).slice(0, 3)).toMatchObject([
            { x: 2473, z: 3420, level: 2, transport: { locId: 2313, locX: 2473, locZ: 3422, action: 'Climb' } },
            { x: 2483, z: 3420, level: 2, transport: { locId: 2312, locX: 2478, locZ: 3420, action: 'Walk-on' } },
            { x: 2487, z: 3420, level: 0, transport: { locId: 2314, action: 'Climb-down' } }
        ]);
        here = Tile.from(dest);
        return true;
    });
    const atBank = () => BANK_LOCATIONS.some(bank => here.equals(bank.tile));
    spyOn(Bank, 'ready').mockImplementation(atBank);
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => atBank());
    spyOn(Bank, 'openBooth').mockImplementation(async stand => here.equals(stand));
}

test.skipIf(!existsSync(pack))('quest preparation can bank after training on the Gnome course', async () => {
    fromGnomeCourse();
    spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined);
    const runtime = new QuestPreparation(() => {});
    try {
        expect(await runtime.tick({}), runtime.status).toBe('ready');
    } finally {
        runtime.stop();
    }
});

test.skipIf(!existsSync(pack))('Regicide can reach its loadout reset bank from the Gnome course', async () => {
    fromGnomeCourse();
    expect(await openBankLeg('no bank', RG_TILE.ARDOUGNE_BANK, () => {})).toBe(true);
    expect(reader.worldTile()).toEqual(RG_TILE.ARDOUGNE_BANK);
});

for (const x of [2475, 2476]) {
    test.skipIf(!existsSync(pack))(`Regicide stage 1 can check the bank from (${x},3423,1)`, async () => {
        const tile = new Tile(x, 3423, 1);
        const invIds = new Map([[385, 12], [995, 1320], [448, 9], [886, 126], [560, 84], [464, 1], [1623, 1]]);
        const inv = new Map([...invIds].map(([id, count]) => [itemName(id).toLowerCase(), count]));
        fromGnomeCourse(tile, Object.fromEntries(inv));
        const step = decide({
            journal: 'inProgress', stage: RG_STAGE.RECEIVED_MESSAGE, tile, inv, invIds,
            freeSlots: 10, worn: new Set(), wornIds: new Set(),
            bankKnown: false, bankCoins: 0, noProgress: 0
        });
        expect(step).toEqual({ kind: 'scanBank', bank: RG_TILE.ARDOUGNE_BANK });
        expect(await executeStep(step, [], () => {})).toBe(true);
        expect(reader.worldTile()).toEqual(RG_TILE.ARDOUGNE_BANK);
    });
}
