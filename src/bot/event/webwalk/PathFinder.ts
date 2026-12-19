// docs/reference/nav-pathfinding.md
import type { PathHop, PathPolicy, TransportKind, TransportRequires, WorldState } from './types.js';
import type { WorldStateData } from './worldStateData.js';
import { worldStateFromData } from './worldStateData.js';
import { meetsRequires, paidFare } from './requires.js';
import { kindAllowedByPolicy, routeSpanChebyshev, teleportAllowedByPolicy } from './policy.js';
import { hopsFromWaypoints } from './hops.js';
import {
    SPELL_TELEPORTS,
    inventoryNameMatchesJewellery,
    JEWELLERY_TELEPORTS,
    teleportAllowedFromOrigin
} from './teleportCatalog.js';
import { wildernessLevelAt } from './wilderness.js';
import { specialRequiresAt } from './specialRequires.js';
import { activateTransportRows } from './activateStateAware.js';
import { tileInDangerZones, type DangerZoneRect } from './data/dangerZones.js';
import { essenceReturnIdFromStateIndex, essenceReturnStateIndex } from './essenceExit.js';
import { DEFAULT_EDGE_COST, edgeCostForKind, teleportEdgeCost } from './geometry/edgeCosts.js';

// Why: multiply instead of bit-shifting so the 0-15 essence return index survives JS's 32-bit wrap.
const TILE_KEY_MASK = 0x3fffffff;
const ESSENCE_STATE_SLOTS = 16;
function packSearchKey(tileId: number, essenceReturnIdx: number): number {
    return (tileId & TILE_KEY_MASK) * ESSENCE_STATE_SLOTS + (essenceReturnIdx & 0xf);
}
function searchTileId(key: number): number {
    return (key / ESSENCE_STATE_SLOTS) | 0;
}
function searchEssenceIdx(key: number): number {
    return key % ESSENCE_STATE_SLOTS;
}

export interface NavPoint {
    x: number;
    z: number;
    level: number;
}

export interface TransportInfo {
    locName: string;
    action: string;
    locX: number;
    locZ: number;
    /** Map placement / closed-state loc identity (for lookup). */
    locId?: number;
    /** Open-state loc id when the placement is a closed trapdoor that transforms after Open; the executor matches either. */
    openLocId?: number;
    toLevel?: number;
    toTile?: { x: number; z: number };
    /** Portal multi-exit landings (e.g. essence mine). */
    acceptAnyLanding?: boolean;
    /** Edge kind for hops / tele executor. */
    kind?: string;
    /** Spell/jewellery teleport id (varrock, dueling_arena). */
    teleportId?: string;
    /** Graph edge cost, set during A* reconstruction so hopsFromWaypoints reports the live edge cost (#337). */
    edgeCost?: number;
}

export interface Waypoint extends NavPoint {
    transport?: TransportInfo;
}

export type PathOutcome =
    // `fares` is what the route's tolls and fares cost in all, by currency name; present only on a route that pays one.
    | { ok: true; waypoints: Waypoint[]; cost: number; expanded: number; hops: PathHop[]; fares?: Record<string, number> }
    | { ok: false; reason: string; expanded: number };

/** Options object for findPath (preferred over positional avoid/max). */
interface FindPathCallOptions {
    avoidDoors?: Set<string>;
    maxExpansions?: number;
    /** Serialized world snapshot, worker-safe. */
    state?: WorldStateData;
    policy?: PathPolicy;
    /** Inject catalogued originless teleports from the start tile. Defaults to true when a policy is set with useTeleports !== false. */
    useTeleportCatalog?: boolean;
    // Why: the start may be inside a zone; paths can leave one but never enter one.

    /** Tiles inside these rects are never expanded into, by walk step or transport landing. */
    avoidZones?: readonly DangerZoneRect[];
}

export interface DoorEdgeData {
    x: number;
    z: number;
    level: number;
    locId: number;
    locName: string;
    dir: 'N' | 'E' | 'S' | 'W';
}

export interface TransportEdgeData {
    from: NavPoint;
    to: NavPoint;
    locName: string;
    action: string;
    kind: string;
    /** Map placement / closed-state loc identity, when the edge is loc-backed. */
    locId?: number;
    /** Action-bearing open-state loc id (closed trapdoor to trapdoor_open). */
    openLocId?: number;
    locX?: number;
    locZ?: number;
    /** Content-pack source metadata retained for auditing and regeneration. */
    debugName?: string;
    options?: string[];
    /** Keep a known-invalid derived row documented without making it routable. */
    disabledReason?: string;
    // Why: scripts own nondeterministic hops; `disabledReason` is reserved for invalid derived rows.

    /** When true, the edge never enters the path graph. */
    blacklist?: boolean;
    /** Why the edge is blacklisted (docs / audits). */
    blacklistReason?: string;
    /** Optional plan-time gates (curated travel / state-aware activations). */
    requires?: TransportRequires;
}

export type NavRequest =
    | { type: 'init'; pack: ArrayBufferLike }
    | {
          type: 'path';
          id: number;
          expiresAt?: number;
          from: NavPoint;
          to: NavPoint;
          avoid?: { x: number; z: number }[];
          maxExpansions?: number;
          state?: WorldStateData;
          policy?: PathPolicy;
          useTeleportCatalog?: boolean;
          avoidZones?: readonly DangerZoneRect[];
      };

export type NavResponse =
    | { type: 'ready'; mapsquares: number; doorEdges: number; transportEdges: number }
    | { type: 'error'; message: string }
    | ({ type: 'path'; id: number; elapsedMs: number } & PathOutcome);

