import Tile from '../../geometry/Tile.js';
import { inBox, type AreaPoint } from '../../api/combat/hunting/sites.js';

export interface LocStop {
    tile: Tile;
    /** How far from the tile the op may be sent: 0 stands on it, 1 beside it. */
    radius: number;
    locId: number;
    op: string;
}

/** The way into the lair and the way back out on foot. */
export interface LairRoute {
    ladder: LocStop;
    dungeonArrival: Tile;
    lever: LocStop;
    lairArrival: Tile;
    outLever: LocStop;
    dungeonReturn: Tile;
    upLadder: LocStop;
    surface: Tile;
    inDungeon(t: AreaPoint | null): boolean;
}

// Why: both levers are straight wall decorations, which the server only lets a player use from the tile they sit on; each teleport lands you on the tile north of the other lever.

export const KBD_ROUTE: LairRoute = {
    ladder: { tile: new Tile(3017, 3849, 0), radius: 1, locId: 1765, op: 'Climb-down' },
    dungeonArrival: new Tile(3069, 10255, 0),
    lever: { tile: new Tile(3067, 10253, 0), radius: 0, locId: 1816, op: 'Pull' },
    lairArrival: new Tile(2717, 9802, 0),
    outLever: { tile: new Tile(2717, 9801, 0), radius: 0, locId: 1817, op: 'Pull' },
    dungeonReturn: new Tile(3067, 10254, 0),
    upLadder: { tile: new Tile(3069, 10256, 0), radius: 1, locId: 1766, op: 'Climb-up' },
    surface: new Tile(3016, 3849, 0),
    inDungeon: inBox({ minX: 3008, maxX: 3071, minZ: 10240, maxZ: 10303, level: 0 })
};
