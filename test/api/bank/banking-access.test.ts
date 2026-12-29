import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking, openNearestBank } from '#/bot/api/bank/Banking.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { gameSupplyPort, provision } from '#/bot/scripts/AccountLeveler/supplies.js';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import CollisionMap from '#/client/dash3d/CollisionMap.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

function fixture(distance: number, fishing = 1, guild = 'Fishing Guild') {
    const booth: LocSnapshot = {
        id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], distance,
        tile: guild === 'Fishing Guild' ? { x: 2585, z: 3419, level: 0 } : { x: 3512, z: 3481, level: 0 }
    };
    let here = { ...booth.tile, x: booth.tile.x + distance };
    let walked = false;
    const logs: string[] = [];
    const patches = [
        spyOn(reader, 'locs').mockImplementation(() => walked ? [] : [booth]),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Skills, 'level').mockImplementation(name => name === 'fishing' ? fishing : 1),
        spyOn(Quests, 'status').mockReturnValue('notStarted'),
        spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(Bank, 'waitReady').mockResolvedValue(true),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) =>
            to.x === 2616 && to.z === 3332 ? { ok: true, cost: 100, waypoints: [], expanded: 1, hops: [] } : { ok: false, reason: 'unreachable', expanded: 1 }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { here = tile; walked = true; return true; }),
        spyOn(Bank, 'openNearestAccess').mockResolvedValue(true)
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    return { logs, booth, here: () => here, walked: () => walked };
}

test.each([4, 5])('nearest-bank trips walk when the stand is over four tiles away (%i tiles)', async distance => {
    const f = fixture(0, 68);
    const tile = spyOn(Game, 'tile').mockReturnValue({ x: 2586 + distance, z: 3420, level: 0 });
    restores.push(() => tile.mockRestore());
    const bot = { setStatus: (s: string) => f.logs.push(s), log: (s: string) => f.logs.push(s) };
    const bank = await openNearestBank(bot);
    expect(bank?.name).toBe('Fishing Guild');
    expect(f.logs[0]).toBe('banking at Fishing Guild');
    expect(f.walked()).toBe(distance > 4);
    if (distance > 4) {
        expect(Traversal.walkResilient).toHaveBeenCalledWith(bank!.tile, {
            radius: 3, attempts: 4, timeoutMs: 180_000, log: expect.any(Function)
        });
    }
});

test.each([10, 40])('leveler skips a locked Fishing Guild booth visible %s tiles away and logs its alternative', async distance => {
    const f = fixture(distance);
    expect(await gameSupplyPort(message => f.logs.push(message)).bank()).toBe(true);
    expect(f.here()).toMatchObject({ x: 2616, z: 3332, level: 0 });
    expect(f.logs.some(message => /skip.*Fishing Guild/i.test(message))).toBe(true);
    expect(f.logs.some(message => message.includes('Ardougne West'))).toBe(true);
});

test.each([67, 68])('Fishing %s controls whether a visible guild booth can shortcut bank routing', async fishing => {
    const f = fixture(10, fishing);
    expect(await Banking.open()).toBe(true);
    expect(f.walked()).toBe(fishing < 68);
});

test('visible Canifis booths cannot bypass Priest in Peril', async () => {
    const f = fixture(10, 1, 'Canifis');
    expect(await Banking.open()).toBe(true);
    expect(f.here()).toMatchObject({ x: 2616, z: 3332, level: 0 });
});

