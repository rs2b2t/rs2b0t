import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { foeByNpc } from '#/bot/api/ai/quests/fight/melee.js';
import { armedSupplies, fightStyle, fightSupplies, kittedSupplies, packedStyle, stillShooting, type OpenFight } from '#/bot/api/ai/quests/fight/style.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

const WARLORD: OpenFight = { melee: { foe: foeByNpc(477)!, flick: true }, cast: [{ npc: 477 }], cover: COVERS.khazardWarlord };
const RUNE_SCIMITAR = 1333;
const MITHRIL_SCIMITAR = 1329;
const RUNE_PLATEBODY = 1127;
const DAD: OpenFight = { melee: { foe: foeByNpc(1125)!, flick: true }, cast: [{ npc: 1125, hitpoints: 105, healTicks: 10 }], cover: COVERS.dad };

function account(level: number, magic: number, prayer = level): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 1, inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0,
        bank: new Map(), bankIds: new Map(), bankKnown: true, bankCoins: 100_000, freeSlots: 28, tile: null,
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level), prayerLevel: prayer, prayer, magic
    } as unknown as QuestSnapshot;
}

describe('fight style', () => {
    let food: string | null;
    beforeEach(() => { food = QuestFood.name; QuestFood.name = 'Lobster'; });
    afterEach(() => { QuestFood.name = food; });

    test('an account that wins on the food every quest carries fights by hand', () => {
        expect(fightStyle(account(60, 60), WARLORD)).toBe('melee');
        expect(fightStyle({ ...account(40, 1, 43), wornIds: new Set([RUNE_SCIMITAR]) }, WARLORD)).toBe('melee');
    });

    test('one that would lose by hand shoots', () => {
        expect(fightStyle(account(40, 1, 1), WARLORD)).toBe('cast');
        expect(fightStyle(account(1, 1), WARLORD)).toBe('cast');
        expect(fightSupplies(account(1, 1), WARLORD)).toMatchObject({ kind: 'buy' });
    });

    test('a fight broken off goes on with the runes left, by its stands only', () => {
        const [stand] = COVERS.khazardWarlord.stands;
        const spent = { ...account(1, 1), inv: new Map([['mind rune', 4], ['air rune', 4]]), tile: stand };
        expect(stillShooting(spent, COVERS.khazardWarlord)).toBe(true);
        expect(fightSupplies(spent, WARLORD)).toBeNull();
        expect(fightSupplies({ ...spent, tile: stand.translate(0, -40) }, WARLORD)).toMatchObject({ kind: 'buy' });
        expect(fightSupplies({ ...spent, inv: new Map([['mind rune', 4]]) }, WARLORD)).toMatchObject({ kind: 'buy' });
    });

    test('an unread level changes nothing', () => {
        expect(fightStyle({ ...account(1, 1), attack: undefined }, WARLORD)).toBe('melee');
    });

    test('a foe that heals faster than the spell hurts it names the Magic level that beats it', () => {
        const step = fightSupplies(account(1, 1), DAD);
        expect(step).toMatchObject({ kind: 'wait', reason: expect.stringContaining('from Magic 9') });
        expect(fightStyle(account(1, 9), DAD)).toBe('cast');
    });

    describe('of a foe with no cover', () => {
        const MORDRED: OpenFight = { melee: { foe: foeByNpc(247)!, flick: true }, cast: [{ npc: 247 }] };
        const BAT: OpenFight = { melee: { foe: foeByNpc(78)!, flick: true }, cast: [{ npc: 78 }] };
        const RUNES: [string, number][] = [['mind rune', 200], ['air rune', 600], ['earth rune', 600], ['fire rune', 600]];
        const armed = (level: number, magic: number, over: Partial<QuestSnapshot> = {}): QuestSnapshot =>
            ({ ...account(level, magic, 1), wornIds: new Set([RUNE_SCIMITAR]), ...over });
        const packed = (...items: [string, number][]): Partial<QuestSnapshot> => ({ inv: new Map(items), freeSlots: 28 - items.length });

        test('goes to whichever takes less food, by hand up to half a pack of it', () => {
            expect(fightStyle(armed(12, 13), MORDRED)).toBe('cast');
            expect(fightStyle(armed(12, 1), MORDRED)).toBe('melee');
            expect(fightStyle(armed(40, 13), MORDRED)).toBe('melee');
            expect(fightStyle({ ...armed(20, 1), prayerLevel: 43, prayer: 43 }, MORDRED)).toBe('melee');
        });

        test('packs the runes and then the food, for the fights after it too', () => {
            const quantity = (after: OpenFight[]): number => {
                const step = fightSupplies(armed(12, 13, { bank: new Map(RUNES) }), MORDRED, undefined, [], after);
                return step?.kind === 'withdraw' ? step.items[0]!.qty as number : 0;
            };
            expect(quantity([])).toBeGreaterThan(20);
            expect(quantity([BAT])).toBeGreaterThan(quantity([]) + 5);
            const runed = armed(12, 13, { ...packed(...RUNES), bank: new Map([['lobster', 50]]) });
            const step = fightSupplies(runed, MORDRED);
            expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }] });
        });

        test('leaves room for the metal that comes off', () => {
            const bank = new Map([['lobster', 50]]);
            const plain = armed(12, 9, { ...packed(...RUNES), freeSlots: 17, bank });
            expect(fightSupplies(plain, MORDRED)).toMatchObject({ kind: 'withdraw' });
            expect(fightSupplies({ ...plain, wornIds: new Set([RUNE_SCIMITAR, RUNE_PLATEBODY]) }, MORDRED)).toMatchObject({ kind: 'wait' });
        });

        test('is set by the pack once it wins', () => {
            const lobsters: [string, number] = ['lobster', 20];
            expect(packedStyle(armed(12, 13, packed(...RUNES, lobsters)), MORDRED)).toBe('cast');
            expect(packedStyle(armed(12, 13, packed(...RUNES)), MORDRED)).toBeNull();
            expect(packedStyle(armed(12, 13, packed(lobsters)), MORDRED)).toBeNull();
            expect(packedStyle(armed(30, 13, packed(...RUNES, lobsters)), MORDRED)).toBe('melee');
            expect(packedStyle(armed(12, 1, { ...packed(...RUNES), worn: new Set(['staff of fire']) }), MORDRED)).toBeNull();
        });

        test('names the Magic level that wins where neither way does', () => {
            expect(fightSupplies(armed(12, 1), MORDRED)).toMatchObject({ kind: 'wait', reason: expect.stringMatching(/; Strikes win from Magic 9$/) });
        });

        test('one met on the way takes the weapon first and then food for all of them, and nothing once the pack wins them', () => {
            const at = (lobsters: number, over: Partial<QuestSnapshot> = {}): QuestSnapshot =>
                armed(20, 1, { ...packed(['lobster', lobsters]), freeSlots: 28 - lobsters, bank: new Map([['lobster', 50]]), ...over });
            const drawn = (after: OpenFight[]): number => {
                const step = armedSupplies(at(0), BAT, undefined, [], after);
                return step?.kind === 'withdraw' ? step.items[0]!.qty as number : 0;
            };
            const one = drawn([]);
            const three = drawn([BAT, BAT]);
            expect(three).toBeGreaterThan(one);
            expect(armedSupplies(at(one), BAT)).toBeNull();
            expect(armedSupplies(at(one), BAT, undefined, [], [BAT, BAT])).toMatchObject({ kind: 'withdraw' });
            expect(armedSupplies(at(three), BAT, undefined, [], [BAT, BAT])).toBeNull();
            expect(armedSupplies(at(three, { wornIds: new Set(), invIds: new Map([[MITHRIL_SCIMITAR, 1]]) }), BAT)).toMatchObject({ kind: 'equip', item: 'Mithril scimitar' });
        });

        test('takes the melee kit out of the bank only for a fight by hand', () => {
            const kit = { bank: new Map([['rune scimitar', 1], ...RUNES]), bankIds: new Map([[RUNE_SCIMITAR, 1]]), wornIds: new Set<number>() };
            expect(kittedSupplies({ ...account(40, 13, 1), ...kit }, MORDRED)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune scimitar' }] });
            expect(kittedSupplies({ ...account(12, 13, 1), ...kit }, MORDRED)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, {}, {}] });
        });
    });
});
