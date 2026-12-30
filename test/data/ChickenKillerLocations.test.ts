import { describe, expect, test } from 'bun:test';
import { BANK_LOCATIONS } from '#/bot/api/bank/BankLocations.js';
import Tile from '#/bot/geometry/Tile.js';
import {
    CHICKEN_LOCATIONS,
    CHICKEN_LOCATION_OPTIONS,
    nearestChickenLocation,
    resolveChickenLocation
} from '#/bot/data/chickenLocations.js';
import { SETTINGS as CHICKEN_SETTINGS } from '#/bot/scripts/ChickenKiller/ChickenKiller.js';

interface SpawnFixture {
    name: string;
    anchor: Tile;
    spawns: readonly [number, number][];
}

/** MonsterMap `out/data/monsters.tsv` rows (maps-server.zip NPC spawns), grouped by location. */
const SPAWN_FIXTURES: readonly SpawnFixture[] = [
    {
        name: 'Lumbridge East Farm',
        anchor: new Tile(3230, 3298, 0),
        spawns: [[3225, 3300], [3228, 3297], [3228, 3299], [3230, 3298], [3230, 3299], [3231, 3297], [3231, 3300], [3232, 3299], [3235, 3298]]
    },
    {
        name: 'South Falador Farm',
        anchor: new Tile(3018, 3289, 0),
        spawns: [[3015, 3287], [3016, 3294], [3018, 3283], [3018, 3289], [3018, 3294], [3019, 3285]]
    },
    {
        name: 'Lumbridge West Farm',
        anchor: new Tile(3188, 3278, 0),
        spawns: [[3185, 3277], [3186, 3279], [3187, 3278], [3189, 3278], [3191, 3277]]
    },
    {
        name: "Champions' Guild",
        anchor: new Tile(3197, 3353, 0),
        spawns: [[3196, 3352], [3197, 3352], [3197, 3353], [3198, 3354], [3198, 3355]]
    },
    {
        name: 'Entrana',
        anchor: new Tile(2850, 3371, 0),
        spawns: [[2846, 3374], [2850, 3368], [2850, 3371], [2852, 3370], [2853, 3368], [2853, 3373]]
    },
    {
        name: 'Ardougne / Witchaven farm',
        anchor: new Tile(2692, 3274, 0),
        spawns: [[2691, 3273], [2691, 3277], [2692, 3271], [2695, 3274]]
    },
    {
        name: 'Ranging Guild entrance',
        anchor: new Tile(2651, 3442, 0),
        spawns: [[2650, 3441], [2650, 3442], [2651, 3441], [2651, 3442]]
    },
    {
        name: 'Rellekka',
        anchor: new Tile(2680, 3664, 0),
        spawns: [[2679, 3663], [2679, 3665], [2680, 3664], [2681, 3663]]
    },
    {
        name: 'Sinclair Mansion',
        anchor: new Tile(2736, 3560, 0),
        spawns: [[2735, 3559], [2736, 3562], [2738, 3560]]
    },
    {
        name: "West of Warriors' Guild",
        anchor: new Tile(2818, 3560, 0),
        spawns: [[2816, 3561], [2818, 3559], [2819, 3561], [2819, 3562]]
    },
    {
        name: 'Barbarian Agility Course',
        anchor: new Tile(2553, 3564, 0),
        spawns: [[2553, 3562], [2553, 3565], [2554, 3563]]
    },
    {
        name: 'Miscellania Castle Courtyard',
        anchor: new Tile(2514, 3863, 0),
        spawns: [[2512, 3862], [2512, 3867], [2514, 3859], [2516, 3865]]
    },
    {
        name: 'Miscellania Blacksmith',
        anchor: new Tile(2542, 3893, 0),
        spawns: [[2537, 3892], [2539, 3893], [2545, 3893], [2547, 3893]]
    },
    {
        name: 'Etceteria Castle Courtyard',
        anchor: new Tile(2603, 3873, 0),
        spawns: [[2601, 3874], [2601, 3878], [2602, 3877], [2606, 3867]]
    },
    {
        name: 'North of Etceteria Castle',
        anchor: new Tile(2614, 3898, 0),
        spawns: [[2612, 3897], [2612, 3900], [2617, 3897]]
    },
    {
        name: 'Tai Bwo Wannai west',
        anchor: new Tile(2784, 3062, 0),
        spawns: [[2780, 3064], [2788, 3061]]
    },
    {
        name: 'Tai Bwo Wannai east',
        anchor: new Tile(2806, 3065, 0),
        spawns: [[2805, 3064], [2808, 3067]]
    },
    {
        name: 'Tyras Camp',
        anchor: new Tile(2185, 3152, 0),
        spawns: [[2184, 3152], [2185, 3152], [2186, 3153]]
    }
];

