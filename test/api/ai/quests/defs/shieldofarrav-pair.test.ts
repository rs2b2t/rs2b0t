import { afterEach, expect, test } from 'bun:test';
import { SOA_TILE } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { decide, resetGangCache } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { ArravHandoffState } from '#/bot/api/ai/quests/defs/shieldofarrav/partner.js';
import { arravSnapshot } from './shieldofarrav-snapshot.fixture.js';

const initial = { ...ArravConfig };
afterEach(() => {
    Object.assign(ArravConfig, initial, { partnerCertificates: undefined, partnerCertTarget: undefined });
    ArravHandoffState.gaveCert = false;
    resetGangCache();
});

function plan(gang: 'phoenix' | 'blackarm', held: number, banked: number, peer?: number, half = false) {
    ArravConfig.gang = gang;
    ArravConfig.partner = 'Partner';
    ArravConfig.partnerStage = gang === 'phoenix' ? 23 : 9;
    ArravConfig.partnerCertificates = peer;
    resetGangCache();
    return decide(arravSnapshot(SOA_TILE.RENDEZVOUS, gang === 'phoenix' ? 9 : 23, [],
        [[769, held], [gang === 'phoenix' ? 763 : 765, Number(half)]], [[769, banked]]));
}

test('Phoenix retrieves the missing certificate before visiting the king', () => {
    expect(plan('phoenix', 1, 1, 0)).toMatchObject({ kind: 'withdraw', items: [{ id: 769 }] });
    expect(plan('phoenix', 2, 0, 0)).toMatchObject({ name: 'give-cert with Partner' });
});

test('a target of one still reserves a certificate for each partner', () => {
    ArravConfig.certTarget = 1;
    expect(plan('phoenix', 1, 0, 0)).toMatchObject({ name: 'search the Phoenix hideout chest' });
});

test('a restarted supplier takes its certificate even if it has fetched another half', () => {
    expect(plan('blackarm', 0, 0, 2, true)).toMatchObject({ name: 'take-cert with Partner' });
    expect(plan('blackarm', 0, 0, 2)).toMatchObject({ name: 'take-cert with Partner' });
    ArravConfig.partnerCertTarget = 6;
    expect(plan('blackarm', 0, 0, 2, true)).toMatchObject({ name: 'give-half with Partner' });
});

test('both accounts can redeem after a restart with one certificate each', () => {
    for (const gang of ['phoenix', 'blackarm'] as const) {
        expect(plan(gang, 1, 0, 1, true)).toMatchObject({ name: 'claim the reward from King Roald' });
    }
});

test('a paid Phoenix can redeem with a spare half after the peer leaves', () => {
    ArravHandoffState.gaveCert = true;
    expect(plan('phoenix', 1, 0, undefined, true)).toMatchObject({ name: 'claim the reward from King Roald' });
});

test('a preexisting Black Arm certificate does not strand a Phoenix without a half', () => {
    expect(plan('blackarm', 1, 0, 0)).toMatchObject({ name: 'search the Black Arm cupboard' });
    expect(plan('blackarm', 1, 0, 0, true)).toMatchObject({ name: 'give-half with Partner' });
});

test('a certificate does not bypass the crossbow task or the required key trade', () => {
    ArravConfig.partner = 'Partner';
    ArravConfig.gang = 'blackarm';
    resetGangCache();
    expect(decide(arravSnapshot(SOA_TILE.RENDEZVOUS, 22, [], [[769, 1], [759, 1]])))
        .toMatchObject({ name: 'steal two crossbows from the weapon store' });
    ArravConfig.gang = 'phoenix';
    ArravConfig.partnerStage = 22;
    ArravConfig.partnerCertificates = 1;
    resetGangCache();
    expect(decide(arravSnapshot(SOA_TILE.RENDEZVOUS, 9, [], [[769, 1], [759, 1]])))
        .toMatchObject({ name: 'give-key with Partner' });
});

test('a Phoenix with a certificate waits for Black Arm to reach the key task', () => {
    ArravConfig.gang = 'phoenix';
    ArravConfig.partner = 'Partner';
    ArravConfig.partnerStage = 21;
    ArravConfig.partnerCertificates = 1;
    resetGangCache();
    expect(decide(arravSnapshot(SOA_TILE.RENDEZVOUS, 9, [], [[769, 1]]))).toMatchObject({ kind: 'wait', cooperative: true });
});

test('after receiving the certificate, Black Arm can redeem when the minter leaves', () => {
    expect(plan('blackarm', 1, 0, undefined, true)).toMatchObject({ name: 'claim the reward from King Roald' });
});

test('a volunteer keeps its own reward while waiting for a reciprocal match', () => {
    ArravConfig.awaitingReplacement = true;
    try {
        expect(plan('blackarm', 1, 0)).toMatchObject({ kind: 'wait', cooperative: true });
        expect(plan('phoenix', 2, 0)).toMatchObject({ kind: 'wait', cooperative: true });
    } finally { ArravConfig.awaitingReplacement = false; }
});

test('a Black Arm helper that already sent its half waits for minting instead of returning to the cupboard', () => {
    ArravHandoffState.halvesGiven = 1;
    try {
        expect(plan('blackarm', 1, 0, 0)).toMatchObject({ kind: 'wait', cooperative: true });
        expect(plan('blackarm', 1, 0, 2)).toMatchObject({ name: 'claim the reward from King Roald' });
    } finally { ArravHandoffState.halvesGiven = 0; }
});
