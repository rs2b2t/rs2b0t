import { customName } from '../../../../lib/questSteps.js';
import { describe, expect, test } from 'bun:test';
import {
    COAL_NEED,
    EW_FLAG,
    EW_ITEM,
    EW_STAGE,
    decide,
    elementalworkshop,
    ewArea,
    hasHeldSlashTool,
    hasSlashTool,
    hasWeapon,
    parseElementalWorkshopJournal,
    surfaceLoadout
} from '#/bot/api/ai/quests/defs/elementalworkshop/index.js';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import type { QuestProgress, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const SEERS: WorldTile = { x: 2725, z: 3491, level: 0 };
const WORKSHOP: WorldTile = { x: 2716, z: 9888, level: 0 };
const BRONZE_PICK = 1265;
const STEEL_SCIM = 1325;

function invIds(...entries: [number, number][]): Map<number, number> {
    return new Map(entries);
}

function invNames(...names: string[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const name of names) {
        const key = name.toLowerCase();
        map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
}

function progress(stage: number, flags: string[] = []): QuestProgress {
    return { stage, flags: new Set(flags) };
}

function snap(options: {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    flags?: string[];
    invIds?: [number, number][];
    inv?: string[];
    bankIds?: [number, number][];
    bank?: [string, number][];
    bankKnown?: boolean;
    tile?: WorldTile | null;
    freeSlots?: number;
    attack?: number;
    mining?: number;
    worn?: string[];
    wornIds?: number[];
} = {}): QuestSnapshot {
    const stage = options.stage ?? EW_STAGE.NOT_STARTED;
    return {
        journal: options.journal ?? (stage === EW_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress'),
        inv: invNames(...(options.inv ?? [])),
        invIds: invIds(...(options.invIds ?? [])),
        worn: new Set((options.worn ?? []).map(n => n.toLowerCase())),
        wornIds: new Set(options.wornIds ?? []),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage,
        progress: progress(stage, options.flags ?? []),
        bank: new Map((options.bank ?? []).map(([n, q]) => [n.toLowerCase(), q])),
        bankIds: invIds(...(options.bankIds ?? [])),
        bankKnown: options.bankKnown ?? true,
        tile: options.tile === undefined ? SEERS : options.tile,
        // Why: the quest arms itself from the bank, so a fixture with no Attack level can wield nothing.
        attack: options.attack ?? 60,
        mining: options.mining ?? 30,
        freeSlots: options.freeSlots ?? 20
    };
}

/** Full bank kit for a realistic low-level EW account (tools not held). */
function realisticBank(): { bankIds: [number, number][]; bank: [string, number][] } {
    return {
        bankIds: [
            [EW_ITEM.KNIFE.id, 1],
            [EW_ITEM.HAMMER.id, 1],
            [BRONZE_PICK, 1],
            [EW_ITEM.THREAD.id, 2],
            [EW_ITEM.LEATHER.id, 1],
            [EW_ITEM.NEEDLE.id, 1],
            [EW_ITEM.COAL.id, 8],
            [STEEL_SCIM, 1],
            [EW_ITEM.COINS.id, 50_000]
        ],
        bank: [
            ['knife', 1],
            ['hammer', 1],
            ['bronze pickaxe', 1],
            ['thread', 2],
            ['leather', 1],
            ['needle', 1],
            ['coal', 8],
            ['lobster', 20],
            ['steel scimitar', 1],
            ['coins', 50_000]
        ]
    };
}

describe('Elemental Workshop journal parsing', () => {
    test('maps not-started journal text', () => {
        expect(parseElementalWorkshopJournal(
            '@dbl@I can start this quest by reading a|@dre@book@dbl@ found in @dre@Seers village@dbl@.'
        )?.stage).toBe(EW_STAGE.NOT_STARTED);
    });

    test('maps read-book journal text', () => {
        expect(parseElementalWorkshopJournal(
            '@str@I have found a battered book in a house in Seers Village.|@str@It tells of magic ore and a workshop created to fashion it.||@dbl@Where is this workshop and how do I get in?'
        )?.stage).toBe(EW_STAGE.READ_BOOK);
    });

    test('maps slashed-book journal text', () => {
        expect(parseElementalWorkshopJournal(
            '@str@I have found a battered book in a house in Seers Village.|@str@Cutting open the spine of the book with a blade,|@str@I found a key hidden under the leather binding.||@dbl@Where is this workshop and how do I get in?'
        )?.stage).toBe(EW_STAGE.SLASHED);
    });

    test('maps entered-workshop journal text', () => {
        expect(parseElementalWorkshopJournal(
            '@str@I have found a secret door in the Seers Village smithy.||@str@Where is this workshop and how do I get in?||@dbl@There is obviously lots to do here.'
        )?.stage).toBe(EW_STAGE.ENTERED);
    });

    test('maps quest complete journal text', () => {
        expect(parseElementalWorkshopJournal('@red@QUEST COMPLETE!')?.stage).toBe(EW_STAGE.COMPLETE);
    });

    test('parses machinery flags while inside the entered branch', () => {
        const text = [
            'I have found a secret door in the Seers Village smithy.',
            'I managed to get the waterwheel in the northern water area going by turning some valves and pulling a lever.',
            'The bellows in the eastern air area are now fixed, I just needed to stitch some leather over that hole.',
            'I lit the furnace with lava taken from the trough, using the stone bowl I found.',
            'I have made a bar from the elemental ore.',
            'Now I just need to make something from it.'
        ].join('|');
        const p = parseElementalWorkshopJournal(text);
        expect(p?.stage).toBe(EW_STAGE.ENTERED);
        expect(p?.flags.has(EW_FLAG.WATER)).toBe(true);
        expect(p?.flags.has(EW_FLAG.BELLOWS)).toBe(true);
        expect(p?.flags.has(EW_FLAG.FURNACE)).toBe(true);
        expect(p?.flags.has(EW_FLAG.MADE_BAR)).toBe(true);
    });

    test('does not invent a stage from unrecognized text', () => {
        expect(parseElementalWorkshopJournal(['Elemental Workshop', 'Loading…'])).toBeUndefined();
    });
});

describe('Elemental Workshop area classification', () => {
    test('classifies seers, workshop, and unknown tiles', () => {
        expect(ewArea(SEERS)).toBe('seers');
        expect(ewArea(WORKSHOP)).toBe('workshop');
        expect(ewArea({ x: 3200, z: 3200, level: 0 })).toBe('elsewhere');
        expect(ewArea(null)).toBe('unknown');
    });
});

describe('Elemental Workshop decide()', () => {
    test('module is registered with the AIO record', () => {
        expect(elementalworkshop.record.id).toBe('elemental_workshop');
        expect(elementalworkshop.ownsInventory).toBe(true);
    });

    test('complete and unknown short-circuit', () => {
        expect(decide(snap({ journal: 'complete', stage: EW_STAGE.COMPLETE })).kind).toBe('done');
        expect(decide(snap({ journal: 'unknown' })).kind).toBe('wait');
    });

    test('not started searches the bookcase when the book is missing', () => {
        expect(customName(decide(snap({ stage: EW_STAGE.NOT_STARTED })))).toBe(
            'search Seers bookcase for the Battered book'
        );
    });

    test('not started reads a held battered book', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.NOT_STARTED,
            invIds: [[EW_ITEM.BATTERED_BOOK.id, 1]]
        })))).toBe('read the Battered book');
    });

    test('after reading, sources a knife then slashes the book', () => {
        const needKnife = decide(snap({
            stage: EW_STAGE.READ_BOOK,
            invIds: [[EW_ITEM.BATTERED_BOOK.id, 1]]
        }));
        expect(needKnife.kind === 'grabGround' || needKnife.kind === 'withdraw' || needKnife.kind === 'wait').toBe(true);

        expect(customName(decide(snap({
            stage: EW_STAGE.READ_BOOK,
            invIds: [[EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.KNIFE.id, 1]]
        })))).toBe('slash the Battered book for the key');
    });

    test('with key, provisions tools from the bank before entering', () => {
        const kit = realisticBank();
        const step = decide(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1]],
            bankIds: kit.bankIds,
            bank: kit.bank
        }));
        // Hammer/thread/coal/pickaxe/food/weapon withdrawals come before enter.
        expect(step.kind).toBe('withdraw');
    });

    test('requests missing Thread after slashing the book, then withdraws it and enters', () => {
        const s = snap({
            stage: EW_STAGE.SLASHED,
            tile: { x: 2721, z: 3493, level: 0 },
            invIds: [[995, 782], [379, 8], [1305, 1], [2886, 1], [946, 1], [2887, 1], [2347, 1], [453, 4]],
            inv: [
                'Coins', ...Array(8).fill('Lobster'), 'Dragon longsword', 'Battered book',
                'Knife', 'Battered key', 'Hammer', ...Array(4).fill('Coal')
            ],
            wornIds: [BRONZE_PICK, 1844, 1845, 1846],
            bankIds: [[995, 3585742], [1777, 376], [2887, 7], [379, 16]],
            freeSlots: 10
        });
        expect(decide(s)).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Thread', count: 1 }] });

        const stocked = { ...s, bankIds: new Map(s.bankIds).set(1734, 1) };
        expect(decide(stocked)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Thread', id: 1734, qty: 1 }] });

        const ready = { ...s, invIds: new Map(s.invIds).set(1734, 1), inv: new Map(s.inv).set('thread', 1), freeSlots: 9 };
        expect(customName(decide(ready))).toBe('enter the Elemental Workshop');
    });

    test('empty pack + bank kit scans bank when bank is unknown', () => {
        const step = decide(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1]],
            bankKnown: false
        }));
        expect(step.kind).toBe('scanBank');
    });

    test('collects a pickaxe when the bank is known empty', () => {
        const step = decide(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [
                [EW_ITEM.BATTERED_KEY.id, 1],
                [EW_ITEM.BATTERED_BOOK.id, 1],
                [EW_ITEM.KNIFE.id, 1],
                [EW_ITEM.HAMMER.id, 1],
                [EW_ITEM.THREAD.id, 1],
                [EW_ITEM.COAL.id, COAL_NEED],
                [STEEL_SCIM, 1]
            ],
            bankKnown: true,
            bankIds: [],
            bank: []
        }));
        expect(step).toMatchObject({ kind: 'grabGround', item: 'Bronze pickaxe' });
    });

    test('after death (ENTERED, no key on surface) cuts another key before going back in', () => {
        // Push opens the odd wall only from the stairs side, so the way in wants the key again.
        const lost = (invIds: [number, number][], bankIds: [number, number][] = []) => decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [],
            invIds,
            bankKnown: true,
            bankIds,
            bank: []
        }));
        expect(customName(lost([[EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.KNIFE.id, 1]]))).toBe('slash the Battered book for the key');
        expect(customName(lost([[EW_ITEM.KNIFE.id, 1]]))).toBe('search Seers bookcase for the Battered book');
        expect(lost([], [[EW_ITEM.BATTERED_KEY.id, 1]])).toMatchObject({ kind: 'withdraw', items: [{ id: EW_ITEM.BATTERED_KEY.id }] });
    });

    test('the bar held outside without the book fetches the book first', () => {
        const step = decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [],
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.ELEMENTAL_METAL.id, 1], [EW_ITEM.HAMMER.id, 1]],
            bankKnown: true,
            bankIds: [],
            bank: []
        }));
        expect(customName(step)).toBe('search Seers bookcase for the Battered book');
    });

    test('after death re-enters with the key when loadout is ready', () => {
        const step = decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [],
            invIds: [
                [EW_ITEM.BATTERED_KEY.id, 1],
                [EW_ITEM.BATTERED_BOOK.id, 1],
                [EW_ITEM.KNIFE.id, 1],
                [EW_ITEM.HAMMER.id, 1],
                [EW_ITEM.THREAD.id, 1],
                [EW_ITEM.LEATHER.id, 1],
                [EW_ITEM.NEEDLE.id, 1],
                [EW_ITEM.COAL.id, COAL_NEED],
                [BRONZE_PICK, 1],
                [STEEL_SCIM, 1]
            ],
            inv: ['lobster', 'lobster', 'lobster'],
            bankKnown: true,
            bankIds: [],
            bank: []
        }));
        expect(customName(step)).toBe('enter the Elemental Workshop');
    });

    test('before ENTERED, missing key re-slashes the book when a knife is held', () => {
        // Journal can already be SLASHED while the key was lost before first entry,
        // re-cut the spine rather than hard-wait.
        const step = decide(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [[EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.KNIFE.id, 1]],
            bankKnown: true,
            bankIds: [],
            bank: []
        }));
        expect(customName(step)).toBe('slash the Battered book for the key');
    });

    test('after reading, withdraws steel scimitar from bank when knife is missing', () => {
        const step = decide(snap({
            stage: EW_STAGE.READ_BOOK,
            invIds: [[EW_ITEM.BATTERED_BOOK.id, 1]],
            bankIds: [[STEEL_SCIM, 1]],
            bank: [['steel scimitar', 1]]
        }));
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') {
            expect(step.items.some(i => i.id === STEEL_SCIM || /scimitar/i.test(i.name))).toBe(true);
        }
    });

    test('inside workshop without water flag starts the water wheel', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [],
            tile: WORKSHOP,
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.HAMMER.id, 1], [EW_ITEM.COAL.id, 4], [1265, 1]]
        })))).toBe('start the water wheel');
    });

    test('after water, searches crates when leather/needle are missing for bellows', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER],
            tile: WORKSHOP,
            invIds: [[EW_ITEM.THREAD.id, 1]]
        })))).toBe('search crates for leather/needle');
    });

    test('fixes bellows when leather, needle, and thread are held', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER],
            tile: WORKSHOP,
            invIds: [
                [EW_ITEM.LEATHER.id, 1],
                [EW_ITEM.NEEDLE.id, 1],
                [EW_ITEM.THREAD.id, 1]
            ]
        })))).toBe('fix the bellows');
    });

    test('lights the furnace after bellows when a bowl is held', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER, EW_FLAG.BELLOWS],
            tile: WORKSHOP,
            invIds: [[EW_ITEM.STONE_BOWL.id, 1]]
        })))).toBe('light the furnace with lava');
    });

    test('mines ore once the furnace is lit', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER, EW_FLAG.BELLOWS, EW_FLAG.FURNACE],
            tile: WORKSHOP,
            invIds: [[1265, 1], [EW_ITEM.COAL.id, 4]]
        })))).toBe('mine Elemental ore from the Earth elemental');
    });

    test('smelts once ore and coal are held', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER, EW_FLAG.BELLOWS, EW_FLAG.FURNACE],
            tile: WORKSHOP,
            invIds: [[EW_ITEM.ELEMENTAL_ORE.id, 1], [EW_ITEM.COAL.id, 4]]
        })))).toBe('smelt Elemental metal at the furnace');
    });

    test('smiths the shield when elemental metal is held with book and hammer', () => {
        expect(customName(decide(snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER, EW_FLAG.BELLOWS, EW_FLAG.FURNACE],
            tile: WORKSHOP,
            invIds: [
                [EW_ITEM.ELEMENTAL_METAL.id, 1],
                [EW_ITEM.BATTERED_BOOK.id, 1],
                [EW_ITEM.HAMMER.id, 1]
            ]
        })))).toBe('smith the Elemental shield');
    });

    test('empty and full stone bowls share a display name, so ids must differ', () => {
        expect(EW_ITEM.STONE_BOWL.name).toBe(EW_ITEM.STONE_BOWL_FULL.name);
        expect(EW_ITEM.STONE_BOWL.id).not.toBe(EW_ITEM.STONE_BOWL_FULL.id);
    });
});

