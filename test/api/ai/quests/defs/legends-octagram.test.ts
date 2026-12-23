import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { reader, type PlayerSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { LQ_ID, LQ_LOC, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { enterFreeRing } from '#/bot/api/ai/quests/defs/legends/octagram.js';
import { UNGADULU_PREFER, enterOctagram } from '#/bot/api/ai/quests/defs/legends/shaman.js';
import { pickPreferred } from '#/bot/api/ai/quests/exec/primitives.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

describe('talking to Ungadulu through the flames', () => {
    const LEAP = 'Leap out of the flaming octagram.';
    const ATTRACT = "Attract the shaman's attention.";

    // Why: `legends_investigate_fire_wall` asks this only while another player is inside, and leaping costs up to half the hitpoints.
    test('with another player in the ring he is called over, and nobody leaps', () => {
        expect(pickPreferred([LEAP, ATTRACT], UNGADULU_PREFER)).toBe(ATTRACT);
        expect(pickPreferred([LEAP], UNGADULU_PREFER)).toBeNull();
    });

    test('his own menus are answered as before', () => {
        expect(pickPreferred(['How can I extinguish the flames?', 'Who are you?'], UNGADULU_PREFER)).toBe('Who are you?');
        expect(pickPreferred(['How can I extinguish the flames?', 'Where do I get pure water from?'], UNGADULU_PREFER)).toBe('Where do I get pure water from?');
    });
});

describe('entering the octagram', () => {
    const player = (tile: Tile): PlayerSnapshot => ({
        index: 7, name: 'Another', tile, distance: 3, inCombat: false, combatLevel: 100, faceEntity: -1
    });
    const INSIDE = [player(LQ_TILE.OCTAGRAM_INSIDE)];

    let ticks: number;
    let others: (tick: number) => PlayerSnapshot[];
    /** The ticks on which a way in was tried. */
    let tries: number[];
    let undo: (() => void)[];

    beforeEach(() => {
        ticks = 0;
        tries = [];
        others = () => [];
        undo = [
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(Execution, { delayTicks: async n => { ticks += n; } }),
            stubProps(Sustain, { run: async () => {} }),
            stubProps(reader, { players: () => others(ticks) })
        ];
    });

    afterEach(() => undo.reverse().forEach(fn => fn()));

    const enter = (got: (attempt: number) => boolean) => enterFreeRing(async () => got(tries.push(ticks)), () => {});

    test('nothing is tried until the player inside has left', async () => {
        others = tick => (tick < 100 ? INSIDE : []);
        expect(await enter(() => true)).toBe(true);
        expect(tries).toEqual([100]);
    });

    test('a player standing outside the flames holds nobody up', async () => {
        others = () => [player(LQ_TILE.FIRE_WALL_WEST), player(LQ_TILE.OCTAGRAM_OUTSIDE)];
        expect(await enter(() => true)).toBe(true);
        expect(tries).toEqual([0]);
    });

    test('a ring that somebody else got into first is waited for again', async () => {
        let taken = Infinity;
        others = tick => (tick >= taken && tick < taken + 50 ? INSIDE : []);
        expect(await enter(attempt => {
            taken = attempt === 1 ? ticks : taken;
            return attempt === 2;
        })).toBe(true);
        expect(tries).toEqual([0, 50]);
    });

    test('a refusal at a free ring has another cause and is not repeated', async () => {
        expect(await enter(() => false)).toBe(false);
        expect(tries).toEqual([0]);
    });

    test('a ring that stays taken is left alone after eight minutes', async () => {
        others = () => INSIDE;
        expect(await enter(() => true)).toBe(false);
        expect(tries).toEqual([]);
        expect(ticks * 600).toBeLessThan(500_000);
    });

    describe('at the flames', () => {
        let sent: string[];

        const at = async (entry: 'water' | 'touch', bowl: number): Promise<boolean> => {
            let here: Tile = LQ_TILE.FIRE_WALL_WEST;
            sent = [];
            const held = new InvItem({ id: bowl, slot: 0, count: 1, name: '', comId: 3214, ops: [] });
            undo.push(
                stubProps(held, {
                    useOn: () => {
                        sent.push(`water at ${ticks}`);
                        return true;
                    }
                }),
                stubProps(Inventory, { items: () => [held] }),
                stubProps(Game, { tile: () => here }),
                stubProps(Traversal, { walkResilient: async () => true }),
                stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] }),
                stubProps(Modals, { isOpen: () => false }),
                stubProps(reader, {
                    locs: () => [{ typecode: 1, id: 1, name: LQ_LOC.FIRE_WALL, ops: ['Touch', 'Investigate'], tile: LQ_TILE.FIRE_WALL_WEST, distance: 1 }]
                }),
                stubProps(Reach, {
                    locOp: async ({ op }) => {
                        sent.push(`${op} at ${ticks}`);
                        here = LQ_TILE.OCTAGRAM_INSIDE;
                        return 'done';
                    }
                })
            );
            return enterOctagram(() => {}, entry);
        };

        test('the freed shaman is touched in to only once the ring is free', async () => {
            others = tick => (tick < 100 ? INSIDE : []);
            expect(await at('touch', LQ_ID.GOLD_BOWL_BLESSED)).toBe(true);
            expect(sent).toEqual(['Touch at 100']);
        });

        // Why: `legends_touch_fire_wall` lets nobody through before the demon is dead and burns one toucher in 3.
        test('water that did not get us in is not followed by a Touch, and neither is an empty bowl', async () => {
            expect(await at('water', LQ_ID.GOLD_BOWL_BLESSED_PURE)).toBe(false);
            expect(sent).toHaveLength(1);
            expect(await at('water', LQ_ID.GOLD_BOWL_BLESSED)).toBe(false);
            expect(sent).toEqual([]);
        });
    });
});
