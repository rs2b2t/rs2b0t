import { reader } from '../../../../../adapter/ClientAdapter.js';
import type { DangerZoneRect } from '../../../../../event/webwalk/data/dangerZones.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../../geometry/Tile.js';
import { Locs } from '../../../../locs/Locs.js';
import { ELDER_GUARD_ZONES, SLEEPING_GUARD_ZONE } from './areas.js';

// Why: the village's 19 posted archers never move (moverestrict nomove), shoot six tiles far at what they see and at nobody in the long grass (mm_archer.rs2), so what a way costs is known before its first step.

export const POSTED_ARCHERS: readonly (readonly [number, number])[] = [
    [2752, 2782], [2754, 2778], [2755, 2774], [2756, 2789], [2759, 2756], [2761, 2778], [2762, 2793], [2765, 2779], [2767, 2784], [2769, 2754],
    [2770, 2774], [2772, 2781], [2774, 2787], [2775, 2756], [2777, 2790], [2780, 2773], [2785, 2768], [2789, 2754], [2791, 2763]
];
const REACH = 6;
/** `mm_long_jungle_grass1` to 3. */
const LONG_GRASS: readonly number[] = [4812, 4813, 4814];
/** A step, an archer that comes to see the account and shoots at once, and one that goes on seeing it and shoots every eighth step, in half steps. */
const STEP = 2;
const NEW_SHOT = 24;
const IN_SIGHT = 3;
const RADIUS = 110;

/** The archers that see a tile, a bit each. */
export type Shots = (x: number, z: number) => number;

const key = (x: number, z: number): number => x * 16384 + z;

function bits(mask: number): number {
    let n = 0;
    for (; mask; mask &= mask - 1) n++;
    return n;
}

export function archersAt(shots: Shots, t: { x: number; z: number }): number {
    return bits(shots(t.x, t.z));
}

function stepCost(shots: Shots, from: Tile, to: Tile): number {
    const seen = shots(to.x, to.z);
    return STEP + NEW_SHOT * bits(seen & ~shots(from.x, from.z)) + IN_SIGHT * bits(seen);
}

/** The way with the least of steps and arrows together, `from` first, or null. */
export function planQuietWay(from: Tile, to: Tile, canStep: (from: Tile, to: Tile) => boolean, shots: Shots, closed: (x: number, z: number) => boolean): Tile[] | null {
    const cost = new Map<number, number>([[key(from.x, from.z), 0]]);
    const back = new Map<number, Tile>();
    const done = new Set<number>();
    const queue: Tile[][] = [[from]];
    for (let spent = 0; spent < queue.length; spent++) {
        for (const at of queue[spent] ?? []) {
            const k = key(at.x, at.z);
            if (done.has(k)) continue;
            done.add(k);
            if (at.equals(to)) {
                const way = [at];
                for (let prev = back.get(k); prev; prev = back.get(key(prev.x, prev.z))) way.unshift(prev);
                return way;
            }
            for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                    const next = at.translate(dx, dz);
                    const nk = key(next.x, next.z);
                    if (done.has(nk) || next.distanceTo(from) > RADIUS || closed(next.x, next.z) || !canStep(at, next)) continue;
                    const total = spent + stepCost(shots, at, next);
                    if (total >= (cost.get(nk) ?? Infinity)) continue;
                    cost.set(nk, total);
                    back.set(nk, at);
                    (queue[total] ??= []).push(next);
                }
            }
        }
    }
    return null;
}

/** The last tile no archer sees before the way first comes into sight, or its end. */
export function coverOf(way: readonly Tile[], shots: Shots): number {
    const at = way.findIndex((t, i) => i + 1 < way.length && archersAt(shots, t) === 0 && archersAt(shots, way[i + 1]!) > 0);
    return at === -1 ? way.length - 1 : at;
}

// Why: the client finds its own way to a clicked tile, so a click reaches only as far as the planned way is itself a shortest one.

/** The index to click from `at`, at most `ahead` steps on. */
export function clickAhead(way: readonly Tile[], at: number, ahead: number): number {
    let i = Math.min(at + 1, way.length - 1);
    while (i + 1 < way.length && i + 1 <= at + ahead && way[at]!.distanceTo(way[i + 1]!) === i + 1 - at) i++;
    return i;
}

let village: Map<number, number> | null = null;

function readShots(): { seen: Map<number, number>; complete: boolean } {
    const grass = new Set(Locs.query().where(l => LONG_GRASS.includes(l.id)).results().map(l => key(l.tile().x, l.tile().z)));
    const seen = new Map<number, number>();
    let complete = grass.size > 0;
    POSTED_ARCHERS.forEach(([x, z], i) => {
        const archer = new Tile(x, z, 0);
        complete &&= [-REACH, REACH].every(d => reader.toLocal(x + d, z + d) !== null);
        for (let dx = -REACH; dx <= REACH; dx++) {
            for (let dz = -REACH; dz <= REACH; dz++) {
                const k = key(x + dx, z + dz);
                if (!grass.has(k) && Reachability.lineOfSight(archer, archer.translate(dx, dz))) seen.set(k, (seen.get(k) ?? 0) | (1 << i));
            }
        }
    });
    return { seen, complete };
}

/** Which archers see which tile, read off the loaded scene and kept once all of them were in it. */
export function villageShots(): Shots {
    let seen = village;
    if (!seen) {
        const read = readShots();
        seen = read.seen;
        if (read.complete) village = seen;
    }
    const at = seen;
    return (x, z) => at.get(key(x, z)) ?? 0;
}

function within(zone: DangerZoneRect, x: number, z: number, by: number): boolean {
    return x >= zone.minX - by && x <= zone.maxX + by && z >= zone.minZ - by && z <= zone.maxZ + by;
}

/** The quiet way through the village as the scene stands, clear of the sleeping guard's zone and the elder guards; `wide` keeps out of their reach too. */
export function quietWay(from: Tile, to: Tile, shots: Shots, wide: boolean): Tile[] | null {
    const woken = within(SLEEPING_GUARD_ZONE, from.x, from.z, 0);
    return planQuietWay(from, to, (a, b) => Reachability.canStep(a, b), shots,
        (x, z) => (!woken && within(SLEEPING_GUARD_ZONE, x, z, 0)) || ELDER_GUARD_ZONES.some(zone => within(zone, x, z, wide ? 1 : 0)));
}
