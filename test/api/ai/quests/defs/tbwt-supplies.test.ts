import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';
import { decide } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { withOneDrawn } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

import {
    TB_ARMOUR,
    TB_ID,
    TB_LUBUFU,
    TB_MAIN,
    TB_NAME,
    TB_POTIONS,
    TB_SPEARS,
    TB_TAMAYU,
    TB_TINSAY,
    TB_TIADECHE
} from '#/bot/api/ai/quests/defs/tbwt/areas.js';
import {
    arrowChoice,
    bowChoice,
    dosesWanted,
    outstandingSupplies,
    potionsInBank,
    prepare,
    spearInBank,
    spearWanted
} from '#/bot/api/ai/quests/defs/tbwt/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { packFields, runDeposit, slots, type PackSlot } from '../deposit-step.fixture.js';
import { progressFlags, type ProgressOptions } from './tbwt-progress.fixture.js';

const KARAMJA = { x: 2780, z: 3087, level: 0 };

const IRON = TB_SPEARS[0]!;
const STEEL = TB_SPEARS[1]!;
const RUNE = TB_SPEARS[4]!;
const DOSE4 = TB_POTIONS[0]!;
const DOSE2 = TB_POTIONS[2]!;
const DOSE1 = TB_POTIONS[3]!;

/** The kit a 70-ranged account with a stocked bank ends up in. */
const KIT = ['Maple shortbow', 'Adamant arrow', ...TB_ARMOUR];

interface Options extends ProgressOptions {
    invIds?: [number, number][];
    inv?: [string, number][];
    bank?: [string, number][];
    bankIds?: [number, number][];
    bankKnown?: boolean;
    worn?: string[];
    freeSlots?: number;
    ranged?: number;
}

function snap(options: Options = {}): QuestSnapshot {
    const flags = progressFlags(options);
    return {
        journal: 'inProgress',
        inv: new Map(options.inv ?? []),
        invIds: new Map(options.invIds ?? []),
        worn: new Set((options.worn ?? []).map(n => n.toLowerCase())),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage: TB_MAIN.STARTED,
        progress: { stage: TB_MAIN.STARTED, flags },
        bank: new Map((options.bank ?? []).map(([n, q]) => [n.toLowerCase(), q])),
        bankIds: new Map(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true,
        tile: KARAMJA,
        freeSlots: options.freeSlots ?? 14,
        ranged: options.ranged ?? 70
    };
}

const names = (options: Options = {}): string[] => outstandingSupplies(snap(options)).map(s => s.name);

/** Worn kit, food and coin, so only the quest supplies are under test. */
const DRESSED: Options = {
    worn: KIT,
    inv: [['coins', 500], ['lobster', 6]]
};

describe('tbwt flexible armour', () => {
    afterEach(() => spyOn(Skills, 'level').mockRestore());
    const ready: Options = { ...DRESSED, lubufu: TB_LUBUFU.COMPLETE,
        tamayu: TB_TAMAYU.COMPLETE, tinsay: TB_TINSAY.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL };
    const lower = ['Adamant chainbody', 'Adamant platelegs', 'Adamant full helm'];
    const leather = ['Leather body', 'Leather chaps', 'Leather cowl'];

    test('withdraws a complete banked leather kit', () => {
        spyOn(Skills, 'level').mockReturnValue(1);
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow'],
            bank: leather.map(name => [name, 1]) }));
        expect(step?.kind === 'withdraw' ? step.items.map(item => item.name) : step).toEqual(leather);
    });

    test('equips carried leather without a bank trip', () => {
        spyOn(Skills, 'level').mockReturnValue(1);
        const step = prepare(snap({ ...ready, bankKnown: false, worn: ['Maple shortbow', 'Adamant arrow'],
            inv: [...(ready.inv ?? []), ...leather.map((name): [string, number] => [name.toLowerCase(), 1])] }));
        expect(step?.kind).toBe('custom');
    });

    test('retains worn leather even with metal armor banked', () => {
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow', ...leather],
            bank: lower.map(name => [name, 1]) }));
        expect(step).toBeNull();
    });

    test('withdraws lower armor when Rune is not owned', () => {
        spyOn(Skills, 'level').mockReturnValue(70);
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow'],
            bank: lower.map(name => [name, 1]) }));
        expect(step?.kind === 'withdraw' ? step.items.map(item => item.name) : step).toEqual(lower);
    });

    test('skips banked Rune when Defence is insufficient', () => {
        spyOn(Skills, 'level').mockReturnValue(30);
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow'],
            bank: [...TB_ARMOUR, ...lower].map(name => [name, 1]) }));
        expect(step?.kind === 'withdraw' ? step.items.map(item => item.name) : step).toEqual(lower);
    });

    test('keeps worn alternatives even when Rune is banked', () => {
        spyOn(Skills, 'level').mockReturnValue(70);
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow', ...lower],
            bank: TB_ARMOUR.map(name => [name, 1]) }));
        expect(step).toBeNull();
    });

    test('waits rather than departing with empty armor slots', () => {
        spyOn(Skills, 'level').mockReturnValue(30);
        const step = prepare(snap({ ...ready, worn: ['Maple shortbow', 'Adamant arrow'] }));
        expect(step?.kind).toBe('wait');
    });
});

