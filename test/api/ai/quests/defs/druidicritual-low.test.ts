import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { decide, druidicritual, DRUIDIC_RITUAL_STAGE, slipPastSuits } from '#/bot/api/ai/quests/defs/druidicritual.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, itemCounts, nameCounts } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const MAINLAND = { x: 2946, z: 3369, level: 0 };
const DUNGEON = { x: 2888, z: 9831, level: 0 };
const RAW = ['Raw bear meat', 'Raw rat meat', 'Raw chicken', 'Raw beef'];
const LOBSTER = 379;
const CAKE = 1891;
const IRON_SCIMITAR = 1323;
const RUNE_SCIMITAR = 1333;

interface Options {
    inv?: string[];
    invIds?: number[];
    bankIds?: [number, number][];
    worn?: number[];
    tile?: QuestSnapshot['tile'];
    free?: number;
    combat?: number;
}

const low = (options: Options = {}): QuestSnapshot => ({
    journal: 'inProgress',
    stage: DRUIDIC_RITUAL_STAGE.SPOKEN_TO_SANFEW,
    noProgress: 0,
    bankCoins: 0,
    inv: nameCounts(options.inv ?? []),
    invIds: itemCounts(options.invIds ?? []),
    worn: new Set(),
    wornIds: new Set(options.worn ?? []),
    bank: new Map(),
    bankIds: new Map(options.bankIds ?? []),
    bankKnown: true,
    tile: options.tile ?? MAINLAND,
    freeSlots: options.free ?? 24,
    attack: 20,
    hitpoints: 12,
    combatLevel: options.combat ?? 20
});

describe('what a low account takes along', () => {
    const bankIds: [number, number][] = [[LOBSTER, 40], [CAKE, 40], [IRON_SCIMITAR, 1], [RUNE_SCIMITAR, 1]];

    test('the best weapon it may wield, then food small enough to eat in time, then the bear', () => {
        expect(decide(low({ bankIds }))).toMatchObject({ kind: 'withdraw', items: [{ id: IRON_SCIMITAR, qty: 1 }] });
        expect(decide(low({ bankIds, invIds: [IRON_SCIMITAR] }))).toMatchObject({ kind: 'equip', item: 'Iron scimitar' });
        expect(decide(low({ bankIds, worn: [IRON_SCIMITAR] }))).toMatchObject({ kind: 'withdraw', items: [{ id: CAKE, qty: 8 }] });
        expect(customName(decide(low({ bankIds, worn: [IRON_SCIMITAR], invIds: [CAKE] })))).toBe('hunt Bear for Raw bear meat');
    });

    test('a cluttered pack makes room for the food and the meats first', () => {
        expect(decide(low({ bankIds, worn: [IRON_SCIMITAR], inv: ['Bones'], free: 9 })).kind).toBe('deposit');
    });

    test('it goes on without when the bank has neither', () => {
        expect(customName(decide(low()))).toBe('hunt Bear for Raw bear meat');
    });

    test('no food for the harmless animals, and food again before the dungeon', () => {
        expect(customName(decide(low({ bankIds, inv: RAW.slice(0, 1) })))).toBe('hunt Giant rat for Raw rat meat');
        expect(decide(low({ bankIds, inv: RAW })).kind).toBe('withdraw');
        expect(customName(decide(low({ bankIds, inv: RAW, tile: DUNGEON })))).toBe('dip Raw bear meat in the Cauldron of Thunder');
    });

    test('an account of more than twice the level of the skeletons is left as it was', () => {
        expect(decide(low({ bankIds, combat: 50 })).kind).toBe('withdraw');
        expect(customName(decide(low({ bankIds, combat: 51 })))).toBe('hunt Bear for Raw bear meat');
        expect(customName(decide(low({ bankIds, combat: 51, inv: RAW })))).toBe('dip Raw bear meat in the Cauldron of Thunder');
    });

    test('it eats whatever food it drew', () => {
        expect(druidicritual.sustain?.foods).toContain('Cake');
    });

    test('it answers no blow on the way to the cauldron, and every blow of the bear', () => {
        const retaliates = druidicritual.autoRetaliate as (snap: QuestSnapshot) => boolean;
        expect(retaliates(low())).toBe(true);
        expect(retaliates(low({ inv: RAW }))).toBe(false);
        expect(retaliates(low({ tile: DUNGEON }))).toBe(false);
        expect(retaliates(low({ tile: DUNGEON, inv: RAW, combat: 51 }))).toBe(true);
    });
});

