import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestPartnerships, type PartnershipChannel } from '#/bot/scripts/AIOQuester/QuestPartnerships.js';
import type { PartnershipMember } from '#/bot/scripts/AIOQuester/partnerships.js';
import { SOA_ID, SOA_TILE } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { ArravConfig, type ArravGang } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { HeroConfig } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { decide, resetGangCache } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/journal.js';
import { ArravHandoffState } from '#/bot/api/ai/quests/defs/shieldofarrav/partner.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { arravSnapshot } from '../../api/ai/quests/defs/shieldofarrav-snapshot.fixture.js';

const running: QuestPartnerships[] = [];
afterEach(() => {
    for (const bot of running.splice(0)) bot.stop();
    Object.assign(ArravConfig, { gang: 'random', partner: '', partnerStage: undefined, partnerHasKey: undefined });
    HeroConfig.partner = '';
    Object.assign(ArravHandoffState, { halvesGiven: 0, gaveCert: false });
    resetGangCache();
});

/** One account that names `Old Friend` in its settings, and a channel other accounts can speak on. */
function namedPair(gang: ArravGang, stage: number) {
    let channel: PartnershipChannel | undefined;
    const logs: string[] = [];
    const bot = new QuestPartnerships({
        arravPartner: 'Old Friend', heroPartner: 'Old Friend', log: message => logs.push(message),
        read: () => ({ name: 'Waiting', gang, world: '1', available: true, tradeActive: false, activeQuest: 'blackarmgang', quests: { blackarmgang: { eligible: true, stage } } })
    }, { channelFactory: () => (channel = { onmessage: null, postMessage() {}, close() {} }) });
    running.push(bot);
    bot.start();
    ArravConfig.gang = gang;
    const hear = (member: Partial<PartnershipMember>, session = 'other'): void => {
        channel?.onmessage?.(new MessageEvent('message', { data: {
            name: 'old_friend', gang: null, world: '1', available: true, tradeActive: false, activeQuest: 'cook', quests: {},
            session, startedAt: 0, claims: {}, overrides: {}, ...member
        } }));
        bot.refresh();
    };
    return { bot, logs, hear };
}

const FINISHED = { quests: { blackarmgang: { eligible: false, complete: true } } };

describe('a named Shield of Arrav partner that has completed the quest', () => {
    test('a Black Arm account takes its banked certificate instead of offering its half to nobody', () => {
        const { bot, logs, hear } = namedPair('blackarm', SOA_STAGE.BLACKARM_JOINED);
        const snap = arravSnapshot(SOA_TILE.RENDEZVOUS, SOA_STAGE.BLACKARM_JOINED, [], [[SOA_ID.SHIELD_BLACKARM, 1]], [[SOA_ID.CERTIFICATE, 1]]);
        hear({ gang: 'phoenix', activeQuest: 'blackarmgang', claims: { blackarmgang: sessionOf(bot) }, quests: { blackarmgang: { eligible: true, stage: SOA_STAGE.PHOENIX_JOINED, certificates: 0 } } });
        expect(decide(snap)).toMatchObject({ kind: 'custom', name: 'give-half with Old Friend' });
        hear(FINISHED);
        expect(ArravConfig.partner).toBe('');
        expect(decide(snap)).toMatchObject({ kind: 'withdraw', items: [{ id: SOA_ID.CERTIFICATE, qty: 1 }] });
        expect(logs.at(-1)).toContain('the named partner has completed the quest');
    });

    test('a Phoenix account takes the one certificate it has below the stockpile target', () => {
        const { hear } = namedPair('phoenix', SOA_STAGE.PHOENIX_JOINED);
        const snap = arravSnapshot(SOA_TILE.RENDEZVOUS, SOA_STAGE.PHOENIX_JOINED, [], [[SOA_ID.SHIELD_PHOENIX, 1]], [[SOA_ID.CERTIFICATE, 1]]);
        expect(decide(snap)).toMatchObject({ kind: 'custom', name: 'take-half with Old Friend' });
        hear(FINISHED);
        expect(decide(snap)).toMatchObject({ kind: 'withdraw', items: [{ id: SOA_ID.CERTIFICATE, qty: 1 }] });
    });

    test('without a certificate the account says why it stands still', () => {
        const { hear } = namedPair('blackarm', SOA_STAGE.BLACKARM_JOINED);
        hear(FINISHED);
        const step = decide(arravSnapshot(SOA_TILE.RENDEZVOUS, SOA_STAGE.BLACKARM_JOINED, [], [[SOA_ID.SHIELD_BLACKARM, 1]]));
        expect(step.kind === 'wait' && step.reason).toContain('no partner');
    });

    test('it pairs with a running account of the other gang after that', () => {
        const { bot, hear } = namedPair('blackarm', SOA_STAGE.BLACKARM_JOINED);
        const stranger = { name: 'Stranger', gang: 'phoenix' as const, activeQuest: 'blackarmgang', quests: { blackarmgang: { eligible: true, stage: SOA_STAGE.PHOENIX_JOINED } }, claims: { blackarmgang: '' } };
        hear(stranger, 'stranger');
        expect(bot.partner('blackarmgang')).toBe('Old Friend');
        hear(FINISHED);
        hear({ ...stranger, claims: { blackarmgang: sessionOf(bot) } } as Partial<PartnershipMember>, 'stranger');
        expect(bot.partner('blackarmgang')).toBe('Stranger');
    });

    test('a partner still on the quest, and a finished stranger, change nothing', () => {
        const { hear } = namedPair('blackarm', SOA_STAGE.BLACKARM_JOINED);
        hear({ quests: { blackarmgang: { eligible: false, complete: false } } });
        hear({ ...FINISHED, name: 'Someone else' }, 'stranger');
        expect(ArravConfig.partner).toBe('Old Friend');
    });

    test('the Heroes Quest partner keeps its name', () => {
        const { hear } = namedPair('blackarm', SOA_STAGE.BLACKARM_JOINED);
        hear({ quests: { blackarmgang: { eligible: false, complete: true }, hero: { eligible: false, complete: true } } });
        expect(HeroConfig.partner).toBe('Old Friend');
    });
});

/** The coordinator's own session id, which a counterpart claims. */
function sessionOf(bot: QuestPartnerships): string {
    return (bot as unknown as { coordinator: { session: string } }).coordinator.session;
}

test('the quest tab is what tells the other accounts that the quest is complete', () => {
    const status = spyOn(Quests, 'status').mockImplementation(name => name === 'Shield of Arrav' ? 'complete' : 'inProgress');
    try {
        const { quests } = new AIOQuester().partnershipSnapshot();
        expect(quests.blackarmgang?.complete).toBe(true);
        expect(quests.hero?.complete).toBe(false);
    } finally {
        status.mockRestore();
    }
});