describe('Elemental Workshop supplies helpers', () => {
    test('knife counts as slash tool but not as combat weapon', () => {
        const s = snap({ invIds: [[EW_ITEM.KNIFE.id, 1]], inv: ['Knife'] });
        expect(hasHeldSlashTool(s)).toBe(true);
        expect(hasSlashTool(s)).toBe(true);
        expect(hasWeapon(s)).toBe(false);
    });

    test('worn scimitar counts as slash/weapon but not held slash for book useOn', () => {
        const s = snap({ worn: ['Steel scimitar'], wornIds: [STEEL_SCIM] });
        expect(hasHeldSlashTool(s)).toBe(false);
        expect(hasSlashTool(s)).toBe(true);
        expect(hasWeapon(s)).toBe(true);
    });

    test('surfaceLoadout withdraws a full entry kit from a realistic bank seed', () => {
        const kit = realisticBank();
        const step = surfaceLoadout(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1]],
            bankIds: kit.bankIds,
            bank: kit.bank,
            freeSlots: 28
        }), true, true);
        expect(step?.kind).toBe('withdraw');
        if (step?.kind === 'withdraw') {
            const names = step.items.map(i => i.name.toLowerCase());
            expect(names.some(n => n.includes('hammer'))).toBe(true);
            expect(names.some(n => n.includes('pickaxe'))).toBe(true);
            expect(names.some(n => n.includes('coal'))).toBe(true);
            expect(names.some(n => n.includes('lobster'))).toBe(true);
            expect(names.some(n => n.includes('scimitar') || n === 'knife')).toBe(true);
        }
    });

    test('surfaceLoadout deposits junk when free slots cannot fit the kit', () => {
        const kit = realisticBank();
        const step = surfaceLoadout(snap({
            stage: EW_STAGE.SLASHED,
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1]],
            inv: ['Bones', 'Bones', 'Bones'],
            bankIds: kit.bankIds,
            bank: kit.bank,
            freeSlots: 2
        }), true, true);
        expect(step?.kind).toBe('deposit');
    });
});


