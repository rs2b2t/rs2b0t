import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ARENA_COVER, DEMON_COVER, castStrike, castFromCover, readyStrikes, takeStrikeCover } from '#/bot/api/ai/quests/strikeCombat.js';
import { stubProps } from '../../../lib/stubSingletons.js';

let restore: (() => void)[];
let here: Tile;
let runes: number;
let casts: string[];
let walks: Tile[];
let delay: () => void;
let npc: Npc;
const makeNpc = (tile: Tile, size = 3) => new Npc({ index: 1, id: 677, name: 'Black Demon', anim: -1, level: 172,
    size, tile, networkTile: tile, distance: 7, ops: ['Attack'], inCombat: false, health: 100, totalHealth: 100, faceEntity: -1 });

beforeEach(() => {
    here = DEMON_COVER;
    runes = 150;
    casts = [];
    walks = [];
    delay = () => {};
    npc = makeNpc(new Tile(2478, 9866, 0));
    restore = [
        stubProps(reader, { serverTile: () => here, npcs: () => [npc.snap] }),
        stubProps(Reachability, { lineOfSight: () => true }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Game, { autoRetaliateOn: () => false, setAutoRetaliate: () => true,
            castOnNpc: async spell => { casts.push(spell); runes--; return true; } }),
        stubProps(Inventory, { count: () => runes }),
        stubProps(Equipment, { items: () => [] }),
        stubProps(Skills, { effective: () => 1 }),
        stubProps(Sustain, { run: async () => {} }),
        stubProps(Execution, { delayTicks: async () => { delay(); } }),
        stubProps(DirectNavigator, { walk: async tile => { walks.push(new Tile(tile.x, tile.z, tile.level)); return true; } })
    ];
});
afterEach(() => { for (const undo of restore.reverse()) undo(); });

