import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import Tile from '../../../../../geometry/Tile.js';

type Point = [number, number];

function path(points: Point[]): Tile[] {
    let [x, z] = points[0];
    const origin = new Tile(44 * 64, 157 * 64);
    const tiles = [origin.translate(x, z)];
    for (const [endX, endZ] of points.slice(1)) {
        while (x !== endX || z !== endZ) {
            x += Math.sign(endX - x);
            z += Math.sign(endZ - z);
            tiles.push(origin.translate(x, z));
        }
    }
    return tiles;
}

function circuit(...corners: Point[]): Tile[] {
    return path([...corners, corners[0]]).slice(0, -1);
}

const patrols = new Map([
    [1142, circuit([34, 44], [43, 44], [43, 41], [34, 41])],
    [1144, circuit([39, 41], [39, 38], [43, 38], [43, 41])],
    [1146, circuit([45, 32], [47, 32], [44, 29], [45, 29], [48, 32], [48, 37], [45, 37])],
    [1148, circuit([42, 28], [42, 34], [39, 34], [39, 28])],
    [1149, circuit([48, 37], [48, 32], [45, 29], [44, 29], [47, 32], [45, 32], [45, 37])]
]);

export const storeroomLegs = [
    { guards: [1142, 1144, 1149], tiles: path([[45, 44], [43, 44], [43, 38], [46, 38]]) },
    { guards: [1146, 1149], tiles: path([[46, 38], [45, 37], [45, 34], [43, 34], [43, 35]]) },
    { guards: [1148], tiles: path([[43, 35], [43, 34], [42, 34], [42, 28], [41, 28], [40, 27]]) }
];

function sees(route: Tile[], phase: number, player: Tile): boolean {
    const here = route[phase % route.length];
    const next = route[(phase + 1) % route.length];
    const last = route[(phase + route.length - 1) % route.length];
    const dx = next.x - here.x, dz = next.z - here.z;
    return here.equals(player) || here.translate(dx, dz).equals(player) || here.translate(2 * dx, 2 * dz).equals(player)
        || here.translate(here.x - last.x, here.z - last.z).equals(player);
}

type Sightings = ReadonlyMap<number, WorldTile>;

export function safeRun(guards: number[], tiles: Tile[], previous: Sightings, current: Sightings): boolean {
    return guards.every(id => {
        const route = patrols.get(id)!;
        const before = previous.get(id), now = current.get(id);
        if (!before || !now) return false;
        let matched = false;
        for (let phase = 0; phase < route.length; phase++) {
            if (!route[phase].equals(now) || !route[(phase + route.length - 1) % route.length].equals(before)) continue;
            matched = true;
            for (let runTick = 1; runTick <= Math.ceil((tiles.length - 1) / 2); runTick++) {
                const landing = tiles[Math.min(runTick * 2, tiles.length - 1)];
                // Why: the movement click can land on either side of a server tick.
                for (let tick = runTick - 1; tick <= runTick + 1; tick++) {
                    if (sees(route, phase + tick, landing)) return false;
                }
            }
        }
        return matched;
    });
}