describe('tbwt supplies', () => {
    test('a fresh quest only requires the fishing net', () => {
        expect(names()).toEqual([TB_NAME.NET]);
    });

    // Why: each of these is consumed by one leg, and a supply left on the list after its leg drags the bot back across the ferry for it.
    test('a supply drops off the list the moment its leg is behind us', () => {
        expect(names({ tinsay: TB_TINSAY.GIVEN_RUM })).not.toContain(TB_NAME.KNIFE);
        expect(names({ tinsay: TB_TINSAY.GIVEN_SANDWICH })).not.toContain(TB_NAME.SEAWEED);
        expect(names({ tamayu: TB_TAMAYU.COMPLETE, tinsay: TB_TINSAY.COMPLETE, lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL }))
            .toEqual([]);
    });

    test('a made sandwich retires the seaweed before Tinsay has eaten it', () => {
        expect(names({ tinsay: TB_TINSAY.FETCH_SANDWICH, invIds: [[TB_ID.SANDWICH, 1]] }))
            .not.toContain(TB_NAME.SEAWEED);
    });
});

describe('tbwt spear choice', () => {
    test('any tier in the pack satisfies the leg, poisoned or bare', () => {
        expect(spearWanted(snap({ invIds: [[RUNE.id, 1]] }))).toBe(false);
        expect(spearWanted(snap({ invIds: [[STEEL.kpId, 1]] }))).toBe(false);
        expect(spearWanted(snap({ spear: true }))).toBe(false);
        expect(spearWanted(snap({ tamayu: TB_TAMAYU.COMPLETE }))).toBe(false);
    });

    // Why: the paste is the poison, not the shaft, a pack that lost the spear still has to replace it.
    test('paste alone does not count as a spear', () => {
        expect(spearWanted(snap({ invIds: [[TB_ID.KARAMBWAN_POISON_PASTE, 1]] }))).toBe(true);
    });

    // Why: `inv_del(inv, $spear, 1)` means Tamayu keeps it, so the bank gives up its cheapest one.
    test('the cheapest spear in the bank is the one drawn', () => {
        expect(spearInBank(snap({ bankIds: [[RUNE.id, 1], [IRON.id, 1]] }))?.name).toBe(IRON.name);
        expect(spearInBank(snap({ bankIds: [[RUNE.id, 1]] }))?.name).toBe(RUNE.name);
    });

    test('a ready-poisoned spear is taken when the bank holds no bare one', () => {
        expect(spearInBank(snap({ bankIds: [[STEEL.kpId, 1]] }))?.name).toBe(STEEL.kpName);
    });

    // Why: bronze sets neither flag Tamayu checks, and a dragon spear is worth more than the quest.
    test('bronze and dragon are never drawn', () => {
        expect(spearInBank(snap({ bankIds: [[1237, 1], [1249, 1], [3170, 1], [3176, 1]] }))).toBeNull();
    });

    // Why: an empty bank is not a dead end, the Jogres on this quest's own route drop spears.
    test('a bank with no spear parks nothing, so the hunt can run', () => {
        const step = prepare(snap({
            ...DRESSED,
            invIds: [
                [TB_ID.NET, 1], [TB_ID.KNIFE, 1], [TB_ID.PESTLE, 1], [TB_ID.TINDERBOX, 1],
                [TB_ID.SEAWEED, 1], [DOSE4.id, 1]
            ]
        }));
        expect(step).toBeNull();
    });
});

