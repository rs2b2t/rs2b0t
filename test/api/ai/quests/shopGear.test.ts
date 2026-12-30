import { afterAll, describe, expect, test } from 'bun:test';
import { armAgain, buyGear, dressAgain } from '#/bot/api/ai/quests/shopGear.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { itemIds, itemName } from '#/bot/data/itemName.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const LEVEL = 40;
const restores = [stubProps(Skills, { level: () => LEVEL }), stubProps(Quests, { status: () => 'notStarted' })];
afterAll(() => { for (const restore of restores) restore(); });

const id = (name: string): number => itemIds(name)[0]!;
const counted = (items: Record<string, number>): Map<number, number> => new Map(Object.entries(items).map(([name, count]) => [name === 'Coins' ? 995 : id(name), count]));
const named = (items: ReadonlyMap<number, number>): Map<string, number> => new Map([...items].map(([item, count]) => [itemName(item).toLowerCase(), count]));

interface Gear { pack?: Record<string, number>; bank?: Record<string, number>; worn?: string[]; attack?: number; bankKnown?: boolean }

function snap({ pack = {}, bank = {}, worn = [], attack = LEVEL, bankKnown = true }: Gear): QuestSnapshot {
    const [invIds, bankIds] = [counted(pack), counted(bank)];
    return {
        journal: 'inProgress', inv: named(invIds), invIds, worn: new Set(worn.map(name => name.toLowerCase())), wornIds: new Set(worn.map(id)), noProgress: 0,
        bankKnown, bankCoins: bank.Coins ?? 0, bank: named(bankIds), bankIds, attack, defence: LEVEL, ranged: 1, freeSlots: 20
    };
}

const bought = (step: QuestStep | null): string => step?.kind === 'buy' ? step.item : `no purchase but ${step?.kind}`;

describe('buyGear', () => {
    test('spends no more than a share of the purse on a piece, and buys the cheapest when that is too little', () => {
        const rich = buyGear(snap({ bank: { Coins: 500_000 } }), 'weapon')!;
        const poor = buyGear(snap({ bank: { Coins: 700 } }), 'weapon')!;
        const broke = buyGear(snap({}), 'weapon')!;
        expect(rich.item).toMatch(/^Adamant /);
        expect(poor.estGp).toBeLessThanOrEqual(140);
        expect(poor.item).toMatch(/^(?:Iron|Steel|Bronze) /);
        expect(broke.estGp).toBeLessThan(20);
    });

    test('offers only what the level can wield', () => {
        expect(bought(buyGear(snap({ bank: { Coins: 500_000 }, attack: 1 }), 'weapon'))).toMatch(/^(?:Iron|Bronze) /);
    });
});

describe('armAgain', () => {
    test('is silent with a weapon in hand, and not fooled by a bow or an axe', () => {
        expect(armAgain(snap({ worn: ['Rune scimitar'] }))).toBeNull();
        expect(armAgain(snap({ worn: ['Rune axe'], pack: { 'Iron scimitar': 1 } }))).toEqual({ kind: 'equip', item: 'Iron scimitar' });
        expect(armAgain(snap({ worn: ['Shortbow'], pack: { 'Iron scimitar': 1 } }))).toEqual({ kind: 'equip', item: 'Iron scimitar' });
    });

    test('takes the bank before the shop', () => {
        expect(armAgain(snap({ bankKnown: false }))).toEqual({ kind: 'scanBank', bank: undefined });
        expect(armAgain(snap({ bank: { 'Rune scimitar': 1, 'Iron scimitar': 4, Coins: 9000 } }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune scimitar', qty: 1 }] });
        expect(armAgain(snap({ bank: { Coins: 9000 } }))?.kind).toBe('buy');
    });
});

describe('dressAgain', () => {
    const lost = ['Rune scimitar', 'Adamant platelegs'].map(name => ({ id: id(name), count: 1 }));

    test('puts the same pieces back on, one at a time', () => {
        const bank = { 'Rune scimitar': 2, 'Adamant platelegs': 1 };
        expect(dressAgain(snap({ bankKnown: false }), lost, false)?.kind).toBe('scanBank');
        expect(dressAgain(snap({ bank }), lost, false)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune scimitar', qty: 1 }] });
        expect(dressAgain(snap({ bank, pack: { 'Rune scimitar': 1 } }), lost, false)).toEqual({ kind: 'equip', item: 'Rune scimitar' });
        expect(dressAgain(snap({ bank, worn: ['Rune scimitar'] }), lost, false)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Adamant platelegs' }] });
        expect(dressAgain(snap({ worn: ['Rune scimitar', 'Adamant platelegs'] }), lost, false)).toBeNull();
    });

    test('fills a slot with the next best when the piece itself is gone', () => {
        const wearing = { worn: ['Rune scimitar'] };
        expect(dressAgain(snap({ ...wearing, bank: { 'Steel platelegs': 1 } }), lost, false)).toMatchObject({ items: [{ name: 'Steel platelegs' }] });
        expect(bought(dressAgain(snap({ ...wearing, bank: { Coins: 50_000 } }), lost, false))).toMatch(/plate(?:legs|skirt)$/);
        expect(dressAgain(snap(wearing), lost, false)).toBeNull();
    });

    test('after a second death the slots that were empty before are filled as well', () => {
        const wearing = { worn: ['Rune scimitar', 'Adamant platelegs'], bank: { 'Steel full helm': 1 } };
        expect(dressAgain(snap(wearing), lost, false)).toBeNull();
        expect(dressAgain(snap(wearing), lost, true)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Steel full helm' }] });
    });
});
