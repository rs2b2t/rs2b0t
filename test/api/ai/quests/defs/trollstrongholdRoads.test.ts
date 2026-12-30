import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';
import {
    arenaExitCrossing,
    dosesIn,
    keySlotFree,
    opensPrisonDoorItself,
    pastArenaExit,
    prisonSide,
    walkDosesShort
} from '#/bot/api/ai/quests/defs/trollstronghold/areas.js';
import { decide, ITEM, prepare, TROLL_STAGE } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import doors from '#/bot/event/webwalk/data/doors.json';
import transports from '#/bot/event/webwalk/data/transports.json';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';

const BURTHORPE: WorldTile = { x: 2896, z: 3528, level: 0 };
const ARENA: WorldTile = { x: 2912, z: 3613, level: 0 };
const ARENA_NORTH: WorldTile = { x: 2916, z: 3632, level: 0 };
const ARENA_WEST: WorldTile = { x: 2882, z: 3632, level: 0 };
const MOUNTAIN: WorldTile = { x: 2840, z: 3690, level: 0 };
const TROLL_PASS: WorldTile = { x: 2907, z: 10019, level: 0 };
const STRONGHOLD: WorldTile = { x: 2837, z: 10090, level: 2 };
const CELLS: WorldTile = { x: 2852, z: 10105, level: 0 };
const PRISON_STAIRS: WorldTile = { x: 2849, z: 10107, level: 1 };
const DOOR_WEST: WorldTile = { x: 2847, z: 10107, level: 1 };

const WEAPON = 'Rune scimitar';

function snap(stage: number, tile: WorldTile, inv: string[], bank: string[] = [], prayer?: number): QuestSnapshot {
    const banked = nameCounts(bank);
    return {
        journal: 'inProgress',
        inv: nameCounts(inv),
        worn: new Set([ITEM.CLIMBING_BOOTS, WEAPON].map(name => name.toLowerCase())),
        noProgress: 0,
        bankCoins: 0,
        stage,
        progress: { stage, flags: new Set() },
        bank: banked,
        bankKnown: true,
        tile,
        freeSlots: 28,
        ...(prayer === undefined ? {} : { prayer })
    };
}

const lobsters = (n: number): string[] => Array(n).fill('Lobster') as string[];

describe('Troll Stronghold arena exit and prison door sides', () => {
    test('the mountain side is the mountain, the pass cave, the Stronghold and the arena ground north of its wall', () => {
        for (const tile of [MOUNTAIN, TROLL_PASS, STRONGHOLD, CELLS, ARENA_NORTH]) {
            expect(pastArenaExit(tile)).toBe(true);
        }
        for (const tile of [BURTHORPE, ARENA, ARENA_WEST]) {
            expect(pastArenaExit(tile)).toBe(false);
        }
        expect(pastArenaExit(null)).toBe(false);
    });

    test("the cells' side is the ground floor and the stairs east of the door", () => {
        expect(prisonSide(CELLS)).toBe(true);
        expect(prisonSide(PRISON_STAIRS)).toBe(true);
        expect(prisonSide(DOOR_WEST)).toBe(false);
        expect(prisonSide(STRONGHOLD)).toBe(false);
        expect(prisonSide(MOUNTAIN)).toBe(false);
    });

    test('the quest crosses the exit itself only between Dad beaten and the quest complete', () => {
        expect(arenaExitCrossing(TROLL_STAGE.STARTED, BURTHORPE, true)).toBeNull();
        expect(arenaExitCrossing(TROLL_STAGE.DEFEATED_DAD, BURTHORPE, true)).toBe('north');
        expect(arenaExitCrossing(TROLL_STAGE.DEFEATED_DAD, MOUNTAIN, true)).toBeNull();
        expect(arenaExitCrossing(TROLL_STAGE.DEFEATED_DAD, STRONGHOLD, false)).toBe('south');
        expect(arenaExitCrossing(TROLL_STAGE.FREED_GODRIC, MOUNTAIN, false)).toBe('south');
        expect(arenaExitCrossing(TROLL_STAGE.COMPLETE, MOUNTAIN, false)).toBeNull();
    });

    test("the cells walk out by the prison's back exit, not the arena", () => {
        expect(arenaExitCrossing(TROLL_STAGE.ENTERED_PRISON, CELLS, false)).toBeNull();
        expect(arenaExitCrossing(TROLL_STAGE.FREED_GODRIC, PRISON_STAIRS, false)).toBeNull();
    });

    test('the Prison Door is unlocked by hand from stage 30 until the quest is complete', () => {
        expect(opensPrisonDoorItself(TROLL_STAGE.DEFEATED_DAD)).toBe(false);
        expect(opensPrisonDoorItself(TROLL_STAGE.ENTERED_PRISON)).toBe(true);
        expect(opensPrisonDoorItself(TROLL_STAGE.FREED_GODRIC)).toBe(true);
        expect(opensPrisonDoorItself(TROLL_STAGE.COMPLETE)).toBe(false);
    });
});

