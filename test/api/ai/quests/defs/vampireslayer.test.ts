import { customName, itemCounts, nameCounts } from '../../../../lib/questSteps.js';
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';
import { item, mockStartupBank } from '../startup-bank.fixture.js';
import {
    countFloorShortfall,
    countPrayerAction,
    decide,
    parseVampireSlayerJournal,
    vampireSlayerArea,
    VAMPIRE_SLAYER_STAGE
} from '#/bot/api/ai/quests/defs/vampireslayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const MAINLAND: WorldTile = { x: 3093, z: 3243, level: 0 };
const MORGAN_UPPER: WorldTile = { x: 3096, z: 3268, level: 1 };
const CRYPT: WorldTile = { x: 3077, z: 9775, level: 0 };
const FOOD = Array(20).fill('Trout') as string[];

interface SnapshotOptions {
    journal?: QuestSnapshot['journal'];
    stage?: number | null;
    inv?: string[];
    worn?: string[];
    bank?: string[];
    bankKnown?: boolean;
    tile?: WorldTile | null;
    freeSlots?: number;
    levels?: Pick<QuestSnapshot, 'defence' | 'hitpoints' | 'prayerLevel'>;
    prayer?: number;
}

function snap(options: SnapshotOptions = {}): QuestSnapshot {
    const bank = nameCounts(options.bank ?? []);
    return {
        journal: options.journal ?? 'inProgress',
        inv: nameCounts(options.inv ?? []),
        worn: new Set((options.worn ?? []).map(name => name.toLowerCase())),
        noProgress: 0,
        bankCoins: bank.get('coins') ?? 0,
        stage: options.stage === null ? undefined : (options.stage ?? VAMPIRE_SLAYER_STAGE.NOT_STARTED),
        bank,
        bankKnown: options.bankKnown ?? true,
        tile: options.tile === undefined ? MAINLAND : options.tile,
        freeSlots: options.freeSlots ?? 28,
        prayer: options.prayer,
        ...options.levels
    };
}

describe('Vampire Slayer journal phase parsing', () => {
    test.each([
        ['@dbl@I can start this quest by speaking to @dre@Morgan@dbl@ who is in @dre@Draynor Village.', 0],
        ['@str@I spoke to Morgan in Draynor Village.||@dbl@I need to speak to @dre@Dr Harlow@dbl@ who can normally be found in the Jolly Boar Inn.', 1],
        ['@str@I have spoken to Dr Harlow. He seemed terribly drunk, and|@str@he kept asking me to buy him drinks.', 2],
        ["@str@Dr Harlow gave me a stake to finish off the Vampire when|I'm fighting it.", 2],
        ['@str@I have killed the Vampire, Count Draynor.||@red@QUEST COMPLETE!', 3]
    ])('maps source-authored journal text to phase %i', (text, phase) => {
        expect(parseVampireSlayerJournal(text as string)).toBe(phase);
    });

    test('fails closed on an incomplete or unrelated journal', () => {
        expect(parseVampireSlayerJournal(['Vampire Slayer', 'Loading…'])).toBeUndefined();
    });
});

describe('Vampire Slayer area classification', () => {
    test('recognizes every quest-specific area', () => {
        expect(vampireSlayerArea(MAINLAND)).toBe('mainland');
        expect(vampireSlayerArea(MORGAN_UPPER)).toBe('morganUpper');
        expect(vampireSlayerArea(CRYPT)).toBe('crypt');
        expect(vampireSlayerArea({ x: 3200, z: 3200, level: 2 })).toBe('unknown');
        expect(vampireSlayerArea(null)).toBe('unknown');
    });
});

