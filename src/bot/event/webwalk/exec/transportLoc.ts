/** Transport location matching and trapdoor open. */

import type { TransportInfo } from '../PathFinder.js';
import type { WorldTile } from '../../../adapter/ClientAdapter.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Game } from '../../../api/game/Game.js';
import { Locs, type Loc } from '../../../api/locs/Locs.js';
import { chebyshev } from '../geometry/followMath.js';
import { DESERT_MINING_CAMP_SCRIPTED_DOOR_IDS } from '../desertMiningCampDoors.js';
import {
    locRefFromTransport,
    locRefValid,
    matchesLocRef,
    type LocSceneSnap
} from '../locRef.js';

export function matchesTransportLoc(
    transport: TransportInfo,
    loc: { readonly id: number; tile(): { x: number; z: number } }
): boolean {
    return matchesLocRef(locRefFromTransport(transport), loc);
}

/** Live scene still has this transport placement (or open leaf for Open actions). */
export function transportLocValid(transport: TransportInfo, level = 0): boolean {
    const ref = locRefFromTransport(transport, level);
    const scene: LocSceneSnap[] = Locs.query()
        .results()
        .map(l => {
            const t = l.tile();
            return { id: l.id, name: l.name, actions: l.actions(), x: t.x, z: t.z };
        });
    return locRefValid(ref, scene);
}

/** How far off a long hop may land. Short hops must be exact, see below. */
const LANDING_TOLERANCE = 3;

export function matchesTransportLanding(
    transport: TransportInfo,
    expectedLevel: number,
    before: WorldTile | null,
    current: WorldTile | null
): boolean {
    if (!current) {
        return false;
    }
    if (transport.toTile && current.level === expectedLevel && chebyshev(current, transport.toTile) <= LANDING_TOLERANCE) {
        if (before === null || current.level !== before.level) {
            return true;
        }
        // Tolerance can't exceed the crossing's own span, or the near side and every animation frame read as crossed.
        const span = chebyshev(before, transport.toTile);
        return span <= LANDING_TOLERANCE
            ? chebyshev(current, transport.toTile) === 0
            : chebyshev(current, transport.toTile) < chebyshev(current, before);
    }
    return (
        transport.acceptAnyLanding === true
        && before !== null
        && (current.level !== before.level || chebyshev(current, before) > 64)
    );
}

// Why: after acceptAnyLanding hops (essence exit, random mine entry pads) the live tile can be far from the edge's planned `to`, and continuing would walk a corridor that no longer matches.
// Why: landings within 3 of toTile count as on-plan.

/** True when a multi-landing hop put the player where the published path no longer applies. */
export function multiLandingNeedsRepath(
    transport: TransportInfo,
    plannedLevel: number,
    live: { x: number; z: number; level: number } | null
): boolean {
    if (!live || transport.acceptAnyLanding !== true || !transport.toTile) {
        return false;
    }
    if (live.level !== plannedLevel) {
        return true;
    }
    return chebyshev(live, transport.toTile) > 3;
}

/** Display-name aliases for the same stair family (Burthorpe castle = "Stairs", many inns = "Staircase"). */
function transportNameAliases(locName: string): string[] {
    const base = locName.trim();
    const names = [base];
    if (/^staircase$/i.test(base)) {
        names.push('Stairs');
    } else if (/^stairs$/i.test(base)) {
        names.push('Staircase');
    }
    return names;
}

