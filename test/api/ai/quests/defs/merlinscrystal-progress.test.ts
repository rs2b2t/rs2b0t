import { expect, test } from 'bun:test';
import { decide, merlinscrystal } from '#/bot/api/ai/quests/defs/merlinscrystal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

function snapshot(stage?: number): QuestSnapshot {
    return { journal: 'inProgress', stage, inv: new Map([['bat bones', 1], ['lit black candle', 1]]), worn: new Set(), noProgress: 0, bankCoins: 0, bankKnown: true, bank: new Map() };
}

for (const [stage, text] of [
    [0, '@dbl@I can start this quest by speaking to @dre@King Arthur'],
    [1, '@dbl@I should ask the @dre@other Knights@dbl@ if they have any @dre@advice'],
    [2, '@dre@Gawain@dbl@ think this was the work of @dre@Morgan Le Faye|@dbl@who lives in an @dre@impenetrable fortress'],
    [3, '@dbl@There might be a way to enter with a @dre@delivery by sea@dbl@...'],
    [4, '@str@In return for sparing her son, Morgan Le Faye told me|@str@how I could break the spell that had imprisoned Merlin.|@dbl@I need to summon the spirit @dre@Thrantax'],
    [5, '@str@I need to summon the spirit Thrantax|@str@I summoned the Spirit Thrantax and forced him to aid me'],
    [6, '@str@I summoned the Spirit Thrantax|@str@I freed Merlin by shattering the Crystal that trapped him'],
    [7, '@str@I freed Merlin by shattering the Crystal|@red@QUEST COMPLETE!'],
    [undefined, '']
] as const) {
    test(`Merlin reads journal stage ${stage}`, async () => {
        const restores = [
            stubProps(Quests, { status: () => 'inProgress', journal: async () => [text] }),
            stubProps(reader, { modals: () => ({ main: -1, chat: -1, side: -1 }) })
        ];
        try {
            expect(merlinscrystal.readStage).toBeDefined();
            expect(await merlinscrystal.readStage?.()).toBe(stage);
        } finally {
            for (const restore of restores.reverse()) restore();
        }
    });
}

for (const stage of [1, 2, 3]) {
    test(`Merlin stage ${stage} cannot skip Morgan with unrelated ingredients`, () => {
        const step = decide(snapshot(stage));
        expect(step.kind).toBe('custom');
        if (step.kind === 'custom') expect(step.name).toMatch(/opening|fortress/);
    });
}

test('Merlin waits when its journal stage is unavailable', () => {
    expect(decide(snapshot()).kind).toBe('wait');
});

test('Merlin checks an unknown bank before asking for another Excalibur', () => {
    expect(decide({ ...snapshot(4), bankKnown: false }).kind).toBe('scanBank');
});

test('Merlin retrieves banked Excalibur instead of repeating the Lady test', () => {
    const step = decide({ ...snapshot(4), bank: new Map([['excalibur', 1]]) });
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Excalibur', qty: 1 }] });
});

test('Merlin requests prepared Bat bones after Mordred with only quest bread left', () => {
    const step = decide({
        ...snapshot(4),
        inv: new Map([['bread', 1], ['bucket', 1], ['tinderbox', 1], ['coins', 1000], ['insect repellent', 1]]),
        worn: new Set(['silverlight']),
        bank: new Map([['trout', 297], ['iron scimitar', 93], ['iron platebody', 1]])
    });
    expect(step).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Bat bones', count: 1 }] });
});

test('Merlin withdraws one prepared set of Bat bones without fighting again', () => {
    const step = decide({ ...snapshot(4), inv: new Map(), bank: new Map([['bat bones', 2]]) });
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Bat bones', qty: 1 }] });
});

test('Merlin checks for banked Bat bones even with Excalibur equipped', () => {
    const step = decide({ ...snapshot(4), inv: new Map(), worn: new Set(['excalibur']), bankKnown: false });
    expect(step.kind).toBe('scanBank');
});

