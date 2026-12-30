import { reader } from '../../../../../adapter/ClientAdapter.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import type { Loc } from '../../../../model/Loc.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal, type WalkResilientOptions } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import type { CustomStepProgress } from '../../engine/types.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import { REGICIDE_POCKETS, REGICIDE_SEAMS } from './seams.js';

export type TirannwnTravelOptions = Pick<WalkResilientOptions, 'useTeleportCatalog' | 'policy'> & { quarryRun?: CustomStepProgress };

export interface RegicideSeam {
    /** `forest` needs quest stage 8; `gate` southbound needs stage 13. The rest are always open. */
    kind: 'forest' | 'log' | 'pit' | 'trap' | 'gate';
    loc: string;
    locId: number;
    op: string;
    x: number;
    z: number;
    sides: readonly { pocket: string; stand: { x: number; z: number } }[];
// Why: Each pitfall or log loc works from one bank only; selecting the far side can stage the player inside the trap.

    /** True when this seam may only be taken from `sides[0]` toward `sides[1]`. */
    directed?: boolean;
}

/** One sealed pocket of Tirannwn, as `[z, xStart, xEnd]` runs. */
export interface RegicidePocket {
    name: string;
    spans: readonly (readonly number[])[];
}

/** The far side of the Arandar palisade: the rest of the map, which the navigator owns. */
export const ARDOUGNE = 'ardougne';

// Why: `%regicide_quest < ^regicide_spoken_tracker2` refuses every Dense forest with "You can see no way to get past this", and `arandar_gate` refuses southbound until the deed is reported.
export const FOREST_STAGE = 8;
export const GATE_STAGE = 13;

const byZ = new Map<number, { pocket: string; x0: number; x1: number }[]>();
for (const pocket of REGICIDE_POCKETS) {
    for (const [z, x0, x1] of pocket.spans) {
        const row = byZ.get(z) ?? [];
        row.push({ pocket: pocket.name, x0, x1 });
        byZ.set(z, row);
    }
}

/** Which pocket a Tirannwn tile sits in, or undefined for anything the palisade doesn't seal in. */
export function pocketAt(tile: { x: number; z: number; level: number } | null | undefined): string | undefined {
    if (!tile || tile.level !== 0) {
        return undefined;
    }
    return byZ.get(tile.z)?.find(span => tile.x >= span.x0 && tile.x <= span.x1)?.pocket;
}

export interface SeamLeg {
    seam: RegicideSeam;
    from: { pocket: string; stand: { x: number; z: number } };
    to: { pocket: string; stand: { x: number; z: number } };
}

type SeamKind = RegicideSeam['kind'];

// Why: the quest stage refuses every Dense forest alike, and so does an Agility level under 56; a log wants 45.
const REFUSED: readonly { kind: SeamKind; line: RegExp }[] = [
    { kind: 'forest', line: /you can see no way to get past this/i },
    { kind: 'forest', line: /you need to be level 56 agility to pass this/i },
    { kind: 'log', line: /you need to be level 45 agility to cross this log/i }
];

function usable(seam: RegicideSeam, from: string, stage: number, shut: ReadonlySet<SeamKind>): boolean {
    if (shut.has(seam.kind)) {
        return false;
    }
    if (seam.kind === 'forest') {
        return stage >= FOREST_STAGE;
    }
    // Why: the palisade opens northbound at any stage, `coordz(coord) < coordz(loc_coord)` being the only test on the way out, and southbound once Iorwerth has been told the deed is done.
    if (seam.kind === 'gate') {
        return from !== ARDOUGNE || stage >= GATE_STAGE;
    }
    return true;
}

