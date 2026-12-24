import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { goblindiplomacy } from '#/bot/api/ai/quests/defs/goblindiplomacy.js';
import * as redberries from '#/bot/api/ai/quests/defs/goblindiplomacy/redberries.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import * as steps from '#/bot/api/ai/quests/exec/steps.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

const GOBLIN_VILLAGE = new Tile(2957, 3510, 0);
const VARROCK_MINE = new Tile(3271, 3366, 0);

interface Round {
    pack: Map<string, number>;
    /** Who or what the account went to, in order; a second talk on the same spot is one visit. */
    visits: string[];
}

/** Plays the gather hooks the way the engine calls them: the orange dye until it is held, then the blue one. */
async function gatherDyes(start: [string, number][], here: Tile, bank: [string, number][] = []): Promise<Round> {
    const pack = new Map(start);
    const visits: string[] = [];
    const add = (name: string, n: number) => pack.set(name, (pack.get(name) ?? 0) + n);
    const visit = (what: string) => { if (visits.at(-1) !== what) visits.push(what); };
    const held = (name: string) => pack.get(name.toLowerCase()) ?? 0;
    const make = (dye: string, part: string, n: number) => { add(part, -n); add('coins', -5); add(dye, 1); };
    spyOn(Game, 'tile').mockImplementation((() => here) as never);
    spyOn(Inventory, 'isFull').mockReturnValue(false);
    spyOn(Inventory, 'count').mockImplementation(((name: string) => held(name)) as never);
    spyOn(Inventory, 'contains').mockImplementation(((name: string) => held(name) > 0) as never);
    spyOn(Execution, 'delayUntil').mockImplementation((async (cond: () => boolean) => cond()) as never);
    spyOn(primitives, 'gotoNpc').mockImplementation((async (stop: { npc: string }) => { visit(stop.npc); return true; }) as never);
    spyOn(primitives, 'talkThrough').mockImplementation((async (npc: string, prefer: string[]) => {
        if (npc.startsWith('Wyson')) { add('coins', -20); add('woad leaf', 2); }
        if (prefer.some(line => line.includes('red dye'))) make('red dye', 'redberries', 3);
        if (prefer.some(line => line.includes('yellow dye'))) make('yellow dye', 'onion', 2);
        if (prefer.some(line => line.includes('blue dye'))) make('blue dye', 'woad leaf', 2);
        return true;
    }) as never);
    spyOn(steps, 'executeStep').mockImplementation((async (step: { kind: string; item: string; product?: string; shop?: { npc: string } }) => {
        if (step.kind === 'useOn') { add('red dye', -1); add('yellow dye', -1); add('orange dye', 1); return true; }
        visit(step.shop?.npc ?? step.item);
        add(step.item.toLowerCase(), step.kind === 'buy' ? 3 : 1);
        return true;
    }) as never);
    for (const dye of ['orange dye', 'blue dye']) {
        for (let i = 0; i < 20 && held(dye) === 0; i++) {
            const snap = {
                journal: 'notStarted', inv: new Map([...pack].filter(([, n]) => n > 0)), invIds: new Map(), worn: new Set(), wornIds: new Set(),
                bank: new Map(bank), bankIds: new Map(), bankKnown: true, bankCoins: 0, noProgress: 0, freeSlots: 20
            } as unknown as QuestSnapshot;
            const step = goblindiplomacy.gather![dye]!(snap, 1);
            if (step.kind === 'withdraw') {
                visit('bank');
                for (const item of step.items) {
                    add(item.name.toLowerCase(), item.qty);
                    bank = bank.filter(([name]) => name !== item.name.toLowerCase());
                }
            } else if (step.kind === 'custom') {
                await step.run(() => {});
            } else {
                throw new Error(`unexpected ${step.kind}`);
            }
        }
    }
    return { pack, visits };
}

describe('the dyes of Goblin Diplomacy', () => {
    test('one way round and one visit to Aggie make all of them', async () => {
        const { pack, visits } = await gatherDyes([['coins', 200], ['goblin mail', 3]], GOBLIN_VILLAGE);
        expect(visits).toEqual(['Wyson the gardener', 'Wydin', 'Onion', 'Aggie']);
        expect([pack.get('orange dye'), pack.get('blue dye')]).toEqual([1, 1]);
    });

    test('an account at the bushes near Varrock picks its berries before it leaves', async () => {
        const { visits } = await gatherDyes([['coins', 200]], VARROCK_MINE);
        expect(visits).toEqual(['Redberries', 'Wyson the gardener', 'Onion', 'Aggie']);
    });

    test('a purse too small for the woad on top leaves it for after the orange dye, as before', async () => {
        const { visits } = await gatherDyes([['coins', 50]], GOBLIN_VILLAGE);
        expect(visits).toEqual(['Wydin', 'Onion', 'Aggie', 'Wyson the gardener', 'Aggie']);
    });

    test('a blue dye in the pack or the bank, or banked woad, keeps the account away from Wyson', async () => {
        expect((await gatherDyes([['coins', 200], ['blue dye', 1]], GOBLIN_VILLAGE)).visits).toEqual(['Wydin', 'Onion', 'Aggie']);
        mock.restore();
        expect((await gatherDyes([['coins', 200]], GOBLIN_VILLAGE, [['blue dye', 2]])).visits).toEqual(['bank', 'Wydin', 'Onion', 'Aggie']);
        mock.restore();
        expect((await gatherDyes([['coins', 200]], GOBLIN_VILLAGE, [['woad leaf', 2]])).visits).toEqual(['bank', 'Wydin', 'Onion', 'Aggie']);
    });

    test('the bushes count as near only from beside them', () => {
        expect(redberries.nearRedberrySpawns(VARROCK_MINE)).toBe(true);
        expect(redberries.nearRedberrySpawns(new Tile(3271, 3366, 1))).toBe(false);
        expect(redberries.nearRedberrySpawns(GOBLIN_VILLAGE)).toBe(false);
        expect(redberries.nearRedberrySpawns(null)).toBe(false);
    });
});
