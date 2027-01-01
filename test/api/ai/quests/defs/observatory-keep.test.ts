import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { OBS_ID, OBS_LOC, OBS_TILE } from '#/bot/api/ai/quests/defs/observatory/areas.js';
import { fetchLensMould, inKeep } from '#/bot/api/ai/quests/defs/observatory/dungeon.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const world = { at: OBS_TILE.DUNGEON_LANDING, pack: new Set<number>(), locked: false };
const did: string[] = [];
let undo: (() => void)[] = [];
const stub = <T extends object>(target: T, props: Partial<T>) => { undo.push(stubProps(target, props)); };
const quiet = () => {};

/** The gate moves the account a tile across it, and the sack gives the mould. */
const LOCS = [
    { id: OBS_LOC.GATE_LEFT, tile: new Tile(2390, 9457, 0), use: () => {
        if (world.locked && !inKeep(world.at)) return;
        world.at = inKeep(world.at) ? OBS_TILE.GATE_NORTH : OBS_TILE.GATE_SOUTH;
    } },
    { id: OBS_LOC.SACK, tile: new Tile(2389, 9454, 0), use: () => { world.pack.add(OBS_ID.LENS_MOULD); } }
];

beforeEach(() => {
    Object.assign(world, { at: OBS_TILE.DUNGEON_LANDING, pack: new Set<number>(), locked: false });
    did.length = 0;
    stub(Game, { tile: () => world.at });
    stub(reader, { serverTile: () => world.at });
    stub(Execution, { delayUntil: async check => check(), delayTicks: async () => {} });
    stub(ChatDialog, { isOpen: () => false, canContinue: () => false });
    stub(Traversal, { walkResilient: async tile => { world.at = Tile.from(tile); did.push(`walk ${tile.x},${tile.z}`); return true; } });
    stub(Inventory, {
        items: () => [...world.pack].map(id => ({ id, count: 1, useOn: async (loc: { id: number }) => {
            did.push(`use ${id} on ${loc.id}`);
            world.locked = false;
            LOCS.find(entry => entry.id === loc.id)!.use();
            return true;
        } })) as never
    });
    stub(Locs, {
        query: () => {
            let found = LOCS.map(({ id, tile, use }) => ({ id, tile: () => tile, interact: async (op: string) => { did.push(`${op} ${id}`); use(); return true; } }));
            const query = {
                where: (test: (loc: never) => boolean) => { found = found.filter(loc => test(loc as never)); return query; },
                within: () => query, nearest: () => found[0] ?? null
            };
            return query as never;
        }
    });
    const attack = () => { throw new Error('the guard is not to be fought'); };
    stub(Npcs, { all: attack, query: attack });
});

afterEach(() => {
    for (const restore of undo) restore();
    undo = [];
});

test('the mould is fetched and the keep left without a blow at the guard', async () => {
    expect(await fetchLensMould(quiet)).toBe(true);
    expect(did.filter(line => !line.startsWith('walk'))).toEqual([`Open ${OBS_LOC.GATE_LEFT}`, `Search ${OBS_LOC.SACK}`, `Open ${OBS_LOC.GATE_LEFT}`]);
    expect(world.at).toEqual(OBS_TILE.PROFESSOR);
});

test('the keep key goes on the same half of the gate', async () => {
    world.locked = true;
    world.pack.add(OBS_ID.KEEP_KEY);
    expect(await fetchLensMould(quiet)).toBe(true);
    expect(did).toContain(`use ${OBS_ID.KEEP_KEY} on ${OBS_LOC.GATE_LEFT}`);
});
