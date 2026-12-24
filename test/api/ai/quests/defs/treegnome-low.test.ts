import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader, type LocSnapshot, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { TG_ITEM, TG_LOC, TG_TILE } from '#/bot/api/ai/quests/defs/treegnome/areas.js';
import { shootTheWarlord } from '#/bot/api/ai/quests/defs/treegnome/combat.js';
import { RING_EDGE, RING_OUTSIDE, RingFight, type RingLook, type RingMove } from '#/bot/api/ai/quests/defs/treegnome/ring.js';
import { takeTheOrb } from '#/bot/api/ai/quests/defs/treegnome/stronghold.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { playMany } from './warlord.fixture.js';

describe('the ring of the Khazard warlord', () => {
    const north = (far: number) => ({ x: RING_EDGE.x, z: RING_EDGE.z + far });
    const next = (look: Partial<RingLook>, before?: (fight: RingFight) => void, sight = true): RingMove => {
        const fight = new RingFight(() => sight);
        before?.(fight);
        return fight.next({ tick: 100, here: RING_EDGE, lord: north(7), onMe: false, hurt: false, ...look });
    };

    test('casts from four to nine tiles, in sight, once the last spell is five ticks old', () => {
        expect(next({})).toBe('cast');
        expect([3, 4, 9, 10].map(far => next({ lord: north(far) }))).toEqual(['stay', 'cast', 'cast', 'stay']);
        expect(next({}, undefined, false)).toBe('stay');
        expect(next({}, fight => fight.cast(97, 7))).toBe('stay');
        expect(next({}, fight => fight.cast(96, 7))).toBe('cast');
    });

    test('steps out as he comes, or as his answer falls due with him near', () => {
        expect(next({ lord: north(5), onMe: true })).toBe('out');
        expect(next({ lord: north(6), onMe: true })).toBe('cast');
        expect([97, 98, 99, 100].map(tick => next({ tick, lord: north(5) }, fight => fight.cast(95, 5)))).toEqual(['stay', 'out', 'out', 'cast']);
    });

    test('is rid of him when he is after it and three ticks out of sight', () => {
        const fight = new RingFight(() => false);
        const look = { here: RING_EDGE, lord: north(8), onMe: true, hurt: false };
        expect([1, 2, 3].map(tick => fight.next({ ...look, tick }))).toEqual(['stay', 'stay', 'out']);
    });

    test('steps in when it can cast from the edge, and not when a blow could kill it', () => {
        expect(next({ here: RING_OUTSIDE })).toBe('in');
        expect(next({ here: RING_OUTSIDE }, fight => fight.cast(98, 7))).toBe('stay');
        expect(next({ here: RING_OUTSIDE, hurt: true })).toBe('cast');
        expect(next({ hurt: true })).toBe('out');
    });

    test('a step off the edge is taken back', () => {
        expect(next({ here: { x: RING_EDGE.x, z: RING_EDGE.z + 1 } })).toBe('out');
    });

    test('on open ground he dies without a blow', () => {
        const ground = { can: () => true, sight: () => true, path: (at: { x: number; z: number }, to: { x: number; z: number }) => ({ x: to.x, z: to.z + Math.sign(at.z - to.z) }) };
        expect(playMany(100, ground)).toMatchObject({ ended: 100, blows: 0 });
    });
});

