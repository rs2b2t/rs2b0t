import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { canTravel } from '#/bot/event/webwalk/rsmod/StepValidator.js';
import { CollisionFlag, CollisionType } from '#/bot/event/webwalk/rsmod/flags.js';
import CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { DEMON_COVER } from '#/bot/api/ai/quests/strikeCombat.js';
import { SAFESPOT } from '#/bot/api/ai/quests/defs/familycrest/chronozon.js';
import { TREE_SPIRIT_SAFESPOT } from '#/bot/api/ai/quests/defs/lostcityCombat.js';
import { besideBody, bodyGap, COVERS, CoverWatch, lureTile, type CoverLook } from '#/bot/api/ai/quests/fight/covers.js';
import { chase, flight, gap, reaches, sees, waypoint, type Ground, type Point } from '../../../../../tools/nav/npcChase.js';
import { arenaGround, FIXTURE, type Arena } from '../../../../../tools/nav/quest-arenas.js';

const arenas = new Map((JSON.parse(readFileSync(FIXTURE, 'utf8')) as Arena[]).map(arena => [arena.name, arena]));
const SPELL_RANGE = 10;
const STEPS: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Every tile a body can walk to from `from` without leaving `within`. */
function walked({ flags, level }: Ground, from: Point, size: number, within: (tile: Point) => boolean): Point[] {
    const tiles = [from];
    const seen = new Set([`${from.x},${from.z}`]);
    for (const { x, z } of tiles) {
        for (const [dx, dz] of STEPS) {
            const next = { x: x + dx, z: z + dz };
            const key = `${next.x},${next.z}`;
            if (seen.has(key) || (size > 1 && dx !== 0 && dz !== 0) || !within(next)) continue;
            if (!canTravel(flags, level, x, z, dx, dz, size, 0, CollisionType.NORMAL)) continue;
            seen.add(key);
            tiles.push(next);
        }
    }
    return tiles;
}

interface Foe {
    name: string;
    arena: string;
    stands: readonly Tile[];
    /** From the content: its map spawn, size, wander range, and the maxrange it chases to. */
    spawn: [number, number];
    size: number;
    wander: number;
    leash: number;
    /** A tile the account comes in by. */
    enter: [number, number];
    /** Share of all its tiles a chase from which ends short of the first stand and in its sight. */
    holds: number;
}

