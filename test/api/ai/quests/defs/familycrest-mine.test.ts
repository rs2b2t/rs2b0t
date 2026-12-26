import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { FC_ID, FC_LOC, FC_STAGE } from '#/bot/api/ai/quests/defs/familycrest/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/familycrest/index.js';
import { minePerfectGold } from '#/bot/api/ai/quests/defs/familycrest/mine.js';
import { FOOD_WITHDRAW, goldRations } from '#/bot/api/ai/quests/defs/familycrest/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';

afterEach(() => mock.restore());

const account = (extra: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
    journal: 'inProgress', stage: FC_STAGE.SPOKEN_BOOT, progress: { stage: FC_STAGE.SPOKEN_BOOT, flags: new Set() },
    inv: new Map([['steel pickaxe', 1]]), invIds: new Map([[1269, 1], [FC_ID.CREST_FROM_CALEB, 1]]), worn: new Set(), wornIds: new Set([1333]),
    noProgress: 0, bankCoins: 0, bankKnown: true, bank: new Map([['lobster', 100]]), bankIds: new Map(), freeSlots: 24, tile: { x: 2655, z: 3283, level: 0 },
    attack: 40, strength: 40, defence: 1, hitpoints: 30, magic: 59, mining: 40, prayerLevel: 1, prayer: 1, ...extra
});

describe('rations for the perfect gold', () => {
    test('an account without the prayer packs what a hellhound takes off while two rocks give way', () => {
        expect(goldRations(account())).toBe(15);
        expect(goldRations(account({ defence: 60 }))).toBeLessThan(15);
        expect(decide(account())).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 15 }] });
    });

    test('one that can pray the bites away, or that no one read, carries what it always did', () => {
        expect(goldRations(account({ prayerLevel: 43, prayer: 43 }))).toBe(FOOD_WITHDRAW);
        expect(goldRations(account({ prayerLevel: 43, prayer: 5 }))).toBe(15);
        expect(goldRations(account({ defence: undefined }))).toBe(FOOD_WITHDRAW);
    });

    test('never more than the pack takes', () => {
        expect(goldRations(account({ freeSlots: 12 }))).toBe(12);
        expect(goldRations(account({ freeSlots: 4 }))).toBe(FOOD_WITHDRAW);
    });
});

describe('mining under a hellhound', () => {
    let ore: number;
    let tick: number;
    let clicks: number[];
    let upkeep: number;
    let held: unknown[];
    let picking: () => boolean;

    beforeEach(() => {
        ore = 0;
        tick = 0;
        clicks = [];
        upkeep = 0;
        held = [];
        picking = () => true;
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Prayer, 'active').mockReturnValue(false);
        spyOn(reader, 'npcs').mockReturnValue([]);
        spyOn(Game, 'tile').mockReturnValue(FC_LOC.GOLD_STAND);
        spyOn(Game, 'animating').mockImplementation(() => picking());
        spyOn(Inventory, 'countById').mockImplementation(id => id === FC_ID.PERFECT_GOLD_ORE ? ore : 0);
        spyOn(Inventory, 'items').mockImplementation(() => Array.from({ length: ore }, (_, slot) => ({ id: FC_ID.PERFECT_GOLD_ORE, slot, count: 1 })) as never);
        spyOn(Sustain, 'run').mockImplementation(async () => { upkeep++; held.push(QuestPrayerState.held); });
        spyOn(Execution, 'delayTicks').mockImplementation(async () => { tick++; if (picking() && tick % 20 === 0) ore++; });
        const rock = { interact: async () => { clicks.push(tick); return true; } };
        const query = { where: () => query, action: () => query, within: () => query, nearest: () => rock };
        spyOn(Locs, 'query').mockReturnValue(query as never);
    });

    test('looks after the account on every tick, with the prayer held and no retaliation', async () => {
        const retaliate = spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        expect(await minePerfectGold(() => {})).toBe(true);
        expect(tick).toBe(40);
        expect(upkeep).toBeGreaterThanOrEqual(tick);
        expect(new Set(held)).toEqual(new Set(['melee']));
        expect(QuestPrayerState.held).toBeNull();
        expect(retaliate).toHaveBeenCalledWith(false);
        expect(clicks).toHaveLength(2);
    });

    test('clicks the rock again when a bite or a press stopped the pick', async () => {
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        picking = () => tick < 4 || clicks.length > 1;
        expect(await minePerfectGold(() => {})).toBe(true);
        expect(clicks[1]).toBeLessThanOrEqual(10);
    });
});
