import { beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HD_TILE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { hasLineOfSightLocal } from '#/bot/event/webwalk/geometry/lineOfSight.js';
import CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { canTravel } from '#/bot/event/webwalk/rsmod/StepValidator.js';
import { changeLocCollision } from '#/bot/event/webwalk/rsmod/collision.js';
import { CollisionFlag, CollisionType } from '#/bot/event/webwalk/rsmod/flags.js';
import { Reader, bridgedLevel, forEachLoc, loadLocTypes, loadMapsquares, packCoord, parseLands } from '../../../../../tools/nav/lib.js';

const engine = process.env.ENGINE_DIR ?? join(homedir(), 'code/rs2b2t-engine');
const pathfinder = join(engine, 'src/engine/routefinder/NaivePathFinder.ts');
const validator = join(engine, 'src/engine/routefinder/LineValidator.ts');
const present = [pathfinder, validator, join(engine, 'data/pack/server/loc.dat'), join(engine, 'data/pack/client/config')].every(existsSync)
    && ['data/pack/.cache/maps-server.zip', 'data/pack/server/maps/m39_72'].some(path => existsSync(join(engine, path)));

type Point = { x: number; z: number };
type Chaser = Point & { waypoint?: Point };

const MOTHER = 3;
const JUNIOR = 2;
/** The injured Jossik lies still on this tile and the ones north and east of it. */
const JOSSIK = { x: 2518, z: 4633, size: 2 };
const OCCUPIED = CollisionFlag.NPC | CollisionFlag.PLAYER;

describe.skipIf(!present)('Horror from the Deep packed safespot geometry', () => {
    const collision = new CollisionEngine();
    const cover: Point = HD_TILE.SAFESPOT;
    let naive: (flags: CollisionEngine, ...args: number[]) => Uint32Array;
    let lineOfWalk: (flags: CollisionEngine, ...args: number[]) => boolean;

    beforeAll(async () => {
        naive = (await import(pathToFileURL(pathfinder).href)).findNaivePath;
        lineOfWalk = (await import(pathToFileURL(validator).href)).hasLineOfWalk;
        const types = loadLocTypes(engine).configs;
        const square = loadMapsquares(engine).find(({ mx, mz }) => mx === 39 && mz === 72)!;
        expect(square).toBeDefined();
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
        collision.changeNpc(JOSSIK.x, JOSSIK.z, 0, JOSSIK.size, true);
        collision.changePlayer(cover.x, cover.z, 0, 1, true);
    });

    // Why: the server queues no step for a path that ends where the body already stands, so the tile it was last walking to stays its goal.
    const step = (npc: Chaser, dest: Point, size: number): Chaser => {
        const next = naive(collision, 0, npc.x, npc.z, dest.x, dest.z, size, size, 1, 1, 0, CollisionType.NORMAL)[0];
        const aim = { x: (next >> 14) & 0x3fff, z: next & 0x3fff };
        const waypoint = aim.x === npc.x && aim.z === npc.z ? npc.waypoint : aim;
        if (!waypoint) return npc;
        const dx = Math.sign(waypoint.x - npc.x), dz = Math.sign(waypoint.z - npc.z);
        for (const [x, z] of [[dx, 0], [0, dz]]) {
            if ((x || z) && canTravel(collision, 0, npc.x, npc.z, x, z, size, OCCUPIED, CollisionType.NORMAL)) {
                const at = { x: npc.x + x, z: npc.z + z };
                return at.x === waypoint.x && at.z === waypoint.z ? at : { ...at, waypoint };
            }
        }
        return { ...npc, waypoint };
    };
    const offset = (npc: Point, size: number): Point => ({
        x: Math.max(npc.x - cover.x, cover.x - npc.x - size + 1, 0),
        z: Math.max(npc.z - cover.z, cover.z - npc.z - size + 1, 0)
    });
    const beside = (npc: Point, size: number): boolean => offset(npc, size).x + offset(npc, size).z <= 1;
    const castable = (npc: Point, size: number): boolean => Math.max(offset(npc, size).x, offset(npc, size).z) <= 10
        && hasLineOfSightLocal((x, z) => collision.get(x, z, 0), { lx: cover.x, lz: cover.z, size: 1 }, { lx: npc.x, lz: npc.z, size });
    // Why: the server minds the walls when it puts a body down near `origin`, and neither the body's size nor who is there.
    const squares = (origin: Point, min: number, max: number): Point[] => {
        const found: Point[] = [];
        for (let x = origin.x - max; x <= origin.x + max; x++) for (let z = origin.z - max; z <= origin.z + max; z++) {
            if (Math.max(Math.abs(x - origin.x), Math.abs(z - origin.z)) < min) continue;
            if ((collision.get(x, z, 0) & CollisionFlag.WALK_BLOCKED) === 0 && lineOfWalk(collision, 0, x, z, origin.x, origin.z, 1, 1, 1, 1, 0)) found.push({ x, z });
        }
        return found;
    };
    const occupied = (npc: Point, size: number): boolean => Array.from({ length: size * size }, (_, i) =>
        collision.get(npc.x + (i % size), npc.z + Math.floor(i / size), 0)).some(flags => (flags & OCCUPIED) !== 0);
    const chase = (start: Point, size: number): Point => {
        let npc: Chaser = start;
        for (let tick = 0; tick < 200; tick++) {
            npc = step(npc, cover, size);
            expect(beside(npc, size), `from ${start.x},${start.z} at ${npc.x},${npc.z}`).toBe(false);
        }
        return { x: npc.x, z: npc.z };
    };

    test('the tile can be walked to from the ladder and from Jossik', () => {
        expect(HD_TILE.SAFESPOT.level).toBe(HD_TILE.CAVERN_LANDING.level);
        for (const from of [HD_TILE.CAVERN_LANDING, HD_TILE.JOSSIK]) {
            expect(squares(from, 0, 4)).toContainEqual({ x: cover.x, z: cover.z });
        }
    });

    test('the mother stops 2 tiles north of it from everywhere she is put down', () => {
        const starts = squares({ x: 2520, z: 4646 }, 0, 8);
        expect(starts.length).toBeGreaterThan(200);
        for (const start of starts) {
            const end = chase(start, MOTHER);
            expect(end, `from ${start.x},${start.z}`).toEqual({ x: 2519, z: 4635 });
            expect(castable(end, MOTHER)).toBe(true);
        }
    });

    // Why: the player talks to Jossik from beside him and is held there until the junior is put down 2 to 5 tiles away.
    test('the junior stops short of it and in its sight from every open tile he is put down on', () => {
        const starts = new Map<string, Point>();
        for (const player of [{ x: 2517, z: 4633 }, { x: 2517, z: 4634 }, { x: 2518, z: 4635 }, { x: 2519, z: 4635 }]) {
            for (const start of squares(player, 2, 5)) if (!occupied(start, JUNIOR)) starts.set(`${start.x},${start.z}`, start);
        }
        expect(starts.size).toBeGreaterThan(60);
        for (const start of starts.values()) {
            const end = chase(start, JUNIOR);
            expect(castable(end, JUNIOR), `from ${start.x},${start.z} to ${end.x},${end.z}`).toBe(true);
        }
    });

    test('a junior put down on Jossik is beside it, so his fight keeps Protect from Melee', () => {
        const start = { x: 2517, z: 4633 };
        expect(squares(cover, 2, 5)).toContainEqual(start);
        expect(beside(start, JUNIOR)).toBe(true);
        expect(castable(start, JUNIOR)).toBe(true);
    });
});