describe('Elemental Workshop coal gathering', () => {
    function gathering(options: Parameters<typeof snap>[0] = {}): QuestSnapshot {
        return snap({
            stage: EW_STAGE.ENTERED,
            flags: [EW_FLAG.WATER, EW_FLAG.BELLOWS, EW_FLAG.FURNACE],
            invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.HAMMER.id, 1], [BRONZE_PICK, 1], [STEEL_SCIM, 1]],
            inv: ['Battered book', 'Hammer', 'Bronze pickaxe', 'Steel scimitar', 'Lobster', 'Lobster', 'Lobster'],
            ...options
        });
    }

    test('scans an unknown bank before mining coal', () => {
        expect(decide(gathering({ bankKnown: false })).kind).toBe('scanBank');
    });

    test('mines missing coal when the known bank is empty', () => {
        const step = decide(gathering());
        expect(step.kind).toBe('mineRock');
        if (step.kind === 'mineRock') {
            expect(step.rock).toBe('Coal');
            expect(step.item).toBe('Coal');
            expect(step.qty).toBe(4);
        }
    });

    test('withdraws partial banked coal before mining the remainder', () => {
        const s = gathering({ bankIds: [[EW_ITEM.COAL.id, 2]] });
        const step = decide(s);
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items).toContainEqual({ name: 'Coal', id: 453, qty: 2 });
        s.bankIds = new Map();
        s.invIds = new Map([...s.invIds!, [EW_ITEM.COAL.id, 2]]);
        const mining = decide(s);
        expect(mining.kind).toBe('mineRock');
        if (mining.kind === 'mineRock') expect(mining.qty).toBe(2);
    });

    test('redecides after each coal and enters the workshop at four', () => {
        const s = gathering();
        for (const count of [1, 2, 3]) {
            s.invIds = new Map([...s.invIds!, [EW_ITEM.COAL.id, count]]);
            const step = decide(s);
            expect(step.kind).toBe('mineRock');
            if (step.kind === 'mineRock') expect(step.qty).toBe(4 - count);
        }
        s.invIds = new Map([...s.invIds!, [EW_ITEM.COAL.id, 4]]);
        expect(customName(decide(s))).toBe('enter the Elemental Workshop');
    });

    test('reserves space for all missing coal even when the full pack only holds kept items', () => {
        const s = gathering({ freeSlots: 0, inv: ['Lobster', 'Battered book', 'Bronze pickaxe', 'Coal'] });
        s.invIds = new Map([...s.invIds!, [EW_ITEM.COAL.id, 2]]);
        const step = decide(s);
        expect(step.kind).toBe('deposit');
        if (step.kind === 'deposit') {
            expect(step.keep.map(name => name.toLowerCase())).not.toContain('lobster');
            expect(step.keepIds).toContain(EW_ITEM.COAL.id);
            expect(step.keepIds).toContain(EW_ITEM.BATTERED_BOOK.id);
            expect(step.keepIds).toContain(BRONZE_PICK);
        }
    });

    test('reserves the coal deficit before withdrawing partial bank stock', () => {
        expect(decide(gathering({ freeSlots: 1, bankIds: [[EW_ITEM.COAL.id, 2]] })).kind).toBe('deposit');
    });

    test('withdraws a usable bank pickaxe before mining', () => {
        const s = gathering({ wornIds: [1275], bankIds: [[BRONZE_PICK, 1]] });
        s.invIds = new Map([[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.HAMMER.id, 1], [STEEL_SCIM, 1]]);
        const step = decide(s);
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items).toContainEqual({ name: 'Bronze pickaxe', id: BRONZE_PICK, qty: 1 });
    });

    test('sources a bronze pickaxe if no usable one is owned', () => {
        const s = gathering({ invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1]], wornIds: [1275] });
        const step = decide(s);
        expect(step.kind).toBe('grabGround');
        if (step.kind === 'grabGround') expect(step.item).toBe('Bronze pickaxe');
    });

    test('uses an equipped usable pickaxe without fetching another', () => {
        const s = gathering({ invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1]], wornIds: [1269] });
        expect(decide(s).kind).toBe('mineRock');
    });

    test('waits visibly below Mining 30 when coal cannot be banked', () => {
        const step = decide(gathering({ mining: 29 }));
        expect(step.kind).toBe('wait');
        if (step.kind === 'wait') expect(step.reason).toMatch(/Mining 30/);
    });

    test('uses banked coal at the quest minimum Mining level', () => {
        const step = decide(gathering({ mining: 20, bankIds: [[EW_ITEM.COAL.id, 4]] }));
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items).toContainEqual({ name: 'Coal', id: 453, qty: 4 });
    });

    test('leaves the workshop to gather coal while preserving elemental ore', () => {
        expect(customName(decide(gathering({ tile: WORKSHOP, invIds: [[EW_ITEM.ELEMENTAL_ORE.id, 1]] })))).toBe('leave workshop for Coal');
        const step = decide(gathering({ freeSlots: 0, invIds: [[EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.ELEMENTAL_ORE.id, 1], [BRONZE_PICK, 1]] }));
        expect(step.kind).toBe('deposit');
        if (step.kind === 'deposit') expect(step.keepIds).toContain(EW_ITEM.ELEMENTAL_ORE.id);
    });

    test('returns with an existing elemental bar without gathering coal', () => {
        const s = gathering({ mining: 20 });
        s.invIds = new Map([...s.invIds!, [EW_ITEM.ELEMENTAL_METAL.id, 1]]);
        expect(customName(decide(s))).toBe('re-enter the workshop to smith the shield');
    });
});