export function findTransportLoc(transport: TransportInfo): Loc | null {
    const names = transportNameAliases(transport.locName);
    const byMeta = Locs.query()
        .name(...names)
        .action(transport.action)
        .where(loc => matchesTransportLoc(transport, loc))
        .nearest();
    if (byMeta) {
        return byMeta;
    }
    if (locRefFromTransport(transport).slack === 0) return null;
    // Why: adjacent scripted leaves have different handlers, so a missing identity must not select a sibling.
    if (transport.locId !== undefined && DESERT_MINING_CAMP_SCRIPTED_DOOR_IDS.has(transport.locId)) {
        return null;
    }
    // Fallback: name+action near the recorded placement (id drift after ship hops, e.g. gangplanks on the Brimhaven deck).
    const nearName = Locs.query()
        .name(...names)
        .action(transport.action)
        .where(loc => {
            const t = loc.tile();
            return Math.max(Math.abs(t.x - transport.locX), Math.abs(t.z - transport.locZ)) <= 5;
        })
        .nearest();
    if (nearName) {
        return nearName;
    }
    // Last resort for stairs: any Climb-* loc at the placement tile, Stairs or Staircase (packs differ).
    if (/climb/i.test(transport.action) && /stair/i.test(transport.locName)) {
        const byTile = Locs.query()
            .action(transport.action)
            .where(loc => {
                const t = loc.tile();
                return (
                    Math.max(Math.abs(t.x - transport.locX), Math.abs(t.z - transport.locZ)) <= 2
                    && /stair/i.test(loc.name ?? '')
                );
            })
            .nearest();
        if (byTile) {
            return byTile;
        }
    }
    // Closed-to-open transform keeps the name but swaps Open/Close and id, so a nearby open leaf means not shut and the walker steps through.
    if (/^open$/i.test(transport.action)) {
        const openLeaf = Locs.query()
            .name(transport.locName)
            .where(loc => {
                const t = loc.tile();
                const near = Math.max(Math.abs(t.x - transport.locX), Math.abs(t.z - transport.locZ)) <= 3;
                return near && loc.actions().some(a => a !== null && /^close$/i.test(a));
            })
            .nearest();
        if (openLeaf) {
            return null; // open, the caller walks through
        }
    }
    // Web already slashed: content loc_change to bigweb_slashed ("Slashed web", no Slash); exact placement only, since dual webs share locId one tile apart.
    if (/^slash$/i.test(transport.action) && /web/i.test(transport.locName)) {
        const slashed = Locs.query()
            .name('Slashed web')
            .where(loc => {
                const t = loc.tile();
                return Math.max(Math.abs(t.x - transport.locX), Math.abs(t.z - transport.locZ)) <= 1;
            })
            .nearest();
        if (slashed) {
            return null; // open, walk through after server collision catch-up
        }
    }
    return null;
}

// Why: a ship or teleport landing rebuilds the scene, so the disembark loc is unqueryable for a few ticks; failing on the first miss repaths off the deck you're standing on.

/** Look for a transport loc, waiting out a scene rebuild before reporting it absent. */
export async function awaitTransportLoc(
    transport: TransportInfo,
    waitMs: number,
    delayUntil: (pred: () => boolean, ms: number) => Promise<boolean>,
    find: (t: TransportInfo) => Loc | null = findTransportLoc
): Promise<Loc | null> {
    const present = find(transport);
    if (present) {
        return present;
    }
    await delayUntil(() => find(transport) !== null, waitMs);
    return find(transport);
}

/** Frames for the client to notice the new level; the old scene can still answer before that. */
const LEVEL_FRAMES_MS = 100;
/** Two ticks, what a walk without `stairsOnScene` always waits. */
const LEVEL_SCENE_MS = 1200;

/**
 * Wait until the client shows the level a stair led to: a built scene with a loc near us, which the stair itself is.
 * @see docs/decisions/level-change-lag.md
 */
export async function awaitLevelScene(): Promise<void> {
    await Execution.delay(LEVEL_FRAMES_MS);
    await Execution.delayUntil(() => Game.sceneReady() && Locs.query().within(10).nearest() !== null, LEVEL_SCENE_MS);
}

export async function openShutTrapdoor(
    transport: TransportInfo,
    log: (msg: string) => void,
    delayUntil: (pred: () => boolean, ms: number) => Promise<boolean>
): Promise<boolean> {
    const shut = Locs.query()
        .name(transport.locName)
        .where(
            loc =>
                Math.max(Math.abs(loc.tile().x - transport.locX), Math.abs(loc.tile().z - transport.locZ)) <= 3
                && loc.actions().some(a => a !== null && /^open/i.test(a))
        )
        .nearest();
    if (!shut) {
        return false;
    }
    const op = shut.actions().find(a => a !== null && /^open/i.test(a));
    if (!op || !(await shut.interact(op))) {
        return false;
    }
    log(`opened the shut '${transport.locName}' at (${shut.tile().x},${shut.tile().z}) before descending`);
    return delayUntil(() => findTransportLoc(transport) !== null, 4000);
}
