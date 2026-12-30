import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { HD_ID, HD_STAGE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { decide, horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { FORM_ELEMENT, IMMUNE_FORMS, MOTHER_IDS, spellTier } from '#/bot/api/ai/quests/defs/horror/fight.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { HD_FLAG } from '#/bot/api/ai/quests/defs/horror/journal.js';
import { kit, NAILS_NEEDED, PLANKS_NEEDED, runeKit } from '#/bot/api/ai/quests/defs/horror/supplies.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { unnotedCounts } from '#/bot/api/ai/quests/engine/retainLoadout.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as steps from '#/bot/api/ai/quests/exec/steps.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { item, mockStartupBank } from '../startup-bank.fixture.js';

// QuestFood is a live module-level object several quest defs read, so restore it
// or this file silently changes whichever test file bun runs next.
const originalFood = QuestFood.name;
beforeAll(() => { QuestFood.name = 'Lobster'; });
afterAll(() => { QuestFood.name = originalFood; });

/** On the causeway by Larrissa: outside every sealed pocket. */
const CAUSEWAY = { x: 2508, z: 3634, level: 0 };
const QUEST_LIGHTHOUSE = { x: 2445, z: 4597, level: 0 };
const BASEMENT = { x: 2519, z: 4619, level: 1 };
const CAVERN = { x: 2518, z: 4634, level: 0 };

/** Fully kitted by default, so every case exercises the branch it names. */
function snap(options: {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    flags?: string[];
    invIds?: [number, number][];
    bankIds?: [number, number][];
    bankKnown?: boolean;
    food?: number;
    tile?: QuestSnapshot['tile'];
} = {}): QuestSnapshot {
    const stage = options.stage ?? HD_STAGE.NOT_STARTED;
    const flags = new Set(options.flags ?? []);
    const kitted: [number, number][] = [
        [2434, 3],
        [HD_ID.COINS, 50_000],
        [HD_ID.HAMMER, 1],
        [HD_ID.TINDERBOX, 1],
        [HD_ID.SWAMP_TAR, 1],
        [HD_ID.MOLTEN_GLASS, 1],
        [HD_ID.DAGGER, 1],
        [HD_ID.ARROW, 5],
        [HD_ID.AIR_RUNE, 300],
        [HD_ID.WATER_RUNE, 200],
        [HD_ID.EARTH_RUNE, 200],
        [HD_ID.FIRE_RUNE, 250],
        [HD_ID.DEATH_RUNE, 150],
        [HD_ID.CHAOS_RUNE, 150]
    ];
    return {
        journal: options.journal ?? (stage === HD_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress'),
        inv: new Map([['lobster', options.food ?? 15]]),
        invIds: new Map([...kitted, ...(options.invIds ?? [])]),
        worn: new Set(),
        wornIds: new Set([1381, 579]),
        magic: 66, prayerLevel: 50, prayer: 50,
        noProgress: 0,
        bankCoins: 2_000_000,
        stage,
        progress: { stage, flags },
        bank: new Map(),
        bankIds: new Map(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true,
        tile: options.tile ?? CAUSEWAY,
        freeSlots: 6
    };
}

const step = (options: Parameters<typeof snap>[0] = {}): QuestStep => decide(snap(options));
const talkTo = (s: QuestStep): string | undefined => (s.kind === 'talk' ? s.stop.npc : undefined);
const customName = (s: QuestStep): string | undefined => (s.kind === 'custom' ? s.name : undefined);

describe('Horror from the Deep decide()', () => {
    test('waits while the journal is unknown', () => {
        // 'unknown' is not 'notStarted': the quest list is blank for a moment
        // after login, and restarting a finished quest is the worst outcome.
        expect(step({ journal: 'unknown' }).kind).toBe('wait');
    });

    test('is done once the journal is green', () => {
        expect(step({ journal: 'complete', stage: HD_STAGE.COMPLETE }).kind).toBe('done');
    });

    test('gathers the bridge kit before starting the quest', () => {
        // Why: Larrissa is at the lighthouse and the bridge kit is in Varrock, so talking first buys a second crossing of the map.
        expect(step().kind).not.toBe('talk');
    });

    test('talks to Larrissa the moment the kit is in hand', () => {
        // The ordinary account already owns this, every step of the kit reads
        // the bank first, so the common case is one walk to the lighthouse.
        const stocked = step({
            invIds: [[HD_ID.HAMMER, 1], [HD_ID.NAILS, NAILS_NEEDED], [HD_ID.PLANK, PLANKS_NEEDED]]
        });
        expect(talkTo(stocked)).toBe('Larrissa');
    });

    test('tops the pack up with food before anything else', () => {
        const s = step({ stage: HD_STAGE.STARTED, food: 0 });
        expect(s.kind).toBe('withdraw');
    });

    test('never banks from inside a sealed pocket', () => {
        // Preparation stops at the door: a top-up mid-cavern walks the character
        // back out of a fight it cannot re-enter without redoing the wall.
        const s = step({ stage: HD_STAGE.DEFEATED_DAGJR, food: 0, tile: CAVERN });
        expect(s.kind).toBe('custom');
    });
});

describe('Horror from the Deep — the bridge', () => {
    const started = { stage: HD_STAGE.STARTED };

    test('buys a hammer before anything is smithed', () => {
        const s = step({ ...started, invIds: [[HD_ID.HAMMER, 0]] });
        expect(s.kind).toBe('buy');
        expect(s.kind === 'buy' && s.item).toBe('Hammer');
    });

    test('prepares Smithing 34 only while the bridge still needs nails', () => {
        const smithing = { skill: 'smithing', level: 34 };
        const stock = new Map([['steel bar', 4]]);
        expect(questPreparationRequest(horror, null, 'notStarted', stock)?.skills).toContainEqual(smithing);
        stock.set('nails', 8);
        expect(questPreparationRequest(horror, null, 'notStarted', stock)?.skills).not.toContainEqual(smithing);
        const progress = { stage: HD_STAGE.STARTED, flags: new Set<string>() };
        const resume = () => questPreparationRequest(horror, null, 'inProgress', new Map([['nails', 7]]), undefined, progress);
        expect(resume()?.skills).toContainEqual(smithing);
        progress.flags.add(HD_FLAG.BRIDGE);
        expect(resume()?.skills).not.toContainEqual(smithing);
    });

    test('stops before withdrawing or hammering steel below Smithing 34', () => {
        const level = spyOn(Skills, 'effective').mockImplementation(skill => skill === 'smithing' ? 33 : 99);
        try {
            const atAnvil = {
                ...snap({ tile: { x: 3188, z: 3425, level: 0 } }),
                inv: new Map([['coins', 20000], ['swordfish', 4], ['hammer', 1], ['steel bar', 4]]),
                invIds: new Map([[995, 20000], [373, 4], [2347, 1], [2353, 4]]), freeSlots: 18
            };
            const blocked = { kind: 'wait', reason: expect.stringContaining('Smithing 34') };
            expect(decide(atAnvil)).toMatchObject(blocked);
            expect(step({ bankIds: [[HD_ID.STEEL_BAR, 4]] })).toMatchObject(blocked);
            level.mockReturnValue(34);
            expect(decide(atAnvil)).toMatchObject({ kind: 'custom', name: 'smith 8 nails' });
        } finally {
            level.mockRestore();
        }
    });

    test('smiths the nails before fetching the planks', () => {
        // Strict order on purpose: the smithing leg banks the pack to make room
        // for ore, and a plank banked mid-leg is a plank fetched twice.
        const level = spyOn(Skills, 'effective').mockReturnValue(34);
        try {
            expect(customName(step(started))).toContain('nails');
        } finally {
            level.mockRestore();
        }
    });

    test('keeps the configured cakes through ore cleanup and heads to the mine', async () => {
        const food = QuestFood.name;
        try {
            QuestFood.name = 'Cake';
            const bank = mockStartupBank([
                { ...item(995, 'Coins', 0), count: 20_000 }, item(2347, 'Hammer', 1), item(1275, 'Rune pickaxe', 2),
                ...Array.from({ length: 4 }, (_, i) => item(1891, 'Cake', i + 3)), item(1887, 'Cake tin', 7)
            ]);
            bank.open = true;
            spyOn(steps, 'openBankLeg').mockResolvedValue(true);
            spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
            spyOn(Skills, 'effective').mockReturnValue(60);
            spyOn(reader, 'locs').mockReturnValue([]);
            const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
            for (let pass = 0; pass < 2; pass++) {
                const invIds = unnotedCounts(bank.pack);
                const next = decide({
                    ...snap({ bankIds: [[1891, 731]] }), invIds,
                    inv: new Map([['cake', invIds.get(1891) ?? 0]]), freeSlots: 28 - bank.pack.length
                });
                expect(next).toMatchObject({ kind: 'custom', name: 'smith 8 nails' });
                if (next.kind === 'custom') await next.run(() => {});
            }
            expect(bank.deposits).toEqual([1887]);
            expect(walk).toHaveBeenCalledTimes(1);
        } finally {
            QuestFood.name = food;
            mock.restore();
        }
    });

    test('fetches planks once the nails are in', () => {
        const s = step({ ...started, invIds: [[HD_ID.NAILS, NAILS_NEEDED]] });
        expect(s.kind).toBe('grabGround');
        expect(s.kind === 'grabGround' && s.item).toBe('Plank');
    });

    test('repairs the bridge once both are in', () => {
        const s = step({
            ...started,
            invIds: [[HD_ID.NAILS, NAILS_NEEDED], [HD_ID.PLANK, PLANKS_NEEDED]]
        });
        expect(customName(s)).toContain('bridge');
    });

    test('prefers banked nails to the anvil', () => {
        const s = step({ ...started, bankIds: [[HD_ID.NAILS, 100]] });
        expect(s.kind).toBe('withdraw');
    });

    test('scans the bank before deciding nothing is banked', () => {
        // An unread bank is not an empty bank: bankIds is empty until a booth has
        // been opened, and "no nails banked" would send the bot to the mine.
        const s = step({ ...started, bankKnown: false });
        expect(s.kind).toBe('scanBank');
    });
});

describe('Horror from the Deep — the key and the door', () => {
    const bridged = { stage: HD_STAGE.STARTED, flags: [HD_FLAG.BRIDGE] };

    test('withdraws the existing lighthouse key instead of requesting a duplicate', () => {
        expect(step({ ...bridged, bankIds: [[HD_ID.KEY, 1]] })).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Lighthouse key', id: HD_ID.KEY, qty: 1 }]
        });
    });

    test('a funded resume still scans an unread bank for the lighthouse key', () => {
        expect(step({ ...bridged, bankKnown: false }).kind).toBe('scanBank');
    });

    test('runs the barcrawl and Gunnjorn once the bridge is up', () => {
        expect(customName(step(bridged))).toContain('barcrawl');
    });

    test('draws coin for the tour before walking it', () => {
        const s = step({ ...bridged, invIds: [[HD_ID.COINS, 10]] });
        expect(s.kind).toBe('withdraw');
    });

    test('completes the dungeon load before the last word with Larrissa', () => {
        // One causeway crossing instead of three: everything the lighthouse and
        // the cavern want is bought while the character is still mainland-side.
        const s = step({ ...bridged, invIds: [[HD_ID.KEY, 1], [HD_ID.DEATH_RUNE, 0]] });
        expect(s.kind).toBe('buy');
    });

    test('talks to Larrissa once key and load are both in', () => {
        expect(talkTo(step({ ...bridged, invIds: [[HD_ID.KEY, 1]] }))).toBe('Larrissa');
    });

    test('a full bank accepts the hammer and leaves the lamp repair reachable before the fight loadout', async () => {
        const tile = new Tile(3092, 3245, 0);
        const pack = new Map([
            [995, 19662], [3848, 1], [590, 1], [1205, 1], [882, 5], [279, 1], [426, 1], [1127, 1],
            [423, 1], [430, 1], [1079, 1], [428, 1], [3105, 1], [1303, 1], [2347, 1], [556, 350],
            [555, 120], [557, 120], [554, 130], [560, 80], [562, 80], [1939, 1], [1775, 1]
        ]);
        const bankIds = new Map([[2347, 2], [385, 45840], [590, 1], [139, 362], [1393, 1], [1387, 1], [1478, 1]]);
        for (const id of [995, 882, 556, 555, 557, 554, 560, 562, 1775]) bankIds.set(id, 1000);
        while (bankIds.size < 288) bankIds.set(10000 + bankIds.size, 1);
        const state = (stage: number, freeSlots: number) => ({
            ...snap({ stage, flags: [HD_FLAG.BRIDGE, HD_FLAG.KEY], food: 0, tile }),
            invIds: pack, bankIds, wornIds: new Set([1506, 616, 278, 284, 285, 890]), attack: 60, freeSlots
        });
        try {
            spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false);
            const bank = mockStartupBank([...pack].map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count })));
            spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
            spyOn(Input, 'invButton').mockImplementation(id => {
                if (!bankIds.has(id) && bankIds.size === 288) return false;
                bankIds.set(id, (bankIds.get(id) ?? 0) + pack.get(id)!);
                pack.delete(id);
                bank.pack = bank.pack.filter(row => row.id !== id);
                return true;
            });
            const room = decide(state(HD_STAGE.STARTED, 5));
            if (room.kind !== 'deposit') throw new Error(room.kind);
            expect(await steps.executeStep({ ...room, bank: tile }, [], () => {})).toBe(true);
            expect(bankIds.get(2347)).toBe(3);
            expect(pack.size).toBe(22);
            expect(decide(state(HD_STAGE.STARTED, 6))).toMatchObject({ kind: 'withdraw', items: [{ id: 385, qty: 4 }] });
            pack.set(385, 4);
            expect(talkTo(decide(state(HD_STAGE.STARTED, 2)))).toBe('Larrissa');
            const entered = state(HD_STAGE.ENTERED_LIGHTHOUSE, 2);
            expect(customName(decide(entered))).toBe('enter the lighthouse');
            expect(customName(decide({ ...entered, tile: QUEST_LIGHTHOUSE }))).toBe('repair the lighthouse light');
            pack.delete(1939);
            pack.delete(1775);
            const repaired = state(HD_STAGE.REPAIRED_LIGHTHOUSE, 4);
            expect(customName(decide({ ...repaired, tile: { x: 2506, z: 3640, level: 2 } }))).toContain('leave the lighthouse');
            expect(decide(repaired)).toMatchObject({ kind: 'withdraw', items: [{ id: 385, qty: 4 }] });
            pack.set(385, 8);
            const gearRoom = decide({ ...repaired, freeSlots: 0 });
            if (gearRoom.kind !== 'deposit') throw new Error(gearRoom.kind);
            expect([...pack.keys()].filter(id => !gearRoom.keepIds?.includes(id))).toEqual([590]);
            pack.delete(590);
            expect(decide({ ...repaired, freeSlots: 1 })).toMatchObject({ kind: 'withdraw', items: [{ id: 1393, qty: 1 }] });
        } finally {
            mock.restore();
        }
    });

    test('Magic 31 and Prayer 44 can prepare both fights before entering the lighthouse', () => {
        const ready = {
            ...snap({ ...bridged, flags: [HD_FLAG.BRIDGE, HD_FLAG.KEY], food: 8, tile: { x: 2655, z: 3283, level: 0 } }),
            magic: 31, prayer: 44, prayerLevel: 44, freeSlots: 2,
            wornIds: new Set([1478, 1387, 426, 428]),
            invIds: new Map([
                [3848, 1], [590, 1], [1925, 1], [1205, 1], [882, 5], [556, 224], [555, 120], [557, 120],
                [554, 130], [560, 80], [562, 80], [558, 300], [405, 1], [1939, 1], [1775, 1], [379, 8],
                [995, 18998], [2347, 1], [1275, 1]
            ])
        };
        expect(decide(ready)).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Prayer potion(3)', count: 4 }] });
        const banked = { ...ready, bankIds: new Map([[139, 4]]) };
        const room = decide(banked);
        expect(room.kind).toBe('deposit');
        if (room.kind !== 'deposit') return;
        const invIds = new Map([...ready.invIds].filter(([id]) => room.keepIds?.includes(id)));
        const cleared = { ...banked, invIds, freeSlots: ready.freeSlots + ready.invIds.size - invIds.size };
        expect(decide(cleared)).toMatchObject({ kind: 'withdraw', items: [{ id: 139, qty: 4 }] });
        invIds.set(139, 4);
        expect(talkTo(decide({ ...cleared, freeSlots: cleared.freeSlots - 4, bankIds: new Map() }))).toBe('Larrissa');
    });
});