const FOES: Foe[] = [
    { name: 'Dad', arena: 'dad', stands: COVERS.dad.stands, spawn: [2912, 3613], size: 3, wander: 5, leash: 50, enter: [2897, 3618], holds: 1 },
    { name: 'the southern Troll General', arena: 'troll generals', stands: COVERS.trollGeneral.stands, spawn: [2822, 10073], size: 2, wander: 3, leash: 10, enter: [2836, 10090], holds: 1 },

    { name: 'the Dagannoth mother', arena: 'dagannoth cavern', stands: COVERS.dagannoth.stands, spawn: [2520, 4646], size: 3, wander: 8, leash: 20, enter: [2515, 4633], holds: 0.95 },
    { name: 'the dagannoth junior', arena: 'dagannoth cavern', stands: COVERS.dagannoth.stands, spawn: [2520, 4646], size: 2, wander: 8, leash: 20, enter: [2515, 4633], holds: 0.95 },
    { name: 'Othainian', arena: 'iban demons', stands: COVERS.othainian.stands, spawn: [2122, 4562], size: 3, wander: 6, leash: 9, enter: [2125, 4566], holds: 1 },
    { name: 'Doomion', arena: 'iban demons', stands: COVERS.doomion.stands, spawn: [2134, 4565], size: 3, wander: 6, leash: 9, enter: [2129, 4566], holds: 1 },
    { name: 'Holthion', arena: 'iban demons', stands: COVERS.holthion.stands, spawn: [2132, 4554], size: 3, wander: 6, leash: 9, enter: [2129, 4566], holds: 1 },
    { name: 'the Ice Queen', arena: 'ice queen', stands: COVERS.iceQueen.stands, spawn: [2866, 9956], size: 1, wander: 5, leash: 7, enter: [2866, 9960], holds: 0.6 },
    { name: 'the Jailer', arena: 'jailer', stands: COVERS.jailer.stands, spawn: [2933, 9693], size: 1, wander: 5, leash: 7, enter: [2932, 9693], holds: 0.9 },
    { name: 'the southern sick mourner', arena: 'mourner headquarters', stands: COVERS.sickMourner.stands, spawn: [2551, 3324], size: 1, wander: 1, leash: 3, enter: [2550, 3326], holds: 0.9 },

    { name: 'the southern Entrana zombie', arena: 'entrana zombies', stands: COVERS.entranaZombie.stands, spawn: [2846, 9756], size: 1, wander: 9, leash: 11, enter: [2822, 9774], holds: 0.68 },
    { name: 'the nearest Entrana zombie', arena: 'entrana zombies', stands: COVERS.entranaZombie.stands, spawn: [2842, 9766], size: 1, wander: 9, leash: 11, enter: [2822, 9774], holds: 0.39 },
    { name: 'the Black demon', arena: 'grand tree caves', stands: [DEMON_COVER], spawn: [2484, 9862], size: 3, wander: 5, leash: 20, enter: [2472, 9865], holds: 1 },
    { name: 'Chronozon', arena: 'chronozon', stands: [SAFESPOT], spawn: [3087, 9937], size: 3, wander: 5, leash: 8, enter: [3089, 9932], holds: 1 },
    { name: 'the Tree spirit', arena: 'tree spirit', stands: [TREE_SPIRIT_SAFESPOT], spawn: [2860, 9737], size: 1, wander: 5, leash: 7, enter: [2860, 9731], holds: 0.75 },
    { name: 'Gorad', arena: 'toban camp', stands: COVERS.gorad.stands, spawn: [2577, 3021], size: 2, wander: 3, leash: 5, enter: [2576, 3029], holds: 1 },
    { name: 'the Blue dragon nearest the pocket', arena: 'taverley blue dragons', stands: COVERS.blueDragon.stands, spawn: [2899, 9802], size: 4, wander: 4, leash: 6, enter: [2923, 9803], holds: 1 }
];

function groundOf(name: string): Ground {
    const arena = arenas.get(name)!;
    return { flags: arenaGround(arena), level: arena.level };
}
const within = ([x, z]: [number, number], range: number) => (tile: Point) => Math.max(Math.abs(tile.x - x), Math.abs(tile.z - z)) <= range;

describe('quest covers on the packed ground', () => {
    test.each(FOES.map(foe => [foe.name, foe] as const))('%s is held off and stays in sight', (_name, foe) => {
        const ground = groundOf(foe.arena);
        const spawn = { x: foe.spawn[0], z: foe.spawn[1] };
        const starts = walked(ground, spawn, foe.size, within(foe.spawn, foe.leash + 2));
        const [stand] = foe.stands;
        let held = 0;
        for (const start of starts) {
            if (gap({ ...start, size: foe.size }, stand!) === 0) continue;
            const { rest } = chase(ground, { ...start, size: foe.size }, stand!);
            if (rest && gap({ ...rest, size: foe.size }, stand!) <= SPELL_RANGE && sees(ground, stand!, { ...rest, size: foe.size })) held++;
        }
        expect(held / starts.length).toBeGreaterThanOrEqual(foe.holds);
    });

    test.each(FOES.map(foe => [foe.name, foe] as const))('%s follows to every stand, and the account walks to them', (_name, foe) => {
        const ground = groundOf(foe.arena);
        const open = walked(ground, { x: foe.enter[0], z: foe.enter[1] }, 1, within(foe.enter, 60));
        for (const stand of foe.stands) {
            const far = Math.max(Math.abs(stand.x - foe.spawn[0]), Math.abs(stand.z - foe.spawn[1]));
            expect(far, `${stand} is past the ${foe.leash + 1} tiles it follows to`).toBeLessThanOrEqual(foe.leash + 1);
            expect(open.some(tile => tile.x === stand.x && tile.z === stand.z), `no way to ${stand}`).toBe(true);
        }
    });
});