/** The chain of crossings from one pocket to another, or null when the quest stage, or a kind in `shut`, seals every route. */
export function planRoute(from: string, to: string, stage: number, shut: ReadonlySet<SeamKind> = new Set()): SeamLeg[] | null {
    if (from === to) {
        return [];
    }
    const prev = new Map<string, SeamLeg>();
    const queue = [from];
    const seen = new Set([from]);
    while (queue.length > 0) {
        const at = queue.shift()!;
        if (at === to) {
            const legs: SeamLeg[] = [];
            for (let cursor = to; cursor !== from; ) {
                const leg = prev.get(cursor)!;
                legs.unshift(leg);
                cursor = leg.from.pocket;
            }
            return legs;
        }
        for (const seam of REGICIDE_SEAMS) {
            const here = seam.directed
                ? (seam.sides[0].pocket === at ? seam.sides[0] : undefined)
                : seam.sides.find(side => side.pocket === at);
            if (here === undefined || !usable(seam, at, stage, shut)) {
                continue;
            }
            for (const other of seam.sides) {
                if (other.pocket === at || seen.has(other.pocket)) {
                    continue;
                }
                seen.add(other.pocket);
                prev.set(other.pocket, { seam, from: here, to: other });
                queue.push(other.pocket);
            }
        }
    }
    return null;
}

const CROSS_MS = 10_000;
const MAX_LEGS = 40;
// Why: the pitfall, the tripwire and the sticks all roll `stat_random(agility, ...)` and a fail leaves you where you were or in the pit below, so one send is one roll.
// Why: 8 because the sticks roll `stat_random(agility, 30, 155)`, under a coin flip even at 70, and a 4-try budget fails the leg outright about 1 run in 10.
const CROSS_TRIES = 8;
/** Walk to candidate crossing banks; unreachable candidates consume one timeout. */
const STAND_TRIES = 3;
const STAND_MS = 45_000;
// Why: a crossing's bank is metres away inside the same pocket, so the walk to it stays out of the transport graph; left open, the navigator answered a blocked gate stand with a ship to Karamja.
const LOCAL_WALK = { useTeleportCatalog: false, policy: { useTeleports: false } } as const;
/** Refused crossings tolerated across one journey before the destination is called unreachable. */
const CROSS_FAILS = 3;
/** `regicide_trap_hand_holds`, the way out of a spike pit. */
const HAND_HOLDS = 3927;
const PIT_DAMAGE = 15;
// Why: Reserve 16 HP for combat at the quarry on top of the return pitfall.
const QUARRY_DAMAGE = 16;

async function readyToJump(log: (m: string) => void, quarryRun?: CustomStepProgress): Promise<boolean> {
    let hp = Skills.effective('hitpoints');
    while (!EventSignal.pending()) {
        const noFood = quarryRun && !Inventory.items().some(item => !item.noted && QUEST_FOOD_ITEMS.some(food => food.id === item.id));
        const damage = PIT_DAMAGE + (noFood ? QUARRY_DAMAGE : 0);
        if (hp > damage) return true;
        if (hp <= 0 || Skills.level('hitpoints') <= damage) return false;
        await Sustain.run();
        if (Skills.effective('hitpoints') === hp) {
            log(`resting at ${hp} HP before the pitfall`);
            await Execution.delayUntil(() => EventSignal.pending() || Skills.effective('hitpoints') !== hp, 90_000);
        }
        const next = Skills.effective('hitpoints');
        if (EventSignal.pending()) {
            if (quarryRun) quarryRun.interruptedHealHp = hp;
            return false;
        }
        if (next <= hp) return false;
        Execution.noteProgress();
        if (quarryRun) quarryRun.progressAt = Date.now();
        hp = next;
    }
    return false;
}

// Why: `pocketAt` returns undefined outside Tirannwn, while the graph calls that region ARDOUGNE; normalize them before checking arrival.
function standingIn(): string {
    return pocketAt(Game.tile()) ?? ARDOUGNE;
}

function seamLoc(seam: RegicideSeam): Loc | null {
    return Locs.query()
        .where(loc => loc.id === seam.locId && Math.abs(loc.tile().x - seam.x) <= 1 && Math.abs(loc.tile().z - seam.z) <= 1)
        .within(12)
        .nearest();
}

