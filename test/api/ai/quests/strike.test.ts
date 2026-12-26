import { describe, expect, test } from 'bun:test';
import { prepareStrikes, STRIKE_CASTS, strikeAgainst, strikeSpell, strikesNeeded, strikeStaff, strikeSupplies, type StrikeFoe } from '#/bot/api/ai/quests/strike.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { runesPerCast } from '#/bot/api/combat/CombatStyleLogic.js';

const snapshot = (extra: Partial<QuestSnapshot> = {}): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 10000,
    magic: 1, bankKnown: true, bank: new Map(), freeSlots: 20, ...extra
});

describe('quest Strike supplies', () => {
    test.each([[1, 'Wind Strike'], [5, 'Water Strike'], [9, 'Earth Strike'], [13, 'Fire Strike']])('Magic %i selects %s', (magic, spell) => {
        expect(strikeSpell(magic)).toBe(spell);
    });
    test('reads an unknown bank before buying runes', () => {
        expect(prepareStrikes(snapshot({ bankKnown: false }))).toEqual({ kind: 'scanBank' });
    });
    test('withdraws only missing runes for 150 casts', () => {
        expect(prepareStrikes(snapshot({ magic: 13, inv: new Map([['mind rune', 20], ['air rune', 100]]),
            bank: new Map([['mind rune', 200], ['air rune', 500], ['fire rune', 1000]]) }))).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Mind rune', qty: 130 }, { name: 'Fire rune', qty: 450 }, { name: 'Air rune', qty: 200 }]
        });
    });
    test('buys the shortfall after draining available bank stacks', () => {
        expect(prepareStrikes(snapshot({ inv: new Map([['mind rune', 150], ['air rune', 40]]) }))).toMatchObject({
            kind: 'buy', item: 'Air rune', qty: 110, shop: { npc: 'Betty' }
        });
    });
    test('a full budget proceeds without a bank trip', () => {
        expect(prepareStrikes(snapshot({ bankKnown: false, inv: new Map([['mind rune', 150], ['air rune', 150]]) }))).toBeNull();
    });
    test('does not switch to an unsupplied spell after gaining a level', () => {
        expect(strikeSpell(13, name => ({ 'mind rune': 5, 'air rune': 5 }[name.toLowerCase()] ?? 0))).toBe('Wind Strike');
    });
    test('no runes means no castable spell', () => {
        expect(strikeSpell(13, () => 0)).toBeNull();
    });
    test('an equipped fire staff supplies Fire Strike without loose fire runes', () => {
        const count = (name: string) => ({ 'mind rune': 150, 'air rune': 300 }[name.toLowerCase()] ?? 0);
        expect(strikeSpell(13, count, ['Staff of fire'])).toBe('Fire Strike');
        expect(prepareStrikes(snapshot({ magic: 13, inv: new Map([['mind rune', 150], ['air rune', 300]]) }), [], ['Staff of fire']))
            .toBeNull();
    });
    test('staff-aware provisioning buys only uncovered runes', () => {
        expect(prepareStrikes(snapshot({ magic: 13, inv: new Map([['mind rune', 150], ['air rune', 100]]) }), [], ['Staff of fire']))
            .toMatchObject({ kind: 'buy', item: 'Air rune', qty: 200 });
    });
    test('keeps a fully supplied stronger spell when an air staff also supports Wind Strike', () => {
        expect(prepareStrikes(snapshot({ magic: 13, bankKnown: false, worn: new Set(['staff of air']),
            inv: new Map([['mind rune', 150], ['fire rune', 450]]) }))).toBeNull();
    });
    test.each([
        { staff: 'Staff of earth', casts: 200 },
        { staff: 'Staff of water', casts: 300 },
        { staff: 'Staff of air', casts: 600 }
    ])('combat preserves the prepared damage budget with $staff and leftover fire runes', ({ staff, casts }) => {
        const inv = new Map([['mind rune', casts], ['air rune', casts], ['fire rune', 300]]);
        expect(prepareStrikes(snapshot({ magic: 42, inv, worn: new Set([staff.toLowerCase()]) }))).toBeNull();
        const hits: Record<string, number> = { 'Fire Strike': 8, 'Earth Strike': 6, 'Water Strike': 4, 'Wind Strike': 2 };
        let damage = 0;
        for (let i = 0; i < casts; i++) {
            const spell = strikeSpell(42, name => inv.get(name.toLowerCase()) ?? 0, [staff]);
            if (!spell) break;
            damage += hits[spell]!;
            for (const { rune, count } of runesPerCast(spell, [staff])!) {
                const key = rune.toLowerCase();
                inv.set(key, inv.get(key)! - count);
            }
        }
        expect(damage).toBeGreaterThanOrEqual(150 * 8);
    });
});

