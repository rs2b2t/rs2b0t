import { afterEach, describe, expect, test } from 'bun:test';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { ArravHandoffState } from '#/bot/api/ai/quests/defs/shieldofarrav/partner.js';
import { HeroHandoffState } from '#/bot/api/ai/quests/defs/heroquest/partner.js';
import { HeroConfig } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { QuestPartnerships, establishedQuestGang, type PartnershipChannel } from '#/bot/scripts/AIOQuester/QuestPartnerships.js';
import type { PartnershipSnapshot, PartnerQuest } from '#/bot/scripts/AIOQuester/partnerships.js';

const running: QuestPartnerships[] = [];
afterEach(() => {
    for (const bot of running.splice(0)) bot.stop();
    ArravConfig.partner = '';
    HeroConfig.partner = '';
    ArravHandoffState.halvesGiven = 0;
    ArravHandoffState.gaveCert = false;
    HeroHandoffState.gaveKey = false;
    HeroHandoffState.lureFailures = 0;
});

function clients(activeQuest: PartnerQuest = 'blackarmgang') {
    const channels = new Set<PartnershipChannel>();
    const factory = (): PartnershipChannel => {
        const channel: PartnershipChannel = {
            onmessage: null,
            postMessage(message) { for (const other of channels) if (other !== channel) other.onmessage?.(new MessageEvent('message', { data: structuredClone(message) })); },
            close() { channels.delete(channel); }
        };
        channels.add(channel);
        return channel;
    };
    const states: PartnershipSnapshot[] = [
        { name: 'Phoenix', gang: 'phoenix', world: '1', available: true, tradeActive: false, activeQuest, quests: { blackarmgang: { eligible: true, stage: 9 }, hero: { eligible: true, stage: 4 } } },
        { name: 'Black arm', gang: 'blackarm', world: '1', available: true, tradeActive: false, activeQuest, quests: { blackarmgang: { eligible: true, stage: 22, hasKey: true }, hero: { eligible: true, stage: 11, hasKey: true } } }
    ];
    const bots = states.map((_, i) => new QuestPartnerships({ read: () => states[i] }, { channelFactory: factory }));
    running.push(...bots);
    const refresh = () => { for (let n = 0; n < 5; n++) for (const bot of bots) bot.refresh(); };
    for (const bot of bots) bot.start();
    refresh();
    return { bots, states, refresh };
}

