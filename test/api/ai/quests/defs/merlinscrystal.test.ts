import { describe, expect, test } from 'bun:test';

import { SHOP_DB } from '#/bot/data/shopdb.js';
import { breadPlan, merlinscrystal } from '#/bot/api/ai/quests/defs/merlinscrystal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

function snap(coins: number): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map(coins > 0 ? [['coins', coins]] : []),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 0
    };
}

describe('the tinderbox and the bucket', () => {
    const gather = (item: string, noProgress = 0) => merlinscrystal.gather![item]!({ ...snap(100), noProgress }, 1);

    test('both are bought in Catherby, from a shop that restocks them', () => {
        for (const [item, name] of [['tinderbox', 'Tinderbox'], ['bucket', 'Bucket']] as const) {
            const step = gather(item);
            expect(step).toMatchObject({ kind: 'buy', item: name, qty: 1, shop: { npc: 'Arhein', anchor: { x: 2803, z: 3430, level: 0 } } });
            const shop = Object.values(SHOP_DB).find(shop => shop.keepers.includes('Arhein'));
            expect(shop?.items.find(stock => stock.name === name)?.baseline).toBeGreaterThan(0);
        }
    });

    test('Rimmington stays the second choice when Arhein sold nothing twice over', () => {
        expect(gather('tinderbox', 1)).toMatchObject({ shop: { npc: 'Arhein' } });
        expect(gather('tinderbox', 2)).toMatchObject({ shop: { npc: 'Shop keeper', anchor: { x: 2947, z: 3216 } } });
    });

    test('an account without coins waits, as before', () => {
        expect(merlinscrystal.gather!['bucket']!(snap(0), 1).kind).toBe('wait');
    });
});

describe('breadPlan', () => {
    test('buys Bread from a shop that restocks it', () => {
        const step = breadPlan(snap(100), 40, 0);
        expect(step.kind).toBe('buy');
        expect((step as { item: string }).item).toBe('Bread');
        expect((step as { shop: { npc: string } }).shop.npc).toBe('Baker');
        if (step.kind !== 'buy') throw new Error('expected a bread purchase');
        const shop = Object.values(SHOP_DB).find(shop => shop.keepers.includes(step.shop.npc));
        expect(shop?.items.find(item => item.name === 'Bread')?.baseline).toBeGreaterThan(0);
    });

    test('parks when broke (buyOrWait), never loops a bare buy', () => {
        const step = breadPlan(snap(0), 1, 0);
        expect(step.kind).toBe('wait');
    });
});
