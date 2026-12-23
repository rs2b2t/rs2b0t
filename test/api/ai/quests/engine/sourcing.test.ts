import { beforeEach, describe, expect, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { SourceLedger } from '#/bot/api/ai/quests/engine/sourceLedger.js';
import { deadEnd, prepareSource, sourceItem, sourceRecordItems, sourceStep, type SourceContext, type SourcedStep } from '#/bot/api/ai/quests/engine/sourcing.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { itemIds, itemName } from '#/bot/data/itemName.js';

const LUMBRIDGE = new Tile(3221, 3218, 0);
const LUMBRIDGE_SHOP = { npc: 'Shop keeper', anchor: new Tile(3212, 3247, 0) };
const DRAYNOR = new Tile(3093, 3243, 0);
const HAMMER: QuestStep = { kind: 'buy', item: 'Hammer', qty: 1, shop: LUMBRIDGE_SHOP, estGp: 5 };

const quest = (over: Partial<QuestModule> = {}): QuestModule => ({
    record: { id: 'errand', name: 'Errand', questPoints: 1, requirements: {}, items: [] }, decide: () => ({ kind: 'done' }), ...over
});

const byName = (items: Record<string, number>): Map<string, number> => new Map(Object.entries(items).map(([name, count]) => [name.toLowerCase(), count]));
const byId = (items: Record<string, number>): Map<number, number> => new Map(Object.entries(items).map(([name, count]) => [name === 'Coins' ? 995 : itemIds(name)[0]!, count]));

const snap = (pack: Record<string, number>, bank: Record<string, number> | null = {}, over: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
    journal: 'inProgress', inv: byName(pack), invIds: byId(pack), worn: new Set(), wornIds: new Set(), noProgress: 0, tile: LUMBRIDGE, freeSlots: 20,
    bankKnown: bank !== null, bankCoins: bank?.Coins ?? 0, bank: byName(bank ?? {}), bankIds: byId(bank ?? {}), ...over
});

let ctx: SourceContext;
beforeEach(() => { ctx = { ledger: new SourceLedger(), now: 0, canPrepare: true, food: 'Lobster', carried: [] }; });

/** Fails a step's source until the engine passes it over. */
function useUp({ source }: SourcedStep): void {
    while (source && !ctx.ledger.spent(source, ctx.now)) ctx.ledger.fail(source, ctx.now);
}

const earnQuestCoins = (gp: number): { kind: string; name: string } => ({ kind: 'custom', name: `earn ${gp} gp (Al Kharid Man + Kebabs)` });

const place = ({ step }: SourcedStep): string => step.kind === 'buy' ? `${step.shop.npc} ${step.shop.anchor.x},${step.shop.anchor.z}`
    : step.kind === 'grabGround' ? `spawn ${step.anchor.x},${step.anchor.z}` : step.kind === 'wait' ? step.reason : step.kind;

