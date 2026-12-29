import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { Traversal, type WalkResilientOptions } from '#/bot/api/walking/Traversal.js';
import { Banking, type OpenBankOpts } from '#/bot/api/bank/Banking.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { expandWaypoints } from '#/bot/event/webwalk/geometry/pathExpand.js';
import { resolveDangerZones, tileInDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { wildernessLevelAt } from '#/bot/event/webwalk/wilderness.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { gameSupplyPort } from '#/bot/scripts/AccountLeveler/supplies.js';
import { stubProps } from '../lib/stubSingletons.js';

const seers = { x: 2725, z: 3492, level: 0 };
const lowe = { x: 3231, z: 3421, level: 0 };
const wild = { x: 3154, z: 3924, level: 0 };

async function travelOptions(destination: WorldTile, wilderness = true): Promise<WalkResilientOptions> {
    let options: WalkResilientOptions = { radius: 0 };
    const restore = [
        stubProps(reader, { worldTile: () => seers }),
        stubProps(Traversal, { walkResilient: async (_, opts) => { options = opts; return true; } })
    ];
    try {
        const bot = new AccountLeveler();
        bot['wilderness'] = wilderness;
        expect(await bot['supplies'].walk(destination)).toBe(true);
        return options;
    } finally {
        restore.reverse().forEach(fn => fn());
    }
}

test('routine Leveler travel excludes surface and underground Wilderness even when training there is enabled', async () => {
    const zones = resolveDangerZones((await travelOptions(lowe)).avoidZones);
    expect(tileInDangerZones(wild.x, wild.z, 0, zones)).toBe(true);
    expect(tileInDangerZones(3100, 10000, 0, zones)).toBe(true);
});

test('only explicitly enabled Wilderness destinations permit entry', async () => {
    const allowed = resolveDangerZones((await travelOptions(wild)).avoidZones);
    const denied = resolveDangerZones((await travelOptions(wild, false)).avoidZones);
    expect(tileInDangerZones(wild.x, wild.z, 0, allowed)).toBe(false);
    expect(tileInDangerZones(wild.x, wild.z, 0, denied)).toBe(true);
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('Seers to Lowe uses a reachable route without the deep Wilderness lever shortcut', async () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const route = finder.findPath(seers, lowe, {
        state: { ...emptyWorldStateData(), members: true, items: { Coins: 150000 }, skills: { agility: 49 }, canSlashWeb: true, entranaRestrictedGear: true },
        avoidZones: resolveDangerZones((await travelOptions(lowe)).avoidZones), useTeleportCatalog: false
    });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.waypoints.at(-1)).toMatchObject(lowe);
    expect(route.waypoints.some(tile => wildernessLevelAt(tile) > 0)).toBe(false);
}, 20000);

async function walkKaramjaDetour(start: WorldTile, destination: WorldTile, coins: number, attempts: (number | WorldTile)[]) {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const options = await travelOptions(destination);
    const avoidZones = resolveDangerZones(options.avoidZones, { includeAutomatic: true });
    const state = { ...emptyWorldStateData(), members: true, items: { Coins: coins }, entranaRestrictedGear: true };
    const route = (from: WorldTile, to: WorldTile) => finder.findPath(from, to, { state, avoidZones, useTeleportCatalog: false });
    let here = start;
    const probes: { from: WorldTile; coins: number; cost: number; terminal: WorldTile }[] = [];
    const logs: string[] = [];
    const restore = [
        stubProps(reader, { worldTile: () => here }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => { await Promise.resolve(); return check(); } }),
        stubProps(DirectNavigator, { walkTo: async () => false }),
        stubProps(Reachability, { canStep: () => false }),
        stubProps(WalkExecutor, { tryNearbyDoor: async () => false, lastOutcome: null, lastMissingGateItems: [] }),
        stubProps(Navigator, { findPath: async (from, to) => {
            const path = route(from, to);
            if (path.ok) probes.push({ from, coins: state.items.Coins, cost: path.cost, terminal: path.waypoints.at(-1)! });
            return path;
        } }),
        stubProps(Traversal, { walkTo: async to => {
            const path = route(here, to);
            if (!path.ok) throw new Error(path.reason);
            const tiles = expandWaypoints(path.waypoints);
            const attempt = attempts.shift();
            if (attempt === undefined) throw new Error('unexpected extra walk');
            if (typeof attempt !== 'number') {
                here = attempt;
                WalkExecutor.lastOutcome = 'failed';
                return false;
            }
            const segment = tiles.slice(0, attempt + 1);
            for (const tile of segment) if (tile.transport?.action === 'Pay-fare') state.items.Coins -= 30;
            here = segment.at(-1)!;
            WalkExecutor.lastOutcome = here === tiles.at(-1) ? 'arrived' : 'failed';
            return WalkExecutor.lastOutcome === 'arrived';
        } })
    ];
    try {
        const arrived = await Traversal.walkResilient(destination, { ...options, log: message => logs.push(message) });
        expect(arrived, logs.join('\n')).toBe(true);
        expect(probes).toHaveLength(2);
        expect(probes[1].cost).toBeLessThan(probes[0].cost);
        return { here, probes, coinsLeft: state.items.Coins };
    } finally {
        restore.reverse().forEach(fn => fn());
    }
}