test.each([false, true])('leveler checks the distant unlisted Gnome booth before opening it (connected=%j)', async connected => {
    const course = new Tile(2472, 3424, 1);
    const booth = new Tile(2447, 3424, 1);
    const grandTree = new Tile(2449, 3482, 1);
    const map = new CollisionMap();
    if (!connected) map.addLoc(40, 0, 1, map.sizeZ, 0, false);
    let here = course;
    let open = false;
    const clicks: Tile[] = [];
    const logs: string[] = [];
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => {
            const tile = here === course ? booth : grandTree.translate(0, 1);
            return [{ id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here) }];
        }),
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - here.x + 52, lz: z - here.z + 52 })),
        spyOn(reader, 'collisionFlags').mockImplementation((x, z) => map.flags[CollisionMap.index(x, z)]),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => grandTree.equals(to)
            ? { ok: true, cost: 100, waypoints: [], expanded: 1, hops: [] }
            : { ok: false, reason: 'unreachable', expanded: 1 }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { here = Tile.from(tile); return true; }),
        spyOn(Traversal, 'walkTo').mockResolvedValue(false),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            clicks.push(this.tile());
            open = connected || here.equals(grandTree);
            return open;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    const opened = await gameSupplyPort(message => logs.push(message)).bank();
    expect(opened, logs.join('\n')).toBe(true);
    expect(clicks).toEqual([connected ? booth : grandTree.translate(0, 1)]);
    expect(Traversal.walkTo).not.toHaveBeenCalled();
    expect(Traversal.walkResilient).toHaveBeenCalledTimes(connected ? 0 : 1);
});

test.each([1, 68])('failed bank travel never clicks a distant visible booth at Fishing %i', async fishing => {
    fixture(40, fishing);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    const open = spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { throw new Error('must not open after failed travel'); });
    restores.push(() => walk.mockRestore(), () => open.mockRestore());
    expect(await Banking.open()).toBe(false);
});

test.each([
    { range: 'adjacent', replacement: new Tile(3309, 3120), opens: true },
    { range: 'distant', replacement: new Tile(3325, 3128), opens: false }
])('Shantay opens only a nearby chest after the first target vanishes ($range replacement)', async ({ replacement, opens }) => {
    const stand = new Tile(3308, 3120);
    const stale = new Tile(3325, 3136);
    let chest = stale;
    let open = false;
    const clicks: Tile[] = [];
    const logs: string[] = [];
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue(stand),
        spyOn(reader, 'locs').mockImplementation(() => [{
            id: 2693, typecode: 0, name: 'Shantay chest', ops: ['Open'], tile: chest, distance: stand.distanceTo(chest)
        }]),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, op) {
            clicks.push(this.tile());
            open = op === 'Open' && this.distance() === 1;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            chest = replacement;
            return condition();
        }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open)
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));

    expect(await Banking.open({ stand, log: message => logs.push(message) }), logs.join('\n')).toBe(opens);
    expect(clicks).toEqual(opens ? [stale, replacement] : [stale]);
});

test.each(['loaded', 'unloaded', 'unreachable', 'interrupted', 'count prompt'])('leveler tries Al Kharid after the Shantay dialogue stalls (%s)', async outcome => {
    const shantay = new Tile(3308, 3120);
    const alKharid = new Tile(3269, 3167);
    let here = shantay;
    let chat = false;
    let resumed = false;
    let open = false;
    let continues = 0;
    const walks: Tile[] = [];
    const logs: string[] = [];
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => here.equals(shantay)
            ? [{ id: 2693, typecode: 0, name: 'Shantay chest', ops: ['Open'], tile: shantay.translate(1, 0), distance: 1 }]
            : [{ id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile: alKharid.translate(-1, 0), distance: 1 }]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
            walks.push(Tile.from(tile));
            if (alKharid.equals(tile) && outcome === 'unreachable') return false;
            here = Tile.from(tile);
            return true;
        }),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, op) {
            chat = this.id === 2693 && op === 'Open';
            resumed = false;
            open = this.id === 2213 && op === 'Use-quickly';
            return true;
        }),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: chat ? 1 : -1 })),
        spyOn(reader, 'chatContinueComId').mockImplementation(() => chat && !resumed ? 2 : -1),
        spyOn(Input, 'continueDialog').mockImplementation(() => {
            resumed = true;
            chat = ++continues === 1;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(EventSignal, 'pending').mockImplementation(() => outcome === 'interrupted' && resumed),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => outcome === 'count prompt' && resumed),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankItems').mockReturnValue([]),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open && outcome === 'loaded'),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));

    const banked = await gameSupplyPort(message => logs.push(message)).bank();
    expect(logs).toContain('bank: failed to Continue the object dialogue');
    expect(logs).toContain('bank: object dialogue completed without opening the bank');
    expect(banked, logs.join('\n')).toBe(outcome === 'loaded');
    expect(walks).toEqual(outcome === 'interrupted' || outcome === 'count prompt' ? [shantay] : [shantay, alKharid]);
    expect(Bank.setNoteMode).toHaveBeenCalledTimes(outcome === 'loaded' ? 1 : 0);
});