describe('tbwt agility doses', () => {
    test('four doses in any mix satisfy him', () => {
        expect(dosesWanted(snap({ invIds: [[DOSE1.id, 1]] }))).toBe(false);
        expect(dosesWanted(snap({ agility: true }))).toBe(false);
        expect(dosesWanted(snap({ tamayu: TB_TAMAYU.COMPLETE }))).toBe(false);
        expect(dosesWanted(snap())).toBe(true);
    });

    test('bottles are drawn fullest first, up to four doses', () => {
        expect(potionsInBank(snap({ bankIds: [[DOSE4.id, 3]] })))
            .toEqual([{ name: DOSE4.name, qty: 1, id: DOSE4.id }]);
        expect(potionsInBank(snap({ bankIds: [[DOSE2.id, 5]] })))
            .toEqual([{ name: DOSE2.name, qty: 2, id: DOSE2.id }]);
        expect(potionsInBank(snap({ bankIds: [[DOSE2.id, 1], [DOSE1.id, 4]] })))
            .toEqual([
                { name: DOSE2.name, qty: 1, id: DOSE2.id },
                { name: DOSE1.name, qty: 2, id: DOSE1.id }
            ]);
        expect(potionsInBank(snap())).toEqual([]);
    });

    // Why: no shop on the island sells one and no leg of this quest brews one.
    test('a bank with no agility potion parks with a reason', () => {
        const step = prepare(snap({
            ...DRESSED,lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL,
            invIds: [
                [TB_ID.NET, 1], [TB_ID.KNIFE, 1], [TB_ID.PESTLE, 1], [TB_ID.TINDERBOX, 1],
                [TB_ID.SEAWEED, 1], [IRON.id, 1]
            ]
        }));
        expect(step?.kind).toBe('wait');
        expect(step?.kind === 'wait' && step.reason).toContain('agility potion');
    });
});

