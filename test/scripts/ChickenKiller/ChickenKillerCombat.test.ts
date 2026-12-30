import { describe, expect, test } from 'bun:test';
import { CHICKEN_LOCATIONS, CHICKEN_LOCATION_OPTIONS } from '#/bot/data/chickenLocations.js';
import {
    DEFAULT_CHICKEN_LOOT,
    matchesLootTerms,
    parseLootTerms,
    SETTINGS as CHICKEN_SETTINGS
} from '#/bot/scripts/ChickenKiller/ChickenKiller.js';
import { SETTINGS as COW_SETTINGS } from '#/bot/scripts/ChickenKiller/CowKiller.js';

describe('ChickenKiller combat settings (AutoFighter-aligned)', () => {
    test('combatStyle is melee | mage | range', () => {
        expect(CHICKEN_SETTINGS.combatStyle).toMatchObject({
            type: 'string',
            default: 'melee',
            options: ['melee', 'mage', 'range']
        });
    });

    test('melee / mage / range groups use showIf', () => {
        expect(CHICKEN_SETTINGS.meleeStyle?.showIf).toEqual({ key: 'combatStyle', anyOf: ['melee'] });
        expect(CHICKEN_SETTINGS.spell?.showIf).toEqual({ key: 'combatStyle', anyOf: ['mage'] });
        expect(CHICKEN_SETTINGS.runesWithdraw?.showIf).toEqual({ key: 'combatStyle', anyOf: ['mage'] });
        expect(CHICKEN_SETTINGS.rangeStyle?.showIf).toEqual({ key: 'combatStyle', anyOf: ['range'] });
        expect(CHICKEN_SETTINGS.ammo?.showIf).toEqual({ key: 'combatStyle', anyOf: ['range'] });
        expect(CHICKEN_SETTINGS.ammoWithdraw?.showIf).toEqual({ key: 'combatStyle', anyOf: ['range'] });
    });

    test('CowKiller inherits combat style options via chicken preset', () => {
        expect(COW_SETTINGS.combatStyle?.options).toEqual(['melee', 'mage', 'range']);
        expect(COW_SETTINGS.rangeStyle?.showIf).toEqual({ key: 'combatStyle', anyOf: ['range'] });
        expect(COW_SETTINGS.ammo?.default).toBe('Bronze arrow');
    });
});

describe('ChickenKiller defaults and locations', () => {
    test('default loot is bones plus the ground Feather name', () => {
        expect(DEFAULT_CHICKEN_LOOT).toBe('bones|feather');
        expect(CHICKEN_SETTINGS.lootMatch?.default).toBe(DEFAULT_CHICKEN_LOOT);
        const terms = parseLootTerms(DEFAULT_CHICKEN_LOOT);
        expect(terms).toEqual(['bones', 'feather']);
        expect(matchesLootTerms('Bones', terms)).toBe(true);
        expect(matchesLootTerms('Feather', terms)).toBe(true);
        expect(matchesLootTerms('Raw chicken', terms)).toBe(false);
    });

    test('location setting exposes every Chicken hotspot plus Auto and Start tile', () => {
        expect(CHICKEN_SETTINGS.location).toMatchObject({
            type: 'string',
            default: 'Auto',
            options: CHICKEN_LOCATION_OPTIONS
        });
        expect(CHICKEN_LOCATION_OPTIONS).toContain('Lumbridge East Farm');
        expect(CHICKEN_LOCATION_OPTIONS).toContain('Entrana');
        expect(CHICKEN_LOCATION_OPTIONS.at(-1)).toBe('Start tile');
        expect(CHICKEN_LOCATIONS.length).toBe(18);
    });

    test('CowKiller keeps its own cow-field location options', () => {
        expect(COW_SETTINGS.location?.options).toEqual([
            'Auto',
            'Lumbridge cow field',
            'North-west of Lumbridge',
            'South of Falador',
            'East Ardougne cow field',
            'Start tile'
        ]);
        expect(COW_SETTINGS.lootMatch?.default).toBe('Cowhide');
    });
});
