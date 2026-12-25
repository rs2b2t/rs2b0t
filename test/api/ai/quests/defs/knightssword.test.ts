import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { KS_ID, KS_STAGE } from '#/bot/api/ai/quests/defs/knightssword/areas.js';
import { decideAt, knightssword } from '#/bot/api/ai/quests/defs/knightssword/index.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { type BankOptions, COINS, knightsSwordSnapshot } from './knightssword-snapshot.fixture.js';

const BRONZE_PICKAXE = 1265;
const MAX_MINING = 70;

// QuestFood is a live module-level object several quest defs read, so restore it
// or this file silently changes whichever test file bun runs next.
const originalFood = QuestFood.name;
beforeAll(() => { QuestFood.name = 'Lobster'; });
afterAll(() => { QuestFood.name = originalFood; });

/** Kitted out by default, so every case exercises the branch it names. */
function snap(options: BankOptions & {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    invIds?: [number, number][];
    wornIds?: number[];
    food?: number;
} = {}): QuestSnapshot {
    const stage = options.stage ?? KS_STAGE.NOT_STARTED;
    return {
        ...knightsSwordSnapshot({
            ...options,
            journal: options.journal ?? (stage === KS_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress'),
            inv: [['lobster', options.food ?? 14]],
            defaultCoins: 1000
        }),
        stage,
        progress: { stage, flags: new Set() }
    };
}

const decide = (options: Parameters<typeof snap>[0] = {}): QuestStep =>
    decideAt(snap(options), MAX_MINING, 15);

/** What Thurgo's sword needs besides the blurite. */
const SMITH_KIT: [number, number][] = [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]];

const talkTo = (step: QuestStep): string | undefined =>
    step.kind === 'talk' ? step.stop.npc : undefined;

describe("The Knight's Sword decide()", () => {
    test('waits while the journal is unknown', () => {
        // 'unknown' is not 'notStarted': the quest list is blank for a moment
        // after login, and restarting a finished quest is the worst outcome.
        expect(decide({ journal: 'unknown' }).kind).toBe('wait');
    });

    test('is done when complete', () => {
        expect(decide({ journal: 'complete', stage: KS_STAGE.COMPLETE }).kind).toBe('done');
    });

    test('waits when the stage is unreadable', () => {
        const blind = { ...snap({ journal: 'inProgress' }), stage: undefined, progress: undefined };
        expect(decideAt(blind, MAX_MINING, 15).kind).toBe('wait');
    });

    test('starts with the Squire', () => {
        expect(talkTo(decide())).toBe('Squire');
    });

    test('grabs the pie dish on the way to Reldo', () => {
        expect(decide({ stage: KS_STAGE.STARTED })).toMatchObject({ kind: 'grabGround', item: 'Pie dish' });
    });

    test('talks to Reldo once the dish is held', () => {
        expect(talkTo(decide({ stage: KS_STAGE.STARTED, invIds: [[KS_ID.PIE_DISH, 1]] }))).toBe('Reldo');
    });

    test('a banked dish is enough to move on to Reldo', () => {
        const step = decide({ stage: KS_STAGE.STARTED, bankIds: [[KS_ID.PIE_DISH, 1]] });
        expect(talkTo(step)).toBe('Reldo');
    });

    test('builds a pie after Reldo', () => {
        const step = decide({ stage: KS_STAGE.SPOKEN_RELDO, invIds: [[KS_ID.PIE_DISH, 1]] });
        expect(step.kind).not.toBe('talk');
    });

    test('takes a held pie to Thurgo', () => {
        const step = decide({ stage: KS_STAGE.SPOKEN_RELDO, invIds: [[KS_ID.REDBERRY_PIE, 1]] });
        expect(talkTo(step)).toBe('Thurgo');
    });

    test('returns to Thurgo after the pie is eaten', () => {
        expect(talkTo(decide({ stage: KS_STAGE.GIVEN_PIE }))).toBe('Thurgo');
    });

    test('reports back to the Squire for the portrait lead', () => {
        // The cupboard is gated on %squire >= 5, which only squire_status_report
        // sets, so the portrait cannot be fetched early.
        expect(talkTo(decide({ stage: KS_STAGE.SPOKEN_THURGO, invIds: SMITH_KIT }))).toBe('Squire');
    });

    test('fetches the portrait at stage 5', () => {
        expect(decide({ stage: KS_STAGE.LOOKING_PORTRAIT }))
            .toMatchObject({ kind: 'custom', name: 'take the portrait' });
    });

    test('withdraws a banked portrait, which the cupboard would refuse to replace', () => {
        const step = decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankIds: [[KS_ID.PORTRAIT, 1]] });
        expect(step).toEqual({ kind: 'withdraw', items: [{ name: 'Portrait', qty: 1, id: KS_ID.PORTRAIT }] });
    });

    test('reads an unread bank before searching the cupboard', () => {
        expect(decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankKnown: false }).kind).toBe('scanBank');
    });

    test('takes a held portrait to Thurgo', () => {
        const step = decide({ stage: KS_STAGE.LOOKING_PORTRAIT, invIds: [[KS_ID.PORTRAIT, 1], ...SMITH_KIT] });
        expect(talkTo(step)).toBe('Thurgo');
    });

    test('never banks the portrait', () => {
        // search_cupboard refuses while one is in the bank, so banking it only
        // costs a withdrawal. Nothing may ever produce that step.
        for (const stage of Object.values(KS_STAGE)) {
            const step = decide({ stage, invIds: [[KS_ID.PORTRAIT, 1]] });
            const banking = step.kind === 'deposit';
            expect(banking).toBe(false);
        }
    });
});

