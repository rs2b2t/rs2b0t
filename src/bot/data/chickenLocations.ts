import type { WorldTile } from '../adapter/ClientAdapter.js';
import type { BankDestination } from '../api/bank/Banking.js';
import Tile from '../geometry/Tile.js';
import { BANK_STAND_COORDINATES } from './bankStandCoordinates.js';

export interface ChickenLocation {
    name: string;
    anchor: Tile;
    /** Chicken spawns from MonsterMap (`out/data/monsters.tsv`, generated from maps-server.zip). */
    spawnCount: number;
    bankDestination?: BankDestination;
}

export const VARROCK_EAST_BANK = new Tile(...BANK_STAND_COORDINATES.varrockEast);
export const VARROCK_WEST_BANK = new Tile(...BANK_STAND_COORDINATES.varrockWest);
export const DRAYNOR_BANK = new Tile(...BANK_STAND_COORDINATES.draynor);
export const FALADOR_EAST_BANK = new Tile(...BANK_STAND_COORDINATES.faladorEast);
export const ARDOUGNE_EAST_BANK = new Tile(...BANK_STAND_COORDINATES.ardougneEast);
export const SEERS_BANK = new Tile(...BANK_STAND_COORDINATES.seers);

/** Every reachable surface hotspot with >1 MonsterMap chicken spawn except Tutorial Island; Tai Bwo Wannai is split so the 12-tile leash covers both ends. */
// Why: the Tyras Camp cutscene copy (2312,4560) and the two single-spawn leftovers (White Knights, Wizards' Tower) are not player camps.
export const CHICKEN_LOCATIONS: ChickenLocation[] = [
    {
        name: 'Lumbridge East Farm',
        anchor: new Tile(3230, 3298, 0),
        spawnCount: 9,
        bankDestination: { name: 'Varrock East', tile: VARROCK_EAST_BANK }
    },
    {
        name: 'South Falador Farm',
        anchor: new Tile(3018, 3289, 0),
        spawnCount: 6,
        bankDestination: { name: 'Falador East', tile: FALADOR_EAST_BANK }
    },
    {
        name: 'Lumbridge West Farm',
        anchor: new Tile(3188, 3278, 0),
        spawnCount: 5,
        bankDestination: { name: 'Draynor', tile: DRAYNOR_BANK }
    },
    {
        name: "Champions' Guild",
        anchor: new Tile(3197, 3353, 0),
        spawnCount: 5,
        bankDestination: { name: 'Varrock West', tile: VARROCK_WEST_BANK }
    },
    {
        name: 'Entrana',
        anchor: new Tile(2850, 3371, 0),
        spawnCount: 6
    },
    {
        name: 'Ardougne / Witchaven farm',
        anchor: new Tile(2692, 3274, 0),
        spawnCount: 4,
        bankDestination: { name: 'Ardougne East', tile: ARDOUGNE_EAST_BANK }
    },
    {
        name: 'Ranging Guild entrance',
        anchor: new Tile(2651, 3442, 0),
        spawnCount: 4,
        bankDestination: { name: 'Seers', tile: SEERS_BANK }
    },
    {
        name: 'Rellekka',
        anchor: new Tile(2680, 3664, 0),
        spawnCount: 4
    },
    {
        name: 'Sinclair Mansion',
        anchor: new Tile(2736, 3560, 0),
        spawnCount: 3,
        bankDestination: { name: 'Seers', tile: SEERS_BANK }
    },
    {
        name: "West of Warriors' Guild",
        anchor: new Tile(2818, 3560, 0),
        spawnCount: 4,
        bankDestination: { name: 'Seers', tile: SEERS_BANK }
    },
    {
        name: 'Barbarian Agility Course',
        anchor: new Tile(2553, 3564, 0),
        spawnCount: 3
    },
    {
        name: 'Miscellania Castle Courtyard',
        anchor: new Tile(2514, 3863, 0),
        spawnCount: 4
    },
    {
        name: 'Miscellania Blacksmith',
        anchor: new Tile(2542, 3893, 0),
        spawnCount: 4
    },
    {
        name: 'Etceteria Castle Courtyard',
        anchor: new Tile(2603, 3873, 0),
        spawnCount: 4
    },
    {
        name: 'North of Etceteria Castle',
        anchor: new Tile(2614, 3898, 0),
        spawnCount: 3
    },
    {
        name: 'Tai Bwo Wannai west',
        anchor: new Tile(2784, 3062, 0),
        spawnCount: 2
    },
    {
        name: 'Tai Bwo Wannai east',
        anchor: new Tile(2806, 3065, 0),
        spawnCount: 2
    },
    {
        name: 'Tyras Camp',
        anchor: new Tile(2185, 3152, 0),
        spawnCount: 3
    }
];

export const CHICKEN_LOCATION_OPTIONS = ['Auto', ...CHICKEN_LOCATIONS.map(location => location.name), 'Start tile'];

export function nearestChickenLocation(tile: WorldTile): ChickenLocation {
    return CHICKEN_LOCATIONS.reduce((nearest, location) =>
        location.anchor.distanceTo(tile) < nearest.anchor.distanceTo(tile) ? location : nearest
    );
}

export function resolveChickenLocation(setting: string, start: WorldTile): ChickenLocation | null {
    const normalized = setting.trim().toLowerCase();
    if (normalized === 'start tile') {
        return null;
    }
    if (normalized === 'auto') {
        return nearestChickenLocation(start);
    }
    return CHICKEN_LOCATIONS.find(location => location.name.toLowerCase() === normalized) ?? null;
}