test('Merlin withdraws one empty bucket before gathering wax on resume', () => {
    const snap = {
        ...snapshot(4),
        tile: { x: 2807, z: 3451, level: 0 },
        inv: new Map([['coins', 1000], ['trout', 8], ['bat bones', 1], ['kebab', 1], ['beer', 1], ['insect repellent', 1]]),
        bank: new Map([['bucket', 3], ['insect repellent', 1]])
    };
    expect(decide(snap)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Bucket', qty: 1 }] });
    snap.inv.set('bucket', 1);
    expect(decide(snap)).toMatchObject({ kind: 'custom', name: 'gather wax for the black candle' });
    snap.inv.delete('bucket');
    snap.inv.set('bucket of wax', 1);
    expect(decide(snap)).toMatchObject({ kind: 'talk', stop: { npc: 'Candle maker' } });
});

test('Merlin checks the bank before buying a missing wax bucket', () => {
    const snap = { ...snapshot(4), worn: new Set(['excalibur']), inv: new Map([['bat bones', 1], ['coins', 1000]]) };
    expect(decide({ ...snap, bankKnown: false }).kind).toBe('scanBank');
    expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Bucket', qty: 1 });
});

test('Merlin buys a missing Tinderbox before lighting the black candle on resume', () => {
    const snap = {
        ...snapshot(4),
        tile: { x: 2799, z: 3439, level: 0 },
        inv: new Map([['bat bones', 1], ['black candle', 1], ['insect repellent', 1], ['coins', 1000], ['trout', 8]]),
        bankCoins: 1623440,
        noProgress: 8
    };
    expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Tinderbox', qty: 1 });
    snap.inv.set('tinderbox', 1);
    expect(decide(snap)).toMatchObject({ kind: 'custom', name: 'light the black candle' });
});

test('Merlin checks for a banked Tinderbox before buying one', () => {
    const snap = { ...snapshot(4), worn: new Set(['excalibur']), inv: new Map([['bat bones', 1], ['black candle', 1]]) };
    expect(decide({ ...snap, bankKnown: false }).kind).toBe('scanBank');
    expect(decide({ ...snap, bank: new Map([['tinderbox', 2]]) })).toMatchObject({ kind: 'withdraw', items: [{ name: 'Tinderbox', qty: 1 }] });
    expect(decide(snap).kind).toBe('wait');
});

test('Merlin returns to Arthur after freeing Merlin without re-gathering bones', () => {
    const step = decide({ ...snapshot(6), inv: new Map() });
    expect(step).toMatchObject({ kind: 'talk', stop: { npc: 'King Arthur' } });
});

test('Merlin breaks the bound crystal without replacing consumed bones', () => {
    const step = decide({ ...snapshot(5), inv: new Map([['excalibur', 1]]) });
    expect(step).toMatchObject({ kind: 'custom', name: 'summon Thrantax + break the crystal' });
});

const chapel = (inv: [string, number][], bank: [string, number][] = [], bankCoins = 0): QuestSnapshot =>
    ({ ...snapshot(4), inv: new Map([['bat bones', 1], ...inv]), bank: new Map(bank), bankCoins });

test('Merlin replaces a bucket or tinderbox lost before the candle is made', () => {
    expect(decide(chapel([], [['bucket', 1]]))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Bucket', qty: 1 }] });
    expect(decide(chapel([], [], 100))).toMatchObject({ kind: 'buy', item: 'Bucket' });
    expect(decide(chapel([['bucket', 1]]))).toMatchObject({ kind: 'custom', name: 'gather wax for the black candle' });
    expect(decide(chapel([['black candle', 1]], [['tinderbox', 1]]))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Tinderbox', qty: 1 }] });
    expect(decide(chapel([['black candle', 1], ['tinderbox', 1]]))).toMatchObject({ kind: 'custom', name: 'light the black candle' });
});

test('Merlin brings bread to the Beggar, and still asks the Lady with none to be had', () => {
    const lit: [string, number][] = [['lit black candle', 1]];
    expect(decide(chapel(lit, [['bread', 1]]))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Bread', qty: 1 }] });
    expect(decide(chapel([...lit, ['bread', 1]]))).toMatchObject({ kind: 'custom', name: 'get Excalibur (Lady of the Lake + Beggar)' });
    expect(decide(chapel(lit)).kind).not.toBe('wait');
});
