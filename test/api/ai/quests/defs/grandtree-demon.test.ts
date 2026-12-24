import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { GT_NPC, GT_STAGE, GT_TILE } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { DEMON_CORNER, DEMON_REFUGE, DEMON_SOUTH, demonCover, fightBlackDemon, isLow, stepAside } from '#/bot/api/ai/quests/defs/grandtree/fight.js';
import { decide, grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { DEMON_COVER } from '#/bot/api/ai/quests/strikeCombat.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const TREE_BANK = { x: 2449, z: 3482, level: 1 };

const snap = (stage: number, hitpoints: number, inv: [string, number][] = [], bank: [string, number][] = []): QuestSnapshot => ({
    journal: stage === GT_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress',
    stage, hitpoints, magic: 13, attack: 1,
    inv: new Map(inv), invIds: new Map(), worn: new Set(), noProgress: 0,
    bank: new Map(bank), bankIds: new Map(), bankKnown: true, bankCoins: 2_000_000, tile: TREE_BANK, freeSlots: 20
});

describe('what the demon and the way to him ask for', () => {
    const food = QuestFood.name;
    afterEach(() => { QuestFood.name = food; });

    test('the runes for the demon are bought before the quest begins', () => {
        const runes: [string, number][] = [['mind rune', 150], ['air rune', 300], ['fire rune', 450]];
        expect(decide(snap(GT_STAGE.NOT_STARTED, 99)).kind).toBe('buy');
        expect(customName(decide(snap(GT_STAGE.NOT_STARTED, 99, runes)))).toBe('start the quest with King Narnode');
    });

    test('a low account fills its food up before the glider sets it down among the jungle spiders', () => {
        QuestFood.name = 'Trout';
        const purse: [string, number][] = [['coins', 500], ['trout', 2]];
        expect(decide(snap(GT_STAGE.RELEASED_PRISON, 20, purse, [['trout', 50]])))
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 6 }] });
        expect(customName(decide(snap(GT_STAGE.RELEASED_PRISON, 20, purse)))).toBe('take the glider to Karamja');
        expect(customName(decide(snap(GT_STAGE.RELEASED_PRISON, 60, purse, [['trout', 50]])))).toBe('take the glider to Karamja');
    });

    test('a low account answers no blow of a jungle spider', () => {
        const retaliates = grandtree.autoRetaliate as (at: QuestSnapshot) => boolean;
        expect(retaliates(snap(GT_STAGE.STARTED, 48))).toBe(false);
        expect(retaliates(snap(GT_STAGE.STARTED, 49))).toBe(true);
    });

    test('three hits of the demon are what the walk to the usual cover may cost', () => {
        expect(isLow(snap(GT_STAGE.UNLOCKED_TRAPDOOR, 48))).toBe(true);
        expect(isLow(snap(GT_STAGE.UNLOCKED_TRAPDOOR, 49))).toBe(false);
    });
});

describe('stepping out of the demon\'s reach', () => {
    let restore: (() => void)[];
    let here: Tile;
    let clicks: Tile[];
    let ticks: number;
    let demon: NpcSnapshot[];
    /** The ticks the speech still holds the account, whose clicks the server drops. */
    let held: number;

    // The client reports a body of three tiles at its middle one.
    const body = (x: number, z: number): NpcSnapshot[] => [{
        index: 1, id: GT_NPC.BLACK_DEMON, name: 'Black Demon', anim: -1, level: 172, size: 3, tile: new Tile(x + 1, z + 1, 0),
        networkTile: new Tile(x + 1, z + 1, 0), distance: 5, ops: ['Attack'], inCombat: false, health: 100, totalHealth: 100, faceEntity: -1
    }];

    beforeEach(() => {
        here = GT_TILE.caveLanding;
        clicks = [];
        ticks = 0;
        held = 9;
        demon = body(2479, 9867);
        restore = [
            stubProps(reader, { serverTile: () => here, worldTile: () => here, npcs: () => demon }),
            stubProps(EventSignal, { pending: () => false }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntilTicks: async (condition, most) => {
                    for (let tick = 0; tick < most && !condition(); tick++) ticks++;
                    return condition();
                }
            }),
            stubProps(DirectNavigator, { walk: async tile => {
                clicks.push(new Tile(tile.x, tile.z, 0));
                if (held-- <= 0) here = clicks[clicks.length - 1]!;
                return true;
            } })
        ];
    });
    afterEach(() => { for (const undo of restore.reverse()) undo(); });

    test('it clicks every tick, so the first one after the speech counts', async () => {
        expect(await stepAside(() => {})).toEqual(DEMON_CORNER);
        expect([clicks.length, ticks]).toEqual([10, 10]);
    });

    test('it follows his row to the tile he cannot come to', async () => {
        expect(demonCover({ z: 9864 })).toBe(DEMON_CORNER);
        expect(demonCover({ z: 9863 })).toBe(DEMON_SOUTH);
        expect(demonCover({ z: 9862 })).toBe(DEMON_REFUGE);
        demon = body(2489, 9863);
        expect(await stepAside(() => {})).toEqual(DEMON_SOUTH);
    });

    test('a low account casts from the corner, and any other walks past him first', async () => {
        demon = body(2486, 9865);
        const walks: Tile[] = [], casts: Tile[] = [];
        restore.push(
            stubProps(Game, {
                tile: () => here, tick: () => ticks, inCombat: () => false, setAutoRetaliate: () => true, autoRetaliateOn: () => false,
                castOnNpc: async () => { casts.push(here); return false; }
            }),
            stubProps(Autocast, { armed: () => false }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Inventory, { count: () => 100, items: () => [] }),
            stubProps(Skills, { effective: () => 20, level: () => 20 }),
            stubProps(Sustain, { run: async () => {} }),
            stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
            stubProps(Reachability, { lineOfSight: () => true }),
            stubProps(Execution, { delayUntilTicks: async condition => condition() }),
            stubProps(Traversal, { walkResilient: async tile => { walks.push(tile as Tile); return false; } })
        );
        expect(await fightBlackDemon(true, () => {})).toBe(false);
        expect([walks, casts]).toEqual([[], [DEMON_CORNER]]);
        expect(await fightBlackDemon(false, () => {})).toBe(false);
        expect([walks, casts]).toEqual([[DEMON_COVER], [DEMON_CORNER]]);
    });

    test('with him too far south for a cast it waits out of his reach until he is gone', async () => {
        held = 0;
        restore.push(
            stubProps(reader, { npcs: () => ticks < 600 ? body(2487, 9861) : [] }),
            stubProps(Game, { tile: () => here, setAutoRetaliate: () => true, autoRetaliateOn: () => false, castOnNpc: async () => { throw new Error('cast'); } }),
            stubProps(Autocast, { armed: () => false }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Inventory, { count: () => 100, items: () => [] }),
            stubProps(Skills, { effective: () => 20, level: () => 20 })
        );
        expect(await fightBlackDemon(true, () => {})).toBe(false);
        expect([here, ticks]).toEqual([DEMON_REFUGE, 600]);
    });

    test('it stops when he is gone, and when the way stays shut', async () => {
        demon = [];
        expect(await stepAside(() => {})).toBeNull();
        demon = body(2479, 9867);
        held = 1000;
        expect(await stepAside(() => {})).toBeNull();
        expect(ticks).toBe(40);
    });
});
