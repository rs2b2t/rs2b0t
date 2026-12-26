/** Cut the ground of the quest fights out of the packed maps into test/fixtures/quest-arenas.json.
 *  Why: the cover test walks every foe over that ground, and a checkout without the engine beside it would otherwise skip it. */

//   bun tools/nav/quest-arenas.ts [--engine ~/code/rs2b2t-engine]
import fs from 'node:fs';
import CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { changeLandCollision, changeLocCollision } from '#/bot/event/webwalk/rsmod/collision.js';
import { BLOCK_MAP_SQUARE, LEVELS, MAP_X, MAP_Z, Reader, bridgedLevel, defaultEngineDir, forEachLoc, loadLocTypes, loadMapsquares, packCoord, parseLands } from './lib.js';

export interface Arena {
    name: string;
    level: number;
    /** The south-west tile. */
    x: number;
    z: number;
    /** Every flag word the rows use. */
    palette: number[];
    /** One row a tile north, from the south, one character a tile: its place in the palette. */
    rows: string[];
}

interface Cut {
    name: string;
    level: number;
    x: [number, number];
    z: [number, number];
}

export const FIXTURE = 'test/fixtures/quest-arenas.json';
const DIGITS = '.#0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+-*/=?!@$%&~^:;<>(){}[]|_,';
const ROOF = 0x80000000;

const CUTS: Cut[] = [
    { name: 'tree spirit', level: 0, x: [2851, 2869], z: [9728, 9748] },
    { name: 'grand tree caves', level: 0, x: [2470, 2493], z: [9858, 9873] },
    { name: 'chronozon', level: 0, x: [3082, 3094], z: [9928, 9947] },
    { name: 'delrith', level: 0, x: [3221, 3238], z: [3361, 3378] },
    { name: 'dad', level: 0, x: [2895, 2926], z: [3597, 3629] },
    { name: 'troll generals', level: 2, x: [2819, 2840], z: [10068, 10112] },
    { name: 'paladins', level: 0, x: [2408, 2432], z: [9707, 9728] },
    { name: 'iban demons', level: 1, x: [2119, 2142], z: [4550, 4576] },
    { name: 'ice queen', level: 0, x: [2855, 2877], z: [9945, 9966] },
    { name: 'entrana zombies', level: 0, x: [2820, 2862], z: [9742, 9782] },
    { name: 'khazard warlord', level: 0, x: [2438, 2462], z: [3285, 3306] },
    { name: 'jailer', level: 0, x: [2924, 2937], z: [9686, 9702] },
    { name: 'dagannoth cavern', level: 0, x: [2496, 2546], z: [4624, 4668] },
    { name: 'toban camp', level: 0, x: [2564, 2587], z: [3013, 3039] },
    { name: 'taverley blue dragons', level: 0, x: [2882, 2928], z: [9786, 9818] },
    { name: 'feldip wolves', level: 0, x: [2588, 2622], z: [2942, 2978] },
    { name: 'mercenary captain', level: 0, x: [3255, 3285], z: [3015, 3045] },
    { name: 'observatory keep', level: 0, x: [2386, 2410], z: [9448, 9466] },
    { name: 'elemental mine', level: 0, x: [2688, 2722], z: [9884, 9918] },
    { name: 'karamja jogres', level: 0, x: [2902, 2944], z: [3036, 3074] },
    { name: 'hazeel hideout', level: 0, x: [2600, 2614], z: [9664, 9694] },
    { name: 'lumbridge bear', level: 0, x: [3148, 3170], z: [3222, 3246] },
    { name: 'mourner headquarters', level: 1, x: [2545, 2557], z: [3319, 3329] },
    { name: 'tyras camp crossing', level: 0, x: [2174, 2204], z: [3162, 3190] }
];

/** The collision of the map squares named, `mx_mz`, built the way the server builds it. */
export function packedGround(engineDir: string, squares: ReadonlySet<string>): CollisionEngine {
    const types = loadLocTypes(engineDir).configs;
    const flags = new CollisionEngine();
    for (const { mx, mz, land, loc } of loadMapsquares(engineDir)) {
        if (!squares.has(`${mx}_${mz}`)) continue;
        const ox = mx * MAP_X, oz = mz * MAP_Z;
        const lands = parseLands(new Reader(land));
        for (let level = 0; level < LEVELS; level++) {
            for (let x = 0; x < MAP_X; x++) {
                for (let z = 0; z < MAP_Z; z++) {
                    flags.allocateIfAbsent(ox + x, oz + z, level);
                    const coord = packCoord(x, z, level);
                    const actual = bridgedLevel(lands, coord, x, z, level);
                    if ((lands[coord]! & BLOCK_MAP_SQUARE) !== 0 && actual >= 0) changeLandCollision(flags, ox + x, oz + z, actual, true);
                }
            }
        }
        forEachLoc(new Reader(loc), ({ locId, x, z, level, coord, shape, angle }) => {
            const type = types[locId];
            const actual = bridgedLevel(lands, coord, x, z, level);
            if (actual < 0 || !type?.blockwalk) return;
            changeLocCollision(flags, shape, angle, type.blockrange, type.length, type.width, type.active, ox + x, oz + z, actual, true);
        });
    }
    return flags;
}

/** The map squares a rectangle of tiles touches. */
export function squaresOf({ x, z }: Pick<Cut, 'x' | 'z'>): string[] {
    const squares: string[] = [];
    for (let mx = x[0] >> 6; mx <= x[1] >> 6; mx++) {
        for (let mz = z[0] >> 6; mz <= z[1] >> 6; mz++) squares.push(`${mx}_${mz}`);
    }
    return squares;
}

function cut(flags: CollisionEngine, { name, level, x, z }: Cut): Arena {
    const palette = [0];
    const rows: string[] = [];
    for (let tz = z[0]; tz <= z[1]; tz++) {
        let row = '';
        for (let tx = x[0]; tx <= x[1]; tx++) {
            const word = (flags.get(tx, tz, level) & ~ROOF) >>> 0;
            if (!palette.includes(word)) palette.push(word);
            row += DIGITS[palette.indexOf(word)]!;
        }
        rows.push(row);
    }
    if (palette.length > DIGITS.length) throw new Error(`${name} holds ${palette.length} flag words, more than ${DIGITS.length} characters can name`);
    return { name, level, x: x[0], z: z[0], palette, rows };
}

/** The collision an arena was cut from. */
export function arenaGround(arena: Arena): CollisionEngine {
    const flags = new CollisionEngine();
    arena.rows.forEach((row, dz) => {
        for (let dx = 0; dx < row.length; dx++) flags.set(arena.x + dx, arena.z + dz, arena.level, arena.palette[DIGITS.indexOf(row[dx]!)]!);
    });
    return flags;
}

if (import.meta.main) {
    const at = process.argv.indexOf('--engine');
    const engineDir = at >= 0 ? process.argv[at + 1]! : defaultEngineDir;
    const flags = packedGround(engineDir, new Set(CUTS.flatMap(squaresOf)));
    fs.writeFileSync(FIXTURE, `[\n${CUTS.map(area => JSON.stringify(cut(flags, area))).join(',\n')}\n]\n`);
    console.log(`${CUTS.length} arenas -> ${FIXTURE}`);
}