const ORIGIN_TELEPORTS = [...SPELL_TELEPORTS, ...JEWELLERY_TELEPORTS];
const MIN_CAST_COST = Math.min(...ORIGIN_TELEPORTS.map(dest => dest.cost ?? teleportEdgeCost(dest.family)));
const DOOR_COST = DEFAULT_EDGE_COST.door;
const MAX_EXPANSIONS = 1_200_000;
const MAPSQUARE_WIDTH = 64;
const GOAL_WALK_DEPTH = 8;

const DX = [0, 1, 0, -1, 1, 1, -1, -1];
const DZ = [1, 0, -1, 0, 1, -1, -1, 1];

const DOOR_DIR: Record<DoorEdgeData['dir'], [number, number]> = {
    N: [0, 1],
    E: [1, 0],
    S: [0, -1],
    W: [-1, 0]
};

function nodeId(x: number, z: number, level: number): number {
    return (level << 28) | (x << 14) | z;
}

function nodeX(id: number): number {
    return (id >> 14) & 0x3fff;
}

function nodeZ(id: number): number {
    return id & 0x3fff;
}

function nodeLevel(id: number): number {
    return (id >> 28) & 0x3;
}

type WalkBound = (x: number, z: number) => number;

function walkBound(tiles: Iterable<number>, remaining: number): WalkBound {
    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const tile of tiles) {
        minX = Math.min(minX, nodeX(tile));
        maxX = Math.max(maxX, nodeX(tile));
        minZ = Math.min(minZ, nodeZ(tile));
        maxZ = Math.max(maxZ, nodeZ(tile));
    }
    if (minX === maxX && minZ === maxZ) {
        return (x, z) => remaining + Math.max(Math.abs(x - minX), Math.abs(z - minZ));
    }
    return (x, z) => remaining + Math.max(0, minX - x, x - maxX, minZ - z, z - maxZ);
}

interface CompiledEdge {
    to: number;
    cost: number;
    transport: TransportInfo;
    requires?: TransportRequires;
    kind?: string;
    teleportId?: string;
}

class MinHeap {
    private keys: number[] = [];
    private ids: number[] = [];

    get size(): number {
        return this.ids.length;
    }

    push(key: number, id: number): void {
        const keys = this.keys;
        const ids = this.ids;
        let i = ids.length;
        keys.push(key);
        ids.push(id);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (keys[parent] <= keys[i]) {
                break;
            }
            [keys[parent], keys[i]] = [keys[i], keys[parent]];
            [ids[parent], ids[i]] = [ids[i], ids[parent]];
            i = parent;
        }
    }

    pop(): number {
        const keys = this.keys;
        const ids = this.ids;
        const top = ids[0];
        const lastKey = keys.pop()!;
        const lastId = ids.pop()!;
        if (ids.length > 0) {
            keys[0] = lastKey;
            ids[0] = lastId;
            let i = 0;
            while (true) {
                const left = 2 * i + 1;
                const right = left + 1;
                let smallest = i;
                if (left < ids.length && keys[left] < keys[smallest]) {
                    smallest = left;
                }
                if (right < ids.length && keys[right] < keys[smallest]) {
                    smallest = right;
                }
                if (smallest === i) {
                    break;
                }
                [keys[smallest], keys[i]] = [keys[i], keys[smallest]];
                [ids[smallest], ids[i]] = [ids[i], ids[smallest]];
                i = smallest;
            }
        }
        return top;
    }
}

interface LevelSlot {
    exit: Uint8Array;
    walk: Uint8Array;
    wall: Uint8Array | null;
}

// Why: `wallMask` records a wall on both faces, so a candidate is checked on the side facing the loc.
const CARDINAL_SIDES: readonly [number, number, number][] = [
    [0, 1, 1 << 2],
    [1, 0, 1 << 3],
    [0, -1, 1 << 0],
    [-1, 0, 1 << 1]
];

// Why: 2 tiles covers a 5x5 placement and stops the flood running the length of a wall.
const FOOTPRINT_RADIUS = 2;

export class PathFinder {
    private readonly slots = new Map<number, LevelSlot>();
    readonly mapsquares: number;
    readonly members: boolean;

    private readonly edges = new Map<number, CompiledEdge[]>();
    private readonly transportLandings = new Set<number>();
    private minLongRangeCost = Infinity;
    private readonly longRangeEdges: { from: number; edge: CompiledEdge }[] = [];
    doorEdges = 0;
    transportEdges = 0;

    constructor(pack: Uint8Array<ArrayBufferLike>) {
        if (pack.length < 10 || pack[0] !== 0x4c || pack[1] !== 0x43 || pack[2] !== 0x4e || pack[3] !== 0x56) {
            throw new Error('not an LCNV pack');
        }
        const version = pack[4];
        if (version !== 1 && version !== 2) {
            throw new Error(`unsupported LCNV version ${version}`);
        }
        this.members = pack[5] === 1;

        // Read the count off the bytes; a DataView over a shared pack would copy 12 MB per worker to reach 2 bytes.
        const count = pack[8] | (pack[9] << 8);
        let pos = 10;
        for (let i = 0; i < count; i++) {
            const mx = pack[pos++];
            const mz = pack[pos++];
            const levelMask = pack[pos++];
            for (let level = 0; level < 4; level++) {
                if ((levelMask & (1 << level)) === 0) {
                    continue;
                }
                const exit = pack.subarray(pos, pos + 4096);
                pos += 4096;
                const walk = pack.subarray(pos, pos + 512);
                pos += 512;
                let wall: Uint8Array | null = null;
                if (version >= 2) {
                    wall = pack.subarray(pos, pos + 2048);
                    pos += 2048;
                }
                this.slots.set((level << 16) | (mx << 8) | mz, { exit, walk, wall });
            }
        }
        if (pos !== pack.length) {
            throw new Error(`LCNV pack truncated or trailing bytes (read ${pos} of ${pack.length})`);
        }
        this.mapsquares = count;
    }