/**
 * Climb out of a spike pit, back to the forest floor beside it.
 * Why: a failed pitfall jump teleports you into mapsquare 36_150 with 15 damage and the protruding rocks are the only loc there, so every other leg reads "unreachable" until this has run.
 */
export async function climbOutOfPit(log: (m: string) => void): Promise<boolean> {
    const landing = reader.serverTile() ?? Game.tile();
    if (!landing) return false;
    const rocks = Locs.query().action('Climb').where(loc => loc.id === HAND_HOLDS && loc.tile().equals(landing)).first();
    if (!rocks) {
        log('fell into a spike pit with no protruding rocks in reach');
        return false;
    }
    if (!(await rocks.interact('Climb'))) {
        return false;
    }
    const out = await Execution.delayUntil(() => (Game.tile()?.z ?? 9999) < 9000, CROSS_MS);
    if (out) {
        const now = Game.tile();
        log(`climbed out of the pit at (${now?.x},${now?.z})`);
    }
    return out;
}

/**
 * Cross one seam: `crossed` only once the pocket has changed, `refused` once the server has said this account may not.
 * Why: the op walks you before its script resolves and the pitfall's agility roll drops a failure into a spike pit, both of which look like movement, so the pocket is the only signal. `regicide_move_trap_woodspring` p_walks a failed sticks roll to a tile beside the loc, sometimes the far side of the barrier, so a failure spends an attempt inside the loop and keeps the crossing.
 */
async function crossSeam(leg: SeamLeg, log: (m: string) => void, options: TirannwnTravelOptions): Promise<'crossed' | 'refused' | 'failed' | 'unsafe'> {
    const stand = new Tile(leg.from.stand.x, leg.from.stand.z, 0);
    const refusals = REFUSED.filter(refusal => refusal.kind === leg.seam.kind);
    let walkFails = 0;
    let deadOp = false;
    for (let attempt = 0; attempt < CROSS_TRIES; attempt++) {
        if (standingIn() === leg.to.pocket) {
            return 'crossed';
        }
        if ((Game.tile()?.z ?? 0) > 9000 && !(await climbOutOfPit(log))) {
            return 'failed';
        }
        // Why: a failed jump is 15 damage and a fall, the tripwires poison and the sticks hit for 8, so a crossing retried 8 times is a fight the walk between attempts can't pay for.
        await Sustain.run();
        // Why: a seam's op can do nothing from the tile beside its stand, so an op that moved nobody is sent next from the stand itself.
        const radius = deadOp ? 0 : 1;
        deadOp = false;
        if (!(await Traversal.walkResilient(stand, { radius, attempts: 3, timeoutMs: STAND_MS, log, ...(leg.from.pocket === ARDOUGNE ? options : LOCAL_WALK) }))) {
            // Why: bounded separately from the roll budget, because a walk that can't answer burns its full timeout every attempt while a failed roll costs a couple of ticks.
            if (++walkFails >= STAND_TRIES) {
                log(`could not stand at (${stand.x},${stand.z}) to take ${leg.seam.op} ${leg.seam.loc} after ${walkFails} tries`);
                return 'failed';
            }
            log(`could not stand at (${stand.x},${stand.z}) — retrying from (${Game.tile()?.x},${Game.tile()?.z})`);
            continue;
        }
        const loc = await findSceneTarget(() => seamLoc(leg.seam));
        if (!loc) {
            log(`no ${leg.seam.loc} at (${leg.seam.x},${leg.seam.z}) — retrying`);
            continue;
        }
        if (leg.seam.kind === 'pit') {
            const quarryRun = leg.to.pocket === 'quarry' ? options.quarryRun : undefined;
            if (!(await readyToJump(log, quarryRun))) return 'unsafe';
        }
        const before = Game.tile();
        const mark = GameMessages.mark();
        const refusal = (): (typeof REFUSED)[number] | undefined => refusals.find(({ line }) => GameMessages.sawSince(mark, line));
        if (!(await loc.interact(leg.seam.op))) {
            continue;
        }
        await Execution.delayUntil(() => standingIn() === leg.to.pocket || refusal() !== undefined, CROSS_MS);
        const now = Game.tile();
        if (standingIn() === leg.to.pocket) {
            log(`${leg.seam.op} ${leg.seam.loc} → ${leg.to.pocket} (${now?.x},${now?.z})`);
            return 'crossed';
        }
        const refused = refusal();
        if (refused) {
            log(`${leg.seam.op} ${leg.seam.loc} @(${leg.seam.x},${leg.seam.z}): '${GameMessages.firstSince(mark, refused.line)?.text}'`);
            return 'refused';
        }
        deadOp = before !== null && now !== null && before.x === now.x && before.z === now.z && before.level === now.level;
        log(`${leg.seam.op} ${leg.seam.loc} @(${leg.seam.x},${leg.seam.z}) left us at (${now?.x},${now?.z}) — retrying`);
    }
    log(`${CROSS_TRIES} tries at ${leg.seam.op} ${leg.seam.loc} without reaching ${leg.to.pocket}`);
    return 'failed';
}

