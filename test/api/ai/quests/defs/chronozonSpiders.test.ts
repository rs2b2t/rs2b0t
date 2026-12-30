import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { reader, type NpcSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { fightChronozon, SAFESPOT, BLASTS } from '#/bot/api/ai/quests/defs/familycrest/chronozon.js';
import { FC_ID } from '#/bot/api/ai/quests/defs/familycrest/areas.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import * as liveState from '#/bot/event/webwalk/worldStateLive.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => { mock.restore(); GameMessages.reset(); });

test('moves away from an approaching spider during a blast and waits to loot a guarded crest', async () => {
    let me = SAFESPOT;
    const demon = new Tile(3087, 9937, 0);
    let spider: Tile | null = null;
    let dropped = false;
    let held = false;
    let guardedTicks = 0;
    let casts = 0;
    let stoppedShort = false;
    let retaliate = true;
    const spells: string[] = [];
    const destinations: WorldTile[] = [];
    const npc = (id: number, tile: Tile, size: number): NpcSnapshot => ({
        id, index: id, size, tile, distance: tile.distanceTo(me), name: String(id), ops: ['Attack'],
        anim: -1, level: 1, inCombat: false, health: 1, totalHealth: 1, faceEntity: -1
    });
    const tick = () => {
        if (casts === 1) spider = SAFESPOT;
        if (dropped && ++guardedTicks > 4) spider = null;
    };
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { retaliate = on; return true; });
    spyOn(Game, 'tile').mockImplementation(() => me);
    spyOn(Reachability, 'lineOfSight').mockReturnValue(true);
    spyOn(reader, 'npcs').mockImplementation(() => [...(dropped ? [] : [npc(667, demon, 3)]), ...(spider ? [npc(134, spider, 1)] : [])]);
    spyOn(reader, 'groundItems').mockImplementation(() => dropped && !held ? [{
        id: FC_ID.CREST_FROM_CHRONOZON, tile: demon, count: 1, distance: demon.distanceTo(me), ops: ['Take'], name: 'Crest part'
    }] : []);
    spyOn(reader, 'inventory').mockImplementation(() => held ? [{
        slot: 0, comId: 3214, id: FC_ID.CREST_FROM_CHRONOZON, name: 'Crest part', ops: [], count: 1
    }] : []);
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { for (let i = 0; i < n; i++) tick(); });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async (cond, n) => {
        for (let i = 0; !cond() && i < n; i++) tick();
        return cond();
    });
    spyOn(WalkExecutor, 'walkTo').mockImplementation(async (dest, opts) => {
        if (spider) expect(opts?.avoidZones).toContainEqual({ minX: spider.x - 1, maxX: spider.x + 1, minZ: spider.z - 1, maxZ: spider.z + 1, level: 0 });
        destinations.push(dest);
        if (dropped && !stoppedShort) { stoppedShort = true; return true; }
        me = Tile.from(dest);
        return true;
    });
    spyOn(Game, 'castOnNpc').mockImplementation(async spell => {
        expect(retaliate).toBe(false);
        expect(QuestPrayerState.held).toBe('none');
        if (spider) expect(me.distanceTo(spider)).toBeGreaterThan(2);
        spells.push(spell);
        if (++casts > 1) GameMessages.record('Chronozon weakens...');
        if (casts === 6) { dropped = true; spider = demon; }
        return true;
    });
    spyOn(GroundItem.prototype, 'interact').mockImplementation(() => {
        expect(spider).toBeNull();
        expect(me).toEqual(demon);
        held = true;
        return true;
    });
    expect(await fightChronozon(() => {})).toBe(true);
    expect(spells).toEqual(['Wind blast', ...BLASTS, 'Fire blast']);
    expect(destinations[0]).not.toEqual(demon);
    expect(destinations.at(-1)).toEqual(demon);
    expect(retaliate).toBe(false);
});