    private slotAt(x: number, z: number, level: number): LevelSlot | undefined {
        return this.slots.get((level << 16) | ((x >> 6) << 8) | (z >> 6));
    }

    /** Every (level, mapsquare) the pack carries, for full-map sweeps. */
    populatedSquares(): { mx: number; mz: number; level: number }[] {
        return [...this.slots.keys()]
            .sort((a, b) => a - b)
            .map(key => ({ level: key >> 16, mx: (key >> 8) & 0xff, mz: key & 0xff }));
    }

    /** Transport/door/stair hops leaving a tile, for connectivity analysis. */
    edgesFrom(x: number, z: number, level: number): { x: number; z: number; level: number }[] {
        const compiled = this.edges.get(nodeId(x, z, level)) ?? [];
        return compiled.map(e => ({ x: nodeX(e.to), z: nodeZ(e.to), level: nodeLevel(e.to) }));
    }

    walkable(x: number, z: number, level: number): boolean {
        const slot = this.slotAt(x, z, level);
        if (!slot) {
            return false;
        }
        const index = (x & 0x3f) * 64 + (z & 0x3f);
        return (slot.walk[index >> 3] & (1 << (index & 0x7))) !== 0;
    }

    exitMask(x: number, z: number, level: number): number {
        const slot = this.slotAt(x, z, level);
        return slot ? slot.exit[(x & 0x3f) * 64 + (z & 0x3f)] : 0;
    }

    wallMask(x: number, z: number, level: number): number {
        const slot = this.slotAt(x, z, level);
        if (!slot || !slot.wall) {
            return 0;
        }
        const index = (x & 0x3f) * 64 + (z & 0x3f);
        return (index & 1 ? slot.wall[index >> 1] >> 4 : slot.wall[index >> 1]) & 0xf;
    }

    addEdges(doors: DoorEdgeData[], transports: TransportEdgeData[], stairs: TransportEdgeData[] = []): void {
        for (const door of doors) {
            const [dx, dz] = DOOR_DIR[door.dir];
            const ax = door.x;
            const az = door.z;
            const bx = door.x + dx;
            const bz = door.z + dz;
            if (!this.walkable(ax, az, door.level) || !this.walkable(bx, bz, door.level)) {
                continue;
            }
            const transport: TransportInfo = {
                locName: door.locName,
                action: 'Open',
                locX: door.x,
                locZ: door.z,
                locId: door.locId,
                kind: 'door'
            };
            // Guild skill doors etc. via specialCrossings keyed at door tile.
            const doorReq = specialRequiresAt(door.x, door.z, door.level);
            this.addEdge(nodeId(ax, az, door.level), nodeId(bx, bz, door.level), DOOR_COST, transport, doorReq, 'door');
            this.addEdge(nodeId(bx, bz, door.level), nodeId(ax, az, door.level), DOOR_COST, transport, doorReq, 'door');
            this.doorEdges++;
        }

        const activated = activateTransportRows([...transports, ...stairs]);
        for (const edge of activated) {
            // disabledReason: permanently invalid or still state-deferred after activate.
            // blacklist: intentionally excluded, destination not statically modelable (#388).
            if (edge.disabledReason || edge.blacklist === true) {
                continue;
            }
            if (
                !this.walkable(edge.from.x, edge.from.z, edge.from.level) ||
                !this.walkable(edge.to.x, edge.to.z, edge.to.level)
            ) {
                continue;
            }
            const dx = edge.to.x - edge.from.x;
            const dz = edge.to.z - edge.from.z;
            const hasMidpointDoor =
                edge.kind === 'door' && (Math.abs(dx) === 2 || Math.abs(dz) === 2) && dx % 2 === 0 && dz % 2 === 0;
            const transport: TransportInfo = {
                locName: edge.locName,
                action: edge.action,
                // Why: diagonal wall doors sit on the unwalkable midpoint between their 2 stand tiles; recording a stand tile here makes the executor confuse nearby doors and avoid strikes.
                locX: edge.locX ?? (hasMidpointDoor ? edge.from.x + dx / 2 : edge.from.x),
                locZ: edge.locZ ?? (hasMidpointDoor ? edge.from.z + dz / 2 : edge.from.z),
                locId: edge.locId,
                openLocId: edge.openLocId,
                kind: edge.kind,
                toLevel: edge.to.level !== edge.from.level ? edge.to.level : undefined,
                // Portals, dungeons and agility shortcuts land on a fixed tile, so the executor waits on toTile.
                toTile:
                    edge.kind === 'dungeon' ||
                    edge.kind === 'portal' ||
                    edge.kind === 'ship' ||
                    edge.kind === 'gangplank' ||
                    edge.kind === 'teleport' ||
                    edge.kind === 'shortcut'
                        ? { x: edge.to.x, z: edge.to.z }
                        : undefined,
                // Portals and hub teles may land a few tiles off exact stand.
                acceptAnyLanding: edge.kind === 'portal' || edge.kind === 'teleport' ? true : undefined
            };
            const baseReq = edge.requires ?? specialRequiresAt(edge.from.x, edge.from.z, edge.from.level);
            // Content web.rs2: Slash webs need Knife or a slash-capable blade.
            const requires =
                /^slash$/i.test(edge.action) && /web/i.test(edge.locName)
                    ? { ...(baseReq ?? {}), slashTool: true as const }
                    : baseReq;
            this.addEdge(
                nodeId(edge.from.x, edge.from.z, edge.from.level),
                nodeId(edge.to.x, edge.to.z, edge.to.level),
                edgeCostForKind(edge.kind),
                transport,
                requires,
                edge.kind
            );
            this.transportEdges++;
        }
    }

