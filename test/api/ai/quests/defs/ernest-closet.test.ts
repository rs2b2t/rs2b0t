import { afterAll, beforeEach, expect, test } from 'bun:test';

import { EC_ID, EC_NAME, EC_TILE } from '#/bot/api/ai/quests/defs/ernest/areas.js';
import { fetchRubberTube, inCloset } from '#/bot/api/ai/quests/defs/ernest/items.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TICK_MS = 600;
const LOBSTER = 379;

/** Draynor Manor's closet: the tube lies there from a tick on, and every tick spent inside is counted. */
const room = {
    at: EC_TILE.CLOSET_STAND as Tile,
    tick: 0,
    insideTicks: 0,
    entries: 0,
    tubeFrom: 0,
    raced: false,
    event: false,
    hp: 13,
    hpAtDoor: 0,
    pack: [] as number[]
};

function advance(ticks: number): void {
    room.tick += ticks;
    if (inCloset(room.at)) room.insideTicks += ticks;
}

async function until(done: () => boolean, ticks: number): Promise<boolean> {
    for (let i = 0; i < ticks && !done(); i++) advance(1);
    return done();
}

/** The key takes the player to the other side of the door. */
async function useKey(): Promise<boolean> {
    if (inCloset(room.at)) {
        room.at = EC_TILE.CLOSET_STAND;
        return true;
    }
    room.at = EC_TILE.CLOSET_INSIDE;
    room.entries++;
    room.hpAtDoor = room.hp;
    if (room.raced) room.tubeFrom = Number.POSITIVE_INFINITY;
    return true;
}

const tube = {
    name: EC_NAME.RUBBER_TUBE,
    tile: () => EC_TILE.RUBBER_TUBE_SPAWN,
    interact: async (): Promise<boolean> => {
        room.pack.push(EC_ID.RUBBER_TUBE);
        return true;
    }
};

const backpack = () => room.pack.map(id => ({
    id,
    count: 1,
    noted: false,
    useOn: useKey,
    interact: async (): Promise<boolean> => {
        room.pack.splice(room.pack.indexOf(id), 1);
        room.hp = Math.min(13, room.hp + 12);
        return true;
    }
}));

function query<T>(read: () => T[]): unknown {
    const self: Record<string, unknown> = { nearest: () => read()[0] ?? null };
    for (const filter of ['name', 'within', 'action']) self[filter] = () => self;
    self.where = (keep: (item: T) => boolean) => query(() => read().filter(keep));
    return self;
}

const restore = [
    stubProps(Execution, {
        delayTicks: async (ticks: number): Promise<void> => advance(ticks),
        delayUntil: (done: () => boolean, ms = 6000) => until(done, Math.ceil(ms / TICK_MS)),
        delayUntilTicks: until
    }),
    stubProps(Traversal, {
        walkResilient: async (dest: { x: number; z: number; level: number }): Promise<boolean> => {
            if (inCloset(room.at) !== inCloset(dest)) return false;
            if (inCloset(room.at)) advance(1);
            return true;
        }
    }),
    stubProps(Game, { tile: () => room.at }),
    stubProps(Skills, { level: () => 13, effective: () => room.hp }),
    stubProps(EventSignal, { pending: () => room.event }),
    stubProps(Sustain, { hook: null, running: false }),
    stubProps(Locs, { query: () => query(() => [{ id: 131, name: 'Door' }]) as never }),
    stubProps(GroundItems, { query: () => query(() => room.tick >= room.tubeFrom && !room.pack.includes(EC_ID.RUBBER_TUBE) ? [tube] : []) as never }),
    stubProps(Inventory, { items: () => backpack() as never, countById: id => room.pack.filter(held => held === id).length })
];
const configured = QuestFood.name;
afterAll(() => {
    for (const undo of restore) undo();
    QuestFood.name = configured;
});

beforeEach(() => {
    QuestFood.name = 'Lobster';
    Object.assign(room, {
        at: EC_TILE.CLOSET_STAND, tick: 0, insideTicks: 0, entries: 0, tubeFrom: 0, raced: false, event: false, hp: 13, hpAtDoor: 0,
        pack: [EC_ID.SPADE, EC_ID.CLOSET_KEY, LOBSTER, LOBSTER]
    });
});

const quiet = (): void => {};

test('takes the tube at once and walks out again', async () => {
    expect(await fetchRubberTube(quiet)).toBe(true);
    expect(room.pack).toContain(EC_ID.RUBBER_TUBE);
    expect(inCloset(room.at)).toBe(false);
    expect(room.insideTicks).toBeLessThanOrEqual(1);
});

test('waits outside for a tube that somebody took a moment ago', async () => {
    room.tubeFrom = 80;

    expect(await fetchRubberTube(quiet)).toBe(true);
    expect(room.entries).toBe(1);
    expect(room.tick).toBeGreaterThanOrEqual(80);
    expect(room.insideTicks).toBeLessThanOrEqual(1);
});

test('stays out of the closet when the tube does not come back', async () => {
    room.tubeFrom = Number.POSITIVE_INFINITY;

    expect(await fetchRubberTube(quiet)).toBe(false);
    expect(room.entries).toBe(0);
    expect(room.tick).toBeGreaterThanOrEqual(100);
});

test('gives up the wait when the runtime needs the account', async () => {
    room.tubeFrom = 80;
    room.event = true;

    expect(await fetchRubberTube(quiet)).toBe(false);
    expect(room.entries).toBe(0);
    expect(room.tick).toBeLessThan(10);
});

test('leaves at once when another player is faster', async () => {
    room.raced = true;

    expect(await fetchRubberTube(quiet)).toBe(false);
    expect(inCloset(room.at)).toBe(false);
    expect(room.insideTicks).toBeLessThanOrEqual(3);
});

test('eats up to a full bar before it opens the door', async () => {
    room.hp = 7;

    expect(await fetchRubberTube(quiet)).toBe(true);
    expect(room.hpAtDoor).toBe(13);
    expect(room.pack.filter(id => id === LOBSTER)).toHaveLength(1);
});