describe('Strikes against a foe with magic defence', () => {
    const troll = (hitpoints: number): StrikeFoe => ({ hitpoints, magic: 0, magicDefence: 200 });
    const loose = (runes: Record<string, number>) => (name: string): number => runes[name.toLowerCase()] ?? 0;

    test.each([[13, 119], [43, 55], [55, 50]])('Magic %i needs about %i Fire Strikes for 140 hitpoints', (magic, casts) => {
        expect(Math.ceil(strikesNeeded('Fire Strike', magic, troll(140)))).toBe(casts);
    });
    test('a weaker Strike needs more casts in proportion to its most', () => {
        expect(strikesNeeded('Wind Strike', 43, troll(140))).toBeCloseTo(4 * strikesNeeded('Fire Strike', 43, troll(140)));
    });
    test('runes that finish the foe name the spell, runes that do not give nothing', () => {
        const runes = (casts: number) => loose({ 'mind rune': casts, 'air rune': 2 * casts, 'fire rune': 3 * casts });
        expect(strikeAgainst(troll(140), 43, runes(55))).toBe('Fire Strike');
        expect(strikeAgainst(troll(140), 43, runes(54))).toBeNull();
        expect(strikeAgainst(troll(140), 43, () => 0)).toBeNull();
    });
    test('a staff supplies its own rune', () => {
        const runes = loose({ 'mind rune': 60, 'air rune': 120 });
        expect(strikeAgainst(troll(140), 43, runes)).toBeNull();
        expect(strikeAgainst(troll(140), 43, runes, ['Staff of fire'])).toBe('Fire Strike');
    });
    test('a Strike too weak for the foe is refused however many runes there are', () => {
        expect(strikeAgainst(troll(140), 1, () => 10_000)).toBeNull();
    });
    test('wields the carried staff the runes go furthest with', () => {
        const runes = loose({ 'mind rune': 60, 'air rune': 120 });
        expect(strikeStaff(43, 40, runes, ['Lobster', 'Staff of water', 'Staff of fire'])).toBe('Staff of fire');
        expect(strikeStaff(43, 40, runes, ['Lobster'])).toBeNull();
        expect(strikeStaff(43, 20, runes, ['Fire battlestaff'])).toBeNull();
        expect(strikeStaff(43, 40, loose({ 'mind rune': 60, 'air rune': 120, 'fire rune': 180 }), ['Staff of fire'])).toBeNull();
    });

    describe('optional supplies', () => {
        const foes = [troll(101), troll(140), troll(90), troll(90)];
        const bank = new Map([['mind rune', 1000], ['air rune', 1000], ['fire rune', 1000]]);

        test('asks for every foe with a quarter to spare', () => {
            expect(strikeSupplies(snapshot({ magic: 43, bank }), foes)).toEqual([
                { name: 'Mind rune', qty: 207 }, { name: 'Fire rune', qty: 621 }, { name: 'Air rune', qty: 414 }
            ]);
        });
        test('a banked staff comes along and leaves its rune behind', () => {
            expect(strikeSupplies(snapshot({ magic: 43, bank: new Map([...bank, ['staff of fire', 1]]) }), foes)).toEqual([
                { name: 'Staff of fire', qty: 1 }, { name: 'Mind rune', qty: 207 }, { name: 'Air rune', qty: 414 }
            ]);
        });
        test('is settled once the withdrawal is in the pack', () => {
            const stock = new Map([...bank, ['staff of fire', 1], ['fire battlestaff', 1]]);
            const inv = new Map<string, number>();
            for (const { name, qty } of strikeSupplies(snapshot({ magic: 43, attack: 40, bank: stock }), foes)) {
                inv.set(name.toLowerCase(), qty);
                stock.set(name.toLowerCase(), stock.get(name.toLowerCase())! - qty);
            }
            expect(inv.size).toBe(3);
            expect(strikeSupplies(snapshot({ magic: 43, attack: 40, inv, bank: stock }), foes)).toEqual([]);
        });
        test('a short stock pays for the first foes alone', () => {
            const short = new Map([['mind rune', 60], ['air rune', 500], ['fire rune', 500]]);
            expect(strikeSupplies(snapshot({ magic: 43, bank: short }), foes)).toEqual([
                { name: 'Mind rune', qty: 50 }, { name: 'Fire rune', qty: 150 }, { name: 'Air rune', qty: 100 }
            ]);
        });
        test('asks for nothing when the stock or the level is too low, or the bank is unread', () => {
            expect(strikeSupplies(snapshot({ magic: 43 }), foes)).toEqual([]);
            expect(strikeSupplies(snapshot({ magic: 1, bank }), foes)).toEqual([]);
            expect(strikeSupplies(snapshot({ magic: 43, bank, bankKnown: false }), foes)).toEqual([]);
            expect(strikeSupplies(snapshot({ magic: 43, bank }), [])).toEqual([]);
        });
        test('Magic 13 still gets the largest troll inside the cast budget', () => {
            const plenty = new Map([...bank].map(([name]) => [name, 5000]));
            const casts = strikeSupplies(snapshot({ magic: 13, bank: plenty }), [troll(140)]).find(item => item.name === 'Mind rune')!.qty;
            expect(casts).toBe(148);
            expect(casts).toBeLessThanOrEqual(STRIKE_CASTS);
        });
    });
});
