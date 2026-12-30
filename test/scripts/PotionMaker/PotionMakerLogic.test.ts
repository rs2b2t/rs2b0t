import { describe, expect, test } from 'bun:test';
import { POTION_RECIPES, legacyPotionRecipe } from '#/bot/data/potionRecipes.js';
import {
    BATCH,
    HERBS,
    SECONDARIES,
    VIAL_OF_WATER_ID,
    herbByName,
    secondaryByName
} from '#/bot/scripts/PotionMaker/PotionMakerLogic.js';

describe('herb table — a known row per clean/unfinished id', () => {
    test('every entry has distinct ids', () => {
        const ids = new Set(HERBS.map(h => h.id));
        const unfIds = new Set(HERBS.map(h => h.unfId));
        expect(ids.size).toBe(HERBS.length);
        expect(unfIds.size).toBe(HERBS.length);
    });

    test('unfinished ids differ from the water vial and every herb id', () => {
        for (const h of HERBS) {
            expect(h.unfId).not.toBe(VIAL_OF_WATER_ID);
            expect(h.unfId).not.toBe(h.id);
        }
    });

    test('the water vial is withdrawable apart from the batch size', () => {
        expect(VIAL_OF_WATER_ID).not.toBe(-1);
        expect(BATCH).toBeGreaterThanOrEqual(1);
    });
});

describe('secondary table', () => {
    test('every entry has a distinct id', () => {
        const ids = new Set(SECONDARIES.map(s => s.id));
        expect(ids.size).toBe(SECONDARIES.length);
    });
});

describe('herbByName — custom text matching', () => {
    test('exact name, case-insensitive', () => {
        expect(herbByName('guam leaf')?.key).toBe('guam');
        expect(herbByName('GUAM LEAF')?.key).toBe('guam');
    });

    test('substring match', () => {
        expect(herbByName('ranarr')?.key).toBe('ranarr');
        expect(herbByName('torstol')?.name).toBe('Torstol');
    });

    test('unknown and blank names are null', () => {
        expect(herbByName('dragon stone')).toBeNull();
        expect(herbByName('Snake weed')).toBeNull();
        expect(herbByName('  ')).toBeNull();
        expect(herbByName('')).toBeNull();
    });
});

describe('secondaryByName — custom text matching', () => {
    test('exact name, case-insensitive', () => {
        expect(secondaryByName('eye of newt')?.id).toBe(221);
        expect(secondaryByName("RED SPIDERS' EGGS")?.id).toBe(223);
    });

    test('substring match', () => {
        expect(secondaryByName('snape')?.name).toBe('Snape grass');
        expect(secondaryByName('zamorak')?.id).toBe(245);
    });

    test('unknown and blank names are null', () => {
        expect(secondaryByName('dragon claw')).toBeNull();
        expect(secondaryByName('')).toBeNull();
    });
});

test('every potion has a distinct name and ingredient pair, including every supported herb and secondary', () => {
    expect(new Set(POTION_RECIPES.map(r => r.name)).size).toBe(POTION_RECIPES.length);
    expect(new Set(POTION_RECIPES.map(r => r.herb))).toEqual(new Set(HERBS));
    expect(new Set(POTION_RECIPES.map(r => r.secondary))).toEqual(new Set(SECONDARIES));
    for (const recipe of POTION_RECIPES) {
        const old: Record<string, string> = { herb: recipe.herb.name, secondary: recipe.secondary.name };
        expect(legacyPotionRecipe(key => old[key])).toBe(recipe);
    }
});

test('Avantoe has a distinct recipe for each potion', () => {
    expect(POTION_RECIPES.find(r => r.name === 'Fishing potion')).toMatchObject({ herb: { id: 261 }, secondary: { id: 231 } });
    expect(POTION_RECIPES.find(r => r.name === 'Super energy')).toMatchObject({
        level: 52, herb: { id: 261, unfId: 103 }, secondary: { id: 2970, name: 'Mort myre fungi' }
    });
});

test('agility potions accept the toad legs secondary', () => {
    expect(secondaryByName("Toad's legs")?.id).toBe(2152);
});