describe('the iron bars and the pickaxe, fetched on roads the quest walks anyway', () => {
    const PIE: [number, number][] = [[KS_ID.REDBERRY_PIE, 1]];
    const PORTRAIT: [number, number][] = [[KS_ID.PORTRAIT, 1]];

    test('come out of the bank in one visit while the pie is still in Varrock', () => {
        expect(decide({ stage: KS_STAGE.SPOKEN_RELDO, bankIds: [[KS_ID.IRON_BAR, 5], [1275, 1]] })).toEqual({
            kind: 'withdraw',
            items: [{ name: 'Iron bar', qty: 2, id: KS_ID.IRON_BAR }, { name: 'Rune pickaxe', qty: 1, id: 1275 }]
        });
    });

    test('do not turn the pie round once it has left Varrock, nor a baked one', () => {
        const bankIds: [number, number][] = [[KS_ID.IRON_BAR, 5], [1275, 1]];
        const onTheRoad = decide({ stage: KS_STAGE.SPOKEN_RELDO, bankIds, invIds: [[KS_ID.BUCKET_OF_WATER, 1], [KS_ID.PIE_DISH, 1]] });
        expect(onTheRoad).toMatchObject({ kind: 'buy', item: 'Pot of flour' });
        expect(talkTo(decide({ stage: KS_STAGE.SPOKEN_RELDO, bankIds, invIds: PIE }))).toBe('Thurgo');
    });

    test('are dug and smelted between Thurgo and the Squire when the bank has none', () => {
        const at = (invIds: [number, number][]) => decide({ stage: KS_STAGE.SPOKEN_THURGO, invIds });
        expect(at([])).toMatchObject({ kind: 'grabGround', item: 'Bronze pickaxe' });
        expect(at([[BRONZE_PICKAXE, 1]])).toMatchObject({ kind: 'mineRock', rock: 'Iron' });
        expect(at([[BRONZE_PICKAXE, 1], [KS_ID.IRON_ORE, 8]])).toMatchObject({ kind: 'custom', name: 'smelt iron bars' });
        expect(talkTo(at(SMITH_KIT))).toBe('Squire');
    });

    test('left in the bank, they are not worth a walk from Thurgo but are drawn in Falador', () => {
        const bankIds: [number, number][] = [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]];
        expect(talkTo(decide({ stage: KS_STAGE.SPOKEN_THURGO, bankIds }))).toBe('Squire');
        expect(decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankIds })).toMatchObject({ name: 'take the portrait' });
        expect(decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankIds, invIds: PORTRAIT })).toMatchObject({ kind: 'withdraw' });
    });

    test('with the portrait in the pack and an empty bank they are dug before Thurgo is asked', () => {
        const at = (invIds: [number, number][]) => decide({ stage: KS_STAGE.LOOKING_PORTRAIT, invIds: [...PORTRAIT, ...invIds] });
        expect(at([])).toMatchObject({ kind: 'grabGround', item: 'Bronze pickaxe' });
        expect(at([[BRONZE_PICKAXE, 1]])).toMatchObject({ kind: 'mineRock', rock: 'Iron' });
    });

    test('below the levels the quest walks on and waits only where the bars are asked for', () => {
        const low = (stage: number, invIds: [number, number][]) => decideAt(snap({ stage, invIds }), 10, 1);
        expect(talkTo(low(KS_STAGE.SPOKEN_THURGO, [[BRONZE_PICKAXE, 1]]))).toBe('Squire');
        expect(talkTo(low(KS_STAGE.LOOKING_PORTRAIT, [[BRONZE_PICKAXE, 1], ...PORTRAIT]))).toBe('Thurgo');
        expect(low(KS_STAGE.LOOKING_BLURITE, [[BRONZE_PICKAXE, 1]]).kind).toBe('wait');
    });

    test('an account that carries them, or whose bank was never read, walks as before', () => {
        for (const known of [true, false]) {
            const at = (stage: number, invIds: [number, number][]) => decide({ stage, bankKnown: known, invIds: [...invIds, ...(known ? SMITH_KIT : [])] });
            expect(talkTo(at(KS_STAGE.SPOKEN_RELDO, PIE))).toBe('Thurgo');
            expect(talkTo(at(KS_STAGE.GIVEN_PIE, []))).toBe('Thurgo');
            expect(talkTo(at(KS_STAGE.SPOKEN_THURGO, []))).toBe('Squire');
        }
        expect(talkTo(decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankKnown: false, invIds: [...PORTRAIT, ...SMITH_KIT] }))).toBe('Thurgo');
    });

    test('a run that starts with the portrait looks into the bank for what is missing before it walks to Thurgo', () => {
        const at = (invIds: [number, number][]) => decide({ stage: KS_STAGE.LOOKING_PORTRAIT, bankKnown: false, invIds: [...PORTRAIT, ...invIds] });
        expect(at([]).kind).toBe('scanBank');
        expect(at([[KS_ID.IRON_BAR, 2]]).kind).toBe('scanBank');
        expect(at([[BRONZE_PICKAXE, 1]]).kind).toBe('scanBank');
    });
});