describe('the rest of the room', () => {
    const OGRE = { size: 2, leash: 5 };
    const GROWN = { size: 4, leash: 6 };
    const YOUNG = { size: 2, leash: 6 };

    test.each([
        { what: 'no ogre of the camp', arena: 'toban camp', stands: COVERS.gorad.stands, spawns: [[2575, 3024], [2578, 3031], [2571, 3027], [2572, 3031]], ...OGRE },
        { what: 'neither other dragon', arena: 'taverley blue dragons', stands: COVERS.blueDragon.stands, spawns: [[2904, 9802], [2897, 9797]], ...GROWN },
        { what: 'no young dragon', arena: 'taverley blue dragons', stands: COVERS.blueDragon.stands, spawns: [[2892, 9799], [2904, 9796], [2909, 9806], [2911, 9797], [2911, 9808], [2917, 9801]], ...YOUNG }
    ])('$what gets beside the stand', ({ arena, stands: [stand], spawns, size, leash }) => {
        const ground = groundOf(arena);
        for (const [x, z] of spawns as [number, number][]) {
            const starts = walked(ground, { x, z }, size, within([x, z], leash + 2)).filter(start => gap({ ...start, size }, stand) > 0);
            const letsGo = !within([x, z], leash + 1)(stand);
            expect(starts.length).toBeGreaterThan(0);
            expect(letsGo || starts.every(start => chase(ground, { ...start, size }, stand).rest !== null), `from ${x},${z}`).toBe(true);
        }
    });
});

describe('where the dagannoths are set down', () => {
    const [stand] = COVERS.dagannoth.stands;

    const placed = [
        { name: 'the junior, two to five tiles from the account on the stand', size: 2, middle: { x: stand.x, z: stand.z }, near: 2, far: 5 },
        { name: 'the mother, within eight tiles of the middle of the cavern', size: 3, middle: { x: 2520, z: 4646 }, near: 0, far: 8 }
    ];

    // Why: `map_findsquare` takes any open tile in range with a clear line to walk, and the tiles in sight hold all of those.
    test.each(placed.map(foe => [foe.name, foe] as const))('%s, cannot get beside it from any tile', (_name, { size, middle, near, far }) => {
        const ground = groundOf('dagannoth cavern');
        const tiles: Point[] = [];
        for (let dx = -far; dx <= far; dx++) {
            for (let dz = -far; dz <= far; dz++) {
                const tile = { x: middle.x + dx, z: middle.z + dz };
                if (Math.max(Math.abs(dx), Math.abs(dz)) < near || (ground.flags.get(tile.x, tile.z, ground.level) & CollisionFlag.WALK_BLOCKED) !== 0) continue;
                if ((dx === 0 && dz === 0) || sees(ground, middle, { ...tile, size: 1 })) tiles.push(tile);
            }
        }
        expect(tiles.length).toBeGreaterThan(10);
        for (const tile of tiles) {
            const { rest } = chase(ground, { ...tile, size }, stand);
            expect(rest, `${tile.x},${tile.z}`).not.toBeNull();
            expect(sees(ground, stand, { ...rest!, size })).toBe(true);
        }
    });
});

/** The share of the ground a foe wanders on which a cast from one of the stands finds it. */
function seenShare(ground: Ground, stands: readonly Tile[], spawn: [number, number], size: number, wander: number): number {
    const tiles = walked(ground, { x: spawn[0], z: spawn[1] }, size, within(spawn, wander));
    const shot = tiles.filter(tile => stands.some(stand => gap({ ...tile, size }, stand) < SPELL_RANGE && sees(ground, stand, { ...tile, size })));
    return shot.length / tiles.length;
}