describe('guarded quest Strikes', () => {
    test('preparation disables staff autocast as well as retaliation', async () => {
        let armed = true;
        restore.push(
            stubProps(Autocast, { armed: () => armed }),
            stubProps(Game, { openSideTab: async () => true }),
            stubProps(actions, { ifButton: () => { armed = false; return true; } }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Execution, { delayUntilTicks: async condition => condition() })
        );
        expect(await readyStrikes(() => {})).toBe(true);
        expect(armed).toBe(false);
    });
    describe('the arena lure', () => {
        let route: number[][];
        const beastAt = (x: number, z: number, hunts = true) => {
            npc = new Npc({ ...makeNpc(new Tile(x + 1, z + 1, 0), 2).snap, faceEntity: hunts ? 32769 : -1 });
        };
        beforeEach(() => {
            here = ARENA_COVER;
            route = [];
            restore.push(
                stubProps(reader, { selfSlot: () => 1 }),
                stubProps(Execution, { delayUntilTicks: async (condition, ticks) => {
                    for (let tick = 0; tick < ticks && !condition(); tick++) delay();
                    return condition();
                } }),
                stubProps(Traversal, { walkResilient: async tile => {
                    here = new Tile(tile.x, tile.z, tile.level);
                    route.push([tile.x, tile.z]);
                    return true;
                } })
            );
        });
        const lure = () => takeStrikeCover(ARENA_COVER, () => {}, () => npc);

        test('runs again from the cover, off it by the north of the rock', async () => {
            beastAt(2596, 3167);
            expect(await lure()).toBe(true);
            expect(route).toEqual([[2594, 3169], [2600, 3169], [2594, 3169], [2594, 3167]]);
            expect(casts).toEqual([]);
        });
        test('holds its first tile until the beast has climbed to the rows of the rock', async () => {
            let z = 3155;
            beastAt(2600, z);
            const leftAt: number[] = [];
            delay = () => { if (here.x === 2600) beastAt(2600, ++z); else leftAt.push(z); };
            restore.push(stubProps(Traversal, { walkResilient: async tile => {
                if (here.x === 2600) leftAt.push(z);
                here = new Tile(tile.x, tile.z, tile.level);
                return true;
            } }));
            expect(await lure()).toBe(true);
            expect(leftAt).toEqual([3166]);
            expect(casts).toEqual([]);
        });
        test('calls a beast that hunts nobody with one cast and stands until its runes are gone', async () => {
            beastAt(2600, 3167, false);
            let queued = false;
            const observations: number[] = [];
            restore.push(
                stubProps(Game, { castOnNpc: async spell => { casts.push(spell); queued = true; return true; } }),
                stubProps(Traversal, { walkResilient: async tile => {
                    observations.push(runes);
                    here = new Tile(tile.x, tile.z, tile.level);
                    return true;
                } })
            );
            delay = () => { if (queued) { runes--; queued = false; beastAt(2600, 3167); } };
            expect(await lure()).toBe(true);
            expect(casts).toEqual(['Wind Strike']);
            expect(observations).toEqual([150, 150, 149, 149]);
        });
        test('walks down its column to call a beast the first tile is too far from', async () => {
            beastAt(2603, 3153, false);
            restore.push(stubProps(Game, { castOnNpc: async spell => { casts.push(spell); runes--; beastAt(2600, 3167); return true; } }));
            expect(await lure()).toBe(true);
            expect(route).toEqual([[2594, 3169], [2600, 3169], [2600, 3164], [2594, 3169], [2594, 3167]]);
            expect(casts).toEqual(['Wind Strike']);
        });
        test('calls a beast again that stands still behind something', async () => {
            beastAt(2599, 3159);
            restore.push(stubProps(Game, { castOnNpc: async spell => { casts.push(spell); runes--; beastAt(2600, 3167); return true; } }));
            expect(await lure()).toBe(true);
            expect(casts).toEqual(['Wind Strike']);
        });
        test('never casts through a blocked ray', async () => {
            beastAt(2594, 3159);
            restore.push(stubProps(Reachability, { lineOfSight: () => false }));
            expect(await lure()).toBe(true);
            expect(casts).toEqual([]);
        });
        test('yields to a random event while it waits', async () => {
            beastAt(2594, 3159);
            let pending = false;
            restore.push(stubProps(EventSignal, { pending: () => pending }));
            delay = () => { pending = true; };
            expect(await lure()).toBe(false);
            expect(route).toEqual([[2594, 3169], [2600, 3169]]);
        });
    });
    test('casts without requiring the player to take damage', async () => {
        expect(await castStrike(DEMON_COVER, npc, () => {})).toBe(true);
        expect(casts).toEqual(['Wind Strike']);
    });
    test('prepares and casts Fire Strike using the worn staff instead of fire runes', async () => {
        restore.push(
            stubProps(Skills, { effective: () => 13 }),
            stubProps(Inventory, { count: name => /^(mind|air) rune$/i.test(String(name)) ? runes : 0 }),
            stubProps(Equipment, { items: () => [new InvItem({ id: 1387, name: 'Staff of fire', count: 1, slot: 3, comId: 1688, ops: [] })] }),
            stubProps(Autocast, { armed: () => false }),
            stubProps(Execution, { delayUntilTicks: async condition => condition() })
        );
        expect(await readyStrikes(() => {})).toBe(true);
        expect(await castStrike(DEMON_COVER, npc, () => {})).toBe(true);
        expect(casts).toEqual(['Fire Strike']);
    });
    test('empty runes never fall back to melee', async () => {
        runes = 0;
        expect(await castStrike(DEMON_COVER, npc, () => {})).toBe(false);
        expect(casts).toEqual([]);
    });
    test('a blocked ray is never submitted to the server', async () => {
        restore.push(stubProps(Reachability, { lineOfSight: () => false }));
        expect(await castStrike(DEMON_COVER, npc, () => {})).toBe(false);
        expect(casts).toEqual([]);
    });
    test('casting range uses the body origin rather than the rendered centre', () => {
        npc = makeNpc(new Tile(DEMON_COVER.x + 11, DEMON_COVER.z + 1, 0));
        expect(castFromCover(DEMON_COVER, npc)).toBe(true);
    });
    test('movement back to cover is not cancelled by a second walk', async () => {
        delay = () => { here = DEMON_COVER.translate(1, 0); };
        expect(await castStrike(DEMON_COVER, npc, () => {})).toBe(false);
        expect(walks).toEqual([DEMON_COVER]);
    });
    test('a moving NPC is re-read before a pending cast is allowed to settle', async () => {
        here = ARENA_COVER;
        npc = makeNpc(new Tile(2597, 3168, 0), 2);
        delay = () => { npc = makeNpc(new Tile(2594, 3166, 0), 2); };
        expect(await castStrike(ARENA_COVER, npc, () => {})).toBe(false);
        expect(walks).toEqual([ARENA_COVER]);
    });
});
