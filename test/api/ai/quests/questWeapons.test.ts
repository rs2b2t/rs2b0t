import { describe, expect, spyOn, test } from 'bun:test';
import { ITEM_DB } from '#/bot/data/itemdb.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import {
    MELEE_WEAPONS,
    bankedWeapon,
    heldWeapon,
    wieldable,
    PICKAXES,
    bankedPickaxe,
    bladeForHand
} from '#/bot/api/ai/quests/weapons.js';

const done = (): boolean => true;
const none = (): boolean => false;
const nameOf = (w: { name: string } | null): string | null => w?.name ?? null;

describe('the tier a level buys', () => {
    test('60 attack reaches dragon', () => {
        expect(wieldable(60, done)[0].tier).toBe('Dragon');
    });

    test('40 to 59 stops at rune', () => {
        for (const level of [40, 59]) {
            expect(wieldable(level, done)[0].tier).toBe('Rune');
        }
    });

    test('each band stops at its own tier', () => {
        expect(wieldable(39, done)[0].tier).toBe('Adamant');
        expect(wieldable(30, done)[0].tier).toBe('Adamant');
        expect(wieldable(29, done)[0].tier).toBe('Mithril');
        expect(wieldable(19, done)[0].tier).toBe('Black');
        expect(wieldable(9, done)[0].tier).toBe('Steel');
        expect(wieldable(4, done)[0].tier).toBe('Iron');
        expect(wieldable(1, done)[0].tier).toBe('Iron');
    });

    test('a tier offers every weapon type the item db knows, not one hard-coded pick', () => {
        const rune = MELEE_WEAPONS.filter(w => w.tier === 'Rune').map(w => w.name);
        expect(rune).toContain('Rune scimitar');
        expect(rune).toContain('Rune longsword');
        expect(rune).toContain('Rune battleaxe');
        expect(rune.length).toBeGreaterThan(3);
    });
});

describe('dragon melee is gated on a quest as well as the level', () => {
    test('60 attack without the quests falls back to rune', () => {
        expect(wieldable(60, none)[0].tier).toBe('Rune');
    });

    test("Lost City unlocks the longsword and dagger, Hero's Quest the mace and battleaxe", () => {
        const lostCity = wieldable(60, q => q === 'Lost City').filter(w => w.tier === 'Dragon').map(w => w.name);
        expect(lostCity).toEqual(['Dragon longsword', 'Dragon dagger']);

        const heroes = wieldable(60, q => q === "Hero's Quest").filter(w => w.tier === 'Dragon').map(w => w.name);
        expect(heroes).toEqual(['Dragon battleaxe', 'Dragon mace']);
    });
});

describe('picking from what the account actually has', () => {
    const id = (name: string): number => MELEE_WEAPONS.find(w => w.name === name)!.id;

    test('the bank gives up its best wieldable weapon', () => {
        const bank = new Map([[id('Bronze scimitar'), 1], [id('Rune scimitar'), 1], [id('Dragon longsword'), 1]]);
        expect(nameOf(bankedWeapon(bank, 60, done))).toBe('Dragon longsword');
        expect(nameOf(bankedWeapon(bank, 40, done))).toBe('Rune scimitar');
        expect(nameOf(bankedWeapon(bank, 1, done))).toBe('Bronze scimitar');
    });

    test('a banked weapon the level cannot reach is skipped, not withdrawn', () => {
        const bank = new Map([[id('Dragon longsword'), 1], [id('Mithril scimitar'), 1]]);
        expect(nameOf(bankedWeapon(bank, 59, done))).toBe('Mithril scimitar');
    });

    test('a dragon weapon without its quest is skipped even at 60', () => {
        const bank = new Map([[id('Dragon longsword'), 1], [id('Rune scimitar'), 1]]);
        expect(nameOf(bankedWeapon(bank, 60, none))).toBe('Rune scimitar');
    });

    test('an empty bank yields nothing rather than a default', () => {
        expect(bankedWeapon(new Map(), 60, done)).toBeNull();
        expect(bankedWeapon(undefined, 60, done)).toBeNull();
    });

    test('a worn weapon counts as held', () => {
        expect(nameOf(heldWeapon(undefined, new Set([id('Rune scimitar')]), 60, done))).toBe('Rune scimitar');
        expect(nameOf(heldWeapon(new Map([[id('Rune scimitar'), 1]]), undefined, 60, done))).toBe('Rune scimitar');
    });
});

