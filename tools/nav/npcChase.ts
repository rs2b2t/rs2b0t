/** The engine's npc walking, reach and sight rules on packed collision, so a safespot is checked by them and not by eye. */
import type CollisionEngine from '#/bot/event/webwalk/rsmod/CollisionEngine.js';
import { canTravel } from '#/bot/event/webwalk/rsmod/StepValidator.js';
import { CollisionFlag, CollisionType } from '#/bot/event/webwalk/rsmod/flags.js';
import { hasLineOfSightLocal } from '#/bot/event/webwalk/geometry/lineOfSight.js';

export interface Point {
    x: number;
    z: number;
}

/** The ground a fight happens on. */
export interface Ground {
    flags: CollisionEngine;
    level: number;
}

/** A foe by its south-west tile. */
export interface Body extends Point {
    size: number;
}

/** Tiles between the two bodies: 0 while they overlap, 1 side by side or corner to corner. */
export function gap(body: Body, at: Point): number {
    return Math.max(body.x - at.x, at.x - (body.x + body.size - 1), body.z - at.z, at.z - (body.z + body.size - 1), 0);
}

// Why: an npc in a melee mode swings when the engine's `reached` holds for the player's tile, which wants the two side by side with no wall between and never corner to corner.
/** Whether the foe can swing at a player on `at` from where it stands. */
export function reaches({ flags, level }: Ground, body: Body, at: Point): boolean {
    const spanX = at.x >= body.x && at.x < body.x + body.size;
    const spanZ = at.z >= body.z && at.z < body.z + body.size;
    const clear = (wall: number): boolean => (flags.get(at.x, at.z, level) & wall) === 0;
    if (spanZ && at.x === body.x - 1) return clear(CollisionFlag.WALL_EAST);
    if (spanZ && at.x === body.x + body.size) return clear(CollisionFlag.WALL_WEST);
    if (spanX && at.z === body.z - 1) return clear(CollisionFlag.WALL_NORTH);
    return spanX && at.z === body.z + body.size && clear(CollisionFlag.WALL_SOUTH);
}

/** Whether a shot from `at` may leave for the foe: the server's own ray, which needs the two apart. */
export function sees({ flags, level }: Ground, at: Point, body: Body): boolean {
    return gap(body, at) > 0 && hasLineOfSightLocal((x, z) => flags.get(x, z, level),
        { lx: at.x, lz: at.z, size: 1 }, { lx: body.x, lz: body.z, size: body.size });
}

const least = (value: number, floor: number): number => Math.max(value, floor);
const most = (value: number, cap: number): number => Math.min(value, cap);

/** The tile beside the player the engine's naive path aims a foe at. */
function beside({ x, z, size }: Body, at: Point): Point {
    const sum = x - at.x + (z - at.z);
    const diff = x - at.x - (z - at.z);
    if (diff < 0 && sum < 1 - size) {
        return { x: at.x - size, z: at.z + (sum >= -size ? most(sum + size, 0) : diff > -size ? -(size + diff) : 0) };
    }
    if (sum >= 1 - size && diff <= 0) {
        return { x: at.x + (diff >= -1 ? most(diff + 1, 0) : sum < 1 ? least(sum - 1, 1 - size) : 0), z: at.z + 1 };
    }
    if (diff > 0 && sum > 1 - size) {
        return { x: at.x + 1, z: at.z + (diff <= 1 ? 1 - diff : sum < 1 ? least(sum - 1, 1 - size) : 0) };
    }
    return { x: at.x + (sum > -size ? most(sum + size, 0) : diff < size ? least(diff - size, 1 - size) : 0), z: at.z - size };
}

const overlaps = (body: Body, at: Point): boolean => gap(body, at) === 0;

function corner(body: Body, at: Point): boolean {
    const besideX = body.x + body.size === at.x || body.x - 1 === at.x;
    const besideZ = body.z + body.size === at.z || body.z - 1 === at.z;
    return besideX && besideZ;
}

/** The one waypoint the engine queues for a foe after the player on `at`. */
export function waypoint({ flags, level }: Ground, body: Body, at: Point): Point {
    const spot = { ...beside(body, at), size: body.size };
    if (corner(spot, at) || overlaps(spot, at)) return { x: spot.x, z: spot.z };
    const can = (dx: number, dz: number): boolean => canTravel(flags, level, spot.x, spot.z, dx, dz, body.size, 0, CollisionType.NORMAL);
    while (spot.x !== at.x && spot.z !== at.z) {
        const dx = Math.sign(at.x - spot.x), dz = Math.sign(at.z - spot.z);
        if (can(dx, dz)) {
            spot.x += dx;
            spot.z += dz;
        } else if (can(dx, 0)) {
            spot.x += dx;
        } else if (can(0, dz)) {
            spot.z += dz;
        } else {
            break;
        }
    }
    return { x: spot.x, z: spot.z };
}

