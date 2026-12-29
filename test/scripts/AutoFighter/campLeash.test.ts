import { afterEach, beforeEach, expect, test } from 'bun:test';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';
import { ADVANCED_CAMPS } from '#/bot/scripts/AccountLeveler/advancedCamps.js';
import { herbCamps } from '#/bot/scripts/AccountLeveler/herbCamps.js';
import type { Task } from '#/bot/api/bot/Bot.js';
import { reader, type GroundItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Traversal, type WalkOptions } from '#/bot/api/walking/Traversal.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import Tile from '#/bot/geometry/Tile.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { stubProps } from '../../lib/stubSingletons.js';

class Fighter extends AutoFighter {
    registered: Task[] = [];
    protected override add(...tasks: Task[]): void { this.registered.push(...tasks); }
}

const anchor = new Tile(3218, 3205);
let here: Tile;
let drops: GroundItemSnapshot[];
let bot: Fighter;
let restored: (() => void)[];
let finished: string[];
let walkOk: boolean;
let walkArrives: boolean;
let interrupted: boolean;
let walks: WalkOptions[];
const bones = (x: number, z: number, level = 0): GroundItemSnapshot => ({
    id: 526, name: 'Bones', count: 1, ops: ['Take'], tile: new Tile(x, z, level), distance: here.distanceTo(new Tile(x, z, level))
});
const task = (name: string) => bot.registered.find(t => t.constructor.name === name)!;

beforeEach(async () => {
    here = anchor;
    drops = [];
    finished = [];
    walks = [];
    walkOk = true;
    walkArrives = true;
    interrupted = false;
    restored = [
        stubProps(reader, { groundItems: () => drops, inventory: () => [], equipment: () => [] }),
        stubProps(Game, { tile: () => here, ingame: () => true, inCombat: () => false }),
        stubProps(Skills, { xp: () => 0, level: () => 10, effective: () => 10, hpFraction: () => 1 }),
        stubProps(Sustain, { set: () => {} }),
        stubProps(Execution, { delayUntil: async check => check() }),
        stubProps(EventSignal, { pending: () => interrupted }),
        stubProps(Traversal, {
            walkResilient: async (_tile, options) => { walks.push(options); return walkOk; },
            walkTo: async (tile, options) => { walks.push(options ?? {}); if (walkOk && walkArrives) here = Tile.from(tile); return walkOk; }
        })
    ];
    await setupFighter(12);
});

async function setupFighter(leashRadius: number, coordinates = anchor, target = 'Woman') {
    bot = new Fighter();
    restored.push(bot.disposeSubscriptions.bind(bot));
    bot.bindFinish(reason => { finished.push(reason); });
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ target, spot: 'Custom coordinates', coordinates, leashRadius, loot: ['Bones'], foodWithdraw: 0, panicHp: 0, solveClues: false });
    await bot.onStart();
}

afterEach(() => {
    for (const restore of restored.reverse()) restore();
});

test('bones near the player cannot pull the fighter along a trail away from camp', () => {
    restored.push(stubProps(Reachability, { walkable: () => true }));
    drops = [bones(anchor.x + 12, anchor.z)];
    expect(task('LootDrops').validate()).toBe(true);
    here = anchor.translate(12, 0);
    drops = [bones(anchor.x + 24, anchor.z)];
    expect(task('LootDrops').validate()).toBe(false);
    expect(task('ReturnToAnchor').validate()).toBe(false);
});

test('loot remains available inside the camp margin and on the correct floor', () => {
    restored.push(stubProps(Reachability, { walkable: () => true }));
    here = anchor.translate(12, 0);
    drops = [bones(anchor.x + 16, anchor.z)];
    expect(task('LootDrops').validate()).toBe(true);
    drops = [bones(anchor.x + 17, anchor.z)];
    expect(task('LootDrops').validate()).toBe(false);
    here = new Tile(anchor.x, anchor.z, 1);
    drops = [bones(anchor.x, anchor.z, 1)];
    expect(task('LootDrops').validate()).toBe(false);
});

test('an idle delegated fighter returns from the loot margin when the only Woman is outside camp', async () => {
    here = new Tile(3222, 3221);
    const tile = new Tile(3236, 3210);
    restored.push(stubProps(reader, { selfSlot: () => 1, npcs: () => [{
        index: 2846, id: 4, name: 'Woman', anim: -1, level: 2, size: 1, tile, distance: here.distanceTo(tile),
        ops: ['Attack'], inCombat: false, faceEntity: -1, health: 7, totalHealth: 7
    }] }));
    expect(task('Fight').validate()).toBe(false);
    expect(bot.stallDetails()).toContain('outside camp');
    expect(task('ReturnToAnchor').validate()).toBe(true);
    await task('ReturnToAnchor').execute();
    expect(here).toEqual(anchor);
    expect(task('ReturnToAnchor').validate()).toBe(false);
    expect(finished).toEqual([]);
});

test('a delegated return must land inside even a two-tile camp', async () => {
    await setupFighter(2);
    here = anchor.translate(3, 0);
    walkArrives = false;
    await task('ReturnToAnchor').execute();
    expect(walks[0].radius).toBe(2);
    expect(finished).toHaveLength(1);
});