describe('Troll Stronghold decide around the arena exit', () => {
    test('a bank trip from the mountain past Dad leaves by the Arena Exit first', () => {
        const step = decide(snap(TROLL_STAGE.DEFEATED_DAD, MOUNTAIN, ['Lobster'], lobsters(20)));
        expect(customName(step)).toBe('leave the mountain by the Arena Exit');
    });

    test('a bank trip from the cells takes the back exit, so no crossing', () => {
        const step = decide(snap(TROLL_STAGE.ENTERED_PRISON, CELLS, ['Lobster'], lobsters(20)));
        expect(step.kind).toBe('withdraw');
    });

    test('Dunstan from the mountain crosses the exit first; from the mainland it is a plain talk', () => {
        expect(customName(decide(snap(TROLL_STAGE.FREED_GODRIC, MOUNTAIN, lobsters(8))))).toBe('leave the mountain by the Arena Exit');
        const step = decide(snap(TROLL_STAGE.FREED_GODRIC, BURTHORPE, lobsters(8)));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Dunstan');
    });

    test('below Dad the arena trip banks as before', () => {
        expect(decide(snap(TROLL_STAGE.STARTED, ARENA, ['Lobster'], lobsters(20))).kind).toBe('withdraw');
    });
});

describe('Troll Stronghold walk kit over the Thrower Trolls', () => {
    test('counts doses across every potion strength', () => {
        expect(dosesIn(nameCounts(['Prayer potion(4)', 'Prayer potion(2)', 'Prayer potion(2)', 'Lobster']))).toBe(8);
    });

    test('asks no doses below Protect from Missiles or with a full bar', () => {
        expect(walkDosesShort(39, 0, 0, false)).toBe(0);
        expect(walkDosesShort(43, 43, 0, false)).toBe(0);
    });

    test('sizes the doses for there and back from the mainland, one walk past the rocks', () => {
        // Prayer 43: a dose is 17 points; the walk there and back takes 36.
        expect(walkDosesShort(43, 10, 0, false)).toBe(2);
        expect(walkDosesShort(43, 10, 1, false)).toBe(1);
        expect(walkDosesShort(43, 10, 0, true)).toBe(1);
    });

    test('waits rather than walking from the mainland on less than eight food', () => {
        const step = prepare(snap(TROLL_STAGE.STARTED, BURTHORPE, lobsters(5)), 'mainland', 1);
        expect(step?.kind === 'wait' && step.reason).toContain('Thrower Trolls');
    });

    test('draws the doses a drained bar is short of, then waits when the bank has none', () => {
        const draw = prepare(snap(TROLL_STAGE.STARTED, BURTHORPE, lobsters(8), Array(5).fill('Prayer potion(1)') as string[], 0), 'mainland', 43);
        expect(draw?.kind === 'withdraw' && draw.items).toEqual([{ name: 'Prayer potion(1)', qty: 3 }]);
        const none = prepare(snap(TROLL_STAGE.STARTED, BURTHORPE, lobsters(8), [], 0), 'mainland', 43);
        expect(none?.kind === 'wait' && none.reason).toContain('prayer potion doses');
    });

    test('a full bar walks with the food alone', () => {
        expect(prepare(snap(TROLL_STAGE.STARTED, BURTHORPE, lobsters(8), [], 43), 'mainland', 43)).toBeNull();
    });
});