const respawnCases = [
    { bank: 'Draynor', booth: new Tile(3091, 3242), start: new Tile(3105, 3245), timeoutTile: new Tile(3241, 3264) },
    { bank: 'Ardougne West', booth: new Tile(2615, 3331), start: new Tile(2619, 3332), timeoutTile: new Tile(3240, 3262) }
].flatMap(site => ['click', 'walk'].map(during => ({ ...site, during })));

test.each(respawnCases)('leveler reroutes after respawning during the $bank booth $during', async ({ booth, start, timeoutTile, during }) => {
    const alKharid = new Tile(3268, 3169);
    const respawn = new Tile(3222, 3218);
    let here = start;
    let open = false;
    const logs: string[] = [];
    const clicks: Tile[] = [];
    const patches = [
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => [booth, alKharid]
            .filter(tile => tile.distanceTo(here) <= 52)
            .map(tile => ({ id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here) }))),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            clicks.push(this.tile());
            open = this.tile().equals(alKharid) && this.tile().distanceTo(here) <= 2;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (during === 'click' && here === start) here = respawn;
            return condition();
        }),
        spyOn(Traversal, 'walkTo').mockImplementation(async tile => {
            if (here === start) here = respawn;
            if (alKharid.equals(tile)) here = timeoutTile;
            return false;
        }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
            expect(here).toEqual(respawn);
            here = Tile.from(tile);
            return true;
        }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    const opened = await gameSupplyPort(message => logs.push(message)).bank();
    expect(opened, logs.join('\n')).toBe(true);
    expect(clicks).toEqual([booth, alKharid]);
    expect(Traversal.walkTo).toHaveBeenCalledTimes(during === 'click' ? 0 : 1);
    expect(here).toMatchObject({ x: 3269, z: 3167, level: 0 });
});

test('the low-level bank opener never clicks a locked guild booth', async () => {
    fixture(10);
    const clicks: number[] = [];
    const patches = [
        spyOn(reader, 'toLocal').mockReturnValue({ lx: 10, lz: 10 }),
        spyOn(Input, 'interactLoc').mockImplementation((x) => { clicks.push(x); return false; }),
        spyOn(Execution, 'delayUntil').mockResolvedValue(false),
        spyOn(Traversal, 'walkTo').mockResolvedValue(false)
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    expect(await Bank.openNearest('Bank booth', 'Use-quickly')).toBe(false);
    expect(clicks).toEqual([]);
});

test('leveler uses a reachable Seers booth when the first equally near counter is blocked', async () => {
    const here = new Tile(2723, 3492);
    const reachable = new Tile(2723, 3494);
    const booths = [new Tile(2721, 3494), new Tile(2722, 3494), reachable];
    const base = new Tile(2680, 3440);
    const logs: string[] = [];
    let open = false;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue(here),
        spyOn(reader, 'locs').mockReturnValue(booths.map(tile => ({
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
        }))),
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - base.x, lz: z - base.z })),
        spyOn(reader, 'collisionFlags').mockImplementation((lx, lz) => {
            const { x, z } = base.translate(lx, lz);
            return z >= 3494 || (z === 3493 && x < 2723) ? CollisionFlag.WALK_SCENERY : 0;
        }),
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            open = this.tile().equals(reachable);
            return true;
        }),
        spyOn(Navigator, 'findPath').mockResolvedValue({
            ok: true, waypoints: [here, new Tile(2722, 3493), new Tile(2721, 3493)], cost: 2, expanded: 3, hops: []
        }),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => { await Promise.resolve(); return condition(); }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    expect(await gameSupplyPort(message => logs.push(message)).bank(), logs.slice(-16).join('\n')).toBe(true);
    expect(Navigator.findPath).not.toHaveBeenCalled();
});

