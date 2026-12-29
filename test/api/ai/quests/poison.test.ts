import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import Tile from '#/bot/geometry/Tile.js';
import { POISON_MS, QuestPoison, cureDraw, poisonUpkeep } from '#/bot/api/ai/quests/poison.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

describe('poison during a quest', () => {
    let pack: { id: number; name: string; count: number }[];
    let drunk: string[];
    let spies: { mockRestore(): void }[];
    const log = (): void => {};

    beforeEach(() => {
        pack = [];
        drunk = [];
        GameMessages.reset();
        QuestPoison.start();
        spies = [
            spyOn(Inventory, 'items').mockImplementation(() => pack.map(item => ({
                ...item,
                interact: async (op: string) => {
                    drunk.push(`${op} ${item.name}`);
                    pack = pack.filter(other => other !== item);
                    return true;
                }
            })) as unknown as InvItem[]),
            spyOn(Inventory, 'countById').mockImplementation((id: number) => pack.filter(item => item.id === id).length),
            spyOn(Execution, 'delayUntil').mockImplementation(async check => check())
        ];
    });
    afterEach(() => {
        for (const spy of spies) spy.mockRestore();
        GameMessages.reset();
        QuestPoison.start();
    });

    test('drinks the smallest dose held, once for one poisoning', async () => {
        pack = [{ id: 2446, name: 'Antipoison(4)', count: 1 }, { id: 179, name: 'Antipoison(1)', count: 1 }];
        expect(await poisonUpkeep('zombiequeen', log, 0)).toBe(false);
        GameMessages.record('You have been poisoned!');
        expect(await poisonUpkeep('zombiequeen', log, 10_000)).toBe(true);
        expect(await poisonUpkeep('zombiequeen', log, 60_000)).toBe(false);
        expect(drunk).toEqual(['Drink Antipoison(1)']);
        GameMessages.record('You have been poisoned!');
        expect(await poisonUpkeep('zombiequeen', log, 120_000)).toBe(true);
        expect(drunk).toEqual(['Drink Antipoison(1)', 'Drink Antipoison(4)']);
    });

    test('leaves the antipoison of a quest that has its own use for it', async () => {
        pack = [{ id: 2446, name: 'Antipoison(4)', count: 1 }];
        GameMessages.record('You have been poisoned!');
        expect(await poisonUpkeep('crest', log, 0)).toBe(false);
        expect(await poisonUpkeep('scorpcatcher', log, 0)).toBe(false);
        expect(drunk).toEqual([]);
    });

    test('is over after a death, or once the longest poison has run out', () => {
        GameMessages.record('You have been poisoned!');
        expect(QuestPoison.active(0)).toBe(true);
        expect(QuestPoison.active(POISON_MS - 1)).toBe(true);
        expect(QuestPoison.active(POISON_MS)).toBe(false);
        GameMessages.record('You have been poisoned!');
        GameMessages.record('Oh dear, you are dead!');
        expect(QuestPoison.active(POISON_MS)).toBe(false);
    });

    test('draws a dose before an errand, and only with none held and a slot free', () => {
        const snap = (inv: [number, number][], bank: [number, number][], freeSlots = 5): QuestSnapshot => ({
            journal: 'inProgress', inv: new Map(), invIds: new Map(inv), worn: new Set(), noProgress: 0, bankCoins: 0,
            bankIds: new Map(bank), bankKnown: true, freeSlots
        });
        const kit: QuestStep = { kind: 'withdraw', items: [{ name: 'Chisel', qty: 1 }] };
        const buy: QuestStep = { kind: 'buy', item: 'Rope', qty: 1, shop: { npc: 'Ned', anchor: new Tile(3100, 3258, 0) }, estGp: 20 };
        const dose: QuestStep = { kind: 'withdraw', items: [{ name: 'Antipoison(3)', qty: 1, id: 175 }], bank: undefined };
        expect(cureDraw(snap([], [[2448, 2], [175, 1]]), kit)).toEqual(dose as never);
        expect(cureDraw(snap([], [[175, 1]]), buy)).toEqual(dose as never);
        expect(cureDraw(snap([[185, 1]], [[175, 1]]), kit)).toBeNull();
        expect(cureDraw(snap([], [[175, 1]], 0), kit)).toBeNull();
        expect(cureDraw(snap([], []), kit)).toBeNull();
        expect(cureDraw(snap([], [[175, 1]]), { kind: 'wait', reason: 'x' })).toBeNull();
    });
});