describe('the live legs', () => {
    let restore: (() => void)[];
    let here: Tile;
    let npcs: NpcSnapshot[];
    let openings: number;
    let fought: number;
    let bites: number;

    const npc = (index: number, id: number, name: string, tile: Tile): NpcSnapshot => ({
        index, id, anim: -1, name, level: 19, size: 1, tile, distance: 2, ops: ['Attack'], inCombat: false, health: 10, totalHealth: 10, faceEntity: -1
    });

    beforeEach(() => {
        here = new Tile(2888, 9831, 0);
        npcs = [];
        openings = fought = bites = 0;
        restore = [
            stubProps(reader, {
                worldTile: () => here,
                serverTile: () => here,
                npcs: () => npcs,
                locs: () => [{ typecode: 0, id: 2143, name: 'Prison door', tile: new Tile(2889, 9831, 0), distance: 1, ops: ['Open'] }],
                groundItems: () => []
            }),
            stubProps(Game, { tile: () => here, inCombat: () => false, setCombatStyle: () => true }),
            stubProps(Inventory, { contains: () => false }),
            // The server's script: a suit for each of the first two openings, and the third puts the account on the threshold.
            stubProps(Loc.prototype, { interact: async () => {
                openings++;
                if (openings <= 2) npcs.push(npc(openings, 453, 'Suit of armour', new Tile(2887, 9829, 0)));
                else here = new Tile(2889, 9831, 0);
                return true;
            } }),
            stubProps(Npc.prototype, { interact: async () => { fought++; return true; } }),
            stubProps(DirectNavigator, { walkTo: async (tile: Tile) => { here = tile; return true; } }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(EventSignal, { pending: () => false }),
            stubProps(Sustain, { run: async () => { bites++; } }),
            stubProps(Execution, {
                delayTicks: async () => { if (bites >= 5) npcs = []; },
                delayUntil: async condition => condition(),
                delayUntilTicks: async condition => condition()
            })
        ];
    });
    afterEach(() => { for (const undo of restore.reverse()) undo(); });

    test('the third opening lets the account in, and it eats before each and fights neither suit', async () => {
        expect(await slipPastSuits(() => {})).toBe(true);
        expect([openings, bites, fought, npcs.length]).toEqual([3, 3, 0, 2]);
    });

    test('a door that never opens gives up after six openings', async () => {
        restore.push(stubProps(Loc.prototype, { interact: async () => { openings++; return true; } }));
        expect(await slipPastSuits(() => {})).toBe(false);
        expect(openings).toBe(6);
    });

    test('only a low account opens the door past the suits', async () => {
        restore.push(stubProps(Inventory, { contains: item => typeof item === 'string' && RAW.includes(item), first: () => null }));
        const dip = async (combat: number): Promise<number> => {
            openings = 0;
            npcs = [];
            here = new Tile(2888, 9831, 0);
            const step = decide(low({ inv: RAW, invIds: [CAKE], tile: DUNGEON, combat }));
            expect(step.kind === 'custom' && await step.run(() => {})).toBe(false);
            return openings;
        };
        expect([await dip(20), await dip(51)]).toEqual([3, 1]);
    });

    test('the account eats while it fights the bear', async () => {
        npcs = [npc(1, 105, 'Bear', new Tile(2889, 9831, 0))];
        const hunt = decide(low());
        expect(hunt.kind === 'custom' && await hunt.run(() => {})).toBe(false);
        expect([fought, bites]).toEqual([1, 5]);
    });
});
