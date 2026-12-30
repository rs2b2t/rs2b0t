import Tile from '../../geometry/Tile.js';
import { GiantKit } from '../../api/combat/giants/GiantKit.js';

export const TARGET = 'Moss giant';

// Brimhaven moss giant island, using multicombat walk-and-fight.
export const FIELD_TILE = new Tile(2698, 3206, 0);
// Ardougne south-east bank by Captain Barnaby's pier, the boat launch point.
export const BANK_TILE = new Tile(2655, 3283, 0);
// Anchor beside Captain Barnaby so the outbound hop cannot repath through the wrong port.
export const PIER_TILE = new Tile(2683, 3272, 0);

export const BOAT_FARE = 30; // Ardougne <-> Brimhaven each way
export const FIELD_RADIUS = 10;
// How far from the field tile the bot will roam to find/engage moss giants.
export const HUNT_RADIUS = 25;

export type CombatStyle = GiantKit['style'];

export class RuntimeConfig extends GiantKit {
    cake = false;
    lootAmmo = true;
    fieldTile = FIELD_TILE;
    bankTile = BANK_TILE;
}

export const cfg = new RuntimeConfig();