describe('quest partnership lifecycle', () => {
    test('handoff evidence includes only the current match and drops its location on pause', () => {
        const { bots, states, refresh } = clients('hero');
        const tile = { x: 2770, z: 3190, level: 0 };
        states[1].tile = tile;
        refresh();
        expect(bots[0].evidence('hero')).toEqual({ name: 'Black arm', matched: true, stage: 11, hasKey: true, tile });
        expect(bots[0].evidence('doric')).toBeUndefined();
        bots[1].pause();
        refresh();
        expect(bots[0].evidence('hero')).toEqual({ name: null, matched: false });
    });

    test('separate desktop walls share stage and key changes without a browser channel', async () => {
        const peers = new Map<string, { message: unknown; seen: number }>();
        let now = 0;
        const states: PartnershipSnapshot[] = [
            { name: 'New York', gang: 'phoenix', world: '10', available: true, tradeActive: false, activeQuest: 'blackarmgang', quests: { blackarmgang: { eligible: true, stage: 9 } } },
            { name: 'jive0020', gang: 'blackarm', world: '10', available: true, tradeActive: false, activeQuest: 'blackarmgang', quests: { blackarmgang: { eligible: true, stage: 22, hasKey: false } } }
        ];
        const bots = states.map((state, i) => new QuestPartnerships({ read: () => state, arravPartner: states[1 - i].name }, {
            now: () => now, channelFactory: () => null,
            exchange: async message => {
                if (message?.available) peers.set(state.name, { message, seen: now });
                else peers.delete(state.name);
                return [...peers.values()];
            }
        }));
        running.push(...bots);
        for (const bot of bots) bot.start();
        const tick = async () => {
            now += 1000;
            for (const bot of bots) bot.refresh();
            await Promise.resolve();
        };
        for (let i = 0; i < 5; i++) await tick();
        expect(bots[0].peer('blackarmgang')?.quests.blackarmgang).toMatchObject({ stage: 22, hasKey: false });
        states[1].quests.blackarmgang!.hasKey = true;
        await tick();
        await tick();
        expect(bots[0].peer('blackarmgang')?.quests.blackarmgang?.hasKey).toBe(true);
        bots[1].pause();
        await tick();
        expect(bots[0].waitingForPartner('blackarmgang')).toBe(false);
        expect(bots[0].partner('blackarmgang')).toBe('jive0020');
    });

    test('publishes automatic partners into the existing quest configs', () => {
        const { bots, states, refresh } = clients();
        bots[0].refresh();
        expect(ArravConfig.partner).toBe('Black arm');
        expect(ArravConfig.partnerStage).toBe(22);
        expect(ArravConfig.partnerHasKey).toBe(true);
        expect(bots[0].waitingForPartner('blackarmgang')).toBe(true);
        expect(bots[0].waitingForPartner('demon')).toBe(false);
        for (const state of states) state.activeQuest = 'hero';
        refresh();
        bots[0].refresh();
        expect(HeroConfig.partner).toBe('Black arm');
        expect(HeroConfig.partnerStage).toBe(11);
        expect(HeroConfig.partnerHasKey).toBe(true);
    });

    test('a live peer on another quest does not suppress failure recovery', () => {
        const { bots, states, refresh } = clients();
        states[1].activeQuest = 'cook';
        refresh();
        expect(bots[0].hasLivePartner('blackarmgang')).toBe(false);
        expect(bots[0].waitingForPartner('blackarmgang')).toBe(false);
    });

    test('pause releases the pair and resume rediscovers the running peer', () => {
        const { bots, refresh } = clients();
        bots[1].pause();
        bots[0].refresh();
        expect(bots[0].partner('blackarmgang')).toBe('');
        expect(bots[0].waitingForPartner('blackarmgang')).toBe(false);
        bots[1].resume();
        refresh();
        expect(bots[0].partner('blackarmgang')).toBe('Black arm');
    });

    test('preserves handoff debt across a pause but clears it for a new counterpart', () => {
        const { bots, states, refresh } = clients();
        ArravHandoffState.halvesGiven = 1;
        ArravHandoffState.gaveCert = true;
        bots[1].pause();
        bots[0].refresh();
        bots[1].resume();
        refresh();
        expect(ArravHandoffState.halvesGiven).toBe(1);
        states[1].name = 'New rival';
        refresh();
        expect(ArravHandoffState.halvesGiven).toBe(0);
        expect(ArravHandoffState.gaveCert).toBe(false);
    });

    test('a different Hero counterpart resets the spare key handoff', () => {
        const { states, refresh } = clients('hero');
        HeroHandoffState.gaveKey = true;
        states[1].name = 'New rival';
        refresh();
        expect(HeroHandoffState.gaveKey).toBe(false);
    });

    test('stop immediately releases a peer without waiting for expiry', () => {
        const { bots } = clients();
        bots[1].stop();
        bots[0].refresh();
        expect(bots[0].partner('blackarmgang')).toBe('');
        expect(bots[0].waitingForPartner('blackarmgang')).toBe(false);
    });

    test('manual settings work when BroadcastChannel is unavailable', () => {
        const bot = new QuestPartnerships({ arravPartner: ' Named friend ', heroPartner: 'Hero friend', read: () => ({
            name: 'Phoenix', gang: 'phoenix', world: '1', available: true, tradeActive: false, activeQuest: null, quests: {}
        }) }, { channelFactory: () => null });
        running.push(bot);
        bot.start();
        expect(ArravConfig.partner).toBe('Named friend');
        expect(HeroConfig.partner).toBe('Hero friend');
        expect(bot.waitingForPartner('blackarmgang')).toBe(false);
    });
});

describe('established gang inference', () => {
    test('uses the observed branch without guessing from early or complete journals', () => {
        for (const [id, stage, gang] of [
            ['blackarmgang', 9, 'phoenix'], ['blackarmgang', 22, 'blackarm'], ['blackarmgang', 23, 'blackarm'],
            ['hero', 4, 'phoenix'], ['hero', 11, 'blackarm'], ['blackarmgang', 4, null],
            ['blackarmgang', 30, null], ['hero', 1, null], ['hero', 14, null]
        ] as const) expect(establishedQuestGang(id, stage)).toBe(gang);
    });
});

test('a shield trade reserves the pair through disconnects and restarts until the certificate is delivered', () => {
    const data = new Map<string, string>();
    const store = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem(key: string, value: string) { data.set(key, value); },
        removeItem(key: string) { data.delete(key); }
    };
    const { bots, states } = clients();
    bots[0].refresh();
    expect(ArravConfig.partner).toBe('Black arm');
    const launch = (arravPartner = '') => {
        const bot = new QuestPartnerships({ read: () => states[0], arravPartner }, { channelFactory: () => null, store });
        running.push(bot);
        bot.start();
        return bot;
    };
    const first = launch();
    first.recordArravHandoff('Black arm', 'take-half');
    first.refresh();
    expect(ArravConfig.partner).toBe('Black arm');
    expect(first.waitingForPartner('blackarmgang')).toBe(false);
    first.stop();
    const resumed = launch();
    expect(resumed.partner('blackarmgang')).toBe('Black arm');
    expect(ArravHandoffState.gaveCert).toBe(false);
    resumed.recordArravHandoff('Black arm', 'give-cert');
    resumed.stop();
    ArravHandoffState.gaveCert = false;
    const paid = launch();
    expect(ArravHandoffState.gaveCert).toBe(true);
    expect(launch('Other').partner('blackarmgang')).toBe('Other');
    expect(ArravHandoffState.gaveCert).toBe(false);
    paid.completeArrav();
    expect(launch().partner('blackarmgang')).toBe('');
});


