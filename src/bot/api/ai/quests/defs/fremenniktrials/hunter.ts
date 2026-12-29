import { customStep, talkTo } from '../../engine/questSteps.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../../geometry/Tile.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { attackable, fight } from '../trollstronghold/combat.js';
import { FT_ID, SIGLI } from './areas.js';
import { combatKit, fromBank, heldId } from './supplies.js';

const HERE = /the draugen is here/i;
const GUIDE = /the talisman guides you (north-west|south-west|north-east|south-east|north|south|east|west)/i;

const DIRECTION: Record<string, { dx: number; dz: number }> = {
    north: { dx: 0, dz: 1 },
    'north-east': { dx: 1, dz: 1 },
    east: { dx: 1, dz: 0 },
    'south-east': { dx: 1, dz: -1 },
    south: { dx: 0, dz: -1 },
    'south-west': { dx: -1, dz: -1 },
    west: { dx: -1, dz: 0 },
    'north-west': { dx: -1, dz: 1 }
};

/** Locates per hunt before the step gives the tick budget back. */
const LOCATES = 20;
const MISSING_POLLS = 5;

// Why: `draugen_locate` compares the 2 coordinates axis by axis, so each bearing is the sign of dx and the sign of dz, 2 independent bisections.
// Why: `spawn_draugen_butterfly` rolls (2688,3572), (2720,3616), (2656,3616) or (2720,3680), each scattered up to 20 tiles by `map_findsquare`, and this box is their union.

interface Box {
    xlo: number;
    xhi: number;
    zlo: number;
    zhi: number;
}

// Why: `viking_draugen_safe` wanders off its anchor across the 1000 ticks it lives, so the box covers the province around the 4 spawn squares.
const ANCHORS: Box = { xlo: 2600, xhi: 2760, zlo: 3540, zhi: 3720 };

/** Where an aim lands close enough that another walk tells the search nothing. */
const SETTLED = 2;

// Why: the Draugen wanders, so a box that closed on where it was contradicts itself; reopening around you keeps the evidence and reopening wide finds it after a long drift.
const LOCAL = 12;
const SPAWNS = [new Tile(2688, 3572), new Tile(2720, 3616), new Tile(2656, 3616), new Tile(2720, 3680)];
const SPAWN_RADIUS = 20;

export function draugenArea(tile: NonNullable<QuestSnapshot['tile']>): string {
    const distances = SPAWNS.map(spawn => spawn.distanceTo(tile));
    const nearest = Math.min(...distances);
    return nearest <= SPAWN_RADIUS + LOCAL ? `draugen-${distances.indexOf(nearest)}` : 'unknown';
}

/** Sigli's trial: track the invisible Draugen with his talisman, then kill it. */
export function hunterStep(snap: QuestSnapshot): QuestStep | null {
    if (hasFlag(snap.progress, 'hunter-done')) {
        return null;
    }
    if (heldId(snap, FT_ID.TALISMAN_CHARGED) > 0) {
        return talkTo(SIGLI([]));
    }
    const started = hasFlag(snap.progress, 'hunter-started');
    if (started) {
        const draw = fromBank(snap, [{ name: "Hunters' talisman", qty: 1, id: FT_ID.TALISMAN_CHARGED }])
            ?? fromBank(snap, [{ name: "Hunters' talisman", qty: 1, id: FT_ID.TALISMAN }]);
        if (draw) return draw;
    }
    // Why: dressing before the first walk north costs 1 bank trip; dressing after Sigli hands the talisman over costs 2.
    const kit = combatKit(snap);
    if (kit) {
        return kit;
    }
    if (!started || heldId(snap, FT_ID.TALISMAN) === 0) {
        // Sigli replaces a missing talisman.
        return talkTo(SIGLI(["What's a Draugen?", 'Yes']));
    }
    return customStep('track and kill the Draugen', hunt);
}

function lastGuide(mark: number): string | null {
    let dir: string | null = null;
    for (const line of GameMessages.since(mark)) {
        const hit = GUIDE.exec(line.text);
        if (hit) {
            dir = hit[1]!.toLowerCase();
        }
    }
    return dir;
}

async function locate(): Promise<'here' | 'lost' | string> {
    const talisman = Inventory.items().find(i => i.id === FT_ID.TALISMAN);
    if (!talisman) {
        return 'lost';
    }
    const mark = GameMessages.mark();
    if (!(await talisman.interact('Locate'))) {
        return 'lost';
    }
    if (!(await Execution.delayUntil(() => GameMessages.sawSince(mark, HERE) || lastGuide(mark) !== null, 6000))) {
        return 'lost';
    }
    if (GameMessages.sawSince(mark, HERE)) {
        return 'here';
    }
    return lastGuide(mark) ?? 'lost';
}

