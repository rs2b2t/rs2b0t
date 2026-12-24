import { beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ARENA_COVER, DEMON_COVER, EXPERIMENT_COVER, EXPERIMENT_TRAP } from '#/bot/api/ai/quests/strikeCombat.js';
import { DEMON_CORNER, DEMON_REFUGE, demonCover } from '#/bot/api/ai/quests/defs/grandtree/fight.js';
import { outOfReach, RING_EDGE, RING_OUTSIDE } from '#/bot/api/ai/quests/defs/treegnome/ring.js';
import { hasLineOfSightLocal } from '#/bot/event/webwalk/geometry/lineOfSight.js';
import CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { canTravel } from '#/bot/event/webwalk/rsmod/StepValidator.js';
import { changeLocCollision } from '#/bot/event/webwalk/rsmod/collision.js';
import { CollisionType } from '#/bot/event/webwalk/rsmod/flags.js';
import { Reader, bridgedLevel, forEachLoc, loadLocTypes, loadMapsquares, packCoord, parseLands } from '../../../../tools/nav/lib.js';
import { playMany, type Ground } from './defs/warlord.fixture.js';

const engine = process.env.ENGINE_DIR ?? join(homedir(), 'code/rs2b2t-engine');
const pathfinder = join(engine, 'src/engine/routefinder/NaivePathFinder.ts');
const present = [pathfinder, join(engine, 'data/pack/server/loc.dat'), join(engine, 'data/pack/client/config')].every(existsSync);
type Point = { x: number; z: number };

