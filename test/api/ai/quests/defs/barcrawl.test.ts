import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { BARCRAWL_CARD, BARS, COINS_ID } from '#/bot/api/ai/quests/barcrawl/BarcrawlLogic.js';
import { BARCRAWL_QUEST, barcrawlStatus, noteBarcrawlDone } from '#/bot/api/ai/quests/barcrawl/barcrawlStatus.js';
import { barcrawl, decide } from '#/bot/api/ai/quests/defs/barcrawl.js';
import { QUEST_DEFS, defById } from '#/bot/api/ai/quests/defs/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const CARD = BARCRAWL_CARD.toLowerCase();

interface Given {
    journal?: QuestSnapshot['journal'];
    card?: 'pack' | 'bank';
    signed?: string[] | null;
    coins?: number;
    banked?: number;
    bankKnown?: boolean;
    freeSlots?: number;
}

function snap(given: Given = {}): QuestSnapshot {
    const signed = given.signed === undefined ? [] : given.signed;
    return {
        journal: given.journal ?? 'inProgress',
        inv: new Map(given.card === 'pack' ? [[CARD, 1]] : []),
        invIds: new Map([[COINS_ID, given.coins ?? 1000]]),
        worn: new Set(),
        noProgress: 0,
        bankCoins: given.banked ?? 0,
        bank: new Map(given.card === 'bank' ? [[CARD, 1]] : []),
        bankIds: new Map([[COINS_ID, given.banked ?? 0]]),
        bankKnown: given.bankKnown ?? true,
        progress: signed === null ? undefined : { stage: 1, flags: new Set(signed.map(line => `signed:${line}`)) },
        freeSlots: given.freeSlots ?? 20,
        tile: new Tile(3226, 3400, 0)
    };
}

const named = (step: QuestStep): string => step.kind === 'custom' ? step.name : step.kind;

describe('barcrawl decide', () => {
    test('without a card it asks the guard, whatever the status says', () => {
        expect(named(decide(snap({ journal: 'notStarted' })))).toContain('outpost guard');
        expect(named(decide(snap()))).toContain('outpost guard');
    });

    test('the bank is read before the guard is asked, and a card in it is fetched', () => {
        expect(decide(snap({ bankKnown: false })).kind).toBe('scanBank');
        const step = decide(snap({ card: 'bank' }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(BARCRAWL_CARD);
    });

    test('a full pack makes room for the card first', () => {
        expect(decide(snap({ freeSlots: 0 })).kind).toBe('deposit');
    });

    test('the nearest bar that has not signed comes next', () => {
        expect(named(decide(snap({ card: 'pack' })))).toContain('bluemoon');
        expect(named(decide(snap({ card: 'pack', signed: ['bluemoon'] })))).toContain('jolly boar');
    });

    test('ten signatures go to the guard', () => {
        expect(named(decide(snap({ card: 'pack', signed: BARS.map(bar => bar.line), coins: 0 })))).toContain('hand the signed');
    });

    test('a card that could not be read waits', () => {
        expect(decide(snap({ card: 'pack', signed: null })).kind).toBe('wait');
    });

    test('coins are asked for the bars that are left, no more', () => {
        const allButOne = BARS.filter(bar => bar.line !== 'karamja spirits').map(bar => bar.line);
        expect(decide(snap({ card: 'pack', signed: allButOne, coins: 7 })).kind).toBe('custom');
        expect(decide(snap({ card: 'pack', coins: 7, banked: 5000 })).kind).toBe('withdraw');
        const short = decide(snap({ card: 'pack', coins: 7 }));
        expect(short.kind === 'wait' && short.prepareItems?.[0]?.item).toBe('Coins');
    });

    test('a finished crawl is done', () => {
        expect(decide(snap({ journal: 'complete' })).kind).toBe('done');
    });
});

describe('barcrawl status', () => {
    let name: string;
    let cards: number;
    let rows: { comId: number; name: string; colour: number }[];
    let restores: (() => void)[] = [];

    beforeEach(() => {
        name = `drinker ${Math.random()}`;
        cards = 0;
        rows = [{ comId: 1, name: 'Scorpion Catcher', colour: 0xf80000 }];
        restores = [
            stubProps(Game, { myName: () => name }),
            stubProps(Inventory, { count: () => cards }),
            stubProps(reader, { questStatuses: () => rows })
        ];
    });

    afterEach(() => {
        for (const restore of restores.reverse()) restore();
    });

    test('the quest list answers for it through the module', () => {
        expect(Quests.status(BARCRAWL_QUEST)).toBe('notStarted');
        expect(Quests.all().map(quest => quest.name)).toContain(BARCRAWL_QUEST);
        cards = 1;
        expect(Quests.status(BARCRAWL_QUEST)).toBe('inProgress');
    });

    test('nothing is known before the quest tab loads', () => {
        rows = [];
        expect(Quests.status(BARCRAWL_QUEST)).toBe('unknown');
    });

    test('the guard\'s word holds for that character only', () => {
        noteBarcrawlDone();
        expect(barcrawlStatus()).toBe('complete');
        name = `other ${name}`;
        expect(barcrawlStatus()).toBe('notStarted');
    });

    test('a finished Scorpion Catcher proves the crawl', () => {
        rows = [{ comId: 1, name: 'Scorpion Catcher', colour: 0x00f800 }];
        expect(barcrawlStatus()).toBe('complete');
    });
});

test('the barcrawl runs before the quests that need the outpost gate', () => {
    const at = (id: string): number => QUEST_DEFS.indexOf(defById(id)!);
    expect(at('barcrawl')).toBe(QUEST_DEFS.indexOf(barcrawl));
    expect(at('barcrawl')).toBeLessThan(at('horror'));
    expect(at('barcrawl')).toBeLessThan(at('scorpcatcher'));
    expect(barcrawl.record.name).toBe(BARCRAWL_QUEST);
});
