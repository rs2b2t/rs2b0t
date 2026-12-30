import { describe, expect, test } from 'bun:test';
import { SourceLedger, type ItemSource, type SourceKind } from '#/bot/api/ai/quests/engine/sourceLedger.js';

const MINUTE = 60_000;
const source = (kind: SourceKind, item = 'Rope', key: string = kind): ItemSource => ({ item, kind, key, label: `the ${key}` });
const TRIES: [SourceKind, number][] = [['shop', 2], ['spawn', 2], ['gather', 3], ['earn', 3], ['prepare', 1]];

describe('SourceLedger', () => {
    test.each(TRIES)('passes over a %s after %d failures in a row', (kind, strikes) => {
        const ledger = new SourceLedger();
        const spent = Array.from({ length: strikes }, () => ledger.fail(source(kind), 0));
        expect(spent).toEqual([...Array.from({ length: strikes - 1 }, () => false), true]);
        expect(ledger.spent(source(kind), 0)).toBe(true);
    });

    test('a success clears the strikes', () => {
        const ledger = new SourceLedger();
        ledger.fail(source('shop'), 0);
        ledger.succeed(source('shop'));
        expect(ledger.fail(source('shop'), 0)).toBe(false);
    });

    test('a failure is forgotten once the source had time to refill', () => {
        const ledger = new SourceLedger();
        ledger.fail(source('shop'), 0);
        ledger.fail(source('shop'), MINUTE);
        expect(ledger.spent(source('shop'), 10 * MINUTE)).toBe(true);
        expect(ledger.spent(source('shop'), 11 * MINUTE)).toBe(false);
        expect(ledger.fail(source('shop'), 11 * MINUTE)).toBe(false);
    });

    test('one source says nothing about another place, or the same place for another item', () => {
        const ledger = new SourceLedger();
        for (let i = 0; i < 2; i++) ledger.fail(source('shop', 'Rope', 'shop:Ned'), 0);
        expect(ledger.spent(source('shop', 'Rope', 'shop:Aemad'), 0)).toBe(false);
        expect(ledger.spent(source('shop', 'Spade', 'shop:Ned'), 0)).toBe(false);
        expect(ledger.spent(source('shop', 'rope', 'shop:Ned'), 0)).toBe(true);
    });

    test('names what is spent, in the order it failed', () => {
        const ledger = new SourceLedger();
        for (let i = 0; i < 2; i++) ledger.fail(source('spawn'), 0);
        ledger.fail(source('prepare'), MINUTE);
        ledger.fail(source('shop'), MINUTE);
        expect(ledger.tried('rope', MINUTE)).toEqual(['the spawn', 'the prepare']);
        expect(ledger.tried('Rope', 6 * MINUTE)).toEqual(['the prepare']);
        expect(ledger.tried('Spade', MINUTE)).toEqual([]);
    });
});