describe('stage 6, the materials and the sword', () => {
    const at6 = (options: Parameters<typeof snap>[0] = {}) =>
        decide({ ...options, stage: KS_STAGE.LOOKING_BLURITE });

    test('unequips a worn sword before handing it over', () => {
        // squire_status_report answers "So can you un-equip it and hand it over"
        // to a worn sword; only the pack counts.
        expect(at6({ wornIds: [KS_ID.BLURITE_SWORD] })).toMatchObject({ kind: 'equip' });
    });

    test('withdraws a banked sword', () => {
        expect(at6({ bankIds: [[KS_ID.BLURITE_SWORD, 1]] }).kind).toBe('withdraw');
    });

    test('hands a held sword to the Squire', () => {
        expect(talkTo(at6({ invIds: [[KS_ID.BLURITE_SWORD, 1]] }))).toBe('Squire');
    });

    test('gets iron bars before blurite', () => {
        expect(at6({ invIds: [[BRONZE_PICKAXE, 1]] })).toMatchObject({ kind: 'mineRock', rock: 'Iron' });
    });

    test('mines blurite once the bars are in the pack', () => {
        const step = at6({ invIds: [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]] });
        expect(step).toMatchObject({ kind: 'custom', name: 'mine blurite' });
    });

    test('takes the full set to Thurgo', () => {
        const step = at6({ invIds: [[KS_ID.IRON_BAR, 2], [KS_ID.BLURITE_ORE, 1], [BRONZE_PICKAXE, 1]] });
        expect(talkTo(step)).toBe('Thurgo');
    });

    // Why: the quest is free and the blurite cave is walked past ice giants rather than fought through, so an empty food stack is no reason to stop at the bank.
    test('goes for the blurite with no food, since it stocks none', () => {
        const step = at6({ invIds: [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]], food: 0 });
        expect(step).toMatchObject({ kind: 'custom', name: 'mine blurite' });
    });

    test('does not walk back out of the dungeon to re-bank', () => {
        const step = at6({
            invIds: [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]],
            food: 0,
            tile: { x: 3049, z: 9566, level: 0 }
        });
        expect(step).toMatchObject({ kind: 'custom', name: 'mine blurite' });
    });

    test('tops the coin float up before anything else', () => {
        const step = decide({ stage: KS_STAGE.SPOKEN_RELDO, invIds: [[COINS, 1]] });
        expect(step.kind === 'withdraw' && step.items.some(i => i.id === COINS)).toBe(true);
    });
});