describe('stands past a foe\'s leash', () => {
    const PALADIN = { arena: 'paladins', size: 1, wander: 5, leash: 7 };
    const WOLF = { size: 2, wander: 6, leash: 8 };
    const JOGRE = { size: 2, wander: 3, leash: 5 };

    test.each([
        { name: 'the southern Feldip wolf', arena: 'feldip wolves', cover: COVERS.feldipWolf, spawn: [2610, 2958] as [number, number], seen: 0.45, ...WOLF },
        { name: 'Sir Jerro', cover: COVERS.sirJerro, spawn: [2424, 9721] as [number, number], seen: 0.55, ...PALADIN },
        { name: 'Sir Carl', cover: COVERS.sirCarl, spawn: [2422, 9718] as [number, number], seen: 0.45, ...PALADIN },
        { name: 'Sir Harry', cover: COVERS.sirHarry, spawn: [2426, 9718] as [number, number], seen: 0.25, ...PALADIN },
        { name: 'the Mercenary Captain', arena: 'mercenary captain', cover: COVERS.mercenaryCaptain, spawn: [3270, 3029] as [number, number], size: 1, wander: 3, leash: 5, seen: 0.9 },
        { name: 'the elemental of the rock mined from (2707,9905)', arena: 'elemental mine', cover: COVERS.rockElemental, spawn: [2707, 9905] as [number, number], size: 1, wander: 5, leash: 7, seen: 1 },
        { name: 'the Jogre nearest the river', arena: 'karamja jogres', cover: COVERS.jogre, spawn: [2916, 3055] as [number, number], seen: 0.9, ...JOGRE },
        { name: 'the bear west of Lumbridge', arena: 'lumbridge bear', cover: COVERS.brownBear, spawn: [3159, 3233] as [number, number], size: 2, wander: 4, leash: 6, seen: 0.9 },
        { name: 'the northern sick mourner', arena: 'mourner headquarters', cover: COVERS.sickMourner, spawn: [2551, 3327] as [number, number], size: 1, wander: 1, leash: 3, seen: 1 },
        { name: 'Alomone', arena: 'hazeel hideout', cover: COVERS.alomone, spawn: [2609, 9670] as [number, number], size: 1, wander: 2, leash: 2, seen: 0.85 },
        { name: 'the Khazard Warlord', arena: 'khazard warlord', cover: COVERS.khazardWarlord, spawn: [2457, 3302] as [number, number], size: 1, wander: 9, leash: 10, seen: 0.7 },
        { name: 'Delrith', arena: 'delrith', cover: COVERS.delrith, spawn: [3229, 3369] as [number, number], size: 2, wander: 2, leash: 4, seen: 1 }
    ])('%j is out of its reach and sees the ground it wanders', ({ arena, cover, spawn, size, wander, leash, seen }) => {
        const ground = groundOf(arena);
        const open = walked(ground, { x: cover.stands[0]!.x, z: cover.stands[0]!.z }, 1, within(spawn, 60));
        for (const stand of cover.stands) {
            expect(Math.max(Math.abs(stand.x - spawn[0]), Math.abs(stand.z - spawn[1]))).toBeGreaterThan(leash + 1);
            expect(open.some(tile => tile.x === stand.x && tile.z === stand.z), `no way to ${stand}`).toBe(true);
        }
        expect(seenShare(ground, cover.stands, spawn, size, wander)).toBeGreaterThanOrEqual(seen);
    });

    test.each([
        { what: 'six Feldip wolves', arena: 'feldip wolves', stands: COVERS.feldipWolf.stands, foe: WOLF, seen: 0.7,
            spawns: [[2602, 2955], [2605, 2963], [2607, 2967], [2610, 2958], [2610, 2961], [2610, 2965]] },
        { what: 'eight Jogres', arena: 'karamja jogres', stands: COVERS.jogre.stands, foe: JOGRE, seen: 0.95,
            spawns: [[2916, 3055], [2916, 3062], [2919, 3052], [2924, 3060], [2927, 3056], [2928, 3058], [2932, 3043], [2935, 3046]] }
    ])('all $what give up short of the stand, and it sees one of them most of the time', ({ arena, stands, foe, seen, spawns }) => {
        for (const spawn of spawns as [number, number][]) expect(within(spawn, foe.leash + 1)(stands[0]), `the one of ${spawn}`).toBe(false);
        const none = (spawns as [number, number][]).reduce((share, spawn) => share * (1 - seenShare(groundOf(arena), stands, spawn, foe.size, foe.wander)), 1);
        expect(1 - none).toBeGreaterThanOrEqual(seen);
    });
});