    private addEdge(
        from: number,
        to: number,
        cost: number,
        transport: TransportInfo,
        requires?: TransportRequires,
        kind?: string,
        teleportId?: string
    ): void {
        const edge = { to, cost, transport, requires, kind, teleportId };
        this.transportLandings.add(to);
        const span = Math.max(Math.abs(nodeX(to) - nodeX(from)), Math.abs(nodeZ(to) - nodeZ(from)));
        if (span > cost) {
            this.longRangeEdges.push({ from, edge });
            this.minLongRangeCost = Math.min(this.minLongRangeCost, cost);
        }
        let list = this.edges.get(from);
        if (!list) {
            list = [];
            this.edges.set(from, list);
        }
        list.push(edge);
    }

    // Why: a walkable tile with no exit expands nothing, so snapping onto one reports everything unreachable; the Shilo log's midpoint is one and the walker stands on it mid-crossing.
    snapWalkable(p: NavPoint, radius: number): NavPoint | null {
        let stranded: NavPoint | null = null;
        const usable = (x: number, z: number): NavPoint | null => {
            if (!this.walkable(x, z, p.level)) {
                return null;
            }
            const tile = { x, z, level: p.level };
            if (this.exitMask(x, z, p.level) !== 0 || this.edgesFrom(x, z, p.level).length > 0) {
                return tile;
            }
            stranded ??= tile;
            return null;
        };
        const here = usable(p.x, p.z);
        if (here) {
            return here;
        }
        for (let r = 1; r <= radius; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) {
                        continue;
                    }
                    const hit = usable(p.x + dx, p.z + dz);
                    if (hit) {
                        return hit;
                    }
                }
            }
        }
        return stranded;
    }

    private goalCandidates(p: NavPoint, radius: number): Set<number> {
        const goals = new Set<number>();
        if (this.walkable(p.x, p.z, p.level)) {
            goals.add(nodeId(p.x, p.z, p.level));
            return goals;
        }
        const queue: NavPoint[] = [];
        const seen = new Set<number>();
        for (const id of this.cardinalGoals(p)) {
            queue.push({ x: nodeX(id), z: nodeZ(id), level: nodeLevel(id) });
            seen.add(id);
        }
        while (queue.length > 0) {
            const cur = queue.shift()!;
            goals.add(nodeId(cur.x, cur.z, cur.level));
            const mask = this.exitMask(cur.x, cur.z, cur.level);
            for (let dir = 0; dir < 8; dir++) {
                if ((mask & (1 << dir)) === 0) {
                    continue;
                }
                const nx = cur.x + DX[dir];
                const nz = cur.z + DZ[dir];
                if (Math.max(Math.abs(nx - p.x), Math.abs(nz - p.z)) > radius) {
                    continue;
                }
                const id = nodeId(nx, nz, cur.level);
                if (seen.has(id) || !this.walkable(nx, nz, cur.level)) {
                    continue;
                }
                seen.add(id);
                queue.push({ x: nx, z: nz, level: cur.level });
            }
        }
        if (goals.size > 0) {
            return goals;
        }
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
                if (this.walkable(p.x + dx, p.z + dz, p.level)) {
                    goals.add(nodeId(p.x + dx, p.z + dz, p.level));
                }
            }
        }
        return goals;
    }

    /** The solid tiles a loc occupies, read back off the collision around one of them. */
    private blockedFootprint(p: NavPoint): NavPoint[] {
        const seen = new Set<string>([`${p.x},${p.z}`]);
        const solid = [p];
        const stack = [p];
        while (stack.length > 0) {
            const cur = stack.pop()!;
            for (const [dx, dz] of CARDINAL_SIDES) {
                const nx = cur.x + dx;
                const nz = cur.z + dz;
                if (Math.max(Math.abs(nx - p.x), Math.abs(nz - p.z)) > FOOTPRINT_RADIUS) {
                    continue;
                }
                if (seen.has(`${nx},${nz}`) || this.walkable(nx, nz, p.level)) {
                    continue;
                }
                seen.add(`${nx},${nz}`);
                const tile = { x: nx, z: nz, level: p.level };
                solid.push(tile);
                stack.push(tile);
            }
        }
        return solid;
    }

    // Why: the flood can't tell one loc from the next and Seers' trees stand in a run, so a candidate counts only within the placement's own reach.
    private besideAll(tiles: readonly NavPoint[], at: NavPoint): Set<number> {
        const goals = new Set<number>();
        for (const t of tiles) {
            for (const [dx, dz, facingBit] of CARDINAL_SIDES) {
                const cx = t.x + dx;
                const cz = t.z + dz;
                if (Math.max(Math.abs(cx - at.x), Math.abs(cz - at.z)) > FOOTPRINT_RADIUS) {
                    continue;
                }
                if (this.walkable(cx, cz, at.level) && (this.wallMask(cx, cz, at.level) & facingBit) === 0) {
                    goals.add(nodeId(cx, cz, at.level));
                }
            }
        }
        return goals;
    }

    // Why: a loc wider than one tile blocks its own neighbours, so all 4 tiles beside the placement can be solid and the seeds come back empty.
    // Why: Seers' 2x2 tree at (2722,3481) did that, and goalCandidates then settled for any walkable tile within 5, which the walker refused to call arrival.
    private cardinalGoals(p: NavPoint): Set<number> {
        if (this.walkable(p.x, p.z, p.level)) {
            return new Set<number>();
        }
        const beside = this.besideAll([p], p);
        return beside.size > 0 ? beside : this.besideAll(this.blockedFootprint(p), p);
    }

    findPath(
        fromRaw: NavPoint,
        toRaw: NavPoint,
        avoidDoorsOrOpts?: Set<string> | FindPathCallOptions,
        maxExpansionsArg: number = MAX_EXPANSIONS
    ): PathOutcome {
        const opts: FindPathCallOptions =
            avoidDoorsOrOpts instanceof Set || avoidDoorsOrOpts === undefined
                ? { avoidDoors: avoidDoorsOrOpts, maxExpansions: maxExpansionsArg }
                : avoidDoorsOrOpts;
        // Why: each fare edge is checked on its own against the coins held, so a pack that pays one 30-coin ship passed a route over two
        // (Port Sarim -> Musa Point, then Brimhaven -> Ardougne) and the player was set down on Karamja with nothing for the second.
        // So a route whose fares together cost more than the pack holds is planned again without paid crossings; with none, it is no route.
        const first = this.findPathOnce(fromRaw, toRaw, opts, false);
        if (!first.ok || !first.fares || !opts.state) {
            return first;
        }
        const state = worldStateFromData(opts.state);
        for (const [name, need] of Object.entries(first.fares)) {
            const have = state.itemCount(name);
            if (have < need) {
                const free = this.findPathOnce(fromRaw, toRaw, opts, true);
                return free.ok
                    ? free
                    : { ok: false, reason: `the route's fares need ${need}× ${name} in all (have ${have})`, expanded: first.expanded };
            }
        }
        return first;
    }

    private findPathOnce(fromRaw: NavPoint, toRaw: NavPoint, opts: FindPathCallOptions, noFares: boolean): PathOutcome {
        const avoidDoors = opts.avoidDoors;
        const maxExpansions = opts.maxExpansions ?? MAX_EXPANSIONS;

        const from = this.snapWalkable(fromRaw, 2);
        if (!from) {
            return {
                ok: false,
                reason: `start (${fromRaw.x},${fromRaw.z},${fromRaw.level}) not walkable`,
                expanded: 0
            };
        }

        const ctx = this.buildSearchContext(from, toRaw, opts);
        ctx.noFares = noFares;

        const cardinal = this.cardinalGoals(toRaw);
        if (cardinal.size > 0) {
            const direct = this.search(from, cardinal, avoidDoors, maxExpansions, ctx);
            if (direct.ok) {
                return direct;
            }
        }

        const goals = this.goalCandidates(toRaw, 5);
        if (goals.size === 0) {
            return {
                ok: false,
                reason: `target (${toRaw.x},${toRaw.z},${toRaw.level}) not walkable within 5 tiles`,
                expanded: 0
            };
        }
        return this.search(from, goals, avoidDoors, maxExpansions, ctx);
    }

    private hasDirectWalk(from: NavPoint, to: NavPoint, steps: number): boolean {
        if (from.level !== to.level || !this.walkable(to.x, to.z, to.level)) return false;
        let { x, z } = from;
        for (let i = 0; i < steps; i++) {
            const dx = Math.sign(to.x - x), dz = Math.sign(to.z - z);
            const dir = DX.findIndex((step, i) => step === dx && DZ[i] === dz);
            if (!(this.exitMask(x, z, from.level) & (1 << dir))) return false;
            x += dx;
            z += dz;
        }
        return x === to.x && z === to.z;
    }

    private buildSearchContext(from: NavPoint, to: NavPoint, opts: FindPathCallOptions): SearchContext {
        const state = opts.state ? worldStateFromData(opts.state) : undefined;
        const policy = opts.policy;
        const avoidZones = opts.avoidZones && opts.avoidZones.length > 0 ? opts.avoidZones : undefined;
        const routeSpan = routeSpanChebyshev(from, to);
        const injectTele =
            opts.useTeleportCatalog === true ||
            (opts.useTeleportCatalog !== false && policy !== undefined && policy.useTeleports !== false);

        const minHopCost = Math.min(this.minLongRangeCost, injectTele ? MIN_CAST_COST : Infinity);
        // Why: a confirmed walk below the cheapest long hop needs neither cast checks nor shortcut relaxation.
        const shortWalk = minHopCost < Infinity && routeSpan < minHopCost && !avoidZones && this.hasDirectWalk(from, to, routeSpan);
        const teleEdges: CompiledEdge[] = [];
        if (injectTele && !shortWalk && policy?.useTeleports !== false) {
            for (const dest of ORIGIN_TELEPORTS) {
                if (!this.walkable(dest.to.x, dest.to.z, dest.to.level)) {
                    continue;
                }
                const edgeProbe = {
                    id: dest.teleportId,
                    from,
                    to: dest.to,
                    kind: 'teleport' as const,
                    cost: dest.cost ?? teleportEdgeCost(dest.family),
                    teleportId: dest.teleportId,
                    requires: dest.requires
                };
                if (!teleportAllowedByPolicy(edgeProbe, policy, routeSpan).ok) {
                    continue;
                }
                // Why: origin gates (wildy thresholds) use the path start tile; live `state.wildernessLevel` would poison bank-to-dest plans that reuse a deep-wildy snapshot from a bank stand (#339).
                const wildy = wildernessLevelAt(from);
                if (!teleportAllowedFromOrigin(dest, from, wildy).ok) {
                    continue;
                }
                // Fail closed: spell/jewellery requires (magic level, runes, quests) need a WorldState, so no state means no edge.
                if (dest.requires) {
                    if (!state || !meetsRequires(dest.requires, state).ok) {
                        continue;
                    }
                }
                if (dest.family === 'jewellery') {
                    if (opts.useTeleportCatalog !== true) {
                        continue;
                    }
                    // Jewellery also needs a matching inventory item name (charge stages).
                    if (!opts.state) {
                        continue;
                    }
                    const has = Object.keys(opts.state.items).some(name => inventoryNameMatchesJewellery(name, dest));
                    if (!has) {
                        continue;
                    }
                }
                const transport: TransportInfo = {
                    locName: dest.label,
                    action: dest.family === 'spell' ? 'Cast' : 'Rub',
                    locX: from.x,
                    locZ: from.z,
                    kind: 'teleport',
                    teleportId: dest.teleportId,
                    toTile: { x: dest.to.x, z: dest.to.z },
                    toLevel: dest.to.level !== from.level ? dest.to.level : undefined,
                    acceptAnyLanding: true
                };
                teleEdges.push({
                    to: nodeId(dest.to.x, dest.to.z, dest.to.level),
                    cost: dest.cost ?? teleportEdgeCost(dest.family),
                    transport,
                    requires: dest.requires,
                    kind: 'teleport',
                    teleportId: dest.teleportId
                });
            }
        }

        return {
            state,
            policy,
            shortWalkCost: shortWalk ? routeSpan : undefined,
            teleFromStart: teleEdges,
            startId: nodeId(from.x, from.z, from.level),
            startEssenceIdx: essenceReturnStateIndex(state?.essenceExitReturn),
            avoidZones
        };
    }

    /** Requires check with the path-local essence return, which can differ from the snapshot after an entry hop. */
    private edgeAllowedOnPath(edge: CompiledEdge, ctx: SearchContext, pathEssenceIdx: number): boolean {
        if (ctx.policy?.denyTransportNames?.includes(edge.transport.locName)) return false;
        if (edge.kind && !kindAllowedByPolicy(edge.kind as TransportKind, ctx.policy)) return false;
        const { requires } = edge;
        const baseState = ctx.state;
        if (!requires) {
            return true;
        }
        if (ctx.noFares && paidFare(requires, baseState)) {
            return false;
        }
        const pathReturn = essenceReturnIdFromStateIndex(pathEssenceIdx);
        // Essence exit: path return (from entry hop or start session) gates the edge.
        if (requires.essenceExitReturn !== undefined) {
            if (pathReturn !== undefined && pathReturn !== requires.essenceExitReturn) {
                return false;
            }
            // pathReturn undefined (idx 0) fails open for the exit dest
        }
        // Other gates still need WorldState; fail open offline when no state.
        const other: TransportRequires = { ...requires };
        delete other.essenceExitReturn;
        delete other.essenceEntrySetsReturn;
        if (!hasOtherGates(other)) {
            return true;
        }
        // Why: offline planners (the clue audit, the route corpora, `route-probe`) carry no WorldState and would lose every gated transport, so this fails open and `Navigator` supplies the live state.
        if (!baseState) {
            return true; // fail open without WorldState (pre-v2 pack parity)
        }
        // The snapshot may still list a stale essenceExitReturn; the path return wins.
        const stateForMeets: WorldState =
            pathReturn !== undefined ? { ...baseState, essenceExitReturn: pathReturn } : baseState;
        return meetsRequires(other, stateForMeets).ok;
    }

    private buildHeuristic(goals: Set<number>, ctx: SearchContext): (x: number, z: number, tile: number) => number {
        const direct = walkBound(goals, 0);
        if (ctx.shortWalkCost !== undefined) {
            const cost = ctx.shortWalkCost;
            return (x, z) => Math.min(cost, direct(x, z));
        }
        if (!this.longRangeEdges.length && !ctx.teleFromStart.length) return direct;
        const nearGoal = (tile: number) => direct(nodeX(tile), nodeZ(tile)) <= MAPSQUARE_WIDTH;
        if (nearGoal(ctx.startId) || ctx.teleFromStart.some(edge => nearGoal(edge.to))) {
            return this.shortcutBound(direct, ctx);
        }

        // Why: outside these walk-only layers every path must reach the perimeter and still pay its depth.
        const distance = new Map<number, number>();
        let frontier = [...goals];
        for (const tile of frontier) distance.set(tile, 0);
        let depth = 0;
        while (depth < GOAL_WALK_DEPTH) {
            if (frontier.some(tile => this.transportLandings.has(tile)) || ctx.teleFromStart.some(edge => distance.has(edge.to))) break;
            const next: number[] = [];
            for (const tile of frontier) {
                const level = nodeLevel(tile);
                for (let dir = 0; dir < DX.length; dir++) {
                    const x = nodeX(tile) - DX[dir], z = nodeZ(tile) - DZ[dir];
                    if (!(this.exitMask(x, z, level) & (1 << dir))) continue;
                    const prev = nodeId(x, z, level);
                    if (distance.has(prev)) continue;
                    distance.set(prev, depth + 1);
                    next.push(prev);
                }
            }
            if (!next.length) break;
            frontier = next;
            depth++;
        }
        if (!depth) return this.shortcutBound(direct, ctx);
        const perimeter = walkBound(frontier, depth);
        const estimate = this.shortcutBound(perimeter, ctx);
        return (x, z, tile) => distance.get(tile) ?? estimate(x, z);
    }

    private shortcutBound(walk: WalkBound, ctx: SearchContext): WalkBound {
        const shortcuts = this.longRangeEdges.concat(ctx.teleFromStart.map(edge => ({ from: ctx.startId, edge })));
        const pending = shortcuts
            .filter(({ edge }) => this.edgeAllowedOnPath(edge, ctx, 0))
            .map(({ from, edge }) => ({
                x: nodeX(from),
                z: nodeZ(from),
                toX: nodeX(edge.to),
                toZ: nodeZ(edge.to),
                cost: edge.cost,
                remaining: edge.cost + walk(nodeX(edge.to), nodeZ(edge.to))
            }));
        const entrances: { x: number; z: number; remaining: number }[] = [];
        const estimate = (x: number, z: number): number => {
            let best = walk(x, z);
            for (const entrance of entrances) {
                if (entrance.remaining >= best) break;
                const steps = Math.max(Math.abs(x - entrance.x), Math.abs(z - entrance.z));
                best = Math.min(best, steps + entrance.remaining);
            }
            return best;
        };

        // Why: reverse Dijkstra over obstacle-free walks and directed transports bounds even chained shortcuts.
        while (pending.length > 0) {
            let next = 0;
            for (let i = 1; i < pending.length; i++) {
                if (pending[i].remaining < pending[next].remaining) next = i;
            }
            const [edge] = pending.splice(next, 1);
            if (edge.remaining >= estimate(edge.x, edge.z)) continue;
            entrances.push(edge);
            for (const other of pending) {
                const steps = Math.max(Math.abs(other.toX - edge.x), Math.abs(other.toZ - edge.z));
                other.remaining = Math.min(other.remaining, other.cost + steps + edge.remaining);
            }
        }

        return estimate;
    }

    private search(
        from: NavPoint,
        goals: Set<number>,
        avoidDoors: Set<string> | undefined,
        maxExpansions: number,
        ctx: SearchContext
    ): PathOutcome {
        const startTile = nodeId(from.x, from.z, from.level);
        const start = packSearchKey(startTile, ctx.startEssenceIdx);

        const gScore = new Map<number, number>();
        const cameFrom = new Map<number, number>();
        /** Arrival search-key to transport metadata + edge cost for hop reconstruct. */
        const viaEdge = new Map<number, ViaEdge>();
        const closed = new Set<number>();
        const open = new MinHeap();
        const heuristic = this.buildHeuristic(goals, ctx);

        gScore.set(start, 0);
        open.push(0, start);

        let expanded = 0;
        while (open.size > 0) {
            const current = open.pop();
            if (closed.has(current)) {
                continue;
            }
            closed.add(current);

            const curTile = searchTileId(current);
            const curEssence = searchEssenceIdx(current);

            if (goals.has(curTile)) {
                return this.reconstruct(start, current, gScore.get(current)!, expanded, cameFrom, viaEdge);
            }

            if (++expanded > maxExpansions) {
                return {
                    ok: false,
                    reason: `expansion budget exceeded (${maxExpansions})`,
                    expanded
                };
            }

            const x = nodeX(curTile);
            const z = nodeZ(curTile);
            const level = nodeLevel(curTile);
            const g = gScore.get(current)!;
            const escapingDangerZone = ctx.avoidZones ? tileInDangerZones(x, z, level, ctx.avoidZones) : false;

            const mask = this.exitMask(x, z, level);
            for (let dir = 0; dir < 8; dir++) {
                if ((mask & (1 << dir)) === 0) {
                    continue;
                }
                const nx = x + DX[dir];
                const nz = z + DZ[dir];
                // Never enter a danger zone from outside; while escaping one, its tiles stay searchable until the route reaches safety.
                if (ctx.avoidZones && !escapingDangerZone && tileInDangerZones(nx, nz, level, ctx.avoidZones)) {
                    continue;
                }
                const neighborTile = nodeId(nx, nz, level);
                const neighbor = packSearchKey(neighborTile, curEssence);
                if (closed.has(neighbor)) {
                    continue;
                }
                const tentative = g + 1;
                const known = gScore.get(neighbor);
                if (known !== undefined && known <= tentative) {
                    continue;
                }
                gScore.set(neighbor, tentative);
                cameFrom.set(neighbor, current);
                viaEdge.delete(neighbor);
                open.push((tentative + heuristic(nx, nz, neighborTile)) * 1048576 - tentative, neighbor);
            }

            const extras: CompiledEdge[] = [...(this.edges.get(curTile) ?? [])];
            if (curTile === ctx.startId) {
                extras.push(...ctx.teleFromStart);
            }
            // Why: a staircase with 2 ground-floor stand tiles is baked as one edge per combination, so up-then-back-down composes into a same-level teleport through the wall between them.
            // Why: the server lands you on one tile only, so the walker climbs down on the wrong side and bounces; a stair hop back to the level it came from is refused.
            // Why: a multi-storey climb keeps going the same way and is unaffected.
            const arrivedBy = viaEdge.get(current);
            const cameFromLevel = arrivedBy?.kind === 'stair'
                ? nodeLevel(searchTileId(cameFrom.get(current) ?? current))
                : null;
            for (const edge of extras) {
                if (cameFromLevel !== null && edge.kind === 'stair' && nodeLevel(edge.to) === cameFromLevel) {
                    continue;
                }
                if (avoidDoors && avoidDoors.has(`${edge.transport.locX}|${edge.transport.locZ}`)) {
                    continue;
                }
                if (!this.edgeAllowedOnPath(edge, ctx, curEssence)) {
                    continue;
                }
                // Apply the same outside-in rule to transport landings and hops.
                if (
                    ctx.avoidZones &&
                    !escapingDangerZone &&
                    tileInDangerZones(nodeX(edge.to), nodeZ(edge.to), nodeLevel(edge.to), ctx.avoidZones)
                ) {
                    continue;
                }
                // Entry hop updates path session return (content sets exit_essence_mine_coord).
                const sets = edge.requires?.essenceEntrySetsReturn;
                const nextEssence = sets !== undefined ? essenceReturnStateIndex(sets) : curEssence;
                const neighbor = packSearchKey(edge.to, nextEssence);
                if (closed.has(neighbor)) {
                    continue;
                }
                const tentative = g + edge.cost;
                const known = gScore.get(neighbor);
                if (known !== undefined && known <= tentative) {
                    continue;
                }
                gScore.set(neighbor, tentative);
                cameFrom.set(neighbor, current);
                viaEdge.set(neighbor, { transport: edge.transport, cost: edge.cost, kind: edge.kind, fare: paidFare(edge.requires, ctx.state) });
                open.push((tentative + heuristic(nodeX(edge.to), nodeZ(edge.to), edge.to)) * 1048576 - tentative, neighbor);
            }
        }

        return { ok: false, reason: 'unreachable', expanded };
    }

    private reconstruct(
        start: number,
        goal: number,
        cost: number,
        expanded: number,
        cameFrom: Map<number, number>,
        viaEdge: Map<number, ViaEdge>
    ): PathOutcome {
        const chain: number[] = [];
        for (let node = goal; ; ) {
            chain.push(node);
            if (node === start) {
                break;
            }
            const prev = cameFrom.get(node);
            if (prev === undefined) {
                return { ok: false, reason: 'reconstruction broke (bug)', expanded };
            }
            node = prev;
        }
        chain.reverse();

        const waypoints: Waypoint[] = [];
        const point = (searchKey: number): NavPoint => {
            const id = searchTileId(searchKey);
            return { x: nodeX(id), z: nodeZ(id), level: nodeLevel(id) };
        };
        const stepDir = (a: number, b: number): number => {
            const ta = searchTileId(a);
            const tb = searchTileId(b);
            const dx = Math.sign(nodeX(tb) - nodeX(ta));
            const dz = Math.sign(nodeZ(tb) - nodeZ(ta));
            return (dx + 1) * 3 + (dz + 1);
        };

        let fares: Record<string, number> | undefined;
        waypoints.push(point(chain[0]!));
        for (let i = 1; i < chain.length; i++) {
            const via = viaEdge.get(chain[i]!);
            if (via?.fare) {
                fares ??= {};
                fares[via.fare.name] = (fares[via.fare.name] ?? 0) + via.fare.amount;
            }
            const viaNext = i + 1 < chain.length ? viaEdge.get(chain[i + 1]!) : undefined;
            const last = i === chain.length - 1;
            const turn =
                !last && !via && !viaNext && stepDir(chain[i - 1]!, chain[i]!) !== stepDir(chain[i]!, chain[i + 1]!);
            if (via || viaNext || turn || last) {
                const wp: Waypoint = point(chain[i]!);
                if (via) {
                    // Preserve graph cost on the arrival waypoint's transport.
                    wp.transport = { ...via.transport, edgeCost: via.cost };
                }
                waypoints.push(wp);
            }
        }

        const hops = hopsFromWaypoints(waypoints);
        return fares ? { ok: true, waypoints, cost, expanded, hops, fares } : { ok: true, waypoints, cost, expanded, hops };
    }
}