describe('Horror from the Deep — the lighthouse and the cavern', () => {
    test('walks in through the doorway when outside and loaded', () => {
        const s = step({ stage: HD_STAGE.ENTERED_LIGHTHOUSE, invIds: [[HD_ID.KEY, 1]] });
        expect(customName(s)).toContain('enter');
    });

    test('re-buys a missing load rather than entering short', () => {
        const s = step({ stage: HD_STAGE.ENTERED_LIGHTHOUSE, invIds: [[HD_ID.TINDERBOX, 0]] });
        expect(s.kind).toBe('buy');
    });

    test('repairs the light once inside', () => {
        const s = step({ stage: HD_STAGE.ENTERED_LIGHTHOUSE, tile: QUEST_LIGHTHOUSE });
        expect(customName(s)).toContain('light');
    });

    test('does not re-source the lamp kit after the lamp is lit', () => {
        // Past the repair the tinderbox, tar and glass are spent; asking again is
        // a trip to Lumbridge swamp and Catherby beach for nothing.
        const s = step({
            stage: HD_STAGE.REPAIRED_LIGHTHOUSE,
            invIds: [[HD_ID.TINDERBOX, 0], [HD_ID.SWAMP_TAR, 0], [HD_ID.MOLTEN_GLASS, 0]]
        });
        expect(customName(s)).toContain('enter');
    });

    test('opens the strange wall from the basement', () => {
        const s = step({ stage: HD_STAGE.REPAIRED_LIGHTHOUSE, tile: BASEMENT });
        expect(customName(s)).toContain('wall');
    });

    test('fights the junior in the cavern', () => {
        const s = step({ stage: HD_STAGE.REPAIRED_LIGHTHOUSE, tile: CAVERN });
        expect(customName(s)).toContain('junior');
    });

    test('fights the mother once the junior is down', () => {
        const s = step({ stage: HD_STAGE.DEFEATED_DAGJR, tile: CAVERN });
        expect(customName(s)).toContain('mother');
    });

    test('walks back to the lighthouse when a death drops it mainland-side', () => {
        const s = step({ stage: HD_STAGE.DEFEATED_DAGJR, tile: { x: 3222, z: 3218, level: 0 } });
        expect(s.kind).toBe('custom');
    });
});