describe('ChickenKiller locations', () => {
    test('includes every reachable multi-spawn MonsterMap hotspot in a stable order', () => {
        expect(CHICKEN_LOCATIONS.map(location => ({ name: location.name, anchor: location.anchor, spawnCount: location.spawnCount })))
            .toEqual(SPAWN_FIXTURES.map(fixture => ({
                name: fixture.name,
                anchor: fixture.anchor,
                spawnCount: fixture.spawns.length
            })));
        expect(CHICKEN_LOCATIONS.reduce((sum, location) => sum + location.spawnCount, 0)).toBe(75);
        expect(CHICKEN_LOCATION_OPTIONS).toEqual(['Auto', ...SPAWN_FIXTURES.map(fixture => fixture.name), 'Start tile']);
    });

    test('every MonsterMap spawn sits inside the default leash around its anchor', () => {
        const leash = Number(CHICKEN_SETTINGS.leashRadius?.default);
        expect(leash).toBe(12);
        for (const fixture of SPAWN_FIXTURES) {
            const location = CHICKEN_LOCATIONS.find(item => item.name === fixture.name);
            expect(location?.anchor).toEqual(fixture.anchor);
            expect(fixture.spawns.length).toBe(location!.spawnCount);
            for (const [x, z] of fixture.spawns) {
                expect(fixture.anchor.distanceTo(new Tile(x, z, 0)), `${fixture.name} ${x},${z}`).toBeLessThanOrEqual(leash);
            }
        }
    });

    test('Auto picks the nearest hotspot anchor by Chebyshev distance', () => {
        expect(resolveChickenLocation('Auto', new Tile(3222, 3218, 0))?.name).toBe('Lumbridge West Farm');
        expect(resolveChickenLocation('Auto', new Tile(3013, 3355, 0))?.name).toBe('South Falador Farm');
        expect(resolveChickenLocation('Auto', new Tile(2655, 3283, 0))?.name).toBe('Ardougne / Witchaven farm');
        expect(resolveChickenLocation('Auto', new Tile(3185, 3440, 0))?.name).toBe("Champions' Guild");
        expect(resolveChickenLocation('Auto', new Tile(2725, 3491, 0))?.name).toBe('Sinclair Mansion');
        expect(nearestChickenLocation(new Tile(2809, 3441, 0)).name).toBe('Entrana');
    });

    test('named locations are case-insensitive and Start tile stays custom', () => {
        expect(resolveChickenLocation('lumbridge east farm', new Tile(0, 0, 0))?.name).toBe('Lumbridge East Farm');
        expect(resolveChickenLocation('TYRAS CAMP', new Tile(0, 0, 0))?.anchor).toEqual(new Tile(2185, 3152, 0));
        expect(resolveChickenLocation('Start tile', new Tile(3230, 3298, 0))).toBeNull();
        expect(resolveChickenLocation('unknown', new Tile(3230, 3298, 0))).toBeNull();
    });

    test('pinned banks match the bank table and leave island camps unpinned', () => {
        const bank = (name: string) => BANK_LOCATIONS.find(item => item.name === name);
        for (const location of CHICKEN_LOCATIONS) {
            if (!location.bankDestination) continue;
            const expected = bank(location.bankDestination.name);
            expect(expected ? Tile.from(expected.tile) : null, location.name).toEqual(Tile.from(location.bankDestination.tile));
        }
        const pinned = Object.fromEntries(CHICKEN_LOCATIONS.map(location => [location.name, location.bankDestination?.name ?? null]));
        expect(pinned['Lumbridge East Farm']).toBe('Varrock East');
        expect(pinned['South Falador Farm']).toBe('Falador East');
        expect(pinned['Lumbridge West Farm']).toBe('Draynor');
        expect(pinned["Champions' Guild"]).toBe('Varrock West');
        expect(pinned['Ardougne / Witchaven farm']).toBe('Ardougne East');
        expect(pinned['Ranging Guild entrance']).toBe('Seers');
        expect(pinned['Entrana']).toBeNull();
        expect(pinned['Rellekka']).toBeNull();
        expect(pinned['Miscellania Castle Courtyard']).toBeNull();
        expect(pinned['Tyras Camp']).toBeNull();
    });
});
