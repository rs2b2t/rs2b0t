import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { CoverCaster, fightFromCover } from '#/bot/api/ai/quests/coverFight.js';
import { holdProtection, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const STAND = new Tile(100, 100, 0);
const NEXT = new Tile(100, 101, 0);
const quiet = () => {};

let restore: (() => void)[];
let here: Tile;
let dest: Tile | null;
let tick: number;
let runes: number;
let clicked: boolean;
let casts: [number, number][];
let blows: { damage: number; until: number }[];
let foe: Npc | null;
/** From which tiles the foe is in sight. */
let sight: (from: { x: number; z: number }) => boolean;

const foeAt = (x: number, z: number, size = 1) => {
    const tile = new Tile(x, z, 0);
    return new Npc({ index: 1, id: 795, name: 'Ice Queen', anim: -1, level: 111, size, tile, networkTile: tile,
        distance: 5, ops: ['Attack'], inCombat: false, health: 0, totalHealth: 0, faceEntity: -1 });
};

function step(): void {
    tick++;
    if (clicked) { runes--; clicked = false; }
    if (dest) here = here.translate(Math.sign(dest.x - here.x), Math.sign(dest.z - here.z));
    if (dest?.equals(here)) dest = null;
}

beforeEach(() => {
    here = STAND;
    dest = null;
    tick = 1;
    runes = 50;
    clicked = false;
    casts = [];
    blows = [];
    foe = foeAt(105, 100);
    sight = () => true;
    restore = [
        stubProps(reader, { serverTile: () => here, npcs: () => foe ? [foe.snap] : [], selfBlows: () => blows }),
        stubProps(Reachability, { lineOfSight: from => sight(from), canReach: () => true, routeProbe: () => () => true }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Autocast, { armed: () => false }),
        stubProps(Game, { tick: () => tick, autoRetaliateOn: () => false, setAutoRetaliate: () => true,
            castOnNpc: async () => { casts.push([here.x, here.z]); clicked = true; return true; } }),
        stubProps(Inventory, { count: () => runes }),
        stubProps(Equipment, { items: () => [] }),
        stubProps(Skills, { effective: () => 1 }),
        stubProps(Sustain, { run: async () => {} }),
        stubProps(Traversal, { walkResilient: async () => { throw new Error('a short walk is a click'); } }),
        stubProps(Execution, {
            delayTicks: async () => step(),
            delayUntilTicks: async (condition, ticks = 0) => {
                for (let i = 0; i < ticks && !condition(); i++) step();
                return condition();
            }
        }),
        stubProps(DirectNavigator, { walk: async tile => { dest = new Tile(tile.x, tile.z, tile.level); return true; } })
    ];
});
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe('fighting from cover', () => {
    test('from afar it walks to the best stand first, and past a leash to the nearest', async () => {
        const seen = foe;
        const far = STAND.translate(6, 1);
        const walks: Tile[] = [];
        restore.push(stubProps(Traversal, { walkResilient: async tile => { here = new Tile(tile.x, tile.z, tile.level); walks.push(here); foe = seen; return true; } }));
        restore.push(stubProps(Game, { castOnNpc: async () => { clicked = true; foe = null; return true; } }));
        for (const cover of [{ ids: [795], stands: [far, STAND] }, { ids: [795], stands: [far, STAND], beyond: true as const }]) {
            here = STAND.translate(-60, 0);
            foe = null;
            expect(await fightFromCover({ what: 'the foe', cover, guard: 40, log: quiet })).toBe(true);
        }
        expect(walks.map(({ x, z }) => [x, z])).toEqual([[106, 101], [100, 100]]);
    });

    test('walks to the stand, then casts from it', async () => {
        here = STAND.translate(-3, 0);
        const caster = new CoverCaster({ stands: [STAND] }, quiet);
        expect(await caster.act(foe!)).toBe(true);
        expect(here).toMatchObject({ x: 100, z: 100 });
        expect(casts).toEqual([]);
        expect(await caster.act(foe!)).toBe(true);
        expect(casts).toEqual([[100, 100]]);
        expect(caster.casts).toBe(1);
    });

    test('a foe that stays out of sight is drawn from the nearest tile that sees it', async () => {
        sight = from => from.x >= 103;
        foe = foeAt(110, 100);
        const caster = new CoverCaster({ stands: [STAND] }, quiet);
        for (let i = 0; i < 6; i++) expect(await caster.act(foe)).toBe(true);
        expect(casts).toEqual([]);
        expect(await caster.act(foe)).toBe(true);
        expect(casts).toEqual([[103, 97]]);
        expect(here).toMatchObject({ x: 100, z: 100 });
    });

    test('a blow from a foe beside the stand sends the account to the next one', async () => {
        foe = foeAt(99, 100);
        blows = [{ damage: 3, until: 99 }];
        const caster = new CoverCaster({ stands: [STAND, NEXT] }, quiet);
        expect(await caster.act(foe)).toBe(true);
        expect(here).toMatchObject({ x: 100, z: 101 });
        expect(casts).toEqual([]);
    });

    test('a foe beside the stand that cannot swing is shot at like any other', async () => {
        foe = foeAt(99, 100);
        expect(await new CoverCaster({ stands: [STAND, NEXT] }, quiet).act(foe)).toBe(true);
        expect(casts).toEqual([[100, 100]]);
    });

    test('throws the spell it is told to, counted by the rune that spell burns', async () => {
        const thrown: string[] = [];
        const counted = new Set<string>();
        restore.push(
            stubProps(Game, { castOnNpc: async spell => { thrown.push(spell); clicked = true; return true; } }),
            stubProps(Inventory, { count: name => { counted.add(String(name)); return runes; } })
        );
        const caster = new CoverCaster({ stands: [STAND] }, quiet, () => 'Fire Bolt');
        expect(await caster.act(foe!)).toBe(true);
        expect(thrown).toEqual(['Fire Bolt']);
        expect([...counted]).toEqual(['Chaos rune']);
        expect(await new CoverCaster({ stands: [STAND] }, quiet, () => null).act(foe!)).toBe(false);
    });

    test('holding, it walks back to the stand and casts nothing', async () => {
        here = STAND.translate(2, 0);
        const caster = new CoverCaster({ stands: [STAND] }, quiet);
        for (let i = 0; i < 4; i++) await caster.hold();
        expect(here).toMatchObject({ x: 100, z: 100 });
        expect(casts).toEqual([]);
    });

    test('a steadily held prayer is pressed afresh only once the spell has gone off', async () => {
        const presses: { runes: number; com: number }[] = [];
        restore.push(
            stubProps(Prayer, { active: () => true }),
            stubProps(actions, { ifButton: com => { presses.push({ runes, com }); return true; } })
        );
        holdProtection('missiles', true);
        try {
            const caster = new CoverCaster({ stands: [STAND] }, quiet);
            expect(await caster.act(foe!)).toBe(true);
            expect(presses.length).toBeGreaterThanOrEqual(2);
            expect(presses.length % 2).toBe(0);
            expect(new Set(presses.map(press => press.runes))).toEqual(new Set([49]));
        } finally {
            holdProtection(null);
        }
    });

    test('past the leash it shoots from the nearest stand that sees the foe, and never goes to draw it', async () => {
        const east = STAND.translate(8, 0);
        const caster = new CoverCaster({ stands: [STAND, east], beyond: true }, quiet);
        sight = () => false;
        for (let i = 0; i < 10; i++) expect(await caster.act(foe!)).toBe(true);
        expect(here).toMatchObject({ x: 100, z: 100 });
        sight = from => from.x === east.x;
        foe = foeAt(112, 100);
        expect(await caster.act(foe)).toBe(true);
        expect(here).toMatchObject({ x: 108, z: 100 });
        expect(await caster.act(foe)).toBe(true);
        expect(casts).toEqual([[108, 100]]);
    });

    test('a foe at the edge of the spell, which one step takes out of it, is left alone', async () => {
        const caster = new CoverCaster({ stands: [STAND], beyond: true }, quiet);
        await caster.act(foeAt(110, 100));
        expect(casts).toEqual([]);
        await caster.act(foeAt(109, 100));
        expect(casts).toEqual([[100, 100]]);
    });

    test('a foe that runs out of sight ends the cast it was hit by, and the next one waits for the spell', async () => {
        const caster = new CoverCaster({ stands: [STAND], beyond: true }, quiet);
        restore.push(stubProps(Sustain, { run: async () => { if (runes < 50) sight = () => false; } }));
        const start = tick;
        expect(await caster.act(foe!)).toBe(true);
        expect(caster.casts).toBe(1);
        expect(tick - start).toBeLessThan(5);
        sight = () => true;
        restore.push(stubProps(Sustain, { run: async () => {} }));
        while (casts.length < 2) await caster.act(foe!);
        expect(tick - start).toBeGreaterThanOrEqual(5);
    });

    test('ends when the foe is down, with no protection prayer raised meanwhile', async () => {
        const held: unknown[] = [];
        restore.push(stubProps(Sustain, { run: async () => { held.push(QuestPrayerState.held); if (runes <= 47) foe = null; } }));
        expect(await fightFromCover({ what: 'Ice Queen', cover: { ids: [795], stands: [STAND] }, guard: 100, log: quiet })).toBe(true);
        expect(casts).toHaveLength(3);
        expect(new Set(held)).toEqual(new Set(['none']));
        expect(QuestPrayerState.held).toBeNull();
    });

    test('breaks off when its caller says so, with the foe still up', async () => {
        expect(await fightFromCover({ what: 'Ice Queen', cover: { ids: [795], stands: [STAND] }, guard: 100, stop: () => casts.length >= 2, log: quiet })).toBe(false);
        expect(casts).toHaveLength(2);
        expect(QuestPrayerState.held).toBeNull();
    });

    test('gives up when the pack pays for no Strike', async () => {
        restore.push(stubProps(Sustain, { run: async () => { if (runes <= 48) runes = 0; } }));
        expect(await fightFromCover({ what: 'Ice Queen', cover: { ids: [795], stands: [STAND] }, guard: 100, log: quiet })).toBe(false);
        expect(casts).toHaveLength(2);
    });
});