describe('Dagannoth boss kit', () => {
    const stage = HD_STAGE.DEFEATED_DAGJR;
    test('a full bank takes one shark to fit two prayer potions and the cavern kit stays ready', async () => {
        let invIds = new Map([
            [995, 19602], [3848, 1], [1205, 1], [882, 5], [279, 1], [284, 1], [1127, 1], [423, 1],
            [430, 1], [1079, 1], [285, 1], [3105, 1], [1303, 1], [385, 8], [556, 350], [555, 120],
            [557, 120], [554, 130], [560, 80], [562, 80]
        ]);
        const bankIds = new Map([[385, 46082], [139, 362], [141, 1], [1387, 1], [616, 1]]);
        for (const id of [995, 882, 556, 555, 557, 554, 560, 562, 563]) bankIds.set(id, 1000);
        while (bankIds.size < 288) bankIds.set(10000 + bankIds.size, 1);
        const state = (freeSlots: number, tile = { x: 2722, z: 3493, level: 0 }) => ({
            ...snap({ stage: HD_STAGE.REPAIRED_LIGHTHOUSE, flags: Object.values(HD_FLAG), tile }),
            inv: new Map([['shark', invIds.get(385)!]]), invIds, bankIds, freeSlots,
            wornIds: new Set([1506, 1478, 1393, 426, 428, 890]), attack: 60, magic: 50, prayer: 44, prayerLevel: 44
        });
        const noSharks = new Map(bankIds);
        noSharks.delete(385);
        noSharks.set(379, 10);
        expect(decide({ ...state(1), bankIds: noSharks }).kind).toBe('wait');
        const room = decide(state(1));
        expect(room).toMatchObject({ kind: 'deposit', caps: [{ id: 385, qty: 7 }] });
        if (room.kind !== 'deposit') return;
        const pack = [...invIds].flatMap(([id, count]) => id === 385
            ? Array.from({ length: count }, () => item(id, 'Shark', 0))
            : [{ ...item(id, itemName(id), 0), count }]);
        try {
            const bank = mockStartupBank(pack.map((row, slot) => ({ ...row, slot })));
            spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
            expect(await steps.executeStep({ ...room, bank: new Tile(2722, 3493, 0) }, [], () => {})).toBe(true);
            expect(bank.pack).toHaveLength(26);
            invIds = unnotedCounts(bank.pack);
            expect(invIds.get(385)).toBe(7);
        } finally {
            mock.restore();
        }
        expect(decide(state(2))).toMatchObject({ kind: 'withdraw', items: [{ id: 139, qty: 2 }] });
        invIds.set(139, 2);
        expect(customName(decide(state(0)))).toBe('enter the lighthouse');
        expect(customName(decide(state(0, BASEMENT)))).toBe('open the strange wall');
        invIds.delete(1205);
        expect(customName(decide(state(1, CAVERN)))).toBe('kill the dagannoth junior');
    });

    test('packs the strongest eight available across stacks and banks the cakes', () => {
        const bankIds: [number, number][] = [[391, 2], [385, 10]];
        const withCake = step({ stage, food: 0, invIds: [[1891, 12]], bankIds });
        expect(withCake).toMatchObject({ kind: 'deposit', caps: [{ id: 1891, qty: 0 }] });
        expect(step({ stage, food: 0, bankIds })).toMatchObject({ kind: 'withdraw', items: [{ id: 391, qty: 2 }] });
        expect(step({ stage, food: 0, invIds: [[391, 2]], bankIds: [[385, 10]] })).toMatchObject({
            kind: 'withdraw', items: [{ id: 385, qty: 6 }]
        });
    });

    test('preparation excludes cake even when it is configured and plentiful', () => {
        const request = questPreparationRequest(horror, 'Cake', 'inProgress', new Map([['cake', 100], ['shark', 3], ['lobster', 5]]));
        expect(request?.food).toEqual({ item: 'Shark', count: 3 });
        expect(request?.items).toContainEqual({ item: 'Lobster', count: 5 });
    });

    test('restores prayer before the first lighthouse entry and exits a depleted cavern', () => {
        expect(decide({ ...snap({ stage: HD_STAGE.STARTED, flags: [HD_FLAG.BRIDGE], invIds: [[HD_ID.KEY, 1]] }), prayer: 49 }))
            .toMatchObject({ kind: 'custom', name: 'restore full prayer at an altar' });
        expect(decide({ ...snap({ stage, tile: CAVERN, invIds: [[2434, 0]] }), prayer: 0 }))
            .toMatchObject({ kind: 'custom', name: 'leave the lighthouse to prepare for the cavern fight' });
        expect(decide({ ...snap({ stage, tile: CAVERN }), prayerLevel: 39 })).toMatchObject({ kind: 'wait', reason: 'the cavern fight requires Prayer 40' });
    });

    test('gets basic casting gear when the bank has none', () => {
        expect(decide({ ...snap({ stage }), wornIds: new Set() })).toMatchObject({ kind: 'custom', name: 'buy a staff from Zaff' });
        expect(decide({ ...snap({ stage }), wornIds: new Set([1381]) })).toMatchObject({ kind: 'buy', item: 'Wizards hat' });
    });

    test('never shops for a staff from inside the lighthouse or with a full pack', () => {
        expect(decide({ ...snap({ stage, tile: CAVERN }), wornIds: new Set() }))
            .toMatchObject({ kind: 'custom', name: 'leave the lighthouse to prepare for the cavern fight' });
        expect(decide({ ...snap({ stage, invIds: [[1511, 1]] }), wornIds: new Set(), freeSlots: 0 }))
            .toMatchObject({ kind: 'deposit' });
    });

    test.each([
        { air: 2, water: 2, magic: 5, expected: 'Staff of air', id: 1381 },
        { air: 0, water: 2, magic: 5, expected: 'Staff of water', id: 1383 },
        { air: 0, water: 0, magic: 5, expected: 'Magic staff', id: 1389 },
        { air: 0, water: 0, magic: 0, expected: 'Staff', id: 1379 }
    ])('buys whichever staff Zaff has left and equips it (%j)', async ({ air, water, magic, expected, id }) => {
        const buy = spyOn(Shop, 'buy').mockImplementation(async (_name, qty) => qty);
        const mocks = [
            buy,
            spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
            spyOn(Shop, 'open').mockResolvedValue(true),
            spyOn(Shop, 'close').mockResolvedValue(),
            spyOn(Shop, 'stock').mockReturnValue([
                { name: 'Battlestaff', count: 5, slot: 0 }, { name: 'Staff', count: 5, slot: 1 }, { name: 'Magic staff', count: magic, slot: 2 },
                { name: 'Staff of air', count: air, slot: 3 }, { name: 'Staff of water', count: water, slot: 4 }
            ])
        ];
        try {
            const purchase = decide({ ...snap({ stage }), wornIds: new Set() });
            if (purchase.kind !== 'custom') throw new Error(`expected the staff purchase, got ${purchase.kind}`);
            expect(await purchase.run(() => {})).toBe(true);
            expect(buy.mock.calls).toEqual([[expected, 1]]);
        } finally {
            mocks.forEach(spy => spy.mockRestore());
        }
        expect(decide({ ...snap({ stage, invIds: [[id, 1]] }), wornIds: new Set() }))
            .toMatchObject({ kind: 'custom', name: `equip ${expected}` });
    });

    test('replaces melee gear with a usable staff and casting robes', () => {
        const base = snap({ stage, bankIds: [[1381, 1], [1405, 1], [1035, 1], [3387, 1]] });
        expect(decide({ ...base, attack: 25, defence: 25, wornIds: new Set([1305, 1127]) }))
            .toMatchObject({ kind: 'withdraw', items: [{ id: 1381 }] });
        expect(decide({ ...base, attack: 25, defence: 25, wornIds: new Set([1381, 1127]) }))
            .toMatchObject({ kind: 'withdraw', items: [{ id: 1035 }] });
        expect(decide({ ...snap({ stage, tile: CAVERN }), wornIds: new Set([1381, 1127]) }))
            .toMatchObject({ kind: 'custom', name: 'remove Rune platebody for spellcasting' });
    });
});