describe('the guard of the crossing into King Tyras\'s camp', () => {
    const { stands: [stand] } = COVERS.tyrasGuard;
    const MAXRANGE = 7;
    const HALBERD = 2;

    // Why: the crossing is entered from any of the three tiles before it, and he is set down on the one the account stands on.
    test.each([2187, 2188, 2189])('set down on (%i,3171), lets go of the stand and is shot wherever a hit sends him', x => {
        const ground = groundOf('tyras camp crossing');
        const guard = { x, z: 3171, size: 1 };
        expect(gap(guard, stand)).toBeGreaterThan(MAXRANGE + HALBERD);
        expect(walked(ground, guard, 1, within([x, 3171], 60)).some(tile => tile.x === stand.x && tile.z === stand.z)).toBe(true);
        for (const tile of flight(ground, guard, stand, MAXRANGE)) {
            expect(gap({ ...tile, size: 1 }, stand), `${tile.x},${tile.z}`).toBeLessThanOrEqual(SPELL_RANGE);
            expect(sees(ground, stand, { ...tile, size: 1 }), `${tile.x},${tile.z}`).toBe(true);
        }
    });
});

describe('behind a gate that sets a guard on the account', () => {
    test('the goblin guard gets at nobody in the Observatory\'s keep', () => {
        const ground = groundOf('observatory keep');
        const keep = walked(ground, { x: 2390, z: 9457 }, 1, () => true);
        const outside = walked(ground, { x: 2391, z: 9458 }, 1, within([2391, 9458], 16));
        expect(keep.length).toBeGreaterThan(5);
        expect(outside.length).toBeGreaterThan(50);
        for (const tile of keep) {
            expect(outside.some(from => reaches(ground, { ...from, size: 1 }, tile)), `${tile.x},${tile.z}`).toBe(false);
        }
    });
});

describe('the npc rules the covers are checked with', () => {
    const field = (): Ground => {
        const flags = new CollisionEngine();
        for (let x = 0; x < 24; x++) for (let z = 0; z < 24; z++) flags.allocateIfAbsent(x, z, 0);
        return { flags, level: 0 };
    };

    test('a foe on open ground reaches the account, and swings side by side but not corner to corner', () => {
        for (const size of [1, 2, 3]) expect(chase(field(), { x: 3, z: 4, size }, { x: 12, z: 9 }).rest).toBeNull();
        expect(reaches(field(), { x: 4, z: 4, size: 1 }, { x: 5, z: 4 })).toBe(true);
        expect(reaches(field(), { x: 4, z: 4, size: 1 }, { x: 5, z: 5 })).toBe(false);
    });

    test('a wall between them stops the swing, and a full tile the shot too', () => {
        const ground = field();
        ground.flags.add(5, 4, 0, CollisionFlag.WALL_WEST);
        expect(reaches(ground, { x: 4, z: 4, size: 1 }, { x: 5, z: 4 })).toBe(false);
        ground.flags.add(8, 8, 0, CollisionFlag.LOC | CollisionFlag.LOC_PROJ_BLOCKER);
        expect(sees(ground, { x: 6, z: 8 }, { x: 10, z: 8, size: 1 })).toBe(false);
        expect(sees(ground, { x: 6, z: 9 }, { x: 10, z: 9, size: 1 })).toBe(true);
    });

    test('a foe hit from past its leash runs off diagonally, then along the edge of its range', () => {
        const run = flight(field(), { x: 12, z: 6, size: 1 }, { x: 12, z: 16 }, 3);
        expect(run.at(1)).toEqual({ x: 11, z: 5 });
        expect(run.at(-1)).toEqual({ x: 9, z: 3 });
        const ground = field();
        for (let x = 0; x < 24; x++) ground.flags.add(x, 5, 0, CollisionFlag.LOC);
        expect(flight(ground, { x: 12, z: 6, size: 1 }, { x: 12, z: 16 }, 3).at(-1)).toEqual({ x: 9, z: 6 });
    });

    test('a big body aims at the tile beside the account that its own corner takes', () => {
        expect(waypoint(field(), { x: 2, z: 10, size: 3 }, { x: 10, z: 10 })).toEqual({ x: 7, z: 10 });
        expect(waypoint(field(), { x: 10, z: 2, size: 2 }, { x: 10, z: 10 })).toEqual({ x: 10, z: 8 });
    });
});