describe('the module', () => {
    test('is registered in the queue', () => {
        expect(QUEST_DEFS).toContain(knightssword);
        expect(knightssword.record.id).toBe('squire');
    });

    test('owns its inventory, because acquisition is just-in-time', () => {
        // The engine's provisioning block force-gathers record.items before
        // decide() ever runs; ownsInventory is what hands the loadout back.
        expect(knightssword.ownsInventory).toBe(true);
    });

    test('keeps coins in tools, or every purchase parks on "need gp"', () => {
        expect(knightssword.tools).toContain('coins');
    });

    test('pins no bank, because the quest crosses four towns', () => {
        expect(knightssword.bank).toBe('nearest');
    });
});

test('Smithing 1 does not block starting the quest or delivering acquired materials', () => {
    expect(talkTo(decideAt(snap(), 10, 1))).toBe('Squire');
    expect(talkTo(decideAt(snap({
        stage: KS_STAGE.LOOKING_BLURITE,
        invIds: [[KS_ID.IRON_BAR, 2], [KS_ID.BLURITE_ORE, 1]]
    }), 10, 1))).toBe('Thurgo');
});

test('banks unrelated food before withdrawing materials into a crowded pack', () => {
    const crowded = snap({ stage: KS_STAGE.LOOKING_BLURITE, bankIds: [[KS_ID.IRON_BAR, 3]] });
    crowded.freeSlots = 0;
    crowded.inv = new Map([['lobster', 8], ['cake', 15], ['bread', 3], ['coins', 1000], ['iron bar', 1]]);
    crowded.invIds = new Map([[995, 1000], [379, 8], [1891, 15], [2309, 3], [KS_ID.IRON_BAR, 1]]);
    const step = decideAt(crowded, 99, 64);
    expect(step.kind).toBe('deposit');
    if (step.kind !== 'deposit') throw new Error('expected deposit');
    expect(step.keep).toContain('Lobster');
    expect(step.keep).toContain('iron bar');
    expect(step.keep).not.toContain('cake');
    expect(step.keep).not.toContain('bread');
});


test('keeps quest items when clearing a crowded pack', () => {
    const crowded = snap({ stage: KS_STAGE.SPOKEN_RELDO });
    crowded.freeSlots = 0;
    crowded.inv = new Map([['cake', 20], ['burnt pie', 1], ['portrait', 1], ['bucket of water', 1]]);
    const step = decideAt(crowded, 99, 64);
    expect(step.kind).toBe('deposit');
    if (step.kind !== 'deposit') throw new Error('expected deposit');
    for (const name of ['burnt pie', 'portrait', 'bucket of water']) {
        expect(step.keep.some(item => name.includes(item.toLowerCase()))).toBe(true);
    }
});

test('does not leave the blurite cave to clear unrelated items', () => {
    const crowded = snap({
        stage: KS_STAGE.LOOKING_BLURITE,
        invIds: [[KS_ID.IRON_BAR, 2], [BRONZE_PICKAXE, 1]],
        tile: { x: 3049, z: 9566, level: 0 }
    });
    crowded.freeSlots = 1;
    crowded.inv.set('cake', 10);
    expect(decideAt(crowded, 99, 64)).toMatchObject({ kind: 'custom', name: 'mine blurite' });
});


test('withdraws a pickaxe before mining blurite when the iron bars were banked', () => {
    const step = decide({
        stage: KS_STAGE.LOOKING_BLURITE,
        invIds: [[KS_ID.IRON_BAR, 2]],
        bankIds: [[1275, 2]]
    });
    expect(step).toMatchObject({
        kind: 'withdraw', items: [{ name: 'Rune pickaxe', id: 1275, qty: 1 }]
    });
});


test('makes room when configured food fills every inventory slot', () => {
    for (const coins of [0, 1]) {
        const full = snap({ stage: KS_STAGE.LOOKING_BLURITE });
        full.freeSlots = 0;
        full.inv = new Map([['lobster', 28 - coins], ...(coins ? [['coins', 1000] as [string, number]] : [])]);
        full.invIds = new Map([[379, 28 - coins], ...(coins ? [[995, 1000] as [number, number]] : [])]);
        const step = decideAt(full, 99, 64);
        expect(step.kind).toBe('deposit');
        if (step.kind !== 'deposit') throw new Error('expected deposit');
        expect(step.keep).not.toContain('Lobster');
    }
});

test('restocks a capped food pack after depositing excess food', () => {
    const empty = snap({ stage: KS_STAGE.LOOKING_BLURITE, food: 0 });
    empty.bank = new Map([['lobster', 28]]);
    empty.bankIds = new Map([[379, 28]]);
    expect(decideAt(empty, 99, 64)).toMatchObject({
        kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }]
    });
});