describe('the live legs of a low account', () => {
    let restore: (() => void)[];
    let here: Tile;
    let tick: number;
    let npcs: NpcSnapshot[];
    let locs: LocSnapshot[];
    let runes: number;
    let casts: Tile[];
    let orb: number | null;
    let bites: number;
    let attacked: number;
    let used: string[];

    const npc = (id: number, name: string, tile: Tile): NpcSnapshot => ({
        index: id, id, anim: -1, name, level: 48, size: 1, tile, distance: 6, ops: ['Attack'], inCombat: false, health: 10, totalHealth: 10, faceEntity: -1
    });
    const loc = (id: number, name: string, tile: Tile, op: string): LocSnapshot => ({ typecode: id, id, name, tile, distance: 1, ops: [op] });

    beforeEach(() => {
        here = RING_OUTSIDE;
        tick = bites = attacked = 0;
        runes = 150;
        npcs = [npc(477, 'Khazard warlord', new Tile(2458, 3298, 0))];
        locs = [];
        casts = [];
        used = [];
        orb = null;
        restore = [
            stubProps(reader, { worldTile: () => here, serverTile: () => here, npcs: () => npcs, locs: () => locs, selfSlot: () => 1 }),
            stubProps(Game, {
                tile: () => here,
                tick: () => tick,
                inCombat: () => false,
                setAutoRetaliate: () => true,
                autoRetaliateOn: () => false,
                castOnNpc: async () => { casts.push(here); runes--; return true; }
            }),
            stubProps(Autocast, { armed: () => false }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Inventory, {
                isFull: () => false,
                count: () => runes,
                items: () => orb === null ? [] : [{ id: orb, count: 1, name: 'Orb of protection' } as InvItem]
            }),
            stubProps(Skills, { effective: () => 20, level: () => 20 }),
            stubProps(Sustain, { run: async () => { bites++; } }),
            stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
            stubProps(EventSignal, { pending: () => false }),
            stubProps(Reachability, { lineOfSight: () => true }),
            stubProps(Traversal, { walkResilient: async tile => { here = tile as Tile; return true; } }),
            stubProps(DirectNavigator, { walk: async (tile: Tile) => { here = tile; return true; }, walkTo: async (tile: Tile) => { here = tile; return true; } }),
            stubProps(Npc.prototype, { interact: async () => { attacked++; return true; } }),
            stubProps(Execution, {
                delayTicks: async () => { tick++; },
                delayUntil: async condition => condition(),
                delayUntilTicks: async condition => condition(),
                noteProgress: () => {}
            })
        ];
    });
    afterEach(() => { for (const undo of restore.reverse()) undo(); });

    test('casts from the edge every five ticks until the orbs are in the pack', async () => {
        restore.push(stubProps(Game, { castOnNpc: async () => {
            casts.push(here);
            runes--;
            if (casts.length === 4) orb = TG_ITEM.ORBS.id;
            return true;
        } }));
        expect(await shootTheWarlord(() => {})).toBe(true);
        expect(casts).toEqual(Array(4).fill(RING_EDGE));
        expect(tick).toBeGreaterThanOrEqual(3 * 5);
        expect(tick).toBeLessThan(4 * 5 + 5);
        expect(attacked).toBe(0);
    });

    test('hurt, it eats and casts from outside the ring only', async () => {
        runes = 2;
        restore.push(stubProps(Skills, { effective: () => 9 }));
        expect(await shootTheWarlord(() => {})).toBe(false);
        expect(casts).toEqual([RING_OUTSIDE, RING_OUTSIDE]);
        expect(bites).toBeGreaterThan(0);
    });

    test('leaves the ring before it answers a box', async () => {
        here = RING_EDGE;
        let open = true;
        restore.push(stubProps(ChatDialog, { isOpen: () => open, canContinue: () => { expect(here).toEqual(RING_OUTSIDE); open = false; return false; } }));
        runes = 1;
        expect(await shootTheWarlord(() => {})).toBe(false);
        expect(open).toBe(false);
    });

    test('ends outside his ring, and asks for runes, when the last spell is cast', async () => {
        runes = 3;
        expect(await shootTheWarlord(() => {})).toBe(false);
        expect([casts.length, here]).toEqual([3, RING_OUTSIDE]);
    });

    test('does not begin with a pack that would drop the orbs', async () => {
        restore.push(stubProps(Inventory, { isFull: () => true }));
        expect(await shootTheWarlord(() => {})).toBe(false);
        expect(casts).toEqual([]);
    });

    test('runs past both commanders, eats on the way and leaves with the orb', async () => {
        here = new Tile(2509, 3250, 0);
        npcs = [npc(478, 'Khazard commander', new Tile(2509, 3255, 0))];
        locs = [
            loc(TG_LOC.CRUMBLED_WALL, 'Crumbled wall', new Tile(2509, 3253, 0), 'Climb-over'),
            loc(TG_LOC.INNER_DOOR, 'Door', TG_TILE.INNER_DOOR_STAND, 'Open'),
            loc(TG_LOC.LADDER_UP, 'Ladder', TG_TILE.LADDER_STAND, 'Climb-up'),
            loc(TG_LOC.CHEST_SHUT, 'Chest', new Tile(2506, 3259, 1), 'Open'),
            loc(TG_LOC.LADDER_DOWN, 'Ladder', new Tile(2503, 3252, 1), 'Climb-down'),
            loc(TG_LOC.FRONT_DOOR, 'Door', TG_TILE.OUTSIDE_FRONT_DOOR, 'Open')
        ];
        const eaten: number[] = [], health: number[] = [];
        let hp = 4;
        restore.push(stubProps(Skills, { effective: () => hp }), stubProps(Sustain, { run: async () => { bites++; hp = Math.min(20, hp + 4); } }));
        restore.push(stubProps(Loc.prototype, { interact: async function (this: Loc, op: string) {
            const id = this.snap.id;
            used.push(`${op} ${id}`);
            eaten.push(bites);
            health.push(hp);
            if (id === TG_LOC.CRUMBLED_WALL) here = new Tile(2509, 3255, 0);
            if (id === TG_LOC.LADDER_UP) here = new Tile(2503, 3254, 1);
            if (id === TG_LOC.CHEST_SHUT) locs = locs.map(old => old.id === id ? loc(TG_LOC.CHEST_OPEN, 'Chest', new Tile(2506, 3259, 1), 'Search') : old);
            if (id === TG_LOC.CHEST_OPEN) orb = TG_ITEM.ORB.id;
            if (id === TG_LOC.LADDER_DOWN) here = TG_TILE.LADDER_STAND;
            if (id === TG_LOC.FRONT_DOOR) here = TG_TILE.OUTSIDE_FRONT_DOOR;
            return true;
        } }));
        const log: string[] = [];
        expect([await takeTheOrb(true, line => log.push(line)), log]).toEqual([true, []]);
        expect(used.map(use => Number(use.split(' ')[1]))).toEqual([
            TG_LOC.CRUMBLED_WALL, TG_LOC.INNER_DOOR, TG_LOC.LADDER_UP, TG_LOC.CHEST_SHUT, TG_LOC.CHEST_OPEN, TG_LOC.LADDER_DOWN, TG_LOC.FRONT_DOOR
        ]);
        expect(attacked).toBe(0);
        // It ate to the full before the ladder and again beside the open chest.
        expect(health[2]).toBe(20);
        expect(eaten[4]).toBeGreaterThan(eaten[3]!);
        expect(here).toEqual(TG_TILE.OUTSIDE_FRONT_DOOR);
    });
});