describe('Horror from the Deep module', () => {
    test('is registered in the queue', () => {
        expect(QUEST_DEFS.some(d => d.record.id === 'horror')).toBe(true);
    });

    test('owns its own inventory', () => {
        // Without it the engine provisions record.items up front and never lets
        // decide() acquire anything at the stage that needs it.
        expect(horror.ownsInventory).toBe(true);
    });

    test('keeps coins in its tools', () => {
        // A quest that buys anything and omits coins parks on "need gp" forever.
        expect(horror.tools).toContain('coins');
    });
});

describe('Dagannoth mother forms', () => {
    test('every form the npc can take is either answerable or named immune', () => {
        // Why: `npc_max_dealt` zeroes any hit off the current form's weakness, so a form missing from both tables stalls the fight with no message.
        for (const id of MOTHER_IDS) {
            expect(FORM_ELEMENT[id] !== undefined || IMMUNE_FORMS.has(id)).toBe(true);
        }
    });

    test('the four elemental forms map to their own element', () => {
        expect(FORM_ELEMENT[1351]).toBe('Wind');
        expect(FORM_ELEMENT[1352]).toBe('Water');
        expect(FORM_ELEMENT[1353]).toBe('Fire');
        expect(FORM_ELEMENT[1354]).toBe('Earth');
    });

    test('the spell tier follows the magic level', () => {
        expect(spellTier(99)).toBe('blast');
        expect(spellTier(59)).toBe('blast');
        expect(spellTier(58)).toBe('bolt');
        expect(spellTier(35)).toBe('bolt');
        expect(spellTier(13)).toBe('strike');
        // Below Fire Strike four of her six forms cannot be answered at all.
        expect(spellTier(12)).toBeNull();
    });
});