describe('choosing the next move from cover', () => {
    const look = (tick: number, change: Partial<CoverLook> = {}): CoverLook => ({ tick, placed: true, reached: false, clear: true, coming: false, ...change });

    test('walks to the stand first, then casts while the foe is in sight', () => {
        const watch = new CoverWatch(2);
        expect(watch.next(look(1, { placed: false }))).toBe('place');
        expect(watch.next(look(2))).toBe('cast');
    });

    test('waits for a foe out of sight before going to draw it', () => {
        const watch = new CoverWatch(1);
        expect(watch.next(look(1))).toBe('cast');
        expect(watch.next(look(4, { clear: false }))).toBe('wait');
        expect(watch.next(look(7, { clear: false }))).toBe('lure');
        expect(watch.next(look(8, { clear: false }))).toBe('wait');
    });

    test('a foe on its way is given the time to come into sight', () => {
        const watch = new CoverWatch(1);
        for (let tick = 1; tick <= 20; tick++) expect(watch.next(look(tick, { clear: false, coming: true }))).toBe('wait');
        expect(watch.next(look(26, { clear: false }))).toBe('lure');
    });

    test('a foe that gets beside the account sends it to the next stand, or to draw the foe again', () => {
        const watch = new CoverWatch(2);
        expect(watch.next(look(1, { reached: true }))).toBe('place');
        expect(watch.stand).toBe(1);
        expect(watch.next(look(2, { placed: false, reached: true }))).toBe('place');
        expect(watch.stand).toBe(1);
        expect(new CoverWatch(1).next(look(1, { reached: true }))).toBe('lure');
    });
});

describe('drawing a foe out', () => {
    const stand = new Tile(100, 100, 0);
    const foe = { x: 116, z: 100 };
    const from = (tile: Tile) => bodyGap(foe, 1, tile);

    test('takes the nearest open tile in range, and keeps its distance where it can', () => {
        const clear = (tile: Tile) => from(tile) <= 10;
        expect(lureTile(stand, from, () => true, clear)).toMatchObject({ x: 106 });
        expect(lureTile(stand, from, tile => tile.x >= 110, clear)).toMatchObject({ x: 110 });
        expect(lureTile(stand, from, () => false, clear)).toBeNull();
    });

    test('a foe is beside the account side by side only', () => {
        expect(besideBody({ x: 4, z: 4 }, 2, { x: 6, z: 5 })).toBe(true);
        expect(besideBody({ x: 4, z: 4 }, 2, { x: 6, z: 6 })).toBe(false);
        expect(besideBody({ x: 4, z: 4 }, 2, { x: 5, z: 5 })).toBe(false);
    });
});
