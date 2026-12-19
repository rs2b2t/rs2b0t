import { MiniMenuAction } from '#/client/shell/MiniMenuAction.js';
import { LocShape } from '#/client/dash3d/LocShape.js';
import type { RawClient } from './RawClient.js';

type SceneWalkGuard = (lx: number, lz: number, interaction: boolean) => boolean;
const walkGuards = new Set<{ guard: SceneWalkGuard }>();

export async function withSceneWalkGuard<T>(guard: SceneWalkGuard, walk: () => Promise<T>): Promise<T> {
    const scoped = { guard };
    walkGuards.add(scoped);
    try {
        return await walk();
    } finally {
        walkGuards.delete(scoped);
    }
}

export function walkAllowed(lx: number, lz: number, interaction: boolean): boolean {
    if (!walkGuards.size) return true;
    for (const { guard } of walkGuards) {
        if (!guard(lx, lz, interaction)) return false;
    }
    return true;
}

const locOps = new Set<number>([
    MiniMenuAction.OP_LOC1, MiniMenuAction.OP_LOC2, MiniMenuAction.OP_LOC3, MiniMenuAction.OP_LOC4, MiniMenuAction.OP_LOC5,
    MiniMenuAction.USEHELD_ONLOC, MiniMenuAction.TGT_LOC
]);
const objOps = new Set<number>([
    MiniMenuAction.OP_OBJ1, MiniMenuAction.OP_OBJ2, MiniMenuAction.OP_OBJ3, MiniMenuAction.OP_OBJ4, MiniMenuAction.OP_OBJ5,
    MiniMenuAction.USEHELD_ONOBJ, MiniMenuAction.TGT_OBJ
]);
const npcOps = new Set<number>([
    MiniMenuAction.OP_NPC1, MiniMenuAction.OP_NPC2, MiniMenuAction.OP_NPC3, MiniMenuAction.OP_NPC4, MiniMenuAction.OP_NPC5,
    MiniMenuAction.USEHELD_ONNPC, MiniMenuAction.TGT_NPC
]);
const playerOps = new Set<number>([
    MiniMenuAction.OP_PLAYER1, MiniMenuAction.OP_PLAYER2, MiniMenuAction.OP_PLAYER3, MiniMenuAction.OP_PLAYER4, MiniMenuAction.OP_PLAYER5,
    MiniMenuAction.USEHELD_ONPLAYER, MiniMenuAction.TGT_PLAYER
]);

export function menuWalkAllowed(client: RawClient, action: number, a: number, b: number, c: number): boolean {
    if (!walkGuards.size) return true;
    if (locOps.has(action)) {
        const player = client.localPlayer;
        const info = client.world?.typeCode2(client.minusedlevel, b, c, a) ?? -1;
        const shape = info & 31;
        if (player && info !== -1 && (shape <= LocShape.WALL_L || shape === LocShape.WALL_DIAGONAL)) {
            const sx = player.routeX[0], sz = player.routeZ[0];
            if (client.collision[client.minusedlevel]?.testWall(sx, sz, b, c, shape, (info >> 6) & 3)) {
                return walkAllowed(sx, sz, true);
            }
        }
        return walkAllowed(b, c, true);
    }
    if (objOps.has(action)) return walkAllowed(b, c, true);
    if (!npcOps.has(action) && !playerOps.has(action)) return true;
    const actor = npcOps.has(action) ? client.npc[a] : client.players[a];
    return !!actor && walkAllowed(actor.routeX[0], actor.routeZ[0], true);
}
