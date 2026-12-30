import { describe, expect, test } from 'bun:test';
import {
    DEFAULT_MEETING_POINT,
    MEETING_POINTS,
    RUNES,
    RUNE_OPTIONS,
    TRADE_REQUEST_INTERVAL_MS,
    bankDue,
    bankTile,
    classifyMuleState,
    isConfiguredPartner,
    muleTradingActive,
    parsePartnerNames,
    selectNearestPartner,
    tradeRequestDue,
    type RuneRoute
} from '#/bot/scripts/MuleCrafter/MuleCrafterLogic.js';
import { type TradeItem } from '#/bot/api/trade/Trade.js';

describe('MuleCrafterLogic', () => {
    describe('RUNES', () => {
        test('keys are singular rune names', () => {
            // Why: asserting the full list re-breaks whenever an altar is added, so pin the shape rather than the census.
            expect(Object.keys(RUNES).length).toBeGreaterThanOrEqual(2);
            for (const key of Object.keys(RUNES)) {
                expect(key).toMatch(/^[A-Z][a-z]+ rune$/);
            }
        });

        test('Air rune route has correct data', () => {
            const air: RuneRoute = RUNES['Air rune'];
            expect(air.rune).toBe('Air rune');
            expect(air.talisman).toBe('Air talisman');
            expect(air.level).toBe(1);
            expect(air.bank).toBe('Falador East');
            expect(air.ruins.x).toBe(2983);
            expect(air.ruins.z).toBe(3288);
        });

        test('Mind rune route has correct data', () => {
            const mind: RuneRoute = RUNES['Mind rune'];
            expect(mind.rune).toBe('Mind rune');
            expect(mind.talisman).toBe('Mind talisman');
            expect(mind.level).toBe(2);
            expect(mind.bank).toBe('Edgeville');
            expect(mind.ruins.x).toBe(2980);
            expect(mind.ruins.z).toBe(3511);
        });

        test('every route names a bank that resolves to a real tile', () => {
            // `bank` became a BANK_LOCATIONS name rather than a Tile; this is what that
            // indirection has to guarantee, and it catches a typo in any new row.
            for (const route of Object.values(RUNES) as RuneRoute[]) {
                expect(() => bankTile(route.bank)).not.toThrow();
            }
        });
    });

    describe('RUNE_OPTIONS', () => {
        test('matches RUNES keys', () => {
            expect(RUNE_OPTIONS).toEqual(Object.keys(RUNES));
        });
    });

    describe('DEFAULT_RUNE', () => {
        test('returns false for null name', () => {
            expect(isConfiguredPartner(null, ['Player1'])).toBe(false);
        });

        test('returns false for empty configured partners', () => {
            expect(isConfiguredPartner('Player1', [])).toBe(false);
        });

        test('exact match returns true', () => {
            expect(isConfiguredPartner('Player1', ['Player1'])).toBe(true);
        });

        test('case insensitive match', () => {
            expect(isConfiguredPartner('player1', ['Player1'])).toBe(true);
            expect(isConfiguredPartner('PLAYER1', ['Player1'])).toBe(true);
        });

        test('underscore normalization', () => {
            expect(isConfiguredPartner('Player_One', ['Player One'])).toBe(true);
            expect(isConfiguredPartner('Player One', ['Player_One'])).toBe(true);
        });

        test('non-breaking space normalization', () => {
            expect(isConfiguredPartner('Player\u00A0One', ['Player One'])).toBe(true);
        });

        test('multiple partners - matches any', () => {
            expect(isConfiguredPartner('Player2', ['Player1', 'Player2', 'Player3'])).toBe(true);
        });

        test('no match returns false', () => {
            expect(isConfiguredPartner('PlayerX', ['Player1', 'Player2'])).toBe(false);
        });
    });

    describe('classifyMuleState', () => {
        test('has essence returns has-essence', () => {
            const offer: TradeItem[] = [{ id: 1436, name: 'Rune essence', count: 10 }];
            expect(classifyMuleState(offer)).toBe('has-essence');
        });

        test('multiple essence items sums correctly', () => {
            const offer: TradeItem[] = [
                { id: 1436, name: 'Rune essence', count: 5 },
                { id: 1436, name: 'Rune essence', count: 5 },
            ];
            expect(classifyMuleState(offer)).toBe('has-essence');
        });

        test('notes invalidate the offer even alongside craftable essence', () => {
            const note = { id: 1437, name: 'Rune essence', count: 100 };
            expect(classifyMuleState([note])).toBe('empty');
            expect(classifyMuleState([note, { id: 1436, name: 'Rune essence', count: 1 }])).toBe('empty');
        });

        test('no essence returns empty', () => {
            const offer: TradeItem[] = [{ id: 556, name: 'Air rune', count: 27 }];
            expect(classifyMuleState(offer)).toBe('empty');
        });

        test('empty offer returns empty', () => {
            expect(classifyMuleState([])).toBe('empty');
        });

        test('case insensitive essence name', () => {
            const offer: TradeItem[] = [{ id: 1436, name: 'rune essence', count: 10 }];
            expect(classifyMuleState(offer)).toBe('has-essence');
        });

        test('mixed case essence name', () => {
            const offer: TradeItem[] = [{ id: 1436, name: 'Rune Essence', count: 10 }];
            expect(classifyMuleState(offer)).toBe('has-essence');
        });

        test('zero count essence returns empty', () => {
            const offer: TradeItem[] = [{ id: 1436, name: 'Rune essence', count: 0 }];
            expect(classifyMuleState(offer)).toBe('empty');
        });
    });

    describe('meeting and cadence policy', () => {
        test('defaults to the inside altar meeting point', () => {
            expect(DEFAULT_MEETING_POINT).toBe('Altar (inside)');
            expect(MEETING_POINTS).toEqual(['Altar (inside)', 'Ruins (outside)']);
        });

        test('every route has an overworld meeting tile', () => {
            for (const route of Object.values(RUNES) as RuneRoute[]) {
                expect(route.ruins).toBeDefined();
                expect(route.ruins.level).toBe(0);
            }
        });

        test('parses and normalizes partner names', () => {
            expect(parsePartnerNames(' Player_One, stranger ')).toEqual(['player one', 'stranger']);
        });

        test('selects the nearest configured candidate independent of setting order', () => {
            const selected = selectNearestPartner(
                ['first', 'second'],
                [
                    { name: 'first', distance: 8 },
                    { name: 'second', distance: 2 }
                ]
            );
            expect(selected?.name).toBe('second');
        });

        test('does not select an unconfigured candidate', () => {
            const selected = selectNearestPartner(
                ['first'],
                [
                    { name: 'stranger', distance: 1 },
                    { name: 'first', distance: 4 }
                ]
            );
            expect(selected?.name).toBe('first');
        });

        test('prefers a valid requested candidate', () => {
            const selected = selectNearestPartner(
                ['first', 'second'],
                [
                    { name: 'first', distance: 1 },
                    { name: 'second', distance: 4 }
                ],
                'second'
            );
            expect(selected?.name).toBe('second');
        });

        test('zero trades per bank means no scheduled bank', () => {
            expect(bankDue(0, 0)).toBe(false);
            expect(bankDue(99, 0)).toBe(false);
        });

        test('disabled bank visits override the trade threshold', () => {
            expect(bankDue(3, 1, false)).toBe(false);
            expect(bankDue(0, 0, false)).toBe(false);
        });

        test('bank becomes due at the configured trade count', () => {
            expect(bankDue(2, 3)).toBe(false);
            expect(bankDue(3, 3)).toBe(true);
            expect(bankDue(4, 3)).toBe(true);
        });

    });

    describe('muleTradingActive', () => {
        test('bankless mode trades with a configured mule even at zero trades per bank', () => {
            // The documented configuration: bankFill=false, tradesPerBank=0, partner set.
            expect(muleTradingActive('Crafter', ['mule1'], false, 0)).toBe(true);
        });

        test('bankless mode ignores the trades-per-bank number', () => {
            expect(muleTradingActive('Crafter', ['mule1'], false, 5)).toBe(true);
        });

        test('scheduled bank visits with zero trades per bank remain a solo crafter', () => {
            expect(muleTradingActive('Crafter', ['mule1'], true, 0)).toBe(false);
        });

        test('scheduled bank visits with a trade count trade with the mule', () => {
            expect(muleTradingActive('Crafter', ['mule1'], true, 5)).toBe(true);
        });

        test('no configured partner is never mule mode', () => {
            expect(muleTradingActive('Crafter', [], false, 0)).toBe(false);
            expect(muleTradingActive('Crafter', [], true, 5)).toBe(false);
        });

        test('mule mode does not use the crafter predicate', () => {
            expect(muleTradingActive('Mule', ['crafter1'], false, 0)).toBe(false);
        });

        test('trade requests are limited to one per interval', () => {
            expect(tradeRequestDue(null, 100)).toBe(true);
            expect(tradeRequestDue(100, 100 + TRADE_REQUEST_INTERVAL_MS - 1)).toBe(false);
            expect(tradeRequestDue(100, 100 + TRADE_REQUEST_INTERVAL_MS)).toBe(true);
        });
    });
});