/**
 * Walk to `dest`, crossing whatever seals its pocket off from this one.
 * Why: a component report over the quest's anchors fails every pair inside Tirannwn, so a plain `walkResilient` reports "unreachable" for anything past a crossing. Inside one pocket the navigator is still the right tool, so each round tries it.
 */
export async function travelTirannwn(dest: Tile, radius: number, stage: number, log: (m: string) => void, options: TirannwnTravelOptions = {}): Promise<boolean> {
    let crossFails = 0;
    const shut = new Set<SeamKind>();
    for (let hop = 0; hop < MAX_LEGS; hop++) {
        const here = Game.tile();
        if (here && here.level === dest.level && dest.distanceTo(here) <= radius) {
            return true;
        }
        if ((here?.z ?? 0) > 9000 && !(await climbOutOfPit(log))) {
            return false;
        }
        const from = pocketAt(Game.tile()) ?? ARDOUGNE;
        const to = pocketAt(dest) ?? ARDOUGNE;
        if (from === to) {
            return Traversal.walkResilient(dest, { radius, attempts: 3, timeoutMs: 180_000, log, ...(from === ARDOUGNE ? options : LOCAL_WALK) });
        }
        const route = planRoute(from, to, stage, shut);
        if (route === null && shut.size > 0) {
            log(`no way from ${from} to ${to} without the ${[...shut].join(' and ')} crossings the server refused`);
            return false;
        }
        if (route === null || route.length === 0) {
            // Why: the seam graph is derived from the collision pack and the pathfinder's edges, so it's the conservative half of what the live walker can do and can't see a door the derivation had no reason to trust. Where it has no chain, ask the navigator before giving up.
            log(`no crossing chain from ${from} to ${to} at stage ${stage} — asking the navigator`);
            return Traversal.walkResilient(dest, { radius, attempts: 2, timeoutMs: 180_000, log, ...(from === ARDOUGNE ? options : LOCAL_WALK) });
        }
        const result = await crossSeam(route[0], log, options);
        if (result === 'refused') {
            shut.add(route[0].seam.kind);
            continue;
        }
        if (result === 'failed') {
            // Why: a trap that refused the crossing has usually moved you, sometimes into a different pocket, so the next round replans from the new tile, where the leg's route may still be open.
            if (++crossFails >= CROSS_FAILS) {
                log(`${crossFails} crossings refused on the way to (${dest.x},${dest.z}) — giving up`);
                return false;
            }
            log(`crossing ${route[0].seam.loc} refused — replanning from ${pocketAt(Game.tile()) ?? ARDOUGNE}`);
        }
    }
    log(`${MAX_LEGS} crossings without reaching (${dest.x},${dest.z})`);
    return false;
}
