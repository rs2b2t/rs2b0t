import { beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DAD_COVER, GENERAL_COVER, GUARD_COVER, type TrollCover } from '#/bot/api/ai/quests/defs/trollstronghold/cover.js';
import { ARENA_COVER, DEMON_COVER, EXPERIMENT_COVER, EXPERIMENT_TRAP } from '#/bot/api/ai/quests/strikeCombat.js';
import { hasLineOfSightLocal } from '#/bot/event/webwalk/geometry/lineOfSight.js';
import CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { canTravel } from '#/bot/event/webwalk/rsmod/StepValidator.js';
import { changeLocCollision } from '#/bot/event/webwalk/rsmod/collision.js';
import { CollisionType } from '#/bot/event/webwalk/rsmod/flags.js';
import { Reader, bridgedLevel, forEachLoc, loadLocTypes, loadMapsquares, packCoord, parseLands } from '../../../../tools/nav/lib.js';

const engine = process.env.ENGINE_DIR ?? join(homedir(), 'code/rs2b2t-engine');
const pathfinder = join(engine, 'src/engine/routefinder/NaivePathFinder.ts');
const present = [pathfinder, join(engine, 'data/pack/server/loc.dat'), join(engine, 'data/pack/client/config')].every(existsSync);
type Point = { x: number; z: number };
const SQUARES = [[40, 49], [38, 154], [45, 54], [45, 56], [44, 157]];

describe.skipIf(!present)('quest Strike packed geometry', () => {
    const collision = new CollisionEngine();
    let naive: (flags: CollisionEngine, ...args: number[]) => Uint32Array;
    beforeAll(async () => {
        naive = (await import(pathToFileURL(pathfinder).href)).findNaivePath;
        const types = loadLocTypes(engine).configs;
        for (const square of loadMapsquares(engine).filter(s => SQUARES.some(([mx, mz]) => s.mx === mx && s.mz === mz))) {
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
    const step = (src: Point, dest: Point, size: number, level = 0): Point => {
        const next = naive(collision, level, src.x, src.z, dest.x, dest.z, size, size, 1, 1, 0, CollisionType.NORMAL)[0];
        const dx = Math.sign(((next >> 14) & 0x3fff) - src.x);
        const dz = Math.sign((next & 0x3fff) - src.z);
        // Why: the server steps a body wider than one tile along x and then z, never cornerwise.
        for (const [x, z] of [size === 1 ? [dx, dz] : [dx, 0], [dx, 0], [0, dz]]) {
            if ((x || z) && canTravel(collision, level, src.x, src.z, x, z, size, 0, CollisionType.NORMAL)) return { x: src.x + x, z: src.z + z };
        }
        return src;
    };
    const sight = (src: Point, dest: Point, size: number, level = 0) => hasLineOfSightLocal((x, z) => collision.get(x, z, level),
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
    const beside = (npc: Point, cover: Point, size: number): boolean =>
        Math.max(npc.x - cover.x, cover.x - npc.x - size + 1, 0) + Math.max(npc.z - cover.z, cover.z - npc.z - size + 1, 0) <= 1;
    // Why: a troll chasing the run back starts from wherever that has taken him, so all of his way is walked with the player already on the cover.
    test.each<[string, TrollCover, number, Point]>([
        ['Dad from his map start', DAD_COVER, 3, { x: 2911, z: 3612 }],
        ['Dad from the Arena Exit start', DAD_COVER, 3, { x: 2912, z: 3613 }],
        ['the General', GENERAL_COVER, 2, { x: 2822, z: 10073 }],
        ['the General from the south edge of his ground', GENERAL_COVER, 2, { x: 2821, z: 10070 }],
        ['the General at his first lure', { ...GENERAL_COVER, cover: GENERAL_COVER.lures[0]! }, 2, { x: 2822, z: 10073 }],
        ['the General at his second lure', { ...GENERAL_COVER, cover: GENERAL_COVER.lures[1]! }, 2, { x: 2822, z: 10073 }],
        ['Twig from the hall', GUARD_COVER.Twig!, 2, { x: 2832, z: 10076 }],
        ['Berry from the hall', GUARD_COVER.Berry!, 2, { x: 2832, z: 10088 }]
    ])('%s stops short of the cover and in its sight', (_name, { cover }, size, start) => {
        let npc = start;
        for (let tick = 0; tick < 200; tick++) {
            npc = step(npc, cover, size, cover.level);
            expect(beside(npc, cover, size), `at ${npc.x},${npc.z}`).toBe(false);
        }
        expect(sight(cover, npc, size, cover.level), `stopped at ${npc.x},${npc.z}`).toBe(true);
    });
    // Why: a Dad already after the player is waited for on the cover and never lured, so wherever he starts he has to end in its sight.
    test('a Dad after the player comes into sight of the cover from anywhere in the arena', () => {
        const { cover } = DAD_COVER;
        const starts: Point[] = [{ x: 2911, z: 3612 }];
        for (const at of starts) for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            const next = { x: at.x + dx!, z: at.z + dz! };
            if (next.x < 2897 || next.x > 2924 || next.z < 3598 || next.z > 3628) continue;
            if (starts.some(seen => seen.x === next.x && seen.z === next.z)) continue;
            if (canTravel(collision, 0, at.x, at.z, dx!, dz!, 3, 0, CollisionType.NORMAL)) starts.push(next);
        }
        expect(starts.length).toBeGreaterThan(400);
        for (const start of starts) {
            let npc = start;
            for (let tick = 0; tick < 100; tick++) npc = step(npc, cover, 3);
            const where = `from ${start.x},${start.z} to ${npc.x},${npc.z}`;
            expect(beside(npc, cover, 3), where).toBe(false);
            expect(npc.x - cover.x, where).toBeLessThanOrEqual(10);
            expect(sight(cover, npc, 3), where).toBe(true);
        }
    });
    test('each lure sees its sleeping or waiting troll', () => {
        expect(sight(DAD_COVER.lures[0]!, { x: 2911, z: 3612 }, 3)).toBe(true);
        expect(sight(DAD_COVER.lures[0]!, { x: 2912, z: 3613 }, 3)).toBe(true);
        for (const lure of GUARD_COVER.Twig!.lures) expect(sight(lure, { x: 2832, z: 10079 }, 2)).toBe(true);
        for (const lure of GUARD_COVER.Berry!.lures) expect(sight(lure, { x: 2832, z: 10083 }, 2)).toBe(true);
        for (const lure of GENERAL_COVER.lures) expect(sight(lure, { x: 2822, z: 10073 }, 2, 2)).toBe(true);
    });
});