describe('Troll Stronghold prison key slot', () => {
    test('a pack with a free slot gives up nothing', () => {
        expect(keySlotFree(nameCounts(['Shark']), 1)).toEqual({ op: 'none' });
    });

    test('a full pack eats its least-healing food, keeping the best for the fight', () => {
        expect(keySlotFree(nameCounts(['Shark', 'Lobster', 'Lobster']), 0)).toEqual({ op: 'Eat', item: 'Lobster' });
    });

    test('with no food it drops an empty vial, else it cannot make room', () => {
        expect(keySlotFree(nameCounts(['Vial', 'Prison key']), 0)).toEqual({ op: 'Drop', item: 'Vial' });
        expect(keySlotFree(nameCounts(['Rune scimitar']), 0)).toBeNull();
    });
});

interface Row { from: WorldTile; to: WorldTile; locId?: number; requires?: { items?: { name: string; count?: number; consumed?: boolean }[]; quests?: { quest: string; minStatus?: string }[] } }

describe('Troll Stronghold walk data', () => {
    const rows = transports as Row[];

    test('the Prison Door lets walks in only with the prison key or the quest complete', () => {
        const inward = rows.filter(r => r.locId === 3780 && r.from.x === 2847);
        expect(inward.map(r => r.requires)).toEqual([
            { items: [{ name: 'Prison key', count: 1, consumed: true }] },
            { quests: [{ quest: 'Troll Stronghold', minStatus: 'complete' }] }
        ]);
        const outward = rows.filter(r => r.locId === 3780 && r.from.x === 2848);
        expect(outward.map(r => r.requires)).toEqual([undefined]);
    });

    test('the Arena Exit is a quest-complete crossing both ways, not a baked door', () => {
        const exits = rows.filter(r => r.locId === 3785 || r.locId === 3786);
        expect(exits).toHaveLength(4);
        for (const row of exits) {
            expect(row.requires).toEqual({ quests: [{ quest: 'Troll Stronghold', minStatus: 'complete' }] });
        }
        expect((doors as { locId: number }[]).filter(d => d.locId === 3785 || d.locId === 3786)).toEqual([]);
    });
});

test.skipIf(!existsSync('out/collision.lcnav.gz'))('walks plan the arena exit and prison door only as content opens them', () => {
    const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
    loadDefaultNavEdges(finder);
    const state = (status: 'started' | 'complete', items: Record<string, number> = {}) => ({
        ...emptyWorldStateData(), skills: { agility: 60 }, quests: { 'Troll Stronghold': status }, items, worn: { 'Climbing boots': 1 }
    });
    const route = (from: WorldTile, to: WorldTile, s: ReturnType<typeof state>) =>
        finder.findPath(from, to, { state: s, useTeleportCatalog: false, maxExpansions: 50_000 });
    const general = { x: 2830, z: 10086, level: 2 };
    expect(route(ARENA, { x: 2916, z: 3632, level: 0 }, state('started')).ok).toBe(false);
    expect(route(ARENA, { x: 2916, z: 3632, level: 0 }, state('complete')).ok).toBe(true);
    expect(route(general, CELLS, state('started')).ok).toBe(false);
    expect(route(general, CELLS, state('started', { 'Prison key': 1 })).ok).toBe(true);
    expect(route(CELLS, general, state('started')).ok).toBe(true);
});