/** A foe mid-chase: its body and the waypoint it still holds. */
export interface Chaser extends Body {
    way?: Point;
}

// Why: a turn is try to swing, aim, one step, try again; only a one-tile body steps diagonally, a blocked step tries east or west first, and an aim at the foe's own tile leaves the old waypoint standing.
/** One turn of a foe after a player on `at`. True when it can swing, before or after the step. */
export function turn(ground: Ground, foe: Chaser, at: Point): boolean {
    if (reaches(ground, foe, at)) return true;
    const { flags, level } = ground;
    const aim = waypoint(ground, foe, at);
    if (aim.x !== foe.x || aim.z !== foe.z) foe.way = aim;
    if (!foe.way) return false;
    const dx = Math.sign(foe.way.x - foe.x), dz = Math.sign(foe.way.z - foe.z);
    flags.add(at.x, at.z, level, CollisionFlag.PLAYER);
    const can = (x: number, z: number): boolean => (x !== 0 || z !== 0)
        && canTravel(flags, level, foe.x, foe.z, x, z, foe.size, CollisionFlag.PLAYER, CollisionType.NORMAL);
    const step = foe.size === 1 && can(dx, dz) ? [dx, dz] : can(dx, 0) ? [dx, 0] : can(0, dz) ? [0, dz] : [0, 0];
    flags.remove(at.x, at.z, level, CollisionFlag.PLAYER);
    foe.x += step[0]!;
    foe.z += step[1]!;
    if (foe.x === foe.way.x && foe.z === foe.way.z) delete foe.way;
    return reaches(ground, foe, at);
}

/** What became of a chase: the tile the foe stops on, or null when it got close enough to swing. */
export interface Chase {
    rest: Point | null;
    ticks: number;
}

/** Let a foe chase a player who stands still, until it swings or its state repeats. */
export function chase(ground: Ground, from: Chaser, at: Point): Chase {
    const foe = { ...from };
    const seen = new Set<string>();
    for (let ticks = 0; ; ticks++) {
        const state = `${foe.x},${foe.z},${foe.way?.x},${foe.way?.z}`;
        if (seen.has(state)) return { rest: { x: foe.x, z: foe.z }, ticks };
        seen.add(state);
        if (turn(ground, foe, at)) return { rest: null, ticks };
    }
}

// Why: a foe hit from past its leash takes the engine's escape mode: a step a tick away from the player, diagonally when it can, else east or west before north or south, and none that leaves its maxrange.
/** The tiles a foe set down on `from` runs over when a player on `at` hits it from past its leash; it stops on the last. */
export function flight({ flags, level }: Ground, from: Body, at: Point, maxrange: number): Point[] {
    const tiles: Point[] = [{ x: from.x, z: from.z }];
    for (;;) {
        const { x, z } = tiles.at(-1)!;
        const dx = at.x >= x ? -1 : 1, dz = at.z >= z ? -1 : 1;
        const step = [[dx, dz], [dx, 0], [0, dz]].find(([sx, sz]) =>
            canTravel(flags, level, x, z, sx!, sz!, from.size, 0, CollisionType.NORMAL)
            && Math.max(Math.abs(x + sx! - from.x), Math.abs(z + sz! - from.z)) <= maxrange);
        if (!step) return tiles;
        tiles.push({ x: x + step[0]!, z: z + step[1]! });
    }
}

// Why: npcs take their turn before players in a tick, so on tick n the foe chases the tile the player stood on at the end of tick n-1.
/** Let a foe chase a player along `route`, one tile a tick, then stand on the last. Returns the chase from there on and the swings taken on the way. */
export function follow(ground: Ground, from: Chaser, route: readonly Point[]): Chase & { swings: number } {
    const foe = { ...from };
    let swings = 0;
    for (const at of route.slice(0, -1)) {
        if (gap(foe, at) > 0 && turn(ground, foe, at)) swings++;
    }
    const end = chase(ground, foe, route.at(-1)!);
    return { ...end, swings };
}
