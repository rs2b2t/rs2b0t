import type { TransportEdgeData } from './PathFinder.js';
import { parseLcCoord } from './geometry/lcCoord.js';

// Why: `castlewars.rs2` sends both waiting-room portals (op Exit) to `^castlewars_lobby_coord` within 2 tiles, and no walk leaves those rooms.
// Why: the stands are the tile south of each 2x2 portal (placements in m37_148), so an account left in a waiting room can plan a bank walk.

/** Where both exit portals land (castlewars.constant). */
export const CASTLE_WARS_LOBBY = parseLcCoord('0_38_48_9_18');

/** Castle Wars waiting-room exit portals, one-way to the lobby. */
export function castleWarsExitEdges(): TransportEdgeData[] {
    return [
        { locId: 4389, locX: 2374, locZ: 9486, from: { x: 2374, z: 9485, level: 0 }, debugName: 'castlewars_saradomin_exit' },
        { locId: 4390, locX: 2424, locZ: 9529, from: { x: 2424, z: 9528, level: 0 }, debugName: 'castlewars_zamorak_exit' }
    ].map(portal => ({
        ...portal,
        to: { ...CASTLE_WARS_LOBBY },
        locName: 'Portal',
        action: 'Exit',
        kind: 'portal',
        options: ['Exit']
    }));
}