describe.skipIf(!present)('quest Strike packed geometry', () => {
    const collision = new CollisionEngine();
    let naive: (flags: CollisionEngine, ...args: number[]) => Uint32Array;
    beforeAll(async () => {
        naive = (await import(pathfinder)).findNaivePath;
        const types = loadLocTypes(engine).configs;
        for (const square of loadMapsquares(engine).filter(s => (s.mx === 40 && s.mz === 49) || (s.mx === 38 && s.mz === 154) || (s.mx === 38 && s.mz === 51) || (s.mx === 45 && s.mz === 54))) {
            const ox = square.mx * 64, oz = square.mz * 64;
            const lands = parseLands(new Reader(square.land));
            for (let level = 0; level < 4; level++) for (let x = 0; x < 64; x++) for (let z = 0; z < 64; z++) {
                collision.allocateIfAbsent(ox + x, oz + z, level);
                const coord = packCoord(x, z, level);
                const actual = bridgedLevel(lands, coord, x, z, level);
                if ((lands[coord] & 1) && actual >= 0) collision.changeFloor(ox + x, oz + z, actual, true);
            }
            forEachLoc(new Reader(square.loc), ({ locId, x, z, level, coord, shape, angle }) => {
                const type = types[locId];
                const actual = bridgedLevel(lands, coord, x, z, level);
                if (actual >= 0 && type?.blockwalk) changeLocCollision(collision, shape, angle, type.blockrange, type.length, type.width, type.active, ox + x, oz + z, actual, true);
            });
        }
    });
    const step = (src: Point, dest: Point, size: number): Point => {
        const next = naive(collision, 0, src.x, src.z, dest.x, dest.z, size, size, 1, 1, 0, CollisionType.NORMAL)[0];
        const dx = Math.sign(((next >> 14) & 0x3fff) - src.x);
        const dz = Math.sign((next & 0x3fff) - src.z);
        // Why: the engine's takeStep tries the diagonal for a body of one tile only.
        for (const [x, z] of size === 1 ? [[dx, dz], [dx, 0], [0, dz]] : [[dx, 0], [0, dz]]) {
            if ((x || z) && canTravel(collision, 0, src.x, src.z, x, z, size, 0, CollisionType.NORMAL)) return { x: src.x + x, z: src.z + z };
        }
        return src;
    };
    const sight = (src: Point, dest: Point, size: number) => hasLineOfSightLocal((x, z) => collision.get(x, z, 0),
        { lx: src.x, lz: src.z, size: 1 }, { lx: dest.x, lz: dest.z, size });
    test('all admitted arena approaches stop east of the rock in casting range', () => {
        for (let x = 2596; x <= 2603; x++) for (let z = 3166; z <= 3169; z++) {
            let npc = { x, z };
            for (let tick = 0; tick < 100; tick++) {
                npc = step(npc, ARENA_COVER, 2);
                expect(Math.max(npc.x - ARENA_COVER.x, npc.z - ARENA_COVER.z, ARENA_COVER.z - npc.z - 1), `from ${x},${z} at ${npc.x},${npc.z}`).toBeGreaterThan(1);
            }
            expect(sight(ARENA_COVER, npc, 2)).toBe(true);
        }
    });
    test('the demon cannot follow into the root passage', () => {
        let npc = { x: 2479, z: 9867 };
        for (let tick = 0; tick < 1000; tick++) {
            npc = step(npc, DEMON_COVER, 3);
            expect(npc.x - DEMON_COVER.x).toBeGreaterThan(1);
        }
        expect(sight(DEMON_COVER, npc, 3)).toBe(true);
    });
    test('the demon never comes beside the tile a low account picks for his row', () => {
        const beside = (npc: Point, tile: Point): boolean => {
            const dx = Math.max(npc.x - tile.x, tile.x - npc.x - 2, 0), dz = Math.max(npc.z - tile.z, tile.z - npc.z - 2, 0);
            return dx + dz <= 1;
        };
        const stands: Point[] = [{ x: 2479, z: 9867 }];
        for (const at of stands) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = { x: at.x + x, z: at.z + z };
            if (stands.some(tile => tile.x === next.x && tile.z === next.z)) continue;
            if (canTravel(collision, 0, at.x, at.z, x, z, 3, 0, CollisionType.NORMAL)) stands.push(next);
        }
        expect(stands.length).toBeGreaterThan(50);
        for (const from of stands) {
            expect(beside(from, DEMON_REFUGE)).toBe(false);
            const cover = demonCover(from);
            if (cover === DEMON_REFUGE) continue;
            expect(beside(from, cover), `from ${from.x},${from.z}`).toBe(false);
        }
        for (const z of [9865, 9866]) {
            let npc: Point = { x: 2486, z };
            for (let tick = 0; tick < 1000; tick++) {
                npc = step(npc, DEMON_CORNER, 3);
                expect(npc.z).toBeGreaterThanOrEqual(9864);
            }
            expect(sight(DEMON_CORNER, npc, 3)).toBe(true);
        }
        // Out of a spell's reach for good, which is why the account waits there until he leaves.
        for (const from of stands.filter(tile => demonCover(tile) === DEMON_REFUGE)) {
            let npc = from;
            for (let tick = 0; tick < 1000; tick++) npc = step(npc, DEMON_REFUGE, 3);
            expect(demonCover(npc), `from ${from.x},${from.z} at ${npc.x},${npc.z}`).toBe(DEMON_REFUGE);
        }
    });
    describe('the Khazard warlord from the edge of his ring', () => {
        const ground: Ground = {
            can: (at, dx, dz) => canTravel(collision, 0, at.x, at.z, dx, dz, 1, 0, CollisionType.NORMAL),
            sight: (from, to) => sight(from, to, 1),
            path: (at, to) => {
                const next = naive(collision, 0, at.x, at.z, to.x, to.z, 1, 1, 1, 1, 0, CollisionType.NORMAL)[0];
                return { x: (next >> 14) & 0x3fff, z: next & 0x3fff };
            }
        };
        test('one step takes the account out of his reach and back', () => {
            expect([outOfReach(RING_EDGE), outOfReach(RING_OUTSIDE)]).toEqual([false, true]);
            expect([ground.can(RING_EDGE, 0, -1), ground.can(RING_OUTSIDE, 0, 1)]).toEqual([true, true]);
        });
        test('he dies in nine minutes at Magic 13 without a blow', () => {
            const fights = playMany(100, ground);
            expect(fights).toMatchObject({ ended: 100, blows: 0 });
            expect(fights.middle).toBeLessThan(750);
            expect(fights.slow).toBeLessThan(900);
            expect(fights.casts).toBeLessThan(100);
        });
        test('clicks read a tick late cost a blow in one fight of ten', () => {
            const fights = playMany(100, ground, { late: 0.05 });
            expect(fights.ended).toBe(100);
            expect(fights.blows).toBeLessThan(10);
        });
        test('a hurt account casts from outside only, and still ends it', () => {
            expect(playMany(20, ground, { hurt: true })).toMatchObject({ ended: 20, blows: 0 });
        });
    });
    test('the small experiment stays trapped north-east of the casting tile', () => {
        let npc: Point = EXPERIMENT_TRAP;
        for (let tick = 0; tick < 1000; tick++) npc = step(npc, EXPERIMENT_COVER, 1);
        expect(npc).toMatchObject({ x: 2937, z: 3466 });
        expect(sight(EXPERIMENT_COVER, npc, 1)).toBe(true);
    });
    test('the bear cannot enter the southern one-tile gap', () => {
        const cover = { x: 2936, z: 3459 };
        let npc = { x: 2935, z: 3462 };
        for (let tick = 0; tick < 1000; tick++) {
            npc = step(npc, cover, 2);
            expect(npc.z - cover.z).toBeGreaterThan(1);
        }
        expect(sight(cover, npc, 2)).toBe(true);
    });
});