test.each([
    { location: 'inside camp', tile: new Tile(3127, 9948), blocked: false, fails: false },
    { location: 'behind a wall', tile: new Tile(3127, 9948), blocked: true, fails: true },
    { location: 'outside the leash', tile: new Tile(3129, 9948), blocked: false, fails: true },
    { location: 'on another floor', tile: new Tile(3127, 9948, 1), blocked: false, fails: true }
])('delegated spider return times out $location', async ({ tile, blocked, fails }) => {
    const camp = ADVANCED_CAMPS.find(c => c.id === 'edgeville-dungeon-deadly-red-spiders')!;
    const center = new Tile(camp.x, camp.z, camp.level);
    here = new Tile(3131, 9917);
    await setupFighter(camp.leashRadius!, center, camp.target);
    restored.push(
        stubProps(Traversal, { walkTo: async () => { here = tile; return false; } }),
        stubProps(reader, {
            worldTile: () => here,
            toLocal: (x, z) => ({ lx: x - center.x + 50, lz: z - center.z + 50 }),
            collisionFlags: lx => blocked && lx === 52 ? CollisionFlag.SQ_BLOCKED : CollisionFlag._OPEN
        })
    );
    const returning = task('ReturnToAnchor');
    expect(returning.validate()).toBe(true);
    await returning.execute();
    expect(finished).toEqual(fails ? [`Could not return to combat camp at ${center}`] : []);
});

function timeOutAt(...stops: Tile[]) {
    let now = 0;
    const walkTo = Traversal.walkTo;
    restored.push(
        stubProps(performance, { now: () => now }),
        stubProps(Traversal, { walkTo: async (tile, options) => {
            const stop = stops.shift();
            if (!stop) return walkTo(tile, options);
            now += 91_000;
            here = stop;
            return false;
        } })
    );
}

test.each([
    { side: 'open', wall: CollisionFlag._OPEN, fails: false },
    { side: 'walled', wall: CollisionFlag.W_N, fails: true }
])('a delegated Ardougne farmer return times out on the $side north side of the blocked anchor', async ({ wall, fails }) => {
    const camp = herbCamps.find(c => c.id === 'ardougne-farmer')!;
    const center = new Tile(camp.x, camp.z, camp.level);
    here = center.translate(0, 24);
    await setupFighter(camp.leashRadius ?? 12, center, camp.target);
    restored.push(stubProps(reader, {
        worldTile: () => here,
        toLocal: (x, z) => ({ lx: x - center.x + 50, lz: z - center.z + 50 }),
        collisionFlags: (_, lz) => lz > 50 ? CollisionFlag._OPEN : CollisionFlag.WALK_SCENERY | wall
    }));
    timeOutAt(new Tile(2645, 3368));
    const returning = task('ReturnToAnchor');
    expect(returning.validate()).toBe(true);
    await returning.execute();
    expect(finished).toEqual(fails ? [`Could not return to combat camp at ${center}`] : []);
});

test('a delegated Yanille return resumes from the maze after a 90s walk expires', async () => {
    const camp = new Tile(2547, 3146);
    here = new Tile(2632, 3262);
    await setupFighter(12, camp, 'Giant');
    timeOutAt(new Tile(2505, 3193));
    const returning = task('ReturnToAnchor');
    await returning.execute();
    expect(finished).toEqual([]);
    expect(returning.validate()).toBe(true);
    await returning.execute();
    expect(here).toEqual(camp);
    expect(finished).toEqual([]);
    expect(returning.validate()).toBe(false);
});

test('a delegated return stops after three timed walks even if the player keeps moving', async () => {
    here = anchor.translate(120, 0);
    timeOutAt(anchor.translate(90, 0), anchor.translate(60, 0), anchor.translate(30, 0));
    const returning = task('ReturnToAnchor');
    await returning.execute();
    await returning.execute();
    expect(finished).toEqual([]);
    await returning.execute();
    expect(finished).toEqual([`Could not return to combat camp at ${anchor}`]);
});

test('a delegated return that times out without moving fails immediately', async () => {
    here = anchor.translate(24, 0);
    timeOutAt(here);
    await task('ReturnToAnchor').execute();
    expect(finished).toEqual([`Could not return to combat camp at ${anchor}`]);
});

test('a failed delegated return ends the child activity so the leveler can recover', async () => {
    here = anchor.translate(24, 0);
    expect(task('ReturnToAnchor').validate()).toBe(true);
    walkOk = false;
    await task('ReturnToAnchor').execute();
    expect(walks).toHaveLength(1);
    expect(walks[0].timeoutMs).toBeLessThanOrEqual(90000);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toContain('Could not return to combat camp');
});

test('successful returns and random-event interruptions do not fail the activity', async () => {
    here = anchor.translate(24, 0);
    await task('ReturnToAnchor').execute();
    expect(finished).toEqual([]);
    walkOk = false;
    interrupted = true;
    await task('ReturnToAnchor').execute();
    expect(finished).toEqual([]);
});

test('a closest-tile result outside the camp cannot masquerade as a completed return', async () => {
    here = anchor.translate(24, 0);
    walkArrives = false;
    await task('ReturnToAnchor').execute();
    expect(finished).toHaveLength(1);
    expect(finished[0]).toContain('Could not return to combat camp');
});
