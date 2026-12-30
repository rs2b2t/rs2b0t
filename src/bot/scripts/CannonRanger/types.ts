import type Tile from '../../geometry/Tile.js';

export interface CannonContext {
    cannonCenter: Tile;
    stand: Tile;
    bankTile: Tile;
    /** Resolved best bow and arrow names after the first bank trip. */
    bow: string;
    ammo: string;
    ammoTarget: number;
    cannonballTarget: number;
    rebuildMs: number;
    bankTripActive: boolean;
    /** When the current cannon was placed. */
    placedAt: number;
    lastReloadAt: number;
    /** When the Fire op was last sent, so the heartbeat does not spam it. */
    lastFireAt: number;
    /** When the cannon last ate a ball; a full cannon only drains while firing, so a static count means a lost timer. */
    lastShotsAt: number;
    /** True once the server replied "already firing", false on "out of ammo". */
    cannonFiring: boolean;
    /** Why: set by the server's "out of ammo" notice; the fire timer is gone, so press Fire as soon as balls are loaded again. */
    needsFire: boolean;
/** Why: set when the server refuses a setup because a cannon is already owned; cleared by the recovery pass. */
    staleCannon: boolean;
    /** Set when the owned cannon is nowhere in view, so only the Dwarf Cannon engineer can replace it. */
    cannonUnrecoverable: boolean;
    died: boolean;
    cannonballsUsed: number;
    arrowsUsed: number;
    /** Refresh the resource-consumption counters from the live pack/equipment. */
    noteConsumption(): void;
    log(message: string): void;
    setStatus(message: string): void;
    requestFinish(reason: string): void;
}
