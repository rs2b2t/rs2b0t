import { actions, reader } from '../../adapter/ClientAdapter.js';
import { Game } from '../../api/game/Game.js';
import { Locs } from '../../api/locs/Locs.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { Inventory, type InvItem } from '../../api/inventory/Inventory.js';
import { KNIFE } from '../../api/acquisition/Tools.js';
import Tile from '../../geometry/Tile.js';
import { BotHost } from '../../runtime/BotHost.js';
import { makeOneForCarrier } from './carrier.js';
import type { Observation, Tree } from './types.js';

export function observeWoodcutTicks(observe: (obs: Observation) => void): () => void {
    let previous: number | undefined;
    return BotHost.addTickListener(() => {
        const at = performance.now();
        observe({ tick: Game.tick(), at, anim: reader.selfAnim() ?? -1, gapMs: previous === undefined ? 600 : at - previous });
        previous = at;
    });
}

export function findChopTree(treeName: string, anchor: Tile, radius: number, current: Tree | null): Tree | null {
    const ents = Npcs.query().where(npc => npc.id >= 444 && npc.id <= 452).results();
    const trees = Locs.query()
        .name(treeName)
        .action('Chop down')
        .results()
        .filter(tree => anchor.distanceTo(tree.tile()) <= radius)
        .filter(tree => !ents.some(npc => {
            const t = npc.tile();
            return Math.max(Math.abs(t.x - tree.tile().x), Math.abs(t.z - tree.tile().z)) <= 1;
        }));
    if (trees.length === 0) {
        return null;
    }
    if (current) {
        const tile = current.tile();
        const live = trees.find(tree => tree.id === current.id
            && tree.tile().x === tile.x
            && tree.tile().z === tile.z);
        if (live) {
            return live;
        }
    }
    const ready = trees
        .filter(tree => inChopReach(treeName, tree))
        .sort((a, b) => a.distance() - b.distance());
    return ready[0] ?? trees.sort((a, b) => a.distance() - b.distance())[0];
}

export function inChopReach(treeName: string, tree: Tree): boolean {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    const tile = tree.tile();
    if (tile.level !== here.level) return false;
    const size = tree.snap.width ?? (treeName === 'Oak' || treeName === 'Yew' ? 3 : 2);
    const dx = Math.max(tile.x - here.x, 0, here.x - (tile.x + size - 1));
    const dz = Math.max(tile.z - here.z, 0, here.z - (tile.z + size - 1));
    return dx + dz === 1 && reader.locReachable(tile.x, tile.z, size);
}

export function sendWoodcutBatch(tree: Tree, carrier: InvItem | null): boolean {
    const knife = Inventory.first(KNIFE);
    if (!knife || !carrier) return false;
    actions.flushOut();
    return actions.woodcutBatchRaw(
        { id: knife.id, slot: knife.slot, comId: knife.snap.comId },
        { id: carrier.id, slot: carrier.slot, comId: carrier.snap.comId },
        { id: tree.id, x: tree.tile().x, z: tree.tile().z, ops: tree.snap.ops },
        'Chop down',
        makeOneForCarrier(carrier.name)
    );
}
