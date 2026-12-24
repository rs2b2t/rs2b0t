import { afterEach, expect, spyOn, test } from 'bun:test';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Loadouts } from '#/bot/api/loadout/loadoutStore.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { doseOf, lowestDose, missingGear, resolveGear, supplySlotProblem, swarmNear, targetProblem } from '#/bot/scripts/MagicAxeHut/logic.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';

afterEach(() => {
    Loadouts.save([]);
});

test('a chosen loadout supplies the hard-trail gear list', () => {
    Loadouts.save([{ name: 'melee', worn: { righthand: 'Rune scimitar', hat: 'Berserker helm' }, carry: [] }]);
    expect(Loadouts.names()).toEqual(['melee']);
    expect(Loadouts.all()[0]!.worn).toEqual({ righthand: 'Rune scimitar', hat: 'Berserker helm' });
    expect(resolveGear(new SettingsBag({ loadout: 'melee' }))).toEqual(['Rune scimitar', 'Berserker helm']);
});

test('no loadout uses the gear already equipped', () => {
    Loadouts.save([]);
    spyOn(Equipment, 'items').mockReturnValue([
        { id: 1, name: 'Rune scimitar', count: 1 },
        { id: 2, name: 'Berserker helm', count: 1 }
    ] as never);
    expect(resolveGear(new SettingsBag({}))).toEqual(['Rune scimitar', 'Berserker helm']);
});

test('missingGear counts duplicate names and reports only the gap', () => {
    spyOn(Equipment, 'items').mockReturnValue([
        { id: 1, name: 'Rune scimitar', count: 1 },
        { id: 2, name: "Monk's robe", count: 1 }
    ] as never);
    expect(missingGear(['Rune scimitar', "Monk's robe", "Monk's robe", 'Berserker helm']))
        .toEqual(["Monk's robe", 'Berserker helm']);
});

test('target inventory can be met from the bank', () => {
    expect(targetProblem([{ label: 'Lobster', inv: 1, bank: 3, target: 4 }], true)).toBeNull();
    expect(targetProblem([{ label: 'Lobster', inv: 4, bank: 0, target: 4 }], true)).toBeNull();
});

test('target inventory stops when the bank cannot fill it', () => {
    expect(targetProblem([{ label: 'Lobster', inv: 1, bank: 0, target: 4 }], true)).toContain('Lobster 1/4');
});

test('banking off ignores the bank and needs the whole target in the pack', () => {
    expect(targetProblem([{ label: 'Lobster', inv: 3, bank: 1, target: 4 }], false)).toContain('Lobster 3/4');
    expect(targetProblem([{ label: 'Lobster', inv: 4, bank: 0, target: 4 }], false)).toBeNull();
});

test('dose counts come from the potion name', () => {
    expect(doseOf('Super attack(4)')).toBe(4);
    expect(doseOf('Prayer potion(2)')).toBe(2);
    expect(doseOf('Lobster')).toBe(0);
});

test('swarmNear finds a Swarm by name or id only inside the range', () => {
    const npc = (name: string | null, id: number, distance: number) => ({ name, id, distance: () => distance });
    spyOn(Npcs, 'all').mockReturnValue([npc('Swarm', 411, 4)] as never);
    expect(swarmNear()).toBe(true);
    spyOn(Npcs, 'all').mockReturnValue([npc('Swarm', 411, 14)] as never);
    expect(swarmNear()).toBe(false);
    spyOn(Npcs, 'all').mockReturnValue([npc(null, 411, 3)] as never);
    expect(swarmNear()).toBe(true);
});

test('the lowest-dose vial is drunk before a fuller one', () => {
    const vials = [
        { name: 'Super attack(4)' },
        { name: 'Super attack(2)' },
        { name: 'Super attack(1)' },
        { name: 'Super attack(3)' }
    ];
    expect(lowestDose(vials)?.name).toBe('Super attack(1)');
    expect(lowestDose([{ name: 'Lobster' }])).toBeNull();
});

test('more than 28 supply slots stops the script', () => {
    const ctx = {
        foodName: 'Lobster',
        foodQuantity: 20,
        superQuantity: 9,
        prayerQuantity: 8,
        usePotions: true,
        potions: [{}, {}] as never,
        camp: 'Magic axe hut'
    };
    expect(supplySlotProblem(ctx)).toContain('47 inventory slots');
    expect(supplySlotProblem({ ...ctx, foodQuantity: 6, superQuantity: 1, prayerQuantity: 1, potions: [{}] as never }))
        .toBeNull();
});