describe('pickaxes ride the same tiers', () => {
    const id = (name: string): number => PICKAXES.find(p => p.name === name)!.id;

    test('the attack level buys the pickaxe tier, the way it buys a scimitar', () => {
        expect(bankedPickaxe(new Map([[id('Rune pickaxe'), 1]]), 40)).toMatchObject({ name: 'Rune pickaxe' });
        expect(bankedPickaxe(new Map([[id('Rune pickaxe'), 1]]), 39)).toBeNull();
    });

    test('the best banked pickaxe wins over the cheapest', () => {
        const bank = new Map([[id('Bronze pickaxe'), 1], [id('Rune pickaxe'), 1], [id('Steel pickaxe'), 1]]);
        expect(bankedPickaxe(bank, 40)).toMatchObject({ name: 'Rune pickaxe' });
        expect(bankedPickaxe(bank, 30)).toMatchObject({ name: 'Steel pickaxe' });
        expect(bankedPickaxe(bank, 1)).toMatchObject({ name: 'Bronze pickaxe' });
    });

    test('an empty bank yields nothing rather than a bronze default', () => {
        expect(bankedPickaxe(new Map(), 40)).toBeNull();
    });

    test('a pickaxe is never offered as a weapon to fight with', () => {
        expect(MELEE_WEAPONS.some(w => w.name.includes('pickaxe'))).toBe(false);
    });
});

describe('a blade for an idle hand', () => {
    const id = (name: string): number => ITEM_DB.find(r => r.name === name)!.id;
    const snap = (worn: string[], pack: string[], bank: string[], attack = 40): QuestSnapshot => ({
        journal: 'notStarted', noProgress: 0, bankCoins: 0, bankKnown: true, attack,
        inv: new Map(pack.map(name => [name.toLowerCase(), 1])), invIds: new Map(pack.map(name => [id(name), 1])),
        worn: new Set(worn.map(name => name.toLowerCase())), wornIds: new Set(worn.map(id)),
        bankIds: new Map(bank.map(name => [id(name), 1]))
    });
    const pick = (s: QuestSnapshot, hand: string | null = [...s.worn][0] ?? null) => {
        const arm = bladeForHand(s, hand);
        return arm && [arm.blade.name, arm.inPack];
    };

    test('an empty hand and a staff get the best blade of pack and bank', () => {
        expect(pick(snap([], ['Iron scimitar'], ['Adamant scimitar', 'Rune mace']))).toEqual(['Rune mace', false]);
        expect(pick(snap(['Staff of air'], ['Rune scimitar'], ['Adamant scimitar']))).toEqual(['Rune scimitar', true]);
        expect(pick(snap(['Staff of air'], [], ['Rune scimitar', 'Steel longsword'], 5))).toEqual(['Steel longsword', false]);
        expect(pick(snap([], [], []))).toBeNull();
    });

    test('a hand that holds a weapon keeps it', () => {
        for (const held of ['Iron sword', 'Rune 2h sword', 'Magic shortbow', 'Excalibur']) {
            expect(pick(snap([held], [], ['Rune scimitar']))).toBeNull();
        }
    });

    // Why: the whip has no item record and neither have the metal boots, so neither may be read off the worn ids.
    test('the hand is read from its slot, so a weapon without an item record counts and boots do not', () => {
        const worn = (id: number, name: string, slot: number) => new InvItem({ id, name, count: 1, slot, comId: 1688, ops: [] });
        const equipment = spyOn(Equipment, 'items');
        try {
            const bank = snap([], [], ['Rune scimitar']);
            equipment.mockReturnValue([worn(4131, 'Rune boots', 10)]);
            expect(bladeForHand(bank)).toMatchObject({ blade: { name: 'Rune scimitar' }, inPack: false });
            equipment.mockReturnValue([worn(4151, 'Abyssal whip', 3)]);
            expect(bladeForHand(bank)).toBeNull();
        } finally {
            equipment.mockRestore();
        }
    });

    test('only a quest that neither arms itself nor owns its inventory asks for it', () => {
        const armed = QUEST_DEFS.filter(module => module.melee);
        expect(armed.map(module => module.record.id).sort()).toEqual(['arthur', 'demon', 'hazeelcult', 'itgronigen', 'priestperil', 'scorpcatcher']);
        expect(armed.some(module => module.ownsInventory)).toBe(false);
    });

    test('a staff stays while the pack has runes to cast with', () => {
        const mage = snap(['Staff of air'], [], ['Rune scimitar']);
        mage.inv.set('mind rune', 100);
        expect(pick(mage)).toBeNull();
    });
});