describe('Vampire Slayer start and Harlow phases', () => {
    test('scans an unknown bank before starting from an empty pack', () => {
        expect(decide(snap({ stage: 0, bankKnown: false })).kind).toBe('scanBank');
    });

    test('banks unrelated spillover before speaking to Morgan', () => {
        const step = decide(snap({ stage: 0, inv: ['Bones'] }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.exactKeep).toBe(true);
    });

    test('starts with Morgan once the bank and pack are known', () => {
        const step = decide(snap({ stage: 0 }));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Morgan');
    });

    test('stage 1 recovers banked garlic before visiting Harlow', () => {
        const step = decide(snap({ stage: 1, bank: ['Garlic'] }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Garlic', qty: 1 }]);
    });

    test('stage 1 sources missing garlic and then visits Harlow', () => {
        expect(customName(decide(snap({ stage: 1 })))).toBe("take garlic from Morgan's cupboard");
        const ready = decide(snap({ stage: 1, inv: ['Garlic'] }));
        expect(ready.kind === 'talk' && ready.stop.npc).toBe('Dr Harlow');
    });

    test('an upstairs restart searches or leaves according to held garlic', () => {
        expect(customName(decide(snap({ stage: 1, tile: MORGAN_UPPER })))).toBe("take garlic from Morgan's cupboard");
        expect(customName(decide(snap({ stage: 1, tile: MORGAN_UPPER, inv: ['Garlic'] })))).toBe("leave Morgan's upper floor");
    });
});

describe('Vampire Slayer stake and supply recovery', () => {
    afterEach(() => mock.restore());

    test('recovers a banked stake without buying another beer', () => {
        const step = decide(snap({ stage: 2, bank: ['Stake'] }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Stake', qty: 1 }]);
    });

    test('banks an oversized valid loadout and rebuilds instead of parking', () => {
        const step = decide(snap({
            stage: 2,
            inv: Array(28).fill('Trout'),
            bank: ['Stake'],
            freeSlots: 0
        }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).toEqual(['coins']);
    });

    test('withdraws coins, buys a beer, then returns it to Harlow', () => {
        const coins = decide(snap({ stage: 2, bank: Array(5000).fill('Coins') }));
        expect(coins.kind === 'withdraw' && coins.items).toEqual([{ name: 'Coins', qty: 5000 }]);

        expect(customName(decide(snap({ stage: 2, inv: Array(5000).fill('Coins') })))).toBe('buy Dr Harlow a Beer');

        const beer = decide(snap({ stage: 2, inv: ['Beer'] }));
        expect(beer.kind === 'talk' && beer.stop.npc).toBe('Dr Harlow');
    });

    test('does not cross the map to top up a still-safe coin reserve', () => {
        const step = decide(snap({
            stage: 2,
            inv: ['Stake', 'Garlic', ...Array(4998).fill('Coins')]
        }));
        expect(step.kind === 'buy' && step.item).toBe('Hammer');
    });

    test('an account with less than the reserve and an empty bank still buys what it can pay', () => {
        expect(customName(decide(snap({ stage: 2, inv: Array(25).fill('Coins') })))).toBe('buy Dr Harlow a Beer');

        const hammer = decide(snap({ stage: 2, inv: ['Stake', 'Garlic', ...Array(150).fill('Coins')] }));
        expect(hammer.kind === 'buy' && hammer.item).toBe('Hammer');

        const poor = decide(snap({ stage: 2, inv: ['Stake', 'Garlic', 'Hammer', ...Array(150).fill('Coins')] }));
        expect(poor.kind === 'wait' && poor.reason).toBe('need coins for Vampire Slayer supplies');
    });

    test('recovers banked beer before buying a replacement', () => {
        const step = decide(snap({ stage: 2, bank: ['Beer'] }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Beer', id: 1917, qty: 1 }]);
    });

    const beerBanks = {
        Draynor: { tile: { x: 3092, z: 3245, level: 0 }, sharks: 8, extra: item(1550, 'Garlic', 8), count: 1, slot: 0 },
        'Varrock East': { tile: { x: 3252, z: 3420, level: 0 }, sharks: 12, extra: { ...item(995, 'Coins', 12), count: 200 }, count: 29, slot: 67 }
    };
    test.each(Object.entries(beerBanks))('stage 2 withdraws regular beer at %s and proceeds to Harlow', async (_, setup) => {
        const { tile, sharks, extra, count, slot } = setup;
        const bank = mockStartupBank([...Array.from({ length: sharks }, (_, i) => item(385, 'Shark', i)), extra]);
        const beer = { ...item(1917, 'Beer', slot), count, comId: 5382, ops: ['Withdraw-1'] };
        const stock = [beer];
        spyOn(reader, 'bankItems').mockReturnValue(stock);
        spyOn(reader, 'varp').mockReturnValue(0);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
            if (!stock.length || id !== beer.id || slot !== beer.slot || com !== beer.comId || op !== 1) return false;
            if (--beer.count === 0) stock.pop();
            bank.pack.push(item(id, 'Beer', bank.pack.length));
            return true;
        });
        const current = () => ({
            ...snap({
                stage: 2,
                tile,
                freeSlots: 28 - bank.pack.length,
                inv: bank.pack.flatMap(i => Array<string>(i.count).fill(i.name ?? '')),
                bank: Array<string>(beer.count).fill('Beer')
            }),
            invIds: itemCounts(bank.pack.flatMap(i => Array<number>(i.count).fill(i.id))),
            bankIds: new Map(stock.map(i => [i.id, i.count]))
        });
        const step = decide(current());
        if (step.kind !== 'withdraw') throw new Error('expected a withdrawal');
        const log: string[] = [];
        const ok = await executeStep(step, [], line => log.push(line));
        expect(ok, log.join('\n')).toBe(true);
        expect(beer.count).toBe(count - 1);
        expect(decide(current())).toMatchObject({ kind: 'talk', stop: { npc: 'Dr Harlow' } });
    });

    test('a Viking tankard in the pack or bank still requires buying regular beer', () => {
        const step = decide({
            ...snap({ stage: 2, inv: ['Beer', ...Array(5000).fill('Coins')], bank: ['Beer'] }),
            invIds: new Map([[3803, 1], [995, 5000]]),
            bankIds: new Map([[3803, 1]])
        });
        expect(customName(step)).toBe('buy Dr Harlow a Beer');
    });

    test('recovers or sources each post-Harlow quest item in order', () => {
        const garlic = decide(snap({ stage: 2, inv: ['Stake'], bank: ['Garlic'] }));
        expect(garlic.kind === 'withdraw' && garlic.items).toEqual([{ name: 'Garlic', qty: 1 }]);

        const hammer = decide(snap({ stage: 2, inv: ['Stake', 'Garlic'], bank: ['Hammer'] }));
        expect(hammer.kind === 'withdraw' && hammer.items).toEqual([{ name: 'Hammer', qty: 1 }]);

        const buyHammer = decide(snap({ stage: 2, inv: ['Stake', 'Garlic', ...Array(5000).fill('Coins')] }));
        expect(buyHammer.kind === 'buy' && buyHammer.item).toBe('Hammer');
    });

    test('uses a banked safe weapon, equips it, and buys one only as fallback', () => {
        const base = ['Stake', 'Garlic', 'Hammer'];
        const banked = decide(snap({ stage: 2, inv: base, bank: ['Steel sword'] }));
        expect(banked.kind === 'withdraw' && banked.items).toEqual([{ name: 'Steel sword', qty: 1 }]);

        const equip = decide(snap({ stage: 2, inv: [...base, 'Steel sword'] }));
        expect(equip.kind === 'equip' && equip.item).toBe('Steel sword');

        const buy = decide(snap({ stage: 2, inv: [...base, ...Array(5000).fill('Coins')] }));
        expect(buy.kind === 'buy' && buy.item).toBe('Black sword');
    });

    // Why: this is a free quest and Count Draynor is a low-level fight, so food is neither withdrawn nor bought and the pack keeps those slots for the quest items.
    test('never withdraws or buys food, whatever the bank or the purse holds', () => {
        const base = ['Stake', 'Garlic', 'Hammer'];
        const banked = decide(snap({ stage: 2, inv: base, worn: ['Black sword'], bank: Array(20).fill('Trout') }));
        expect(customName(banked)).toBe('enter the crypt and defeat Count Draynor');

        const rich = decide(snap({
            stage: 2,
            inv: [...base, ...Array(5000).fill('Coins')],
            worn: ['Black sword']
        }));
        expect(customName(rich)).toBe('enter the crypt and defeat Count Draynor');
    });

    test('enters the crypt on stake, garlic, hammer and a weapon, with no food among them', () => {
        const step = decide(snap({
            stage: 2,
            inv: ['Stake', 'Garlic', 'Hammer'],
            worn: ['Black sword']
        }));
        expect(customName(step)).toBe('enter the crypt and defeat Count Draynor');
    });

    test('a crypt restart leaves when incomplete and resumes combat when complete', () => {
        expect(customName(decide(snap({ stage: 2, tile: CRYPT, inv: ['Stake'] })))).toBe('leave the crypt to recover supplies');

        const ready = decide(snap({
            stage: 2,
            tile: CRYPT,
            inv: ['Stake', 'Garlic', 'Hammer', ...FOOD],
            worn: ['Black sword']
        }));
        expect(customName(ready)).toBe('enter the crypt and defeat Count Draynor');
    });
});

describe('Vampire Slayer terminal and defensive states', () => {
    test('completion is terminal even before the journal colour catches up', () => {
        expect(decide(snap({ stage: 3 })).kind).toBe('done');
        expect(decide(snap({ stage: 0, journal: 'complete' })).kind).toBe('done');
    });

    test('unknown journal, stage, and area all fail closed', () => {
        expect(decide(snap({ journal: 'unknown' })).kind).toBe('wait');
        expect(decide(snap({ stage: null })).kind).toBe('wait');
        expect(decide(snap({ stage: 2, tile: { x: 3200, z: 3200, level: 2 } })).kind).toBe('wait');
    });
});

describe('Vampire Slayer Count floor', () => {
    const WEAK = { defence: 1, hitpoints: 29, prayerLevel: 1 };
    const READY = ['Stake', 'Garlic', 'Hammer'];

    test('a weak account without Protect from Melee waits before Morgan and before the crypt', () => {
        const start = decide(snap({ stage: 0, levels: WEAK }));
        expect(start.kind).toBe('wait');
        expect(start.kind === 'wait' && start.reason).toContain('Defence 20');
        const fight = decide(snap({ stage: 2, inv: READY, worn: ['Iron sword'], levels: WEAK }));
        expect(fight.kind).toBe('wait');
    });

    test('a weak account already in the crypt walks out instead of fighting', () => {
        const step = decide(snap({ stage: 2, inv: READY, worn: ['Iron sword'], tile: CRYPT, levels: WEAK }));
        expect(customName(step)).toBe('leave the crypt until the account can fight the Count');
    });

    test('Protect from Melee, or the floor itself, clears the gate', () => {
        expect(countFloorShortfall(snap({ levels: { ...WEAK, prayerLevel: 43 } }))).toBeNull();
        expect(countFloorShortfall(snap({ levels: { defence: 20, hitpoints: 30, prayerLevel: 1 } }))).toBeNull();
        expect(countFloorShortfall(snap({ levels: { defence: 20, hitpoints: 29, prayerLevel: 1 } }))).not.toBeNull();
    });

    test('base Prayer 43 with no prayer points and no potion never opens the Coffin', () => {
        const levels = { defence: 1, hitpoints: 10, prayerLevel: 43 };
        expect(countFloorShortfall(snap({ levels }))).toBeNull();
        expect(countPrayerAction(levels, 0, 0)).toBe('hold');

        const mainland = decide(snap({ stage: 2, inv: READY, worn: ['Iron sword'], levels, prayer: 0 }));
        expect(mainland).toMatchObject({ prepareItems: [{ item: 'Prayer potion(3)', count: 1 }] });
        const stocked = decide(snap({ stage: 2, inv: READY, bank: ['Prayer potion(1)'], worn: ['Iron sword'], levels, prayer: 0 }));
        expect(stocked).toMatchObject({ kind: 'withdraw', items: [{ name: 'Prayer potion(1)', qty: 1 }] });

        const crypt = decide(snap({ stage: 2, inv: READY, worn: ['Iron sword'], tile: CRYPT, levels, prayer: 0 }));
        expect(customName(crypt)).toBe('leave the crypt until Protect from Melee has prayer points');
    });

    test('base Prayer 43 with no prayer points drinks a held dose before the Coffin', () => {
        const levels = { defence: 1, hitpoints: 10, prayerLevel: 43 };
        expect(countPrayerAction(levels, 0, 1)).toBe('drink');

        const inv = [...READY, 'Prayer potion(3)'];
        expect(customName(decide(snap({ stage: 2, inv, worn: ['Iron sword'], levels, prayer: 0 })))).toBe('drink a prayer dose before opening the Coffin');
        const step = decide(snap({ stage: 2, inv, worn: ['Iron sword'], tile: CRYPT, levels, prayer: 0 }));
        expect(customName(step)).toBe('drink a prayer dose before opening the Coffin');

        expect(customName(decide(snap({ stage: 2, inv, worn: ['Iron sword'], levels, prayer: 43 })))).toBe('enter the crypt and defeat Count Draynor');
    });

    test('accounts that clear the floor on their own levels ignore prayer points', () => {
        expect(countPrayerAction({ defence: 20, hitpoints: 30, prayerLevel: 43 }, 0, 0)).toBe('fight');
        expect(countPrayerAction({ defence: 1, hitpoints: 10, prayerLevel: 43 }, undefined, 0)).toBe('fight');
    });

    test('unread levels never hold the quest', () => {
        expect(countFloorShortfall(snap())).toBeNull();
        expect(customName(decide(snap({ stage: 2, inv: READY, worn: ['Iron sword'] })))).toBe('enter the crypt and defeat Count Draynor');
    });
});