describe('Horror from the Deep — teleport kit', () => {
    const bankedLaw: [number, number][] = [[HD_ID.LAW_RUNE, 500]];

    const lawIn = (s: QuestStep | null): boolean =>
        s !== null && s.kind === 'withdraw' && s.items.some(i => i.id === HD_ID.LAW_RUNE);

    test('draws law when nav teleports are on and the bank has them', () => {
        // A* only injects a hop the *live inventory* can pay for, so the
        // difference between "can plan a Camelot hop" and "does" is this fetch.
        expect(lawIn(runeKit(snap({ bankIds: bankedLaw }), true))).toBe(true);
    });

    test('does not ask for law when the toggle is off', () => {
        expect(lawIn(runeKit(snap({ bankIds: bankedLaw }), false))).toBe(false);
    });

    test('walks rather than detouring when the bank has no law', () => {
        // Only the Magic Guild (66 magic) and the Mage Arena stock it, so an
        // empty bank is the ordinary case, and the answer is the walk.
        expect(lawIn(runeKit(snap({ bankIds: [[HD_ID.LAW_RUNE, 0]] }), true))).toBe(false);
    });

    test('leaves a part-spent stack alone', () => {
        const s = runeKit(snap({ invIds: [[HD_ID.LAW_RUNE, 40]], bankIds: bankedLaw }), true);
        expect(lawIn(s)).toBe(false);
    });

    test('scans the bank before deciding law is not there', () => {
        expect(runeKit(snap({ bankKnown: false }), true)?.kind).toBe('scanBank');
    });

    test('a stall at Aubury still prioritizes banked Death runes and leaves other rune purchases alone', () => {
        const stalled = { tile: { x: 3254, z: 3401, level: 0 }, noProgress: 2 };
        const banked = snap({ invIds: [[560, 29]], bankIds: [[560, 51]] });
        expect(runeKit({ ...banked, ...stalled }, false)).toMatchObject({ kind: 'withdraw', items: [{ id: 560, qty: 51 }] });
        const chaos = snap({ invIds: [[562, 0]] });
        expect(runeKit({ ...chaos, ...stalled }, false)).toMatchObject({ kind: 'buy', item: 'Chaos rune', shop: { npc: 'Aubury' } });
    });

    test('a partial purchase at Betty keeps the remaining Death rune order there', () => {
        const partial = snap({ tile: { x: 3012, z: 3259, level: 0 }, invIds: [[560, 32]] });
        expect(runeKit(partial, false)).toMatchObject({ kind: 'buy', item: 'Death rune', qty: 48, shop: { npc: 'Betty' } });
    });

    test('never rides the coin trip — that loop parks the quest', () => {
        // `smithNails` banks the pack for ore and law is not on its keep-list, so
        // a per-tick law top-up and the nails leg undo each other forever.
        expect(kit(snap({ bankIds: bankedLaw }), null)).toBeNull();
    });
});