test('a named partner already on Heroes is visible in the stalled Arrav report', () => {
    const { bots, states, refresh } = clients();
    bots[0].recordArravHandoff('Black arm', 'give-key');
    states[1].activeQuest = 'hero';
    refresh();
    expect(bots[0].waitingForPartner('blackarmgang')).toBe(false);
    expect(bots[0].evidence('blackarmgang')).toMatchObject({ name: 'Black arm', matched: false, activeQuest: 'hero' });
});

test('a blocked manual partner yields only the stuck quest to an available same-world replacement', () => {
    const { bots, states, refresh } = clients();
    bots[0].recordArravHandoff('Former', 'give-key');
    refresh();
    expect(bots[0].partner('blackarmgang')).toBe('Former');
    expect(bots[0].seek('blackarmgang')).toBe(true);
    refresh();
    expect(bots[0].partner('blackarmgang')).toBe('Black arm');
    expect(bots[0].seek('blackarmgang')).toBe(false);
    states[0].activeQuest = 'cook';
    refresh();
    expect(bots[0].seek('cook')).toBe(false);
});

test.each(['phoenix', 'blackarm'] as const)('a paid %s can help an extra waiting rival before redeeming', gang => {
    const rival = gang === 'phoenix' ? 'blackarm' : 'phoenix';
    const state: PartnershipSnapshot = {
        name: 'Helper', gang, world: '1', available: true, tradeActive: false, activeQuest: 'blackarmgang',
        quests: { blackarmgang: { eligible: true, stage: gang === 'phoenix' ? 9 : 23, certificates: 1 } }
    };
    const waiting: PartnershipSnapshot = {
        name: 'Waiting', gang: rival, world: '1', available: true, tradeActive: false, activeQuest: null,
        quests: { blackarmgang: { eligible: false, seeking: true, stage: rival === 'phoenix' ? 9 : 22, certificates: 0 } }
    };
    let now = 0;
    const channels = new Set<PartnershipChannel>();
    const channelFactory = (): PartnershipChannel => {
        const channel: PartnershipChannel = {
            onmessage: null,
            postMessage(message) { for (const c of channels) if (c !== channel) c.onmessage?.(new MessageEvent('message', { data: message })); },
            close() { channels.delete(channel); }
        };
        channels.add(channel);
        return channel;
    };
    const deps = { now: () => now, channelFactory };
    const helper = new QuestPartnerships({ arravPartner: 'Original', read: () => state }, deps);
    const extra = new QuestPartnerships({ read: () => waiting }, deps);
    running.push(helper, extra);
    helper.start();
    extra.start();
    helper.refresh();
    helper.recordArravHandoff('Original', gang === 'phoenix' ? 'give-key' : 'give-half');
    helper.refresh();
    expect(helper.partner('blackarmgang')).toBe('Original');
    helper.recordArravHandoff('Original', gang === 'phoenix' ? 'give-cert' : 'take-cert');
    helper.refresh();
    expect(ArravConfig.awaitingReplacement).toBe(true);
    extra.refresh();
    helper.refresh();
    expect(extra.invited('blackarmgang')).toBe(true);
    waiting.activeQuest = 'blackarmgang';
    waiting.quests.blackarmgang!.eligible = true;
    extra.refresh();
    helper.refresh();
    expect(helper.peer('blackarmgang')?.name).toBe('Waiting');
    expect(ArravConfig.awaitingReplacement).toBe(false);
    expect(ArravHandoffState.gaveCert).toBe(false);
    extra.pause();
    now += 30_000;
    helper.refresh();
    expect(helper.partner('blackarmgang')).toBe('Original');
    expect(ArravHandoffState.gaveCert).toBe(gang === 'phoenix');
});

test('a replacement survives restart until the user chooses a different partner', () => {
    const data = new Map<string, string>();
    const store = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem(key: string, value: string) { data.set(key, value); },
        removeItem(key: string) { data.delete(key); }
    };
    const state: PartnershipSnapshot = { name: 'Arizona', gang: 'blackarm', world: '10', activeQuest: 'blackarmgang',
        available: true, tradeActive: false, quests: { blackarmgang: { eligible: true, stage: 23 } } };
    const launch = (arravPartner: string) => {
        const bot = new QuestPartnerships({ read: () => state, arravPartner }, { store, channelFactory: () => null });
        running.push(bot);
        bot.start();
        return bot;
    };
    const bot = launch('Alaska');
    bot.recordArravHandoff('Replacement', 'give-half');
    bot.stop();
    const resumed = launch('Alaska');
    expect(resumed.partner('blackarmgang')).toBe('Replacement');
    expect(ArravHandoffState.halvesGiven).toBe(1);
    resumed.stop();
    expect(launch('New assignment').partner('blackarmgang')).toBe('New assignment');
});

test('opening a search after receiving a half cannot turn the minter into a solo quester', () => {
    const { bots } = clients();
    bots[0].recordArravHandoff('Black arm', 'take-half');
    bots[1].pause();
    bots[0].refresh();
    expect(bots[0].seek('blackarmgang')).toBe(true);
    bots[0].refresh();
    expect(ArravConfig.awaitingReplacement).toBe(true);
});