test.each([0, 1])('leveler reopens the Seers booth straight ahead after unequipping with %i missed clicks', async misses => {
    const here = new Tile(2722, 3493);
    const booths = [new Tile(2721, 3494), new Tile(2722, 3494)];
    const base = new Tile(2680, 3440);
    const map = new CollisionMap();
    const clicks: Tile[] = [];
    let open = true;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue(here),
        spyOn(reader, 'locs').mockReturnValue(booths.map(tile => ({
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(here)
        }))),
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - base.x, lz: z - base.z })),
        spyOn(reader, 'collisionFlags').mockImplementation((x, z) => map.flags[CollisionMap.index(x, z)]),
        spyOn(Input, 'interactLoc').mockImplementation((x, z) => {
            clicks.push(base.translate(x, z));
            open = clicks.length > misses && map.testLoc(here.x - base.x, here.z - base.z, x, z, 1, 1, 0);
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check()),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open),
        spyOn(Bank, 'setNoteMode').mockResolvedValue()
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    const port = gameSupplyPort(() => {});
    port.equipment = () => ['Rune pickaxe'];
    port.unequip = async () => true;
    port.deposit = async () => { expect(Bank.ready()).toBe(true); };
    port.closeBank = async () => { open = false; return true; };
    port.stock = () => ({ 'limpwurt root': 100 });
    await provision({
        id: 'stock-super-strength', label: 'Stock super strength potions', objective: 'attack', script: 'PotionMaker',
        settings: { herb: 'Kwuarm' }, needs: [{ item: 'Limpwurt root', count: 100 }]
    }, port);
    expect(clicks).toEqual(Array(misses + 1).fill(booths[1]));
});

function seersBooth(misses: number, loadsOn: number) {
    let clicks = 0;
    let open = false;
    const loaded = () => open && clicks >= loadsOn;
    const patches = [
        spyOn(reader, 'worldTile').mockReturnValue({ x: 2726, z: 3488, level: 0 }),
        spyOn(reader, 'locs').mockReturnValue([{
            id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], distance: 6, tile: { x: 2721, z: 3494, level: 0 }
        }]),
        spyOn(Traversal, 'walkTo').mockResolvedValue(false),
        spyOn(Loc.prototype, 'interact').mockImplementation(() => { open = ++clicks > misses; return true; }),
        spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1),
        spyOn(reader, 'bankSnapshotReady').mockImplementation(loaded),
        spyOn(reader, 'bankSideSnapshotReady').mockImplementation(loaded),
        spyOn(reader, 'bankSideItems').mockReturnValue([]),
        spyOn(reader, 'bankItems').mockImplementation(() => loaded() ? [
            { id: 440, name: 'Iron ore', count: 9, slot: 0, comId: 5382, ops: [] },
            { id: 453, name: 'Coal', count: 18, slot: 1, comId: 5382, ops: [] }
        ] : []),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            if (open && !loaded()) open = false;
            return condition();
        })
    ];
    restores.push(...patches.map(patch => () => patch.mockRestore()));
    const port = gameSupplyPort(() => {});
    port.closeBank = async () => {
        expect(Bank.ready()).toBe(true);
        open = false;
        return true;
    };
    return { port, clicks: () => clicks };
}

test.each([4, 5])('steel prep retries when Seers bank closes before loading after %i missed clicks', async misses => {
    const { port, clicks } = seersBooth(misses, misses + 2);
    await provision({
        id: 'smelt-steel-ardougne', label: 'smelt steel at Ardougne', objective: 'smithing', script: 'SmelterBot',
        settings: { bar: 'Steel' }, needs: [{ item: 'Iron ore', count: 9 }, { item: 'Coal', count: 18 }]
    }, port);
    expect(clicks()).toBe(misses + 2);
});

test('a booth that closes on every load exhausts the six attempts', async () => {
    const { port, clicks } = seersBooth(0, Infinity);
    expect(await port.bank()).toBe(false);
    expect(clicks()).toBe(6);
});
