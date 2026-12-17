import { dragonShieldWorn } from '../../api/acquisition/DragonShield.js';
import { withSceneWalkGuard } from '../../adapter/sceneWalkGuard.js';
import { reader, SCENE_SIZE } from '../../adapter/ClientAdapter.js';
import type Tile from '../../geometry/Tile.js';
import { Game } from '../../api/game/Game.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Traversal } from '../../api/walking/Traversal.js';
import type { DangerZoneRect } from '../../event/webwalk/data/dangerZones.js';
import { isArrived } from '../../event/webwalk/geometry/arrival.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import { localBfsPath } from '../../event/webwalk/geometry/pathExpand.js';

export const FIELD_ARRIVAL_RADIUS = 4;
export const RED_DRAGON_ROUTE = { denyTransportNames: ['Spirit Tree'] };

const SPIDER_REACH = 10 + 1;
export const SPIDER_ZONES: DangerZoneRect[] = [
    { minX: 3145, maxX: 3183, minZ: 3730, maxZ: 3744 },
    { minX: 3268, maxX: 3323, minZ: 3782, maxZ: 3834 }
].map(r => ({
    minX: r.minX - SPIDER_REACH, maxX: r.maxX + SPIDER_REACH,
    minZ: r.minZ - SPIDER_REACH, maxZ: r.maxZ + SPIDER_REACH, level: 0
}));

function clearance(x: number, z: number, zone: DangerZoneRect): number {
    return Math.max(zone.minX - x, x - zone.maxX, zone.minZ - z, z - zone.maxZ);
}

function safeClick(lx: number, lz: number, interaction: boolean): boolean {
    if (!dragonShieldWorn()) return false;
    const here = reader.serverTile();
    if (!here) return false;
    const origin = reader.toWorld(0, 0);
    if (!origin) return false;
    const zones = SPIDER_ZONES.filter(zone => zone.level === here.level
        && zone.minX <= origin.x + SCENE_SIZE - 1 && zone.maxX >= origin.x
        && zone.minZ <= origin.z + SCENE_SIZE - 1 && zone.maxZ >= origin.z);
    if (!zones.length) return true;
    const from = reader.toLocal(here.x, here.z);
    if (!from) return false;
    const path = localBfsPath(reader.collisionFlags, from, { lx, lz }, 2400);
    if (!path) return false;
    return zones.every(zone => {
        let gap = clearance(here.x, here.z, zone);
        if (interaction) return path.length - 1 < gap;
        for (const tile of path) {
            const next = clearance(origin.x + tile.lx, origin.z + tile.lz, zone);
            if (next <= 0 && (gap > 0 || next < gap)) return false;
            gap = next;
        }
        return true;
    });
}

export async function walkToDragonField(dest: Tile, target: string, log: (msg: string) => void): Promise<void> {
    const opts = { radius: FIELD_ARRIVAL_RADIUS, timeoutMs: 300_000, log };
    if (target !== 'Red dragon') {
        await Traversal.walkResilient(dest, { ...opts, attempts: 6 });
        return;
    }
    await withSceneWalkGuard(safeClick, async () => {
        for (let attempt = 0; attempt < 3 && !EventSignal.pending(); attempt++) {
            if (!dragonShieldWorn()) return;
            const walked = await Traversal.walkTo(dest, { ...opts, policy: RED_DRAGON_ROUTE, avoidZones: SPIDER_ZONES, maxExpansions: 1_200_000 });
            const here = Game.tile();
            if (walked && here && isArrived(here, dest, opts.radius, Reachability.arrivalProbe())) return;
            if (EventSignal.pending()) return;
            log('No safe route to Red Dragon Isle. Waiting to retry.');
            await Execution.delayTicks(5);
        }
    });
}