/** Non-essence gates present (for path-local requires without full WorldState). */
function hasOtherGates(requires: TransportRequires): boolean {
    return (
        requires.members === true ||
        requires.minQuestPoints !== undefined ||
        requires.freeSlots !== undefined ||
        (requires.skills !== undefined && requires.skills.length > 0) ||
        (requires.items !== undefined && requires.items.length > 0) ||
        (requires.worn !== undefined && requires.worn.length > 0) ||
        requires.currency !== undefined ||
        (requires.quests !== undefined && requires.quests.length > 0) ||
        requires.forbidEntranaRestricted === true ||
        requires.slashTool === true
    );
}

/** How the search arrived at a key by a transport: what reconstruct needs for the hop and the route's fares. */
interface ViaEdge {
    transport: TransportInfo;
    cost: number;
    kind?: string;
    fare?: { name: string; amount: number };
}

interface SearchContext {
    state: ReturnType<typeof worldStateFromData> | undefined;
    policy: PathPolicy | undefined;
    shortWalkCost?: number;
    teleFromStart: CompiledEdge[];
    startId: number;
    /** Path-state essence return at search start (0 = unknown). */
    startEssenceIdx: number;
    avoidZones: readonly DangerZoneRect[] | undefined;
    /** Leave out every edge that takes a toll or fare (findPath's second plan, when the pack cannot pay all of the first's). */
    noFares?: boolean;
}