describe('tbwt ranged kit', () => {
    const bows: [string, number][] = [['Magic shortbow', 1], ['Yew shortbow', 1], ['Maple shortbow', 1]];

    test('the best bow the account can draw wins', () => {
        expect(bowChoice(snap({ bank: bows, ranged: 70 }))).toBe('Magic shortbow');
        expect(bowChoice(snap({ bank: bows, ranged: 45 }))).toBe('Yew shortbow');
        expect(bowChoice(snap({ bank: bows, ranged: 31 }))).toBe('Maple shortbow');
    });

    test('keeps a worn bow that can fire the available arrows', () => {
        expect(bowChoice(snap({ bank: bows, worn: ['Willow longbow', 'Mithril arrow'] }))).toBe('Willow longbow');
    });

    test('nothing wieldable reads as no bow at all', () => {
        expect(bowChoice(snap({ bank: [['Magic shortbow', 1]], ranged: 20 }))).toBeNull();
        expect(bowChoice(snap())).toBeNull();
    });

    test('arrows fall back down the tiers the bow can fire', () => {
        expect(arrowChoice(snap({ bank: [['Rune arrow', 500], ['Adamant arrow', 500]] }), 'Magic shortbow')).toBe('Adamant arrow');
        expect(arrowChoice(snap({ bank: [['Rune arrow', 500]] }), 'Yew shortbow')).toBe('Rune arrow');
        expect(arrowChoice(snap({ worn: ['Rune arrow'], bank: [['Mithril arrow', 500]] }), 'Maple longbow')).toBe('Mithril arrow');
        expect(arrowChoice(snap({ bank: [['Steel arrow', 500]] }), 'Oak shortbow')).toBe('Steel arrow');
        expect(arrowChoice(snap({ bank: [['Bronze arrow', 500]] }), 'Shortbow')).toBe('Bronze arrow');
        expect(arrowChoice(snap(), 'Shortbow')).toBeNull();
    });

    const sandwich = { lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL, tamayu: TB_TAMAYU.COMPLETE, tinsay: TB_TINSAY.FETCH_SANDWICH };

    test('the monkey hunt replaces worn Rune arrows with Iron before firing a Shortbow', () => {
        const armour = ['Adamant full helm', 'Rune platebody', 'Rune platelegs'];
        const state = snap({
            ...sandwich, agility: true, spear: true,
            worn: [...armour, 'Shortbow', 'Rune arrow'],
            inv: [['seaweed', 1], ['shark', 6], ['coins', 395], ['dragon longsword', 1], ['raw karambwanji', 9]],
            invIds: [[2372, 1], [2376, 1], [385, 6], [2396, 1], [1275, 1], [3150, 9], [401, 1], [995, 395], [1305, 1], [1540, 1]],
            bank: [['Yew shortbow', 1295], ['Steel arrow', 801], ['Iron arrow', 762], ['Bronze arrow', 9]],
            bankIds: [[68, 1295], [886, 801], [884, 762], [882, 9]]
        });
        state.tile = { x: 2837, z: 3031, level: 0 };
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Iron arrow', qty: 200 }] });
        expect(decide(withOneDrawn(state, 884, 'Iron arrow'))).toMatchObject({ kind: 'custom', name: 'wear Iron arrow' });
        const worn = new Set([...armour, 'Shortbow', 'Iron arrow'].map(name => name.toLowerCase()));
        const inv = new Map(state.inv).set('rune arrow', 60);
        expect(decide({ ...state, worn, inv })).toMatchObject({ kind: 'custom', name: 'shoot a monkey for its corpse' });
    });

    test('the monkey hunt buys a shortbow when the bank only has unstrung yew shortbows', () => {
        const armour = ['Adamant full helm', 'Rune platebody', 'Rune platelegs'];
        const state = snap({
            ...sandwich, agility: true, spear: true, ranged: 60,
            worn: [...armour, 'Dragon longsword', 'Dragonfire shield', 'Rune arrow'],
            inv: [['seaweed', 1], ['shark', 6], ['coins', 339]],
            invIds: [[401, 1], [385, 6], [995, 339]],
            bank: [['Yew shortbow', 1295], ['Steel arrow', 801], ['Iron arrow', 762]],
            bankIds: [[68, 1295], [886, 801], [884, 762]]
        });
        state.tile = { x: 2615, z: 3332, level: 0 };
        expect(decide({ ...state, bankKnown: false }).kind).toBe('scanBank');
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Iron arrow', qty: 200 }] });
        state.worn.delete('rune arrow');
        state.worn.add('iron arrow');
        expect(decide(state)).toMatchObject({ kind: 'buy', item: 'Shortbow', qty: 1, shop: { npc: 'Hickton' } });
        expect(decide(withOneDrawn(state, 841, 'Shortbow'))).toMatchObject({ kind: 'custom', name: 'wear Shortbow' });
        const worn = new Set([...armour, 'Shortbow', 'Iron arrow'].map(name => name.toLowerCase()));
        expect(decide({ ...state, worn })).toMatchObject({ kind: 'custom', name: 'shoot a monkey for its corpse' });
    });

    test('the monkey hunt waits if the only arrows are too strong for a Shortbow', () => {
        const state = snap({
            ...sandwich, worn: [...TB_ARMOUR, 'Rune arrow'],
            bank: [['Steel arrow', 801]],
            inv: DRESSED.inv, invIds: [[401, 1]]
        });
        expect(decide(state)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Shortbow') });
        state.worn.add('shortbow');
        expect(decide(state)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Shortbow') });
    });

    test('the monkey hunt draws a stronger bow when only Rune arrows are available', () => {
        const state = snap({
            ...sandwich, worn: [...TB_ARMOUR, 'Shortbow', 'Rune arrow'],
            bank: [['Yew shortbow', 1]], bankIds: [[857, 1]],
            inv: DRESSED.inv, invIds: [[401, 1]]
        });
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Yew shortbow', id: 857, qty: 1 }] });
    });

    test('the monkey hunt waits when the shortbow is unaffordable', () => {
        const state = snap({
            ...sandwich, worn: [...TB_ARMOUR, 'Iron arrow'],
            inv: [['seaweed', 1], ['lobster', 6], ['coins', 20]], invIds: [[401, 1], [379, 6], [995, 20]]
        });
        expect(decide({ ...state, bankCoins: 0 })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('gp') });
    });

    test('the monkey hunt withdraws the strung Magic shortbow and proceeds to wear it', async () => {
        const state = snap({
            ...sandwich, agility: true, spear: true,
            worn: ['Rune full helm', 'Rune platebody', 'Rune platelegs', 'Dragon longsword', 'Bronze arrow'],
            inv: [['seaweed', 1], ['swordfish', 6], ['coins', 380]],
            invIds: [[401, 1], [373, 6], [995, 380]],
            bank: [['Magic shortbow', 1], ['Yew longbow', 1]],
            bankIds: [[861, 1], [855, 1]]
        });
        state.tile = { x: 2615, z: 3332, level: 0 };
        const step = decide(state);
        expect(step.kind).toBe('withdraw');
        if (step.kind !== 'withdraw') return;
        const bow = { id: 861, name: 'Magic shortbow', count: 1, slot: 35, comId: 5382, ops: ['Withdraw-1'] };
        const pack: InvItemSnapshot[] = [];
        try {
            spyOn(Banking, 'open').mockResolvedValue(true);
            spyOn(reader, 'worldTile').mockReturnValue(state.tile);
            spyOn(reader, 'bankComId').mockReturnValue(5382);
            spyOn(reader, 'bankItems').mockReturnValue([bow]);
            spyOn(reader, 'bankSideItems').mockReturnValue(pack);
            spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
            spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 });
            spyOn(reader, 'varp').mockReturnValue(0);
            spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
            const click = spyOn(Input, 'invButton').mockImplementation(id => {
                if (id === bow.id) pack.push(bow);
                return true;
            });
            const log: string[] = [];
            const ok = await executeStep({ ...step, leaveOpen: true }, [], line => log.push(line));
            expect({ ok, log }).toEqual({ ok: true, log: [] });
            expect(click).toHaveBeenCalledWith(861, bow.slot, bow.comId, 1);
            expect(decide(withOneDrawn(state, bow.id, bow.name))).toMatchObject({ kind: 'custom', name: 'wear Magic shortbow' });
        } finally {
            mock.restore();
        }
    });

    test('unstrung Magic shortbows in the pack or bank do not outrank a banked Yew longbow', () => {
        const state = snap({
            ...sandwich, worn: [...TB_ARMOUR, 'Bronze arrow'],
            inv: [...DRESSED.inv!, ['magic shortbow', 1]], invIds: [[401, 1], [72, 1]],
            bank: [['Magic shortbow', 1], ['Yew longbow', 1]], bankIds: [[72, 1], [855, 1]]
        });
        expect(prepare(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Yew longbow', id: 855, qty: 1 }] });
    });

    test('a carried unstrung bow still needs its banked strung counterpart', () => {
        const state = snap({
            ...sandwich, worn: [...TB_ARMOUR, 'Bronze arrow'],
            inv: [...DRESSED.inv!, ['magic shortbow', 1]], invIds: [[401, 1], [72, 1]],
            bank: [['Magic shortbow', 1]], bankIds: [[861, 1]]
        });
        expect(prepare(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Magic shortbow', id: 861, qty: 1 }] });
    });

    test('only requests a bow and arrows when a monkey corpse is still needed', () => {
        const opts = { ...DRESSED, worn: [...TB_ARMOUR], invIds: [[TB_ID.NET, 1], [TB_ID.SEAWEED, 1]] as [number, number][] };
        expect(prepare(snap(opts))).toBeNull();
        expect(prepare(snap({ ...opts, ...sandwich, invIds: [...opts.invIds, [TB_ID.MONKEY_CORPSE, 1]] }))).toBeNull();
        expect(prepare(snap({ ...opts, ...sandwich, bank: bows.concat([['Steel arrow', 200]]) }))).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Magic shortbow', qty: 1 }, { name: 'Steel arrow', qty: 200 }]
        });
    });

    test('uses an owned melee weapon for the Jogre bones after the monkey hunt', () => {
        const state = snap({ ...DRESSED, ...sandwich, tinsay: TB_TINSAY.FETCH_BONES,
            invIds: [[TB_ID.PESTLE, 1], [TB_ID.TINDERBOX, 1], [TB_ID.RAW_KARAMBWANJI, 1], [1333, 1]],
            inv: [...DRESSED.inv!, ['rune scimitar', 1]] });
        expect(prepare({ ...state, attack: 40 })).toMatchObject({ kind: 'custom', name: 'wear Rune scimitar' });
    });

    test('the monkey hunt names the missing ranged requirement', () => {
        const step = prepare(snap({ ...sandwich, ranged: 20, bank: [['Magic shortbow', 1]], inv: [['lobster', 6], ['coins', 500]] }));
        expect(step?.kind).toBe('wait');
        expect(step?.kind === 'wait' && step.reason).toContain('Ranged 20');
    });
});

describe('tbwt room in a full pack', () => {
    const TAMAYU: Options = { worn: KIT, lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL };
    const LEG: PackSlot[] = [{ id: TB_ID.COINS, name: TB_NAME.COINS, count: 500 }, { id: TB_ID.PESTLE, name: TB_NAME.PESTLE }, IRON, { id: DOSE4.id, name: DOSE4.name }];
    // Why: these names cover more than one item, and the one held is not the first the item table lists.
    const KARAMBWAN: PackSlot = { id: TB_ID.POORLY_COOKED_KARAMBWAN, name: 'Cooked karambwan' };
    const VAMBRACES: PackSlot = { id: 1065, name: 'Dragon vambraces' };
    const full = (pack: readonly PackSlot[]): QuestSnapshot => ({ ...snap(TAMAYU), ...packFields(pack), freeSlots: 0 });

    test.each([KARAMBWAN, VAMBRACES])('a pack of needed items and $name says it is full instead of banking nothing', item => {
        expect(prepare(full([...LEG, item]))?.kind).toBe('wait');
    });

    test.each([KARAMBWAN, VAMBRACES])('the food leaves a pack that is otherwise needed items and $name', async item => {
        const pack = [...LEG, item, ...slots(379, 'Lobster', 6)];
        const after = await runDeposit(prepare(full(pack))!, pack);

        expect(after.ok).toBe(true);
        expect(after.held).toEqual(packFields([...LEG, item]).invIds);
    });

    test('everything the leg has no use for leaves the pack', async () => {
        const kept = [...LEG, KARAMBWAN, VAMBRACES, ...slots(379, 'Lobster', 6)];
        const junk = [...slots(3144, 'Cooked karambwan', 2), { id: 2491, name: 'Dragon vambraces' }, ...slots(377, 'Raw lobster', 2),
            { id: 380, name: 'Lobster', count: 40 }, { id: 1511, name: 'Logs' }];
        const pack = [...kept, ...junk, ...slots(526, 'Bones', 28 - kept.length - junk.length)];
        const after = await runDeposit(prepare(full(pack))!, pack);

        expect(after.ok).toBe(true);
        expect(after.held).toEqual(packFields(kept).invIds);
    });
});

describe('tbwt prepare', () => {
    const stocked: [string, number][] = [
        [TB_NAME.COINS, 2_000_000],
        ['Lobster', 60],
        ...KIT.map(n => [n, 200] as [string, number])
    ];
    const stockedIds: [number, number][] = [
        [TB_ID.NET, 1], [TB_ID.KNIFE, 1], [TB_ID.PESTLE, 1], [TB_ID.TINDERBOX, 1],
        [TB_ID.SEAWEED, 2], [IRON.id, 1], [DOSE4.id, 1]
    ];

    test.each([
        { configured: 'Cake', item: 'Cake' },
        { configured: 'Banana', item: 'Trout' }
    ])('restocks $item before resuming the Jogre spear hunt with $configured configured', ({ configured, item }) => {
        const state = snap({
            lubufu: 31, tiadeche: 4, tamayu: 3, tinsay: 0, agility: true,
            worn: ['Steel full helm', 'Adamant dagger', 'Adamant platebody', 'Adamant platelegs'],
            inv: [['coins', 110]], invIds: [[1923, 1], [3153, 1], [995, 110], [233, 1], [405, 1]], freeSlots: 23,
            bank: [['Raw trout', 10], ['Raw shark', 171], ['Burnt lobster', 89], ['Kebab', 23]],
            bankIds: [[335, 10], [383, 171], [381, 89], [1971, 23]]
        });
        state.tile = { x: 2915, z: 3055, level: 0 };
        state.wornIds = new Set([1157, 1211, 1123, 1073]);
        state.attack = 30;
        const previous = QuestFood.name;
        QuestFood.name = configured;
        try {
            expect(decide(state)).toMatchObject({ kind: 'wait', prepareFood: { item, count: 6 } });
            const bank = new Map(state.bank).set(item.toLowerCase(), 6);
            expect(decide({ ...state, bank })).toMatchObject({ kind: 'withdraw', items: [{ name: item, qty: 6 }] });
            state.inv.set(item.toLowerCase(), 6);
            expect(decide(state)).toMatchObject({ kind: 'custom', name: 'hunt Jogres for a spear' });
        } finally { QuestFood.name = previous; }
    });

    test('banks excess food while retaining quest items and the ranged kit', () => {
        const step = prepare(snap({ ...DRESSED, invIds: stockedIds,
            inv: [['coins', 500], ['lobster', 16]], freeSlots: 0 }));
        expect(step?.kind).toBe('deposit');
        if (step?.kind !== 'deposit') return;
        expect(step.keep).not.toContain('lobster');
        expect(step.keepIds).toContain(TB_ID.NET);
        expect(step.keepIds).not.toContain(TB_ID.KNIFE);
        expect(step.caps).toContainEqual({ id: 379, qty: 6 });
    });

    test('reserves catch space after withdrawing quest supplies and food together', () => {
        const step = prepare(snap({ ...DRESSED, inv: [['coins', 500]],
            invIds: stockedIds.filter(([id]) => id !== TB_ID.NET),
            bank: stocked, bankIds: stockedIds, freeSlots: 8 }));
        expect(step?.kind).toBe('withdraw');
        if (step?.kind !== 'withdraw') return;
        expect(step.items).toContainEqual({ name: TB_NAME.NET, id: TB_ID.NET, qty: 1 });
        expect(step.items).toContainEqual({ name: 'Lobster', qty: 6 });
        expect(8 - step.items.reduce((sum, item) => sum + item.qty, 0)).toBe(1);
    });

    test('removes food from a full resumed pack before accepting Tiadeche\'s catch', () => {
        const step = prepare(snap({ ...DRESSED, invIds: stockedIds,
            lubufu: TB_LUBUFU.COMPLETE, freeSlots: 0 }));
        expect(step?.kind).toBe('deposit');
        if (step?.kind === 'deposit') expect(step.keep).not.toContain('lobster');
    });

    test('a trimmed full pack refills only the food that fits and resumes the quest', () => {
        const initial = prepare(snap({ ...DRESSED, invIds: stockedIds,
            lubufu: TB_LUBUFU.COMPLETE, freeSlots: 0 }));
        expect(initial?.kind).toBe('deposit');
        const refill = prepare(snap({ ...DRESSED, invIds: stockedIds,
            inv: [['coins', 500]], bank: [['Lobster', 6]],
            lubufu: TB_LUBUFU.COMPLETE, freeSlots: 6 }));
        expect(refill).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 5 }] });
        expect(prepare(snap({ ...DRESSED, invIds: stockedIds,
            inv: [['coins', 500], ['lobster', 2]], bank: [['Lobster', 4]],
            lubufu: TB_LUBUFU.COMPLETE, freeSlots: 4 }))).toBeNull();
    });

    test('makes room before the first Karambwanji catch from a full pack', () => {
        const step = prepare(snap({ ...DRESSED, invIds: stockedIds,
            lubufu: TB_LUBUFU.FETCH_KARAMBWANJI, freeSlots: 0 }));
        expect(step?.kind).toBe('deposit');
        if (step?.kind === 'deposit') expect(step.keep).not.toContain('lobster');
    });

    test('lets Lubufu take a full catch before trimming excess food', () => {
        expect(prepare(snap({ ...DRESSED,
            inv: [['coins', 500], ['lobster', 8]],
            invIds: [...stockedIds, [TB_ID.RAW_KARAMBWANJI, 10]],
            lubufu: TB_LUBUFU.FETCH_KARAMBWANJI, freeSlots: 0
        }))).toBeNull();
    });

    test('a tight pack can still take food when the next catch fits', () => {
        const step = prepare(snap({ ...DRESSED,
            inv: [['coins', 500]], invIds: [[TB_ID.NET, 1]],
            bank: [['Lobster', 100]], freeSlots: 2
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 1 }] });
    });

    test('counts partially eaten cakes when trimming the food loadout', () => {
        const previous = QuestFood.name;
        QuestFood.name = 'Cake';
        try {
            const step = prepare(snap({ ...DRESSED, invIds: stockedIds,
                inv: [['coins', 500], ['cake', 4], ['2/3 cake', 3], ['slice of cake', 2]] }));
            expect(step?.kind).toBe('deposit');
            if (step?.kind === 'deposit') {
                for (const name of ['cake', '2/3 cake', 'slice of cake']) expect(step.keep).not.toContain(name);
            }
        } finally { QuestFood.name = previous; }
    });

    test('can refill with the partial cakes it just banked', () => {
        const previous = QuestFood.name;
        QuestFood.name = 'Cake';
        try {
            const step = prepare(snap({ ...DRESSED, invIds: stockedIds,
                inv: [['coins', 500]], bank: [['2/3 cake', 4], ['Slice of cake', 2]], freeSlots: 8 }));
            expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: '2/3 cake', qty: 4 }] });
            expect(prepare(snap({ ...DRESSED, invIds: stockedIds,
                inv: [['coins', 500], ['2/3 cake', 4]], freeSlots: 4 }))).toBeNull();
        } finally { QuestFood.name = previous; }
    });

    test('an unread bank is scanned before anything is judged missing', () => {
        expect(prepare(snap({ bankKnown: false, worn: KIT }))?.kind).toBe('scanBank');
    });

    test('a stocked bank is withdrawn from', () => {
        const step = prepare(snap({ bank: stocked, bankIds: stockedIds, worn: KIT, inv: [['lobster', 6], ['coins', 500]] }));
        expect(step?.kind).toBe('withdraw');
    });

    test('the spear and the potion ride out on the same withdrawal', () => {
        const step = prepare(snap({ ...DRESSED,lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL, bank: stocked, bankIds: stockedIds }));
        expect(step?.kind).toBe('withdraw');
        const drawn = step?.kind === 'withdraw' ? step.items.map(i => i.name) : [];
        expect(drawn).toContain(IRON.name);
        expect(drawn).toContain(DOSE4.name);
    });

    test('gear already in the pack is worn without a bank trip', () => {
        const carried = KIT.map(n => [n.toLowerCase(), 1] as [string, number]);
        const step = prepare(snap({ ...DRESSED, worn: [...TB_ARMOUR], inv: [...(DRESSED.inv ?? []), ...carried],
            lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL, tamayu: TB_TAMAYU.COMPLETE, tinsay: TB_TINSAY.FETCH_SANDWICH }));
        expect(step?.kind).toBe('custom');
        expect(step?.kind === 'custom' && step.name).toContain('wear');
    });

    // Why: Jiminua's counter is inside the quest area and the bank is a 30gp ferry away.
    test('a knife the bank does not stock is bought in the village', () => {
        const step = prepare(snap({
            ...DRESSED,lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL, tamayu: TB_TAMAYU.COMPLETE,
            bank: stocked,
            bankIds: stockedIds.filter(([id]) => id !== TB_ID.KNIFE),
            invIds: stockedIds.filter(([id]) => id !== TB_ID.KNIFE)
        }));
        expect(step?.kind).toBe('buy');
        expect(step?.kind === 'buy' && step.item).toBe(TB_NAME.KNIFE);
    });

    test('buys one missing net from the nearer fishing shop and resumes once it is held', () => {
        const state = snap({ ...DRESSED, lubufu: TB_LUBUFU.FETCH_KARAMBWANJI });
        const purchase = { kind: 'buy', item: TB_NAME.NET, qty: 1, estGp: 5 };
        expect(prepare(state)).toMatchObject({ ...purchase, shop: { npc: 'Gerrant' } });
        expect(prepare({ ...state, tile: { x: 2833, z: 3443, level: 0 } })).toMatchObject({ ...purchase, shop: { npc: 'Harry' } });
        expect(prepare({ ...state, invIds: new Map([[TB_ID.NET, 1]]) })).toBeNull();
    });

    test('draws Lubufu\'s outstanding catch before shopping for a net', () => {
        const state = snap({ ...DRESSED, lubufu: TB_LUBUFU.FETCH_KARAMBWANJI,
            bankIds: [[TB_ID.RAW_KARAMBWANJI, 134]], freeSlots: 21 });
        expect(prepare(state)).toMatchObject({ kind: 'withdraw', items: [{ id: TB_ID.RAW_KARAMBWANJI, qty: 20 }] });
        expect(prepare({ ...state, freeSlots: 15 })).toMatchObject({ kind: 'withdraw', items: [{ id: TB_ID.RAW_KARAMBWANJI, qty: 15 }] });
        expect(prepare({ ...state, invIds: new Map([[TB_ID.RAW_KARAMBWANJI, 20]]), freeSlots: 1 })).toBeNull();
    });

    test('nothing is outstanding once the pack is right', () => {
        expect(prepare(snap({ ...DRESSED, invIds: stockedIds }))).toBeNull();
    });

});