describe('sources in turn', () => {
    test('a shop that failed gives way to the next nearest, then to the host, then to a wait that names them all', () => {
        const purse = snap({ Coins: 500 });
        const places: string[] = [];
        for (let i = 0; i < 40 && places.at(-1)?.startsWith('cannot') !== true; i++) {
            const next = sourceStep(quest(), purse, HAMMER, ctx);
            places.push(place(next));
            useUp(next);
        }
        expect(places.slice(0, 2)).toEqual(['Shop keeper 3212,3247', 'Shantay 3304,3123']);
        expect(places).toContain('spawn 2684,3318');
        expect(places.at(-2)).toBe('gather Hammer for the quest');
        expect(places.at(-1)).toMatch(/^cannot get 1 Hammer: tried Shop keeper's shop at \(3212,3247\), Shantay's shop.*, the preparation run$/);
        expect(new Set(places).size).toBe(places.length);
    });

    test('a failure is forgotten in time', () => {
        const first = sourceStep(quest(), snap({ Coins: 500 }), HAMMER, ctx);
        useUp(first);
        expect(place(sourceStep(quest(), snap({ Coins: 500 }), HAMMER, ctx))).not.toBe(place(first));
        ctx.now += 10 * 60_000;
        expect(sourceStep(quest(), snap({ Coins: 500 }), HAMMER, ctx).step).toBe(HAMMER);
    });

    test('an emptied spawn gives way to another and then to a shop', () => {
        const near = snap({ Coins: 100 }, {}, { tile: DRAYNOR });
        const first = sourceStep(quest(), near, { kind: 'grabGround', item: 'Bucket', anchor: new Tile(3225, 3294, 0) }, ctx);
        useUp(first);
        const second = sourceStep(quest(), near, first.step, ctx);
        expect(second.step).toMatchObject({ kind: 'buy', item: 'Bucket' });
    });

    test('a quest-only item is not looked for elsewhere, and the wait says so', () => {
        expect(sourceItem(quest(), snap({}), { name: 'Ghostspeak amulet', qty: 1 }, ctx).step)
            .toEqual({ kind: 'wait', reason: 'cannot get 1 Ghostspeak amulet: only its quest gives it', blocked: true });
    });

    test("the quest's own way comes first, and what that lacks is fetched before it", () => {
        const module = quest({ gather: { 'pot of flour': () => ({ kind: 'useOn', item: 'Pot', targetKind: 'loc', target: 'Flour bin', anchor: LUMBRIDGE }) } });
        const want = { name: 'Pot of flour', qty: 1 };
        expect(sourceItem(module, snap({ Pot: 1 }), want, ctx)).toMatchObject({ step: { kind: 'useOn', item: 'Pot' }, source: { kind: 'gather' } });
        expect(sourceItem(module, snap({}), want, ctx).step).toMatchObject({ kind: 'grabGround', item: 'Pot' });
    });
});

