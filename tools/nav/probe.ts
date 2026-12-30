import doors from '#/bot/event/webwalk/data/doors.json';
import stairs from '#/bot/event/webwalk/data/stairEdges.json';
import transports from '#/bot/event/webwalk/data/transports.json';
import { PathFinder, type DoorEdgeData, type NavPoint, type TransportEdgeData } from '#/bot/event/webwalk/PathFinder.js';
import { readCollisionPack } from '../lib/readCollisionPack.js';

export const DX = [0, 1, 0, -1, 1, 1, -1, -1];
export const DZ = [1, 0, -1, 0, 1, -1, -1, 1];

export function rawFinder() {
    const finder = new PathFinder(readCollisionPack('out/collision.lcnav.gz'));
    finder.addEdges(doors as DoorEdgeData[], transports as TransportEdgeData[], stairs);
    return finder;
}

export function parseTile(s: string): NavPoint {
    const [x, z, level] = s.split(',').map(Number);
    if ([x, z, level].some(Number.isNaN)) throw new Error(`bad tile ${s}`);
    return { x, z, level };
}

export function nodeId(x: number, z: number, level: number): number {
    return (level << 28) | (x << 14) | z;
}

export function flood(finder: PathFinder, seed: NavPoint, { walkOnly = false, cap = Infinity } = {}): Set<number> {
    const stack = [nodeId(seed.x, seed.z, seed.level)];
    const seen = new Set(stack);
    function visit(id: number) {
        if (seen.has(id)) return;
        seen.add(id);
        stack.push(id);
    }
    while (stack.length && seen.size < cap) {
        const id = stack.pop()!;
        const x = (id >> 14) & 0x3fff;
        const z = id & 0x3fff;
        const level = (id >> 28) & 3;
        const mask = finder.exitMask(x, z, level);
        for (let d = 0; d < 8; d++) {
            if (mask & (1 << d)) visit(nodeId(x + DX[d], z + DZ[d], level));
        }
        if (!walkOnly) {
            for (const to of finder.edgesFrom(x, z, level)) visit(nodeId(to.x, to.z, to.level));
        }
    }
    return seen;
}
