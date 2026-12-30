import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { SOA_ID, SOA_TILE } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { decide, resetGangCache, SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { ArravHandoffState, decideOpenTrade, OPEN_REQUEST_EVERY_MS, runHandoff } from '#/bot/api/ai/quests/defs/shieldofarrav/partner.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { arravSnapshot } from './shieldofarrav-snapshot.fixture.js';

afterEach(() => {
    mock.restore();
    ArravHandoffState.halvesGiven = 0;
    ArravHandoffState.gaveCert = false;
    ArravConfig.gang = 'random';
    ArravConfig.partner = '';
    resetGangCache();
});

test('take-half can trade when the partners stop on opposite sides of the rendezvous', async () => {
    ArravConfig.gang = 'phoenix';
    ArravConfig.partner = 'Partner';
    resetGangCache();
    const me = SOA_TILE.RENDEZVOUS.translate(-1, 0);
    const step = decide(arravSnapshot(me, SOA_STAGE.PHOENIX_JOINED, ['own-half-only'], [[SOA_ID.SHIELD_PHOENIX, 1]]));
    expect(step).toMatchObject({ kind: 'custom', name: 'take-half with Partner' });
    if (step.kind !== 'custom') throw new Error('expected handoff');

    let now = 0;
    let local = SOA_TILE.RENDEZVOUS.translate(2, 0);
    let partner = me;
    spyOn(reader, 'worldTile').mockImplementation(() => local);
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(Traversal, 'walkTo').mockImplementation(async dest => {
        local = local.translate(Math.sign(dest.x - local.x), 0);
        return true;
    });
    spyOn(reader, 'players').mockImplementation(() => [{
        index: 1, name: 'Partner', tile: partner, distance: local.distanceTo(partner), inCombat: false, combatLevel: 3, faceEntity: -1
    }]);
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { now += ticks * 600; });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());

    let screen: 'closed' | 'offer' | 'confirm' | 'done' = 'closed';
    spyOn(Trade, 'request').mockImplementation(async () => { screen = 'offer'; return true; });
    spyOn(Trade, 'active').mockImplementation(() => screen === 'offer' || screen === 'confirm');
    spyOn(Trade, 'partner').mockReturnValue('Partner');
    spyOn(Trade, 'onConfirmScreen').mockImplementation(() => screen === 'confirm');
    let giving = true;
    const half = { id: SOA_ID.SHIELD_BLACKARM, count: 1, name: 'Broken shield' };
    spyOn(Trade, 'offer').mockResolvedValue(true);
    spyOn(Trade, 'myOffer').mockImplementation(() => giving ? [half] : []);
    spyOn(Trade, 'theirOffer').mockImplementation(() => giving ? [] : [half]);
    spyOn(Trade, 'accept').mockImplementation(async () => { screen = screen === 'offer' ? 'confirm' : 'done'; return true; });
    spyOn(Inventory, 'used').mockReturnValue(1);
    spyOn(Inventory, 'countById').mockImplementation(id => Number(id === half.id && (giving ? screen !== 'done' : screen === 'done')));

    const logs: string[] = [];
    const log = (message: string) => logs.push(message);
    const gave = await runHandoff('give-half', 'blackarm', log);
    [local, partner] = [partner, local];
    giving = false;
    screen = 'closed';
    const took = await step.run(log);
    expect({ gave, took }, logs.join('\n')).toEqual({ gave: true, took: true });
});

const base = { tradeActive: false, partnerNear: true, nowMs: 0, deadlineMs: 90_000, nextRequestAtMs: 0 };

describe('decideOpenTrade', () => {
    test('an open window is done', () => {
        expect(decideOpenTrade({ ...base, tradeActive: true })).toBe('done');
    });

    test('an open window wins over an expired budget', () => {
        expect(decideOpenTrade({ ...base, tradeActive: true, nowMs: 99_000 })).toBe('done');
    });

    // Why: the regression, the giver's next step is a 24-tile round trip to the curator, so the taker's partner walks out of trade range mid-wait and the old code failed the step on a partner that was en route.
    test('a partner out of trade range is waited for, never given up on', () => {
        expect(decideOpenTrade({ ...base, partnerNear: false })).toBe('wait');
    });

    test('a partner out of trade range is never clicked at', () => {
        for (let now = 0; now < 60_000; now += 2_000) {
            expect(decideOpenTrade({ ...base, partnerNear: false, nowMs: now, nextRequestAtMs: 0 })).toBe('wait');
        }
    });

    test('a partner in range is requested when the throttle has elapsed', () => {
        expect(decideOpenTrade({ ...base, nowMs: 5_000, nextRequestAtMs: 5_000 })).toBe('request');
    });

    test('a partner in range is not re-requested inside the throttle', () => {
        expect(decideOpenTrade({ ...base, nowMs: 1_000, nextRequestAtMs: OPEN_REQUEST_EVERY_MS })).toBe('wait');
    });

    // Why: one click and a passive wait is what let a single dropped request cost the attempt.
    test('the request repeats while the partner stays in range', () => {
        let next = 0;
        let sent = 0;
        for (let now = 0; now < 20_000; now += 500) {
            if (decideOpenTrade({ ...base, nowMs: now, nextRequestAtMs: next }) === 'request') {
                sent++;
                next = now + OPEN_REQUEST_EVERY_MS;
            }
        }
        expect(sent).toBeGreaterThan(1);
    });

    test('the budget running out gives up', () => {
        expect(decideOpenTrade({ ...base, nowMs: 90_000 })).toBe('give-up');
        expect(decideOpenTrade({ ...base, nowMs: 90_001, partnerNear: false })).toBe('give-up');
    });
});

test.each([false, true])('an open confirm screen records a certificate only if it left the pack, delivered=%s', async delivered => {
    ArravConfig.gang = 'phoenix';
    ArravConfig.partner = 'Partner';
    ArravHandoffState.gaveCert = false;
    resetGangCache();
    const step = decide(arravSnapshot(SOA_TILE.RENDEZVOUS, SOA_STAGE.PHOENIX_JOINED, [], [[769, 2]]));
    if (step.kind !== 'custom') throw new Error(step.kind);
    let open = true;
    spyOn(Trade, 'active').mockImplementation(() => open);
    spyOn(Trade, 'onConfirmScreen').mockReturnValue(true);
    spyOn(Trade, 'partner').mockReturnValue('Partner');
    spyOn(Trade, 'myOffer').mockReturnValue([{ id: 769, count: 1, name: 'Certificate' }]);
    spyOn(Trade, 'theirOffer').mockReturnValue([]);
    spyOn(Trade, 'accept').mockImplementation(async () => { open = false; return true; });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
    spyOn(Inventory, 'used').mockReturnValue(3);
    spyOn(Inventory, 'countById').mockImplementation(() => open || delivered ? 1 : 2);
    expect(await step.run(() => {})).toBe(delivered);
    expect(ArravHandoffState.gaveCert).toBe(delivered);
});