describe('the bank first', () => {
    test('is read before anything is bought, and gives what it has', () => {
        const equip: QuestStep = { kind: 'equip', item: 'Hammer' };
        expect(sourceStep(quest(), snap({}, null), equip, ctx).step.kind).toBe('scanBank');
        expect(sourceStep(quest(), snap({}, { Hammer: 3 }), equip, ctx).step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Hammer', qty: 1 }] });
        expect(sourceStep(quest(), snap({ Coins: 50 }, { Hammer: 1 }), HAMMER, ctx).step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Hammer' }] });
        expect(sourceStep(quest(), snap({}, { Egg: 1 }), { kind: 'grabGround', item: 'Egg', anchor: DRAYNOR }, ctx).step.kind).toBe('withdraw');
    });

    test('a withdrawal takes what is there and leaves the rest for the next pass', () => {
        const kit: QuestStep = { kind: 'withdraw', items: [{ name: 'Rope', qty: 1 }, { name: 'Hammer', qty: 1 }] };
        expect(sourceStep(quest(), snap({}, { Hammer: 1 }), kit, ctx).step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Hammer', qty: 1 }] });
        expect(sourceStep(quest(), snap({ Coins: 900 }, {}), kit, ctx).step).toMatchObject({ item: 'Rope' });
    });

    test('a noted stack is turned back, and everything else stays in the pack', () => {
        ctx.carried = [{ id: 955, name: 'Rope', count: 4, noted: true }, { id: 995, name: 'Coins', count: 12 }];
        expect(sourceItem(quest(), snap({ Coins: 12 }), { name: 'Rope', qty: 1 }, ctx).step)
            .toEqual({ kind: 'deposit', keep: [], keepIds: [995], bank: undefined, reason: 'turn noted Rope back' });
    });

    test('a full pack is emptied of what the quest does not use before a take', () => {
        const cowhide = itemIds('Cowhide')[0]!;
        ctx.carried = Array.from({ length: 28 }, () => ({ id: cowhide, name: itemName(cowhide), count: 1 }));
        const full = snap({ Cowhide: 28 }, {}, { freeSlots: 0 });
        expect(sourceStep(quest(), full, { kind: 'grabGround', item: 'Egg', anchor: DRAYNOR }, ctx).step).toMatchObject({ kind: 'deposit', keepIds: [] });
    });
});

describe('coins', () => {
    const wants = (count: number): QuestStep => ({ kind: 'wait', reason: 'fare', prepareItems: [{ item: 'Coins', count }] });

    test('come from the bank, by hand for a small sum, from the host for more, and by hand again when it fails', () => {
        expect(sourceStep(quest(), snap({ Coins: 20 }, { Coins: 500 }), wants(100), ctx).step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Coins', qty: 80 }] });
        expect(sourceStep(quest(), snap({}), wants(400), ctx)).toMatchObject({ step: earnQuestCoins(400), source: { kind: 'earn' } });
        expect(sourceStep(quest(), snap({}), wants(2000), ctx)).toMatchObject({ step: { prepareItems: [{ item: 'Coins', count: 2000 }] }, source: { kind: 'prepare' } });
        ctx.ledger.fail(prepareSource('Coins'), 0);
        expect(sourceStep(quest(), snap({}), wants(2000), ctx).source?.kind).toBe('earn');
        expect(sourceStep(quest(), snap({}), wants(9000), ctx).step).toEqual({ kind: 'wait', reason: 'cannot get 9000 Coins: tried the preparation run', blocked: true });
    });

    test('a broke account earns the price of a tool, at the shelf price when it falls short of the estimate', () => {
        const steep: QuestStep = { ...HAMMER, estGp: 40 };
        expect(sourceStep(quest(), snap({ Coins: 6 }), steep, ctx).step).toMatchObject({ kind: 'buy', estGp: 3 });
        expect(sourceStep(quest(), snap({}), steep, ctx).step).toMatchObject(earnQuestCoins(60));
    });
});

describe('what the host is asked for', () => {
    const request: QuestStep = { kind: 'wait', reason: 'kit', prepareItems: [{ item: 'Hammer', count: 1 }, { item: 'Rope', count: 2 }] };

    test('is drawn when it is banked by then, and never asked for again', () => {
        expect(sourceStep(quest(), snap({}, { Hammer: 1, Rope: 2 }), request, ctx).step)
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Hammer', qty: 1 }, { name: 'Rope', qty: 2 }] });
        const ready = sourceStep(quest(), snap({ Hammer: 1, Rope: 2 }), request, ctx).step;
        expect(deadEnd(ready)).toBe('kit');
    });

    test('is looked for in the shops once the host has failed at it, or when there is no host', () => {
        const pack = snap({ Coins: 900, Hammer: 1 });
        expect(sourceStep(quest(), pack, request, ctx).step).toBe(request);
        ctx.ledger.fail(prepareSource('Rope'), 0);
        expect(sourceStep(quest(), pack, request, ctx).step).toMatchObject({ item: 'Rope' });
        expect(sourceStep(quest(), pack, request, { ...ctx, ledger: new SourceLedger(), canPrepare: false }).step).toMatchObject({ item: 'Rope' });
    });

    test('a level the host failed to train is the end, with the reason of the quest', () => {
        const levels: QuestStep = { kind: 'wait', reason: 'needs Mining 30', prepareSkills: [{ skill: 'mining', level: 30 }] };
        expect(sourceStep(quest(), snap({}), levels, ctx).step).toBe(levels);
        ctx.ledger.fail(prepareSource('mining'), 0);
        expect(sourceStep(quest(), snap({}), levels, ctx).step).toEqual({ kind: 'wait', reason: 'needs Mining 30', blocked: true });
    });

    test('food falls back to the counters that sell it, and names both reasons when there are none', () => {
        const hungry: QuestStep = { kind: 'wait', reason: 'food for the fight', prepareFood: { item: 'Lobster', count: 5 } };
        ctx.ledger.fail(prepareSource('Lobster'), 0);
        const next = sourceStep(quest(), snap({}), hungry, ctx).step;
        expect(next).toMatchObject({ kind: 'wait', blocked: true });
        expect(deadEnd(next)).toBe('cannot get 5 Lobster: tried the preparation run (food for the fight)');
    });
});

describe('sourceRecordItems', () => {
    test('names every item nothing is left for before anything else is fetched', () => {
        const next = sourceRecordItems(quest(), snap({ Coins: 900 }), [{ name: 'Hammer', need: 1 }, { name: 'Ghostspeak amulet', need: 1 }, { name: 'Dramen staff', need: 1 }], ctx);
        expect(deadEnd(next.step)).toBe('cannot get 1 Ghostspeak amulet: only its quest gives it; cannot get 1 Dramen staff: only its quest gives it');
    });

    test('fetches the first of them otherwise', () => {
        expect(sourceRecordItems(quest(), snap({ Coins: 900 }), [{ name: 'Hammer', need: 1 }, { name: 'Rope', need: 1 }], ctx).step).toMatchObject({ item: 'Hammer' });
    });
});