test.skipIf(!existsSync('out/collision.lcnav.gz'))('Leveler keeps travelling to Taverley when the Karamja detour shortens the route', async () => {
    const druids = { x: 2895, z: 3438, level: 0 };
    const { here, probes } = await walkKaramjaDetour({ x: 2683, z: 3284, level: 0 }, druids, 140, [4, 4, 4, 3, 3, 216, 200, 200]);
    expect(probes[1]).toMatchObject({ from: { x: 2949, z: 3146, level: 0 }, coins: 110 });
    expect(here).toMatchObject(druids);
}, 20000);

test.skipIf(!existsSync('out/collision.lcnav.gz'))('Leveler keeps travelling to the Ardougne farmer when the port detour leads east', async () => {
    const farmer = { x: 2645, z: 3367, level: 0 };
    const timeout = { x: 2982, z: 3260, level: 0 };
    const { here, probes, coinsLeft } = await walkKaramjaDetour({ x: 2890, z: 3438, level: 0 }, farmer, 70, [40, 40, 40, 10, 21, timeout, 200, 200]);
    expect(probes[1]).toMatchObject({ from: timeout, coins: 70, terminal: probes[0].terminal });
    expect(here).toMatchObject({ x: 2645, z: 3368, level: 0 });
    expect(coinsLeft).toBe(10);
}, 20000);

test.skipIf(!existsSync('out/collision.lcnav.gz'))('Leveler banking preserves a route out of the Wilderness', async () => {
    let options: OpenBankOpts = {};
    const restore = [
        stubProps(reader, { worldTile: () => wild }),
        stubProps(Banking, { open: async opts => { options = opts ?? {}; return true; } }),
        stubProps(Bank, { waitReady: async () => true, setNoteMode: async () => {} })
    ];
    try {
        expect(await gameSupplyPort(() => {}).bank()).toBe(true);
    } finally {
        restore.reverse().forEach(fn => fn());
    }
    const zones = resolveDangerZones(options.avoidZones);
    expect(tileInDangerZones(wild.x, wild.z, 0, zones)).toBe(true);
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const bank = { x: 3094, z: 3492, level: 0 };
    const route = finder.findPath(wild, bank, {
        state: { ...emptyWorldStateData(), members: true, canSlashWeb: true }, avoidZones: zones, useTeleportCatalog: false
    });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.waypoints.at(-1)).toMatchObject(bank);
    const outside = route.waypoints.findIndex(tile => wildernessLevelAt(tile) === 0);
    expect(outside).toBeGreaterThanOrEqual(0);
    expect(route.waypoints.slice(outside).some(tile => wildernessLevelAt(tile) > 0)).toBe(false);
}, 20000);

const airTemple = { x: 2839, z: 4830, level: 0 };
const ruins = { x: 2983, z: 3288, level: 0 };
const portal = { typecode: 1, id: 2465, name: 'Portal', ops: ['Use'], tile: airTemple, distance: 0 };

test('Leveler retries the Law portal when Use leaves the player beside it before banking', async () => {
    const bot = new AccountLeveler();
    const beside = { x: 2464, z: 4818, level: 0 };
    const entrana = { x: 2858, z: 3378, level: 0 };
    const lawPortal = { ...portal, id: 2472, tile: { ...beside, z: 4817 }, distance: 1 };
    let here = beside;
    let elapsed = 0;
    const actions: string[] = [];
    const restore = [
        stubProps(reader, {
            worldTile: () => here, locs: () => here === beside ? [lawPortal] : [],
            inventory: () => [
                { slot: 0, id: 1458, name: 'Law talisman', count: 1, ops: [], comId: 3214 },
                { slot: 1, id: 563, name: 'Law rune', count: 27, ops: [], comId: 3214 }
            ]
        }),
        stubProps(Loc.prototype, { interact: action => {
            actions.push(action);
            if (elapsed > 0 && action === 'Use') here = entrana;
            return true;
        } }),
        stubProps(Execution, { delayUntil: async (check, timeout = 6000) => {
            if (check()) return true;
            elapsed += timeout;
            return false;
        } }),
        stubProps(Banking, { open: async () => { actions.push('bank'); return here === entrana; } }),
        stubProps(Bank, { waitReady: async () => true, setNoteMode: async () => {} })
    ];
    bot['startBankClue'] = async () => true;
    try {
        await bot['selectAndStart']();
        expect(actions).toEqual(['Use', 'Use', 'bank']);
        expect(elapsed).toBeLessThan(15_000);
    } finally {
        restore.reverse().forEach(fn => fn());
    }
});

