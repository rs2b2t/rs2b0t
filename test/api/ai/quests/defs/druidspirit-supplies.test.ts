import { describe, expect, test } from 'bun:test';

import { NS_ID, NS_STAGE } from '#/bot/api/ai/quests/defs/druidspirit/areas.js';
import { amulet, sickleStep } from '#/bot/api/ai/quests/defs/druidspirit/supplies.js';

import { natureSpiritSnapshot, type NatureSpiritSnapshotOptions } from './druidspirit-snapshot.fixture.js';

const MAX_MINING = 99;
const BRONZE_PICKAXE = 1265;

function snap(options: Pick<NatureSpiritSnapshotOptions, 'invIds' | 'bankIds' | 'wornIds' | 'bankKnown'> = {}) {
    return natureSpiritSnapshot({
        ...options,
        journal: 'inProgress',
        stage: NS_STAGE.STARTED,
        tile: { x: 3253, z: 3420, level: 0 }
    });
}

describe('nature spirit amulet', () => {
    test('a worn amulet needs nothing', () => {
        expect(amulet(snap({ wornIds: [NS_ID.GHOSTSPEAK] }))).toBeNull();
    });

    test('a held amulet is equipped rather than fetched', () => {
        expect(amulet(snap({ invIds: [[NS_ID.GHOSTSPEAK, 1]] }))).toEqual({ kind: 'equip', item: 'Ghostspeak amulet' });
    });

    test('a banked amulet is withdrawn before Urhney is walked to', () => {
        expect(amulet(snap({ bankIds: [[NS_ID.GHOSTSPEAK, 1]] })))
            .toEqual({ kind: 'withdraw', items: [{ name: 'Ghostspeak amulet', qty: 1, id: NS_ID.GHOSTSPEAK }] });
    });

    test('an unread bank is scanned before concluding the amulet is gone', () => {
        expect(amulet(snap({ bankKnown: false }))).toEqual({ kind: 'scanBank' });
    });

    test('with no amulet anywhere, Urhney re-issues one', () => {
        const step = amulet(snap());
        expect(step?.kind).toBe('talk');
        expect(step?.kind === 'talk' && step.stop.npc).toBe('Father Urhney');
    });
});

describe('nature spirit sickle chain', () => {
    test('a blessed sickle ends the chain', () => {
        expect(sickleStep(snap({ invIds: [[NS_ID.SICKLE_BLESSED, 1]] }), MAX_MINING, 20, 18)).toBeNull();
    });

    test('a plain sickle ends the chain too — the grotto blesses it', () => {
        expect(sickleStep(snap({ invIds: [[NS_ID.SICKLE, 1]] }), MAX_MINING, 20, 18)).toBeNull();
    });

    test('an unread bank is scanned first', () => {
        expect(sickleStep(snap({ bankKnown: false }), MAX_MINING, 20, 18)).toEqual({ kind: 'scanBank' });
    });

    test('a banked sickle beats buying a mould', () => {
        expect(sickleStep(snap({ bankIds: [[NS_ID.SICKLE, 1]] }), MAX_MINING, 20, 18))
            .toEqual({ kind: 'withdraw', items: [{ name: 'Silver sickle', qty: 1, id: NS_ID.SICKLE }] });
    });

    test('no mould held sends the bot to Dommik', () => {
        const step = sickleStep(snap(), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('buy');
        expect(step?.kind === 'buy' && step.shop.npc).toBe('Dommik');
    });

    test('a banked mould is withdrawn rather than bought again', () => {
        expect(sickleStep(snap({ bankIds: [[NS_ID.MOULD, 1]] }), MAX_MINING, 20, 18))
            .toEqual({ kind: 'withdraw', items: [{ name: 'Sickle mould', qty: 1, id: NS_ID.MOULD }] });
    });

    test('a mould and no silver buys a pickaxe from Bob rather than walking to Rimmington', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1]] }), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('buy');
        expect(step?.kind === 'buy' && step.shop.npc).toBe('Bob');
        expect(step?.kind === 'buy' && step.item).toBe('Bronze pickaxe');
    });

    test('a banked pickaxe beats buying one', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1]], bankIds: [[BRONZE_PICKAXE, 1]] }), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('withdraw');
    });

    test('a mould and a pickaxe mine silver', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1], [BRONZE_PICKAXE, 1]] }), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('mineRock');
        expect(step?.kind === 'mineRock' && step.rock).toBe('Silver');
    });

    test('requires Smithing 20 to smelt the missing silver bar', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1], [NS_ID.SILVER_ORE, 1]] }), MAX_MINING, 1, 18);
        expect(step?.kind).toBe('wait');
        expect(step?.kind === 'wait' && step.reason).toContain('20 Smithing');
    });

    test('a banked silver bar bypasses the smelting level requirement', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1]], bankIds: [[NS_ID.SILVER_BAR, 1]] }), MAX_MINING, 1, 18);
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Silver bar', qty: 1, id: NS_ID.SILVER_BAR }] });
    });

    test('mould and ore smelt a bar', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1], [NS_ID.SILVER_ORE, 1]] }), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('custom');
        expect(step?.kind === 'custom' && step.name).toBe('smelt a silver bar');
    });

    test('Crafting under 18 waits with a mould and a bar in hand instead of casting', () => {
        const held = snap({ invIds: [[NS_ID.MOULD, 1], [NS_ID.SILVER_BAR, 1]] });
        const step = sickleStep(held, MAX_MINING, 20, 17);
        expect(step?.kind).toBe('wait');
        expect(step?.kind === 'wait' && step.reason).toContain('18 Crafting');
    });

    test('a banked sickle needs no Crafting', () => {
        expect(sickleStep(snap({ bankIds: [[NS_ID.SICKLE, 1]] }), MAX_MINING, 1, 1)?.kind).toBe('withdraw');
    });

    test('mould and bar cast the sickle', () => {
        const step = sickleStep(snap({ invIds: [[NS_ID.MOULD, 1], [NS_ID.SILVER_BAR, 1]] }), MAX_MINING, 20, 18);
        expect(step?.kind).toBe('custom');
        expect(step?.kind === 'custom' && step.name).toBe('cast the silver sickle');
    });

    test('a banked bar is withdrawn rather than mined for', () => {
        expect(sickleStep(snap({ invIds: [[NS_ID.MOULD, 1]], bankIds: [[NS_ID.SILVER_BAR, 1]] }), MAX_MINING, 20, 18))
            .toEqual({ kind: 'withdraw', items: [{ name: 'Silver bar', qty: 1, id: NS_ID.SILVER_BAR }] });
    });
});
