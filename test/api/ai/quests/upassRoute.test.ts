import { describe, expect, test } from 'bun:test';

import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Input } from '#/bot/input/Input.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { killPaladin, returnThroughUnicornTunnel } from '#/bot/api/ai/quests/defs/upass/area2.js';
import { fillBrew, throwDoll } from '#/bot/api/ai/quests/defs/upass/doll.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Game } from '#/bot/api/game/Game.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { getDampCloth } from '#/bot/api/ai/quests/defs/upass/bridge.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { resolveSustainPolicy, selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { travelTo } from '#/bot/api/ai/quests/defs/upass/pass.js';
import { PLATFORM_LINKS, UP_ITEM, UP_LOC, UP_NPC, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { decide, upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { stubProps } from '../../../lib/stubSingletons.js';
import { chainFrom } from '#/bot/api/ai/quests/defs/upass/cross.js';
import { UPASS_AREAS, UPASS_CROSSINGS } from '#/bot/api/ai/quests/defs/upass/route.js';
import Tile from '#/bot/geometry/Tile.js';

// Why: straight-line ranking crosses walls; each pocket has one valid exit action.

/** The mud pocket the spade dig lands in, and the pocket the loose railings sit in. */
const MUD_POCKET = '94725ac';
const RAILINGS = '9592589';
const LEDGE_SOUTH = '9422597';

describe('the route table', () => {
    test('names every area a crossing touches', () => {
        const named = new Set(UPASS_AREAS.map(a => a.area));
        for (const edge of UPASS_CROSSINGS) {
            expect(named.has(edge.from)).toBe(true);
            expect(named.has(edge.to)).toBe(true);
        }
    });

    test('gives every area an anchor tile to identify it by', () => {
        for (const area of UPASS_AREAS) {
            expect(area.anchor.level).toBe(0);
            expect(area.anchor.x).toBeGreaterThan(2300);
        }
    });

    test('never has a crossing that starts and ends in the same area', () => {
        for (const edge of UPASS_CROSSINGS) {
            expect(edge.from).not.toBe(edge.to);
        }
    });
});

test('the route from the bridge shelf to the grid uses the west rope anchor', () => {
    const edge = chainFrom('97f25fa', '9a225c9');
    expect(edge).toMatchObject({
        loc: 2276, at: new Tile(2460, 9699), stand: new Tile(2462, 9699), lands: new Tile(2466, 9699)
    });
});

test.each([false, true])('Koftik dialogue requires the cloth to arrive (received %p)', async received => {
    let open = false;
    let talked = false;
    const restore = [
        stubProps(Game, { tile: () => new Tile(2448, 9716) }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => talked && received ? [{ id: 1485, count: 1, name: 'Damp cloth', ops: [], comId: 3214, slot: 26 }] : [],
            npcs: () => [{ index: 1, id: 973, name: 'Koftik', tile: UP_TILE.KOFTIK_BRIDGE, distance: 1,
                ops: ['Talk-to'], health: 0, totalHealth: 0, size: 1, level: 0, anim: -1, faceEntity: -1, inCombat: false }]
        }),
        stubProps(Reach, { npcDialog: async () => { open = true; return 'done'; } }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(ChatDialog, {
            isOpen: () => open, canContinue: () => open, texts: () => [], options: () => [],
            continue: async () => { open = false; talked = true; return true; }
        }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntilTicks: async pred => pred() })
    ];
    try {
        expect(await getDampCloth(() => {})).toBe(received);
        expect(talked).toBe(true);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test.each([true, false])('fills the bucket from inside the dwarf hut (reached tap %p)', async reached => {
    let tile = new Tile(2328, 9801);
    const tap = new Tile(2326, 9799);
    let itemId = 1925;
    let uses = 0;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => [{ id: itemId, count: 1, name: null, ops: [], comId: 3214, slot: 10 }],
            locs: () => [{ id: 3344, typecode: 3344 << 14, name: 'Barrel', ops: [], tile: new Tile(2327, 9799), distance: 1 }],
            toLocal: () => ({ lx: 23, lz: 7 })
        }),
        stubProps(Traversal, { walkResilient: async (dest, opts) => {
            expect(dest).toEqual(tap);
            expect(opts.radius).toBe(0);
            if (reached) tile = tap;
            return true;
        } }),
        stubProps(Input, { useItemOnLoc: (id, _slot, _com, _lx, _lz, loc) => {
            expect(tile).toEqual(tap);
            expect([id, loc]).toEqual([1925, 3344 << 14]);
            uses++;
            itemId = 1501;
            return true;
        } })
    ];
    try {
        expect(await fillBrew(() => {})).toBe(reached);
        if (reached) expect(await fillBrew(() => {})).toBe(true);
        expect(uses).toBe(reached ? 1 : 0);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test("Iban's door step tries another disciple when the nearest one never engages", async () => {
    let tile = new Tile(2153, 4649, 1);
    const stage = UP_STAGE.FOUND_DOLL;
    const step = decide({
        stage, tile, journal: 'inProgress', progress: { stage, flags: new Set([UP_FLAG.DOLL_COMPLETE]) },
        inv: new Map(), invIds: new Map([[UP_ITEM.DOLL.id, 1]]), worn: new Set(), noProgress: 0, bankCoins: 0
    });
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toBe("open Iban's temple doors");

    let now = 0;
    const attacks: number[] = [];
    const disciples = [1, 2].map(index => ({
        index, id: UP_NPC.DISCIPLE, name: 'Iban disciple', tile: tile.translate(-index, 0), distance: index,
        ops: ['Attack'], health: 0, totalHealth: 0, size: 1, level: 13, anim: -1, faceEntity: -1, inCombat: false
    }));
    const robes = [UP_ITEM.ZAM_TOP.id, UP_ITEM.ZAM_BOTTOM.id];
    const pack = new Set<number>([UP_ITEM.DOLL.id]);
    const worn = new Set<number>();
    const items = (ids: Set<number>) => [...ids].map((id, slot) => ({ id, slot, count: 1, name: null, ops: ['Wear'], comId: 3214 }));
    const door = UP_TILE.IBAN_DOOR;
    const restore = [
        stubProps(performance, { now: () => now }),
        stubProps(Execution, { delayTicks: async ticks => { now += ticks * 600; }, delayUntil: async pred => pred() }),
        stubProps(Skills, { level: () => 51, effective: () => 51 }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            worldTile: () => tile, toLocal: (x, z) => ({ lx: x - 2112, lz: z - 4608 }), collisionFlags: () => 0,
            bankComId: () => -1, inventory: () => items(pack), equipment: () => items(worn),
            npcs: () => disciples,
            groundItems: () => disciples.length === 2 ? [] : robes.filter(id => !pack.has(id)).map(id => ({
                id, name: 'Robe of zamorak', count: 1, ops: ['Take'], tile: tile.translate(-2, 0), distance: 2
            })),
            locs: () => [{ id: UP_LOC.IBAN_DOOR_L, typecode: UP_LOC.IBAN_DOOR_L << 14,
                name: 'Door', ops: ['Open'], tile: door, distance: door.distanceTo(tile) }]
        }),
        stubProps(Input, {
            interactNpc: index => {
                attacks.push(index);
                if (index === 2) disciples.pop();
                return true;
            },
            takeObj: (_x, _z, id) => { pack.add(id); return true; },
            heldOp: id => { pack.delete(id); worn.add(id); return true; },
            interactLoc: () => {
                expect(worn).toEqual(new Set(robes));
                tile = door.translate(-1, 0);
                return true;
            }
        }),
        stubProps(Traversal, { walkResilient: async dest => {
            expect(dest).toEqual(door);
            tile = door.translate(1, 0);
            return true;
        } })
    ];
    try {
        const entered = await step.run(() => {});
        expect(attacks).toEqual([1, 2]);
        expect(entered).toBe(true);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('eats through repeated paladin hits and picks up the crest after the kill', async () => {
    const shelf = UP_TILE.PALADINS;
    const respawn = new Tile(3220, 3218);
    const foods = resolveSustainPolicy(null, upass.sustain).foods;
    const pack: InvItemSnapshot[] = [0, 1].map(slot => ({ ...UP_ITEM.LOBSTER, slot, count: 1, ops: ['Eat'], comId: 3214 }));
    let hp = 50;
    let tick = 0;
    let fighting = false;
    const restore = [
        stubProps(performance, { now: () => tick * 600 }),
        stubProps(Game, { tile: () => hp > 0 ? shelf : respawn }),
        stubProps(Skills, { level: () => 50, effective: () => hp }),
        stubProps(reader, {
            bankComId: () => -1, inventory: () => pack, toLocal: () => ({ lx: 25, lz: 24 }),
            npcs: () => hp <= 0 || tick >= 40 ? [] : [{
                index: 1, id: UP_NPC.PALADIN_JERRO, name: 'Jerro', tile: shelf.translate(1, 0), distance: 1,
                ops: ['Attack'], health: 0, totalHealth: 0, size: 1, level: 62, anim: -1, faceEntity: -1, inCombat: fighting
            }],
            groundItems: () => hp > 0 && tick >= 40 ? [{
                ...UP_ITEM.BADGE_JERRO, count: 1, ops: ['Take'], tile: shelf.translate(1, 0), distance: 1
            }] : []
        }),
        stubProps(Input, {
            interactNpc: () => { fighting = true; return true; },
            takeObj: (_x, _z, id) => {
                pack.push({ ...UP_ITEM.BADGE_JERRO, id, slot: 0, count: 1, ops: [], comId: 3214 });
                return true;
            }
        }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] }),
        stubProps(Sustain, { hook: async () => {
            if (selectSustainConsumable(Inventory.items(), foods, hp, 50)) {
                pack.shift();
                hp += 12;
            }
        } }),
        stubProps(Execution, { delayTicks: async n => {
            tick += n;
            if (fighting && tick % 4 === 0) hp -= 6;
        } })
    ];
    try {
        const pickedUp = await killPaladin(() => {});
        expect(Game.tile()).toEqual(shelf);
        expect(pickedUp).toBe(true);
        expect(pack.map(item => item.id)).toEqual([UP_ITEM.BADGE_JERRO.id]);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('resumes the approach to the well after eating interrupts the doll use', async () => {
    let tile = new Tile(2141, 4647, 1);
    let tick = 10533;
    let approaching = false;
    let thrown = Infinity;
    let uses = 0;
    const food = [{ id: 385, count: 1, name: 'Shark', ops: ['Eat'], comId: 3214, slot: 0 }];
    const doll = { id: 1492, count: 1, name: null, ops: [], comId: 3214, slot: 1 };
    const well = new Tile(2136, 4647, 1);
    const restore = [
        stubProps(performance, { now: () => tick * 600 }),
        stubProps(Game, { tile: () => tile, tick: () => tick }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => tick < thrown + 10 ? [...food, doll] : [],
            locs: () => [{ id: 3359, typecode: 3359 << 14, name: 'Well', ops: [], tile: well, distance: well.distanceTo(tile) }],
            toLocal: () => ({ lx: 24, lz: 39 })
        }),
        stubProps(Input, {
            useItemOnLoc: (id, slot, _com, _x, _z, code) => {
                expect([id, slot, code]).toEqual([1492, 1, 3359 << 14]);
                uses++;
                approaching = true;
                return true;
            },
            heldOp: () => {
                food.pop();
                approaching = false;
                return true;
            }
        }),
        stubProps(ChatDialog, { canContinue: () => false, options: () => [] }),
        stubProps(Sustain, { hook: async () => {
            await Inventory.first(385)?.interact('Eat');
        } }),
        stubProps(Execution, { delayTicks: async n => {
            tick += n;
            if (Number.isFinite(thrown)) {
                if (tick >= thrown + 17) tile = new Tile(2482, 9607);
            } else if (tick >= 10559) tile = new Tile(3222, 3219);
            else if (approaching && tile.x > 2138) tile = tile.translate(-1, 0);
            else if (approaching) {
                thrown = tick;
                GameMessages.record('You throw the doll of Iban into the pit...');
            }
        } })
    ];
    try {
        const landed = await throwDoll(() => {});
        expect(tile).toEqual(new Tile(2482, 9607));
        expect(landed).toBe(true);
        expect(uses).toBe(2);
    } finally {
        GameMessages.reset();
        for (const undo of restore.reverse()) undo();
    }
});

test('a stalled doll throw keeps eating through repeated damage without claiming a win', async () => {
    const temple = new Tile(2140, 4647, 1);
    const respawn = new Tile(3221, 3218);
    const foods = resolveSustainPolicy(null, upass.sustain).foods;
    const sharks = Array.from({ length: 4 }, (_, slot) => ({ id: 385, count: 1, name: 'Shark', ops: ['Eat'], comId: 3214, slot }));
    let tick = 0;
    let hp = 50;
    const restore = [
        stubProps(performance, { now: () => tick * 600 }),
        stubProps(Game, { tile: () => hp > 0 ? temple : respawn, tick: () => tick }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => [...sharks, { id: UP_ITEM.DOLL.id, count: 1, name: null, ops: [], comId: 3214, slot: 4 }],
            locs: () => [{ id: UP_LOC.IBAN_ALTAR, typecode: UP_LOC.IBAN_ALTAR << 14, name: 'Well', ops: [], tile: UP_TILE.IBAN_ALTAR, distance: 4 }],
            toLocal: () => ({ lx: 24, lz: 39 })
        }),
        stubProps(Input, { useItemOnLoc: () => true }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] }),
        stubProps(Sustain, { hook: async () => {
            if (selectSustainConsumable(Inventory.items(), foods, hp, 50)) {
                sharks.shift();
                hp += 20;
            }
        } }),
        stubProps(Execution, { delayTicks: async n => {
            tick += n;
            if (tick % 9 === 0) hp -= 10;
        } })
    ];
    try {
        expect(await throwDoll(() => {})).toBe(false);
        expect(tick).toBe(50);
        expect(Game.tile()).toEqual(temple);
        expect(sharks).toHaveLength(2);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test.each([
    { landing: new Tile(3221, 3216), success: false },
    { landing: new Tile(2482, 9607), success: true }
])('losing the doll counts as a throw only on landing in the second cavern ($success)', async ({ landing, success }) => {
    let tile = new Tile(2140, 4647, 1);
    let used = false;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            bankComId: () => -1,
            inventory: () => used ? [] : [{ id: 1492, count: 1, name: null, ops: [], comId: 3214, slot: 0 }],
            locs: () => [{ id: 3359, typecode: 3359 << 14, name: 'Well', ops: [], tile: UP_TILE.IBAN_ALTAR, distance: 4 }],
            toLocal: () => ({ lx: 24, lz: 39 })
        }),
        stubProps(Input, { useItemOnLoc: () => { used = true; return true; } }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Execution, { delay: async () => {}, delayTicks: async () => {
            if (tile === landing) throw new Error('still waiting after landing');
            tile = landing;
        } })
    ];
    try {
        expect(await throwDoll(() => {})).toBe(success);
        expect(tile).toEqual(landing);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

describe('leaving the mud pocket', () => {
    test('takes the northernmost ledge, from the tile beside it', () => {
        const first = chainFrom(MUD_POCKET, RAILINGS);
        expect(first?.loc).toBe(3238);
        expect(first?.op).toBe('Cross');
        expect(first?.at).toEqual(new Tile(2374, 9644, 0));
        expect(first?.stand).toEqual(new Tile(2375, 9644, 0));
        expect(first?.lands).toEqual(new Tile(2374, 9638, 0));
    });

    test('and the ledge is the only way out of it', () => {
        expect(UPASS_CROSSINGS.filter(e => e.from === MUD_POCKET)).toHaveLength(1);
    });

    test('offers the other ledge loc only from the pocket that can reach it', () => {
        const ledges = UPASS_CROSSINGS.filter(e => e.loc === 3238);
        expect(ledges.map(e => `${e.from}:${e.stand.z}`).sort())
            .toEqual(['94725a6:9639', '94725ac:9644']);
    });
});

describe('past the ledge', () => {
    test('the way to the railings runs through the pipe, not the cages', () => {
        const first = chainFrom(LEDGE_SOUTH, RAILINGS);
        expect(first).not.toBeNull();
        expect(chainFrom(RAILINGS, RAILINGS)).toBeNull();
    });

    test('the pipe into the railings is used from the tile east of it', () => {
        const pipe = UPASS_CROSSINGS.find(e => e.loc === 3237 && e.to === RAILINGS);
        expect(pipe?.stand).toEqual(new Tile(2419, 9605, 0));
        expect(pipe?.lands).toEqual(new Tile(2412, 9605, 0));
    });
});

describe('the cage corridor', () => {
    test('opens the mud cell from the door tile itself', () => {
        const cage = UPASS_CROSSINGS.find(e => e.loc === 3266 && e.stand.x === 2393 && e.stand.z === 9655);
        expect(cage?.op).toBe('Pick-lock');
        expect(cage?.lands).toEqual(new Tile(2393, 9654, 0));
    });
});

test('an interrupted walk to the horn yields before searching for a tunnel', async () => {
    const dest = new Tile(2375, 9604, 0);
    const restore = [
        stubProps(Game, { tile: () => new Tile(2382, 9598, 0) }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(WalkExecutor, { lastOutcome: 'failed' }),
        stubProps(Traversal, { walkResilient: async () => { WalkExecutor.lastOutcome = 'interrupted'; return false; } }),
        stubProps(Navigator, { findPath: async () => { throw new Error('searched for a crossing after interruption'); } })
    ];
    try {
        expect(await travelTo(dest, 3, () => {})).toBe(false);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('a fall from a routed platform bridge ends the walk on the cavern floor', async () => {
    const { a, b, bridge } = PLATFORM_LINKS[0]!;
    let tile = a.tile;
    const floor = new Tile(2335, 9821);
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(WalkExecutor, { lastOutcome: 'failed' }),
        stubProps(Traversal, { walkResilient: async to => tile.equals(to) }),
        stubProps(Navigator, { findPath: async (from, to) => {
            expect(from.level).toBe(1);
            return Tile.from(from).equals(to)
                ? { ok: true, waypoints: [to], cost: 0, expanded: 0, hops: [] }
                : { ok: false, reason: 'unreachable', expanded: 0 };
        } }),
        stubProps(reader, {
            toLocal: () => ({ lx: 1, lz: 1 }),
            locs: () => [{ id: UP_LOC.COLLAPSED_A, typecode: UP_LOC.COLLAPSED_A << 14, name: 'Bridge',
                ops: ['Cross'], tile: bridge, distance: 1 }]
        }),
        stubProps(Input, { interactLoc: () => { tile = floor; return true; } }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntilTicks: async pred => pred(),
            delayUntil: async pred => pred() })
    ];
    try {
        expect(await travelTo(b.tile, 0, () => {})).toBe(false);
        expect(tile).toEqual(floor);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('uses the tunnel on the shelf to return to the smashed cage', async () => {
    let tile = new Tile(2371, 9666);
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            toLocal: (x, z) => ({ lx: x - 2368, lz: z - 9664 }),
            locs: () => [3218, 3219].map((id, i) => ({
                id, typecode: id << 14, name: 'Tunnel', ops: ['Pass-through'],
                tile: new Tile(2370 + i, 9665), distance: 1
            }))
        }),
        stubProps(Traversal, { walkResilient: async stand => tile.equals(stand) }),
        stubProps(Input, { interactLoc: (lx, lz, code, op) => {
            expect([lx, lz, code, op]).toEqual([3, 1, 3219 << 14, 1]);
            tile = new Tile(2376, 9610);
            return true;
        } })
    ];
    try {
        expect(await returnThroughUnicornTunnel(() => {})).toBe(true);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test.each([true, false])('basement travel to the cat uses the wall tunnel first (entered %p)', async entered => {
    let tile = new Tile(2321, 9915);
    const walks: Tile[] = [];
    const tunnel = UP_TILE.TUNNEL_FROM_DWARVES;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Traversal, { walkResilient: async target => {
            expect(target.level).toBe(tile.level);
            walks.push(Tile.from(target));
            tile = Tile.from(target);
            return true;
        } }),
        stubProps(reader, {
            toLocal: () => ({ lx: 32, lz: 1 }),
            locs: () => [{ id: UP_LOC.TUNNEL_UP, typecode: UP_LOC.TUNNEL_UP << 14, name: 'Tunnel',
                ops: ['Enter'], tile: tunnel, distance: 1 }]
        }),
        stubProps(Input, { interactLoc: () => {
            if (entered) tile = new Tile(2150, 4546, 1);
            return entered;
        } })
    ];
    try {
        expect(await travelTo(UP_TILE.WITCH_CAT, 2, () => {})).toBe(entered);
        expect(walks).toEqual(entered ? [tunnel, UP_TILE.WITCH_CAT] : [tunnel]);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});

test('the cavern walker yields on the surface before searching for the dwarf tunnel', async () => {
    const undo = stubProps(Game, { tile: () => new Tile(2501, 3381, 0) });
    const walking = stubProps(Traversal, { walkResilient: async () => { throw new Error('searched on the surface'); } });
    try {
        expect(await travelTo(new Tile(2150, 4545, 1), 3, () => {})).toBe(false);
    } finally {
        walking();
        undo();
    }
});

test.each([false, true])('discards remaining pocket probes after relocation (walk returned %p)', async arrived => {
    const dest = new Tile(2150, 4545, 1);
    let tile = new Tile(2486, 9716, 0);
    let probes = 0;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(WalkExecutor, { lastOutcome: 'failed' }),
        stubProps(reader, { locs: () => [] }),
        stubProps(Inventory, { items: () => [] }),
        stubProps(Reachability, { canReach: () => true }),
        stubProps(Traversal, { walkResilient: async target => {
            if (dest.equals(target)) return false;
            probes++;
            tile = new Tile(2655, 3283, 0);
            return arrived;
        } })
    ];
    try {
        expect(await travelTo(dest, 3, () => {})).toBe(false);
        expect(probes).toBe(1);
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