/** Cut the search box down to the side of the character the bearing points to, on each axis; null once the halves cross. */
export function narrow(box: Box, at: { x: number; z: number }, dir: string): Box | null {
    const sign = DIRECTION[dir];
    if (!sign) {
        return box;
    }
    const next = { ...box };
    if (sign.dx > 0) {
        next.xlo = Math.max(next.xlo, at.x + 1);
    } else if (sign.dx < 0) {
        next.xhi = Math.min(next.xhi, at.x - 1);
    } else {
        next.xlo = next.xhi = at.x;
    }
    if (sign.dz > 0) {
        next.zlo = Math.max(next.zlo, at.z + 1);
    } else if (sign.dz < 0) {
        next.zhi = Math.min(next.zhi, at.z - 1);
    } else {
        next.zlo = next.zhi = at.z;
    }
    return next.xlo > next.xhi || next.zlo > next.zhi ? null : next;
}

/** The box reopened around the character, clamped to the ground the butterfly can be on. */
export function around(at: { x: number; z: number }, radius = LOCAL): Box {
    return {
        xlo: Math.max(ANCHORS.xlo, at.x - radius),
        xhi: Math.min(ANCHORS.xhi, at.x + radius),
        zlo: Math.max(ANCHORS.zlo, at.z - radius),
        zhi: Math.min(ANCHORS.zhi, at.z + radius)
    };
}

export function middle(box: Box): Tile {
    return new Tile(Math.round((box.xlo + box.xhi) / 2), Math.round((box.zlo + box.zhi) / 2), 0);
}

function reachableAim(at: WorldTile, aim: Tile): Tile {
    if (aim.distanceTo(at) > LOCAL) return aim;
    const reachable = Reachability.routeProbe(at, 1200);
    if (reachable(aim)) return aim;
    let best = aim;
    let distance = Infinity;
    for (let dx = -SETTLED; dx <= SETTLED; dx++) {
        for (let dz = -SETTLED; dz <= SETTLED; dz++) {
            const d = dx * dx + dz * dz;
            if (d === 0 || d >= distance) continue;
            const tile = aim.translate(dx, dz);
            if (!reachable(tile)) continue;
            best = tile;
            distance = d;
        }
    }
    return best;
}

async function hunt(log: (m: string) => void): Promise<boolean> {
    let box: Box = { ...ANCHORS };
    let reopenWide = false;
    for (let i = 0; i < LOCATES; i++) {
        if (Inventory.countById(FT_ID.TALISMAN_CHARGED) > 0) {
            return true;
        }
        const reading = await locate();
        if (reading === 'lost') {
            return false;
        }
        if (reading !== 'here') {
            const at = Game.tile();
            if (!at) {
                return false;
            }
            const cut = narrow(box, at, reading);
            const aim = cut && middle(cut);
            if (!cut || !aim || aim.distanceTo(at) <= SETTLED) {
                box = reopenWide ? ANCHORS : around(at);
                reopenWide = !reopenWide;
                continue;
            }
            box = cut;
            const dest = reachableAim(at, aim);
            log(`the talisman points ${reading} — aiming for (${dest.x},${dest.z})`);
            const arrived = await Traversal.walkResilient(dest, { radius: dest.equals(aim) ? SETTLED : 0, attempts: 2, timeoutMs: 60_000, log });
            // Why: half the box is sea and fenced field, so re-aiming at the same unreachable middle reads the same bearing from the same tile forever.
            if (!arrived) {
                const landed = Game.tile() ?? at;
                const stalled = landed.x === at.x && landed.z === at.z;
                box = around(landed, stalled ? Math.min(LOCAL, aim.distanceTo(at)) : LOCAL);
                if (stalled) reopenWide = true;
            }
            continue;
        }
        log('the Draugen has surfaced — fighting it for the talisman charge');
        let missing = 0;
        const won = await fight(
            {
                what: 'The Draugen',
                target: () => {
                    const npc = attackable('The Draugen', 12);
                    if (npc) missing = 0;
                    return npc;
                },
                onMissing: async () => ++missing <= MISSING_POLLS,
                won: () => Inventory.countById(FT_ID.TALISMAN_CHARGED) > 0,
                protect: 'melee',
                guard: 600
            },
            log
        );
        if (won || missing <= MISSING_POLLS) return won;
        log('no attackable Draugen in sight, checking the talisman again');
    }
    return Inventory.countById(FT_ID.TALISMAN_CHARGED) > 0;
}
