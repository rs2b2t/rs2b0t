import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { QUESTS } from '#/bot/api/ai/quests/data/quests.js';
import { QUEST_DEFS, defById } from '#/bot/api/ai/quests/defs/index.js';
import { SOA_ID } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { ArravConfig, resolveGang } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { decide, resetGangCache, shieldofarrav } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/journal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Game } from '#/bot/api/game/Game.js';

const VARROCK = { x: 3210, z: 3490, level: 0 };

function snap(over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stage = over.stage ?? SOA_STAGE.NOT_STARTED;
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: new Map(),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        bank: new Map(),
        bankIds: new Map(),
        bankKnown: true,
        tile: VARROCK as QuestSnapshot['tile'],
        freeSlots: 20,
        stage,
        progress: { stage, flags: new Set() },
        ...over
    };
}

function withGang(gang: 'phoenix' | 'blackarm'): void {
    ArravConfig.gang = gang;
    resetGangCache();
}

afterEach(() => {
    ArravConfig.gang = 'random';
    ArravConfig.partner = '';
    ArravConfig.partnerStage = undefined;
    ArravConfig.partnerHasKey = undefined;
    ArravConfig.certTarget = 2;
    resetGangCache();
});

describe('shield of arrav decide', () => {
    test('an unloaded journal waits rather than restarting a finished quest', () => {
        expect(decide(snap({ journal: 'unknown' }))).toMatchObject({ kind: 'wait' });
    });

    test('a green journal is done', () => {
        expect(decide(snap({ journal: 'complete' }))).toMatchObject({ kind: 'done' });
    });

    test('an unreadable stage waits', () => {
        expect(decide(snap({ stage: undefined, progress: undefined }))).toMatchObject({ kind: 'wait' });
    });

    // Why: ownsInventory skips the engine's provisioning, so nothing else opens a booth and a banked certificate or key stays invisible.
    test('an unread bank is scanned before anything else is decided', () => {
        withGang('phoenix');
        expect(decide(snap({ bankKnown: false }))).toMatchObject({ kind: 'scanBank' });
    });

    test('the scan happens once — a read bank falls straight through to the quest', () => {
        withGang('phoenix');
        expect(decide(snap({ bankKnown: true })).kind).not.toBe('scanBank');
    });

    test('a held certificate outranks every gang leg', () => {
        withGang('phoenix');
        const s = snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.CERTIFICATE, 1]])
        });
        expect(decide(s)).toMatchObject({ kind: 'custom' });
    });

    test('both halves outrank a partner handoff', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Someone';
        const s = snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1], [SOA_ID.SHIELD_BLACKARM, 1]])
        });
        expect(decide(s)).toMatchObject({ kind: 'custom' });
    });

    test('stage 22 uses available supplies before requesting the key from Kansas', () => {
        withGang('blackarm');
        ArravConfig.partner = 'Kansas';
        const stage = SOA_STAGE.KATRINE_TASK;
        expect(decide(snap({ stage, bankIds: new Map([[SOA_ID.STORE_KEY, 1]]) }))).toMatchObject({ kind: 'withdraw', items: [{ id: SOA_ID.STORE_KEY }] });
        expect(decide(snap({ stage, invIds: new Map([[SOA_ID.CROSSBOW, 2]]) }))).toMatchObject({ name: 'hand the crossbows to Katrine' });
        expect(decide(snap({ stage }))).toMatchObject({ name: 'take-key with Kansas', handoffAt: { x: 3253, z: 3420 } });
    });

    test('a handoff outranks the gang leg', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Someone';
        const s = snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.STORE_KEY, 1]])
        });
        expect(decide(s)).toMatchObject({ kind: 'custom', cooperative: true });
    });

    test('a waiting Black Arm partner gets the banked key before Phoenix waits for its half', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Fally Market';
        ArravConfig.partnerStage = SOA_STAGE.KATRINE_TASK;
        const step = decide(snap({ stage: SOA_STAGE.PHOENIX_JOINED,
            invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]]), bankIds: new Map([[SOA_ID.STORE_KEY, 1]]) }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: SOA_ID.STORE_KEY, qty: 1 }] });
    });

    test('a missing key is reissued before Phoenix waits for the blocked partner half', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Fally Market';
        ArravConfig.partnerStage = SOA_STAGE.KATRINE_TASK;
        const step = decide(snap({ stage: SOA_STAGE.PHOENIX_JOINED, invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]]) }));
        expect(step).toMatchObject({ kind: 'custom', name: 'recover the Phoenix weapon-store key' });
    });

    test.each([false, true])('a partner carrying its key avoids another key trip or offer when Phoenix holds a spare: %s', hasSpare => {
        withGang('phoenix');
        ArravConfig.partner = 'Fally Market';
        ArravConfig.partnerStage = SOA_STAGE.KATRINE_TASK;
        ArravConfig.partnerHasKey = true;
        const ids: [number, number][] = [[SOA_ID.SHIELD_PHOENIX, 1]];
        if (hasSpare) ids.push([SOA_ID.STORE_KEY, 1]);
        expect(decide(snap({ stage: SOA_STAGE.PHOENIX_JOINED, invIds: new Map(ids) })))
            .toMatchObject({ kind: 'custom', name: 'take-half with Fally Market' });
    });

    test('a partner past the weapon-store task does not trigger spare-key recovery', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Fally Market';
        ArravConfig.partnerStage = SOA_STAGE.BLACKARM_JOINED;
        const step = decide(snap({ stage: SOA_STAGE.PHOENIX_JOINED, invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]]) }));
        expect(step).toMatchObject({ kind: 'custom', name: 'take-half with Fally Market' });
    });

    test('the phoenix setting runs the phoenix leg', () => {
        withGang('phoenix');
        expect(decide(snap())).toMatchObject({ kind: 'custom' });
    });

    test('the black arm setting runs the black arm leg', () => {
        withGang('blackarm');
        expect(decide(snap())).toMatchObject({ kind: 'custom' });
    });

    // Why: the other gang's half sits behind a door only its own members open, and joining one gang makes the other refuse you, so a solo account has no route to the pair.
    test('a partnerless phoenix member holding its half parks with the reason', () => {
        withGang('phoenix');
        const step = decide(snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]])
        }));
        expect(step.kind).toBe('wait');
        expect((step as { reason: string }).reason).toContain('partner');
    });

    test('a partnerless black arm member parks the same way', () => {
        withGang('blackarm');
        const step = decide(snap({
            stage: SOA_STAGE.BLACKARM_JOINED,
            progress: { stage: SOA_STAGE.BLACKARM_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.SHIELD_BLACKARM, 1]])
        }));
        expect(step.kind).toBe('wait');
        expect((step as { reason: string }).reason).toContain('partner');
    });

    // Why: the banked half is what the sweep took, and the chest reads the bank, so a search can never land it again.
    test('a partnerless member recovers a banked half before it parks on it', () => {
        withGang('phoenix');
        const step = decide(snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            bankIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]])
        }));
        expect(step).toMatchObject({ kind: 'withdraw' });
        expect((step as { items: { id: number }[] }).items[0].id).toBe(SOA_ID.SHIELD_PHOENIX);
    });

    test('a banked certificate is worth a solo run, so it redeems instead of parking', () => {
        withGang('phoenix');
        const step = decide(snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]]),
            bankIds: new Map([[SOA_ID.CERTIFICATE, 1]])
        }));
        expect(step).toMatchObject({ kind: 'withdraw' });
    });

    // Why: King Roald tells anybody who has joined neither gang that the name on the certificate isn't theirs.
    for (const [gang, stage, name] of [
        ['phoenix', SOA_STAGE.NOT_STARTED, 'ask Reldo for a quest'],
        ['phoenix', SOA_STAGE.KILL_JONNY, 'kill Jonny the beard for the report'],
        ['blackarm', SOA_STAGE.TRAMP_TOLD, 'ask Katrine to join the Black Arm Gang']
    ] as const) {
        test(`a certificate is kept until the ${gang} path has joined its gang, stage ${stage}`, () => {
            withGang(gang);
            const certificate = new Map([[SOA_ID.CERTIFICATE, 1]]);
            expect(decide(snap({ stage, invIds: certificate }))).toMatchObject({ kind: 'custom', name });
            expect(decide(snap({ stage, bankIds: certificate }))).toMatchObject({ kind: 'custom', name });
        });
    }

    test('chance leaves the gang to Phoenix when a certificate is all the help there is', () => {
        const name = [...'abcdefgh'].find(candidate => resolveGang('random', candidate) === 'blackarm')!;
        const named = spyOn(Game, 'myName').mockReturnValue(name);
        const withCertificate = (stage: number) => snap({ stage, bankIds: new Map([[SOA_ID.CERTIFICATE, 1]]) });
        try {
            expect(decide(snap())).toMatchObject({ name: 'ask the Tramp about the alley' });
            expect(decide(withCertificate(SOA_STAGE.NOT_STARTED))).toMatchObject({ name: 'ask Reldo for a quest' });
            expect(decide(withCertificate(SOA_STAGE.TRAMP_TOLD))).toMatchObject({ name: 'ask Katrine to join the Black Arm Gang' });
            ArravConfig.partner = 'Someone';
            expect(decide(withCertificate(SOA_STAGE.NOT_STARTED))).toMatchObject({ name: 'ask the Tramp about the alley' });
            ArravConfig.partner = '';
            withGang('blackarm');
            expect(decide(withCertificate(SOA_STAGE.NOT_STARTED))).toMatchObject({ name: 'ask the Tramp about the alley' });
        } finally {
            named.mockRestore();
        }
    });

    test('a configured partner keeps the gang leg running', () => {
        withGang('phoenix');
        ArravConfig.partner = 'Someone';
        const step = decide(snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() },
            invIds: new Map([[SOA_ID.SHIELD_PHOENIX, 1]])
        }));
        expect(step).toMatchObject({ kind: 'custom' });
    });

    // Why: the half is work a later paired run needs, so the park waits until the pack holds it.
    test('a partnerless member empty handed still fetches its own half', () => {
        withGang('phoenix');
        const step = decide(snap({
            stage: SOA_STAGE.PHOENIX_JOINED,
            progress: { stage: SOA_STAGE.PHOENIX_JOINED, flags: new Set() }
        }));
        expect(step).toMatchObject({ kind: 'custom', name: 'search the Phoenix hideout chest' });
    });

    test('the module is registered and reachable by id', () => {
        expect(QUEST_DEFS).toContain(shieldofarrav);
        expect(defById('blackarmgang')).toBe(shieldofarrav);
    });

    test('the record it claims is the one in the data table', () => {
        expect(shieldofarrav.record).toBe(QUESTS.find(r => r.id === 'blackarmgang')!);
        expect(shieldofarrav.record.name).toBe('Shield of Arrav');
        expect(shieldofarrav.record.questPoints).toBe(1);
    });

    test('the module owns its inventory and keeps coins for the bribe', () => {
        expect(shieldofarrav.ownsInventory).toBe(true);
        expect(shieldofarrav.tools).toContain('coins');
    });

    test('every acquirable record item has a gather entry', () => {
        for (const item of shieldofarrav.record.items) {
            if (item.kind === 'acquirable') {
                expect(shieldofarrav.gather?.[item.name.toLowerCase()]).toBeDefined();
            }
        }
    });

    test('a partnerless account is warned before it starts, not after it parks', () => {
        ArravConfig.partner = '';
        expect(shieldofarrav.warnReadiness?.()).toContain('partner');
        ArravConfig.partner = 'Someone';
        expect(shieldofarrav.warnReadiness?.()).toBeNull();
    });

    test('the hops cover the hideout, which nothing walks into', () => {
        expect(shieldofarrav.hops?.length).toBeGreaterThan(0);
        expect(shieldofarrav.hops?.some(h => h.arrive.z > 6400)).toBe(true);
        expect(shieldofarrav.hops?.some(h => h.stand.z > 6400)).toBe(true);
    });
});
