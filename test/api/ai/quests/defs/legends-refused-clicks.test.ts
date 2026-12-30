import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { reader, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { LQ_ID, LQ_LOC, LQ_LOC_ID, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { enterJungle } from '#/bot/api/ai/quests/defs/legends/jungle.js';
import { enterShamanCave, makeGoldenBowl } from '#/bot/api/ai/quests/defs/legends/shaman.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

// Why: a refused click waits for nothing, so a loop that goes straight round makes all its tries in one tick and gives up on the spot.
describe("a refused click in Legends' Quest is tried again on the next tick", () => {
    let ticks: number;
    let here: Tile;
    let locs: LocSnapshot[];
    let held: InvItem[];
    /** The ticks on which a click was tried. */
    let tries: number[];
    /** What the first click that is not refused does. */
    let works: () => void;
    let undo: (() => void)[];

    const click = (): boolean => {
        if (tries.push(ticks) < 4) return false;
        works();
        return true;
    };
    const loc = (id: number, name: string, tile: Tile, ...ops: string[]): LocSnapshot => ({ typecode: 1, id, name, ops, tile, distance: 1 });
    const item = (id: number, count: number): InvItem => new InvItem({ id, slot: 0, count, name: '', comId: 3214, ops: [] });

    beforeEach(() => {
        ticks = 0;
        locs = [];
        held = [];
        tries = [];
        undo = [
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntil: async (cond, ms = 6000) => {
                    for (let i = 0; i < Math.ceil(ms / 600) && !cond(); i++) ticks++;
                    return cond();
                }
            }),
            stubProps(Game, { tile: () => here }),
            stubProps(Inventory, { items: () => held }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(reader, { locs: () => locs, toLocal: () => ({ lx: 1, lz: 1 }) }),
            stubProps(Input, { interactLoc: click })
        ];
    });

    afterEach(() => undo.reverse().forEach(fn => fn()));

    test("the rocks at the mouth of Ungadulu's cave", async () => {
        here = LQ_TILE.MOSSY_ROCKS;
        locs = [loc(LQ_LOC_ID.MOSSY_ROCK_1, 'Mossy rock', here, 'Search')];
        works = () => { here = LQ_TILE.FIRE_WALL_WEST; };
        expect(await enterShamanCave(() => {})).toBe(true);
        expect(tries).toEqual([2, 3, 4, 5]);
    });

    test('the plants of the dense jungle', async () => {
        here = LQ_TILE.JUNGLE_MOUTH;
        locs = [loc(1, LQ_LOC.JUNGLE_BUSH, new Tile(here.x, here.z - 1, 0), 'Chop-down')];
        works = () => { here = LQ_TILE.JUNGLE_INSIDE; };
        expect(await enterJungle(() => {})).toBe(true);
        expect(tries).toEqual([2, 3, 4, 5]);
    });

    test('the gold bars on the anvil', async () => {
        here = LQ_TILE.ANVIL;
        locs = [loc(1, LQ_LOC.ANVIL, here)];
        const bars = item(LQ_ID.GOLD_BAR, 2);
        undo.push(stubProps(bars, { useOn: click }));
        held = [bars];
        works = () => { held = [item(LQ_ID.GOLD_BOWL, 1)]; };
        expect(await makeGoldenBowl(() => {})).toBe(true);
        expect(tries).toEqual([0, 1, 2, 3]);
    });
});
