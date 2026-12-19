import { describe, expect, test } from 'bun:test';
import { DROP_DB } from '#/bot/data/dropdb.js';
import Tile from '#/bot/geometry/Tile.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { SETTINGS, siteTile } from '#/bot/scripts/JiveDragons/JiveDragons.js';
import { TAVERLEY_BLUE } from '#/bot/scripts/JiveDragons/sites.js';

describe('JiveDragons loot defaults', () => {
    const loot = SETTINGS.loot!;
    const defaults = loot.default as string[];

    test('Coins and Bass are offered but start unticked', () => {
        expect(loot.options).toContain('Coins');
        expect(loot.options).toContain('Bass');
        expect(defaults).not.toContain('Coins');
        expect(defaults).not.toContain('Bass');
    });

    test('the drops worth the walk are still on by default', () => {
        expect(defaults).toContain('Dragon bones');
        expect(defaults).toContain('Dragonhide');
    });

    test('no arrow is on the blue dragon table, so a range run only gets its own back by name', () => {
        expect(DROP_DB['Blue dragon']!.some(n => n.toLowerCase().includes('arrow'))).toBe(false);
    });
});

describe('JiveDragons leaveVia', () => {
    test('the teleport and the gate walk are the only ways out, the teleport by default', () => {
        expect(SETTINGS.leaveVia!.options).toEqual(['teleport', 'walk']);
        expect(SETTINGS.leaveVia!.default).toBe('teleport');
    });
});

describe('JiveDragons site tiles', () => {
    const elsewhere = new Tile(3200, 3200, 0);

    test('the schema default is Taverley, so an untouched setting hands the tile back to the site', () => {
        expect(SETTINGS.safespot1!.default).toEqual(TAVERLEY_BLUE.safespots[0]!);
        const bag = new SettingsBag({ safespot1: SETTINGS.safespot1!.default });
        expect(siteTile(bag, 'safespot1', elsewhere)).toBe(elsewhere);
    });

    test('a tile moved off the default is the one that applies', () => {
        const moved = new Tile(2905, 9812, 0);
        expect(siteTile(new SettingsBag({ safespot1: moved }), 'safespot1', elsewhere)).toBe(moved);
    });

    test('a site carrying more safespots than the panel has keys for keeps its own', () => {
        expect(siteTile(new SettingsBag({}), undefined, elsewhere)).toBe(elsewhere);
    });

    test('the melee anchor and the bank stand read the same way', () => {
        const bag = new SettingsBag({ meleeTile: SETTINGS.meleeTile!.default, bankTile: new Tile(3013, 3355, 0) });
        expect(siteTile(bag, 'meleeTile', elsewhere)).toBe(elsewhere);
        expect(siteTile(bag, 'bankTile', elsewhere)).toEqual(new Tile(3013, 3355, 0));
    });
});

describe('the black dragon chips', () => {
    const blue = SETTINGS.loot!;
    const black = SETTINGS.lootBlack!;

    // Why: a SettingDef's options are a fixed string[] with no hook onto another key's value, so each table is its own setting and the site chooses which one is shown.
    test('are their own setting, shown for the black site and hidden for either blue one', () => {
        expect(blue.showIf).toEqual({ key: 'site', anyOf: ['taverley-blue', 'heroes-blue'] });
        expect(black.showIf).toEqual({ key: 'site', anyOf: ['taverley-black'] });
    });

    test('offer the black dragon table, not the blue one', () => {
        expect(black.options).toEqual(DROP_DB['Black dragon']);
        expect(black.options).toContain('Dragon med helm');
        expect(black.options).not.toContain('Bass');
        expect(blue.options).not.toContain('Dragon med helm');
    });

    test('start with the hides and the bones ticked and the junk clear', () => {
        const defaults = black.default as string[];
        expect(defaults).toContain('Dragonhide');
        expect(defaults).toContain('Dragon bones');
        expect(defaults).not.toContain('Coins');
        expect(defaults).not.toContain('Chocolate cake');
    });

    test('rune arrows are on the black table, so a range run gets its own ammo back by name', () => {
        expect(DROP_DB['Black dragon']!).toContain('Rune arrow');
    });
});

describe('the ranged supplies', () => {
    test('the ranging potion is a ranged option, off by default since it is an extra cost', () => {
        expect(SETTINGS.rangingPotion!.default).toBe(false);
        expect(SETTINGS.rangingPotion!.showIf).toEqual({ key: 'combatStyle', anyOf: ['range'] });
    });

    test('the antipoison is offered on the black site only, one flask by default', () => {
        expect(SETTINGS.antipoisonDoses!.default).toBe(1);
        expect(SETTINGS.antipoisonDoses!.min).toBe(0);
        expect(SETTINGS.antipoisonDoses!.showIf).toEqual({ key: 'site', anyOf: ['taverley-black'] });
    });

    test('rune arrows are among the ammo the panel offers', () => {
        expect(SETTINGS.ammo!.options).toContain('Rune arrow');
    });
});

describe('JiveDragons Brimhaven settings', () => {
    test('the iron and steel chips carry the bars, the bones and the coins ticked, and the bolts and curry not', () => {
        for (const [key, bar] of [['lootIron', 'Iron bar'], ['lootSteel', 'Steel bar']] as const) {
            const def = SETTINGS[key]!.default as string[];
            expect(def).toContain(bar);
            expect(def).toContain('Dragon bones');
            expect(def).toContain('Coins');
            expect(def).not.toContain('Bolts');
            expect(def).not.toContain('Curry');
        }
    });

    test('the fire-breathing sites offer antifire and only Brimhaven needs an axe', () => {
        expect(SETTINGS.antifireDoses!.showIf).toEqual({ key: 'site', anyOf: ['brimhaven-iron', 'brimhaven-steel', 'kbd-lair'] });
        expect(SETTINGS.axe!.showIf).toEqual({ key: 'site', anyOf: ['brimhaven-iron', 'brimhaven-steel'] });
        expect(SETTINGS.axe!.options).toContain('Rune axe');
        expect(SETTINGS.axe!.default).toBe('Rune axe');
    });

    test('the stand picker shows for every site with several stands and reaches the biggest', () => {
        expect(SETTINGS.stand!.showIf).toEqual({ key: 'site', anyOf: ['gutanoth-blue', 'brimhaven-iron'] });
        expect(SETTINGS.stand!.max).toBe(6);
    });
});