describe('Horror from the Deep — teleport kit on a resumed run', () => {
    // Why: the barcrawl is the leg the hops pay for, so a resume past the bridge still has to provision runes.
    const bridged = {
        stage: HD_STAGE.STARTED,
        flags: [HD_FLAG.BRIDGE],
        bankIds: [[HD_ID.LAW_RUNE, 500]] as [number, number][]
    };

    test('provisions runes before the tour when the bridge is already repaired', () => {
        const s = runeKit(snap(bridged), true);
        expect(s !== null && s.kind === 'withdraw' && s.items.some(i => i.id === HD_ID.LAW_RUNE)).toBe(true);
    });

    test('still reaches the barcrawl once the kit is aboard', () => {
        const stocked = snap({
            ...bridged,
            invIds: [[HD_ID.LAW_RUNE, 60], [HD_ID.AIR_RUNE, 350], [HD_ID.WATER_RUNE, 120],
                [HD_ID.EARTH_RUNE, 120], [HD_ID.FIRE_RUNE, 130], [HD_ID.DEATH_RUNE, 80],
                [HD_ID.CHAOS_RUNE, 80], [HD_ID.COINS, 20_000]] as [number, number][]
        });
        expect(runeKit(stocked, true)).toBeNull();
    });
});

describe('Horror from the Deep — an account that already owns the kit', () => {
    // Why: the prep branch reads the bank before the shop, so an owned hammer is not bought twice.
    const banked: [number, number][] = [
        [HD_ID.HAMMER, 1], [HD_ID.NAILS, 50], [HD_ID.PLANK, 10]
    ];

    test('withdraws the hammer instead of buying one', () => {
        const s = step({ invIds: [[HD_ID.HAMMER, 0]], bankIds: banked });
        expect(s.kind).toBe('withdraw');
        expect(s.kind === 'withdraw' && s.items[0]?.id).toBe(HD_ID.HAMMER);
    });

    test('withdraws nails instead of mining and smithing them', () => {
        const s = step({ invIds: [[HD_ID.HAMMER, 1]], bankIds: banked });
        expect(s.kind).toBe('withdraw');
        expect(s.kind === 'withdraw' && s.items[0]?.id).toBe(HD_ID.NAILS);
    });

    test('takes only the planks it is short of', () => {
        const s = step({
            invIds: [[HD_ID.HAMMER, 1], [HD_ID.NAILS, NAILS_NEEDED], [HD_ID.PLANK, 1]],
            bankIds: banked
        });
        expect(s.kind === 'withdraw' && s.items[0]?.qty).toBe(PLANKS_NEEDED - 1);
    });
});
