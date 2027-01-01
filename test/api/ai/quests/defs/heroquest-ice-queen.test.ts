import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { killIceQueen } from '#/bot/api/ai/quests/defs/heroquest/feather.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { Input } from '#/bot/input/Input.js';
import { loadDefaultFinder } from '../../../../lib/navigation.js';

afterEach(() => mock.restore());

const tile = { x: 2866, z: 9953, level: 0 };
const health = new Map([
    [31012, 38], [31027, 37], [31032, 31], [31044, 29], [31048, 26], [31059, 23],
    [31079, 21], [31091, 17], [31097, 11], [31103, 2], [31109, 3], [31112, 0]
]);

test.each(['depleted', 'lobster', 'protected'])('Ice Queen retreats on damage only without rations or protection (%s)', async supply => {
    let tick = 31012;
    let hp = 38;
    let retaliate = true;
    const walks: WorldTile[] = [];
    const pack = [{ id: 2149, name: 'Lava eel', slot: 0, count: 1, comId: 3214, ops: ['Eat'] }];
    if (supply === 'lobster') pack.push({ id: 379, name: 'Lobster', slot: 1, count: 1, comId: 3214, ops: ['Eat'] });
    spyOn(reader, 'worldTile').mockReturnValue(tile);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([{
        id: 795, name: 'Ice Queen', tile: HERO_TILE.ICE_QUEEN, distance: 2, ops: ['Attack'],
        index: 1, anim: -1, size: 1, level: 111, inCombat: true, health: 40, totalHealth: 104, faceEntity: -1
    }]);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { retaliate = on; return true; });
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'hitpoints' ? 51 : 45);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(Prayer, 'max').mockReturnValue(45);
    spyOn(Prayer, 'points').mockReturnValue(supply === 'protected' ? 45 : 0);
    spyOn(Prayer, 'active').mockReturnValue(supply === 'protected');
    spyOn(Prayer, 'available').mockReturnValue(supply === 'protected');
    spyOn(Prayer, 'set').mockResolvedValue(supply === 'protected');
    spyOn(Input, 'interactNpc').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockImplementation(() => hp === 0 || (supply !== 'depleted' && tick >= 31032));
    spyOn(Execution, 'delayTicks').mockImplementation(async n => {
        for (let i = 0; i < n; i++) hp = health.get(++tick) ?? hp;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => { walks.push(dest); return true; });

    expect(await killIceQueen('melee', () => {})).toBe(false);
    if (supply === 'depleted') {
        expect(hp).toBe(37);
        expect(retaliate).toBe(false);
        expect(walks).toEqual([HERO_TILE.ICE_QUEEN_EXIT]);
    } else {
        expect(tick).toBe(31032);
        expect(walks).toEqual([]);
    }
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('the retreat reaches the surface in one ladder from the Ice Queen', () => {
    const finder = loadDefaultFinder('out/collision.lcnav.gz');
    const route = finder.findPath(tile, HERO_TILE.ICE_QUEEN_EXIT, { state: emptyWorldStateData(), useTeleportCatalog: false });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.waypoints.filter(w => w.transport)).toMatchObject([
        { x: 2859, z: 3520, transport: { locName: 'Ladder', action: 'Climb-up' } }
    ]);
});
