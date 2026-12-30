import { describe, expect, test } from 'bun:test';

import { MM_FLAG, MM_STAGE, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { decideMonkeyMadness } from '#/bot/api/ai/quests/defs/monkeymadness/index.js';
import { atollKitStep, prayerDoses, type KitLine, type KitPlan } from '#/bot/api/ai/quests/defs/monkeymadness/kit.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const COINS = 995;
const LOBSTER = 379;
const TROUT = 333;
const GOLD_BAR = 2357;
const BANANA = 1963;
const RING = 2552;
const POTION = 2434;
const ANTIPOISON = 2446;
const LAW = 563;
const AIR = 556;
const FIRE = 554;
const STACKS = [COINS, LAW, AIR, FIRE];
const STOCKED: Record<number, number> = { [GOLD_BAR]: 3, [RING]: 1, [LAW]: 50, [AIR]: 200, [FIRE]: 100, [POTION]: 30, [ANTIPOISON]: 2, [LOBSTER]: 200 };

/** An account at a mainland bank, whose pack and bank follow the steps it is given. */
class Account {
    readonly pack: Map<number, number>;
    readonly bank: Map<number, number>;
    noProgress = 0;

    constructor(pack: Record<number, number>, bank: Record<number, number>) {
        this.pack = new Map(Object.entries(pack).map(([id, n]) => [Number(id), n]));
        this.bank = new Map(Object.entries(bank).map(([id, n]) => [Number(id), n]));
    }

    count(id: number): number {
        return this.pack.get(id) ?? 0;
    }

    free(): number {
        return 28 - [...this.pack].reduce((sum, [id, n]) => sum + (STACKS.includes(id) ? Math.min(n, 1) : n), 0);
    }

    snap(): QuestSnapshot {
        return {
            journal: 'inProgress', inv: new Map(), worn: new Set(), wornIds: new Set(), noProgress: this.noProgress, bankCoins: 0, bankKnown: true,
            invIds: new Map(this.pack), bankIds: new Map(this.bank), freeSlots: this.free(), tile: { x: 3185, z: 3440, level: 0 },
            magic: 50, prayerLevel: 43, hitpoints: 60, defence: 40
        };
    }

    apply(step: QuestStep): void {
        if (step.kind === 'withdraw') {
            for (const { id, qty } of step.items) this.move(this.bank, this.pack, id!, qty);
            expect(this.free()).toBeGreaterThanOrEqual(0);
        } else if (step.kind === 'deposit') {
            for (const [id, n] of [...this.pack]) if (!step.keepIds?.includes(id)) this.move(this.pack, this.bank, id, n);
            for (const cap of step.caps ?? []) this.move(this.pack, this.bank, cap.id, this.count(cap.id) - cap.qty);
        } else throw new Error(`no such step here: ${JSON.stringify(step)}`);
    }

    /** Asks for the kit until it is ready or only a wait is left; the steps it took. */
    prepare(extra: readonly KitLine[], plan: KitPlan): QuestStep[] {
        const steps: QuestStep[] = [];
        for (let i = 0; i < 6; i++) {
            const step = atollKitStep(this.snap(), extra, plan);
            if (!step) return steps;
            steps.push(step);
            if (step.kind === 'wait') return steps;
            this.apply(step);
        }
        throw new Error(`the kit never settles: ${steps.map(step => step.kind).join(', ')}`);
    }

    private move(from: Map<number, number>, to: Map<number, number>, id: number, qty: number): void {
        expect(from.get(id) ?? 0).toBeGreaterThanOrEqual(qty);
        from.set(id, (from.get(id) ?? 0) - qty);
        to.set(id, (to.get(id) ?? 0) + qty);
        if (from.get(id) === 0) from.delete(id);
    }
}

const kinds = (steps: QuestStep[]): string[] => steps.map(step => step.kind);
const GOLD: KitLine[] = [{ id: GOLD_BAR, qty: 1 }];

describe("the islands' kit", () => {
    test('a pack full of food is banked down once, then the bar, the way off and the doses are drawn together', () => {
        const account = new Account({ [LOBSTER]: 27 }, STOCKED);
        expect(kinds(account.prepare(GOLD, { reserve: 2, doses: 25, why: "the amulet's parts" }))).toEqual(['deposit', 'withdraw']);
        expect(account.count(GOLD_BAR)).toBe(1);
        expect([RING, LAW, AIR, FIRE].every(id => account.count(id) > 0)).toBe(true);
        expect(prayerDoses(account.pack)).toBeGreaterThanOrEqual(25);
        expect(account.count(LOBSTER)).toBeGreaterThanOrEqual(10);
        expect(account.free()).toBe(2);
    });

    test('a nearly full kit gives up food for the bar it lacks and for the reserve', () => {
        const pack = { [LOBSTER]: 18, [POTION]: 4, [ANTIPOISON]: 1, [RING]: 1, [LAW]: 2, [AIR]: 6, [FIRE]: 2 };
        const account = new Account(pack, { [GOLD_BAR]: 1 });
        expect(account.free()).toBe(1);
        expect(kinds(account.prepare(GOLD, { reserve: 2, why: "the amulet's parts" }))).toEqual(['deposit', 'withdraw']);
        expect(account.count(GOLD_BAR)).toBe(1);
        expect(account.count(LOBSTER)).toBe(16);
        expect(account.free()).toBe(2);
    });

    test('28 food and a banked ring is a deposit, not a wait for a way off', () => {
        const account = new Account({ [LOBSTER]: 28 }, { [RING]: 1 });
        const steps = account.prepare([], { why: 'Garkor' });
        expect(kinds(steps)).toEqual(['deposit', 'withdraw']);
        expect(account.count(RING)).toBe(1);
    });

    test('the worst food goes first', () => {
        const account = new Account({ [LOBSTER]: 14, [TROUT]: 14 }, STOCKED);
        account.prepare([], { why: 'Garkor' });
        expect(account.count(LOBSTER)).toBe(14);
        expect(account.count(TROUT)).toBeLessThan(14);
    });

    test('a required line with no slot at the food floor is a wait that names it', () => {
        const account = new Account({ [BANANA]: 17, [LOBSTER]: 11 }, { [GOLD_BAR]: 1, [RING]: 1 });
        const steps = account.prepare(GOLD, { reserve: 2, why: "the amulet's parts" });
        expect(kinds(steps)).toEqual(['wait']);
        expect(steps[0]).toMatchObject({ reason: expect.stringContaining('no slot for 1 Gold bar') });
    });

    test('an optional line and the spare potions give way to what the trip needs', () => {
        const account = new Account({ [BANANA]: 14, [LOBSTER]: 10 }, STOCKED);
        const steps = account.prepare([{ id: GOLD_BAR, qty: 1, optional: true }], { why: 'Zooknock' });
        expect(kinds(steps)).toEqual(['withdraw']);
        expect([RING, LAW, AIR, FIRE].every(id => account.count(id) > 0)).toBe(true);
        expect(account.count(GOLD_BAR) + account.count(POTION) + account.count(ANTIPOISON)).toBe(0);
    });

    test('doses the pack and the bank cannot make up are a wait before anything moves', () => {
        const account = new Account({ [LOBSTER]: 20 }, { ...STOCKED, [POTION]: 2 });
        const steps = account.prepare([], { doses: 25, why: 'the Jungle Demon' });
        expect(steps).toEqual([{ kind: 'wait', reason: '25 prayer potion doses for the Jungle Demon, and the pack and the bank hold fewer' }]);
    });

    test('food the bank will not take is not deposited a third time', () => {
        const account = new Account({ [LOBSTER]: 28 }, { [GOLD_BAR]: 1, [RING]: 1 });
        account.noProgress = 2;
        expect(kinds(account.prepare(GOLD, { why: "the amulet's parts" }))).toEqual(['wait']);
    });
});

describe("the gold bar for Zooknock's amulet", () => {
    const DENTURES = 4006;
    const ENCHANTED_BAR = 4007;
    const MOULD = 4020;
    const LUNCH = { [LOBSTER]: 12, [RING]: 1 };

    function decide(stage: number, pack: Record<number, number>, over: Partial<QuestSnapshot> = {}, flags: string[] = []): QuestStep {
        return decideMonkeyMadness({ ...new Account(pack, STOCKED).snap(), progress: { stage, flags: new Set(flags) }, ...over });
    }

    test.each([{ at: 'FLY', stage: MM_STAGE.FLY }, { at: 'GARKOR', stage: MM_STAGE.GARKOR }, { at: 'ZOOKNOCK', stage: MM_STAGE.ZOOKNOCK }])('goes with the kit at $at', ({ stage }) => {
        expect(decide(stage, {})).toMatchObject({ kind: 'withdraw', items: expect.arrayContaining([{ name: 'Gold bar', id: GOLD_BAR, qty: 1 }]) });
    });

    test('a bank without one is said before the first flight', () => {
        const bankIds = new Map(new Account({}, STOCKED).bank);
        bankIds.delete(GOLD_BAR);
        expect(decide(MM_STAGE.FLY, LUNCH, { bankIds })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Gold bar') });
    });

    test('on the atoll without one the other two parts come first, then the way home', () => {
        const there = { tile: { ...MM_TILE.garkor }, bankKnown: false };
        expect(decide(MM_STAGE.ITEMS, LUNCH, there)).toMatchObject({ kind: 'custom', name: 'Monkey Madness: the denture crate' });
        expect(decide(MM_STAGE.ITEMS, { ...LUNCH, [DENTURES]: 1 }, there)).toMatchObject({ kind: 'custom', name: 'Monkey Madness: the mould under the warehouse' });
        const home = { kind: 'custom', name: 'Monkey Madness: home for the gold bar' };
        expect(decide(MM_STAGE.ITEMS, { ...LUNCH, [DENTURES]: 1, [MOULD]: 1 }, there)).toMatchObject(home);
        expect(decide(MM_STAGE.ITEMS, LUNCH, there, [MM_FLAG.DENTURES, MM_FLAG.MOULD])).toMatchObject(home);
    });

    test('nobody goes home for a bar that Zooknock has', () => {
        const there = { tile: { ...MM_TILE.garkor }, bankKnown: false };
        expect(decide(MM_STAGE.ITEMS, { ...LUNCH, [DENTURES]: 1, [MOULD]: 1 }, there, [MM_FLAG.GOLD])).toMatchObject({ name: 'Monkey Madness: Zooknock (give)' });
        expect(decide(MM_STAGE.ITEMS, { ...LUNCH, [ENCHANTED_BAR]: 1, [MOULD]: 1 }, there)).toMatchObject({ name: "Monkey Madness: the temple's Wall of flame" });
    });

    describe('before the first talk with him', () => {
        const there = { tile: { ...MM_TILE.garkor }, bankKnown: false };
        const FIRST = 'Monkey Madness: Zooknock (first)';
        const first = (pack: Record<number, number>, over: Partial<QuestSnapshot> = there): QuestStep => decide(MM_STAGE.ZOOKNOCK, { ...LUNCH, [GOLD_BAR]: 1, ...pack }, over);

        test('the crates of the village are searched while the account is there for Garkor', () => {
            expect(first({})).toMatchObject({ name: 'Monkey Madness: the denture crate' });
            expect(first({ [DENTURES]: 1 })).toMatchObject({ name: 'Monkey Madness: the mould under the warehouse' });
            expect(first({ [DENTURES]: 1, [MOULD]: 1 })).toMatchObject({ name: FIRST });
        });

        test('one who already stands in his dungeon talks to him first', () => {
            expect(first({}, { tile: { ...MM_TILE.zooknock }, bankKnown: false })).toMatchObject({ name: FIRST });
        });

        test('a crate that gives nothing three times does not keep the account from him', async () => {
            const step = first({ [MOULD]: 1 });
            // Why: with no client behind it the leg fails at once, as it does before an empty crate.
            for (let i = 0; i < 3; i++) if (step.kind === 'custom') await step.run(() => {});
            expect(first({ [MOULD]: 1 })).toMatchObject({ name: FIRST });
        });
    });
});