test.each([
    ['missing', []],
    ['stalled', ['Use', 'Use']],
    ['approaching', ['Use']],
    ['interrupted', ['Use']],
    ['loading', ['Use']],
    ['exited', ['Use', 'bank']],
    ['outside', ['bank']]
] satisfies [string, string[]][])('Leveler bank routing when the portal state is %s', async (state, expected) => {
    let here: WorldTile | null = state === 'outside' ? seers : airTemple;
    const actions: string[] = [];
    let elapsed = 0;
    const restore = [
        stubProps(reader, {
            worldTile: () => here,
            countDialogOpen: () => state === 'interrupted' && actions.length > 0,
            locs: () => state === 'missing' ? [] : [{ ...portal, distance: state === 'approaching' ? 4 : 1 }]
        }),
        stubProps(Loc.prototype, { interact: action => { actions.push(action); return true; } }),
        stubProps(Execution, { delayUntil: async (condition, timeout = 6000) => {
            if (state === 'loading') here = null;
            if (state === 'exited') here = ruins;
            elapsed += timeout;
            return condition();
        } }),
        stubProps(Banking, { open: async () => { actions.push('bank'); return true; } }),
        stubProps(Bank, { waitReady: async () => true, setNoteMode: async () => {} })
    ];
    try {
        expect(await gameSupplyPort(() => {}).bank()).toBe(state === 'outside' || state === 'exited');
        expect(actions).toEqual(expected);
        if (state === 'stalled') expect(elapsed).toBe(15_000);
    } finally {
        restore.reverse().forEach(fn => fn());
    }
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('Leveler leaves the Air altar before finding a walkable bank', async () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const opts = { state: { ...emptyWorldStateData(), items: { 'Air talisman': 1, 'Rune essence': 27 } }, useTeleportCatalog: false };
    let here = airTemple;
    let exiting = false;
    const logs: string[] = [];
    const restore = [
        stubProps(reader, { worldTile: () => here, locs: () => here === airTemple ? [portal] : [] }),
        stubProps(Loc.prototype, { interact: action => { exiting = action === 'Use'; return exiting; } }),
        stubProps(Execution, { delayUntil: async condition => {
            if (exiting) here = ruins;
            return condition();
        } }),
        stubProps(Navigator, { findPath: async (from, to) => finder.findPath(from, to, opts) }),
        stubProps(Traversal, { walkResilient: async (to, options) =>
            finder.findPath(here, to, { ...opts, avoidZones: resolveDangerZones(options.avoidZones) }).ok }),
        stubProps(Bank, { isOpen: () => false, openNearestAccess: async () => true, waitReady: async () => true, setNoteMode: async () => {} })
    ];
    try {
        expect(finder.findPath(airTemple, { x: 2725, z: 3491, level: 0 }, opts)).toMatchObject({ ok: false, reason: 'unreachable' });
        const opened = await gameSupplyPort(message => logs.push(message)).bank();
        expect(opened, logs.join('\n')).toBe(true);
        expect(here).toEqual(ruins);
    } finally {
        restore.reverse().forEach(fn => fn());
    }
}, 20000);

test('Banking forwards caller travel exclusions to the bank walk', async () => {
    const options = await travelOptions(lowe);
    let walked: WalkResilientOptions = { radius: 0 };
    const restore = [
        stubProps(reader, { worldTile: () => seers, locs: () => [] }),
        stubProps(Bank, { isOpen: () => false, openBooth: async () => true }),
        stubProps(Traversal, { walkResilient: async (_, opts) => { walked = opts; return true; } })
    ];
    try {
        expect(await Banking.open({ stand: { x: 3094, z: 3492, level: 0 }, preferNearby: false, avoidZones: options.avoidZones })).toBe(true);
        expect(walked.avoidZones).toEqual(options.avoidZones);
    } finally {
        restore.reverse().forEach(fn => fn());
    }
});
