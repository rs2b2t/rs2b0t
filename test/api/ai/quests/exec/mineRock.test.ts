import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { ScriptAborted } from '#/bot/runtime/ScriptContext.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TICK = 600;
const EMPTY = 450;
const ANCHOR = new Tile(3294, 3301, 0);

interface Rock { x: number; id: number }

let restores: (() => void)[] = [];
/** What the world does on a tick, keyed by the tick it happens on. */
let script: Map<number, () => void>;
let world: { ticks: number; rocks: Rock[]; ore: number; event: boolean; combat: boolean; loading: boolean; at: Tile; clicks: number[]; onClick: () => void };

beforeEach(() => {
    script = new Map();
    world = { ticks: 0, rocks: [], ore: 0, event: false, combat: false, loading: false, at: ANCHOR, clicks: [], onClick: () => {} };
    const step = () => { world.ticks++; script.get(world.ticks)?.(); };
    restores = [
        stubProps(performance, { now: () => world.ticks * TICK }),
        stubProps(EventSignal, { pending: () => world.event }),
        stubProps(Game, { inCombat: () => world.combat, tile: () => world.at }),
        stubProps(Inventory, { count: () => world.ore }),
        stubProps(Traversal, { walkResilient: async () => { world.at = ANCHOR; return true; } }),
        stubProps(reader, {
            locs: () => world.loading ? [] : world.rocks.map(rock => {
                const tile = { x: rock.x, z: ANCHOR.z, level: 0 };
                return { id: rock.id, typecode: 1, name: 'Rocks', ops: ['Mine', 'Prospect'], tile, distance: world.at.distanceTo(tile) };
            })
        }),
        stubProps(Loc.prototype, { interact(this: Loc) { world.clicks.push(this.tile().x); world.onClick(); return true; } }),
        stubProps(Execution, {
            delayUntil: async (cond: () => boolean, timeoutMs = 6000) => {
                for (const end = world.ticks + timeoutMs / TICK; world.ticks < end; step()) {
                    if (cond()) return true;
                }
                return cond();
            }
        })
    ];
});
afterEach(() => { for (const restore of restores.reverse()) restore(); });

const mine = (rock = 'Silver', item = 'Silver ore') => executeStep({ kind: 'mineRock', rock, item, qty: 1, anchor: ANCHOR }, [], () => {});
const in_ = (ticks: number, act: () => void) => script.set(world.ticks + ticks, act);

test('waits out a silver respawn with every rock empty, then mines it', async () => {
    const rock = { x: 3295, id: EMPTY };
    world.rocks = [rock, { x: 3293, id: EMPTY }];
    in_(200, () => { rock.id = 2100; });
    world.onClick = () => in_(5, () => { world.ore++; rock.id = EMPTY; });
    expect(await mine()).toBe(true);
    expect(world).toMatchObject({ ore: 1, clicks: [3295], ticks: 205 });
});

test('walks to an anchor out of sight of its rocks and mines in the same step', async () => {
    world.at = new Tile(3270, 3301, 0);
    world.rocks = [{ x: 3295, id: 2100 }];
    world.onClick = () => in_(5, () => { world.ore++; });
    expect(await mine()).toBe(true);
    expect(world.ore).toBe(1);
});

test('an empty turn fails, and two of them leave the engine its five minutes', async () => {
    world.rocks = [{ x: 3295, id: EMPTY }];
    expect(await mine()).toBe(false);
    expect(await mine()).toBe(false);
    expect(world.ticks).toBeGreaterThan(400);
    expect(world.ticks * TICK).toBeLessThan(300_000);
    expect(world.clicks).toEqual([]);
});

test.each(['event', 'combat'] as const)('the wait for a rock ends on %s', async interrupt => {
    const rock = { x: 3295, id: EMPTY };
    world.rocks = [rock];
    in_(10, () => { world[interrupt] = true; rock.id = 2100; });
    expect(await mine()).toBe(false);
    expect(world).toMatchObject({ ticks: 10, clicks: [] });
});

test('a stop unwinds the wait', async () => {
    world.rocks = [{ x: 3295, id: EMPTY }];
    restores.push(stubProps(Execution, { delayUntil: () => Promise.reject(new ScriptAborted()) }));
    await expect(mine()).rejects.toThrow(ScriptAborted);
});

test('a rock emptied by another player sends the swing to the next one, whose ore lands after it empties', async () => {
    const [lost, other] = world.rocks = [{ x: 3295, id: 2100 }, { x: 3297, id: 2101 }];
    world.onClick = () => {
        if (world.clicks.length === 1) in_(4, () => { lost.id = EMPTY; });
        else in_(4, () => { other.id = EMPTY; in_(1, () => { world.ore++; }); });
    };
    expect(await mine()).toBe(true);
    expect(world.clicks).toEqual([3295, 3297]);
    expect(world.ticks).toBeLessThan(12);
});

test('eight rocks lost in a row to a faster miner stay one step', async () => {
    const rock = { x: 3295, id: 2108 };
    world.rocks = [rock];
    world.onClick = () => in_(2, () => {
        if (world.clicks.length > 8) world.ore++;
        rock.id = EMPTY;
        in_(6, () => { rock.id = 2108; });
    });
    expect(await mine('Clay', 'Clay')).toBe(true);
    expect(world.clicks).toHaveLength(9);
});

test('a limestone pile that shrinks a stage is clicked again', async () => {
    const pile = { x: 3295, id: 4027 };
    world.rocks = [pile];
    world.onClick = () => in_(3, () => { if (++pile.id === 4029) world.ore++; });
    expect(await mine('Limestone', 'Limestone')).toBe(true);
    expect(world.clicks).toHaveLength(2);
});

test('a scene still loading does not end the swing, and a fight that starts does', async () => {
    world.rocks = [{ x: 3295, id: 2100 }];
    world.onClick = () => {
        in_(2, () => { world.loading = true; });
        in_(5, () => { world.loading = false; });
        in_(9, () => { world.combat = true; });
    };
    expect(await mine()).toBe(false);
    expect(world).toMatchObject({ clicks: [3295], ticks: 9 });
});
