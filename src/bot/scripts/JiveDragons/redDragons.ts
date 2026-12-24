import type { WorldTile } from '../../adapter/ClientAdapter.js';
import { bodyOrigin, gapTo } from '../../api/combat/hunting/logic.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import Tile from '../../geometry/Tile.js';

const HUNT_RANGE = 4;

export function liveReds(): Npc[] {
    return Npcs.query().name('Red dragon').where(n => n.health !== 0 || n.snap.totalHealth <= 0).results();
}

function gap(tile: WorldTile, dragon: Npc): number {
    return gapTo(tile, dragon.networkTile(), dragon.size);
}

function approachTile(from: WorldTile, dragon: Npc): Tile {
    const origin = bodyOrigin(dragon.networkTile(), dragon.size);
    return new Tile(Math.max(origin.x - 1, Math.min(from.x, origin.x + dragon.size)),
        Math.max(origin.z - 1, Math.min(from.z, origin.z + dragon.size)), from.level);
}

export function safeRedWalk(from: WorldTile, end: WorldTile, scene: Npc[], target?: Npc): boolean {
    if (from.level !== end.level) return false;
    const threats = new Set(scene.filter(n => n.targetsMe()).map(n => n.index));
    if (target) threats.add(target.index);
    let step = Tile.from(from);
    while (true) {
        for (const n of scene) {
            if (gap(step, n) <= HUNT_RANGE) threats.add(n.index);
        }
        if (threats.size > 1) return false;
        if (step.equals(end)) return true;
        step = step.translate(Math.sign(end.x - step.x), Math.sign(end.z - step.z));
    }
}

export function redTarget(here: WorldTile, candidates: Npc[], scene: Npc[]): Npc | undefined {
    const attacker = scene.find(n => n.targetsMe());
    if (attacker) return candidates.find(n => n.index === attacker.index);
    return candidates.sort((a, b) => gap(here, a) - gap(here, b)).find(n => {
        const crowded = scene.some(other => other.index !== n.index
            && gap(approachTile(other.networkTile(), n), other) <= HUNT_RANGE);
        return !crowded && safeRedWalk(here, approachTile(here, n), scene, n);
    });
}

export function redRetreatTile(here: WorldTile, dragons: Npc[]): Tile | null {
    const clearance = (tile: Tile) => Math.min(...dragons.map(n => gap(tile, n)));
    const start = Tile.from(here);
    if (!dragons.length) return null;
    let best = clearance(start);
    let destination: Tile | null = null;
    for (const dx of [-1, 0, 1]) {
        for (const dz of [-1, 0, 1]) {
            if (!dx && !dz) continue;
            let step = start;
            for (let i = 0; i < 8; i++) {
                const next = step.translate(dx, dz);
                if (!Reachability.canStep(step, next) || clearance(next) < clearance(step)) break;
                step = next;
                const score = clearance(step);
                if (score > best) {
                    best = score;
                    destination = step;
                }
            }
        }
    }
    return destination;
}