const bend = new Tile(3093, 9952, 0);
const spider = new Tile(3089, 9945, 0);
const passageSpider: NpcSnapshot = {
    id: 134, index: 1, size: 1, tile: spider, distance: spider.distanceTo(bend), name: 'Poison spider',
    ops: [], anim: -1, level: 64, inCombat: false, health: 1, totalHealth: 1, faceEntity: -1
};

test.each<['failed' | 'interrupted', number]>([
    ['failed', 2],
    ['interrupted', 1]
])('walk outcome %s at the bend limits attempts to %i', async (outcome, attempts) => {
    spyOn(Game, 'tile').mockReturnValue(bend);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Game, 'runEnabled').mockReturnValue(true);
    spyOn(reader, 'npcs').mockReturnValue([passageSpider]);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    const previous = WalkExecutor.lastOutcome;
    const walk = spyOn(WalkExecutor, 'walkTo').mockImplementation(async () => {
        WalkExecutor.lastOutcome = outcome;
        return false;
    });
    try {
        expect(await fightChronozon(() => {})).toBe(false);
        expect(walk).toHaveBeenCalledTimes(attempts);
    } finally {
        WalkExecutor.lastOutcome = previous;
    }
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('the gate approach and spider exclusions lead through the dungeon to a casting tile', async () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const options = { state: { ...emptyWorldStateData(), members: true }, useTeleportCatalog: false };
    let me = new Tile(3093, 3493, 0);
    let crossed = false;
    let dose = Number(FC_ID.ANTIPOISON_2);
    spyOn(reader, 'inventory').mockImplementation(() => [{ id: dose, slot: 0, count: 1, name: 'Antipoison', comId: 3214, ops: ['Drink'] }]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(action => {
        expect(action).toBe('Drink');
        expect(me.z).toBeGreaterThan(9955);
        dose = FC_ID.ANTIPOISON_1;
        return true;
    });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async cond => cond());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(reader, 'npcs').mockImplementation(() => me.equals(bend) ? [passageSpider] : []);
    spyOn(Game, 'tile').mockImplementation(() => me);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Game, 'runEnabled').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockImplementation(() => crossed);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    const approach = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        expect(finder.findPath(me, dest, options).ok).toBe(true);
        expect(dest.z).toBeGreaterThan(9955);
        me = Tile.from(dest);
        return true;
    });
    spyOn(reader, 'worldTile').mockImplementation(() => me);
    spyOn(reader, 'combatLevel').mockReturnValue(60);
    spyOn(liveState, 'snapshotWorldStateData').mockReturnValue(options.state);
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => { await Promise.resolve(); return cond(); });
    const walks = spyOn(WalkExecutor, 'walkTo');
    spyOn(Navigator, 'findPath').mockImplementation(async (from, dest, opts) => finder.findPath(from, dest, {
        ...opts, avoidDoors: new Set(opts?.avoidDoors?.map(t => `${t.x}|${t.z}`))
    }));
    spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementation(async (tiles: WorldTile[]) => {
        expect(dose).toBe(FC_ID.ANTIPOISON_1);
        expect(tiles.some(t => spider.equals(t))).toBe(false);
        me = Tile.from(tiles.at(-1)!);
        if (me.z < 9934) crossed = true;
        else expect(me).toEqual(bend);
        return 'arrived';
    });
    const outcome = WalkExecutor.lastOutcome;
    try {
        expect(await fightChronozon(() => {})).toBe(false);
        expect(approach).toHaveBeenCalledTimes(1);
        expect(me.z).toBeLessThan(9934);
        const zones = walks.mock.calls.map(([, opts]) => opts?.avoidZones ?? []);
        expect(zones.map(z => z.length)).toEqual([3, 4, 4]);
        expect(zones[1]![3]).toEqual({ minX: 3088, maxX: 3090, minZ: 9944, maxZ: 9946, level: 0 });
        expect(zones[2]![3]).toEqual({ minX: 3089, maxX: 3089, minZ: 9945, maxZ: 9945, level: 0 });
    } finally {
        WalkExecutor.lastOutcome = outcome;
    }
});
