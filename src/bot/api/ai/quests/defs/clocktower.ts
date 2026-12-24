import { customStep, journalStep, talkTo, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { normalizeJournal as normalize } from '../journalText.js';
// docs/QUESTS.md
import { DirectNavigator } from '../../../../event/webwalk/DirectNavigator.js';
import Tile from '../../../../geometry/Tile.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { GroundItems, type GroundItem } from '../../../grounditems/GroundItems.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../locs/Locs.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Traversal } from '../../../walking/Traversal.js';
import { questRecord } from '../data/quests.js';
import { carriedRations, drawQuestRations, FOOD_FLOAT, QUEST_RATIONS } from '../food.js';
import { hasFlag, type QuestModule, type QuestProgress, type QuestSnapshot, type QuestStep } from '../engine/types.js';
import { isUnderground, walkWithHops, type LadderHop, type NpcStop } from '../exec/primitives.js';
import { driveUntil, heldId, settleScene, useOnLoc } from '../exec/prompts.js';

type Colour = 'black' | 'red' | 'blue' | 'white';

const QUEST = 'Clock Tower';

/** `~get_cog_progress`; the journal can't separate the 4 in-progress steps, so only its endpoints are named. */
export const COG_STAGE = { NOT_STARTED: 0, STARTED: 1, ALL_PLACED: 5, COMPLETE: 6 } as const;

/** All 4 render "Cog", so every lookup is by object id. */
export const COG_OBJ: Record<Colour, number> = { white: 20, black: 21, blue: 22, red: 23 };

const RAT_POISON_OBJ = 24;

// Why: every spindle renders "Clock spindle" and all 4 colours stand within 3 tiles on tower level 0, so only the id tells the working one from a decoy.
const SPINDLE_LOC: Record<Colour, number> = { red: 29, black: 30, white: 31, blue: 32 };
const LEVER_SHUT = 33;
const LEVER_OPEN = 35;
const PEN_GATE = 37;
const RAT_GATE = 39;
const FOOD_TROUGH = 40;
const SECRET_WALL = 1586;

const COLOURS: Colour[] = ['blue', 'black', 'white', 'red'];
// Why: black is the only cog whose spindle is underground, so its round trip never climbs; white is last because its leg has to poison the rats first.
const FETCH_ORDER: Colour[] = ['black', 'red', 'blue', 'white'];

const BUCKET = 'Bucket';
const WATER = 'Bucket of water';

const KOJO: NpcStop = {
    npc: 'Brother Kojo',
    anchor: new Tile(2569, 3249, 0),
    leash: 6,
    prefer: ['OK old monk, what can I do?', 'Yes']
};

const CELLAR_TOP = new Tile(2566, 3243, 0);
const CELLAR_FOOT = new Tile(2566, 9643, 0);
const WHITE_ROOM_LADDER = new Tile(2575, 9656, 0);
const BLUE_ROOM_LADDER = new Tile(2572, 9632, 0);

const SPINDLE_STAND: Record<Colour, Tile> = {
    red: new Tile(2569, 3243, 0),
    blue: new Tile(2570, 3240, 1),
    white: new Tile(2567, 3242, 2),
    black: new Tile(2571, 9642, 0)
};

const COG_SPAWN: Record<Colour, Tile> = {
    black: new Tile(2613, 9639, 0),
    red: new Tile(2583, 9613, 0),
    blue: new Tile(2574, 9633, 0),
    white: new Tile(2577, 9655, 0)
};

const POISON_SPAWN = new Tile(2564, 9662, 0);
// Why: z 9660 and south is the cage; the lever corridor is the single row at z 9661.
const LEVER_STAND = new Tile(2591, 9661, 0);
const PEN_GATE_OUTSIDE = new Tile(2596, 9657, 0);
const PEN_GATE_INSIDE = new Tile(2595, 9657, 0);
const TROUGH_STAND = new Tile(2585, 9654, 0);
const RAT_GATE_STAND = new Tile(2579, 9656, 0);
const SECRET_WALL_STAND = new Tile(2576, 9631, 0);
const WELL_STAND = new Tile(2611, 3254, 0);
const BUCKET_SPAWN = new Tile(2616, 3255, 0);
const BANK = new Tile(2655, 3283, 0);

// Why: `crossHops` picks the nearest stand by raw distance, and from the red cog that's the sealed blue-room ladder, which loops "unreachable" forever, so the cog-room ladders are left out.
const HOPS: LadderHop[] = [
    { stand: CELLAR_TOP, locName: 'Ladder', op: 'Climb-down', arrive: CELLAR_FOOT },
    { stand: CELLAR_FOOT, locName: 'Ladder', op: 'Climb-up', arrive: CELLAR_TOP }
];

function allPlaced(): Set<string> {
    return new Set(COLOURS.map(c => `placed-${c}`));
}

export function parseClockTowerJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    if (text.includes('quest complete!')) {
        return { stage: COG_STAGE.COMPLETE, flags: allPlaced() };
    }
    // Why: the reward page drops the 4 per-cog lines, so its own line is the only evidence they are all in.
    if (text.includes('i have placed all four cogs successfully')) {
        return { stage: COG_STAGE.ALL_PLACED, flags: allPlaced() };
    }
    if (text.includes('agreed to help him repair the clock')) {
        const flags = new Set<string>();
        for (const colour of COLOURS) {
            if (text.includes(`successfully placed the ${colour} cog`)) {
                flags.add(`placed-${colour}`);
            }
        }
        return { stage: COG_STAGE.STARTED, flags };
    }
    if (text.includes('i can start this quest by talking to brother kojo')) {
        return { stage: COG_STAGE.NOT_STARTED, flags: new Set() };
    }
    return undefined;
}

export async function readClockTowerProgress(): Promise<QuestProgress | undefined> {
    const status = Quests.status(QUEST);
    if (status === 'complete') {
        return { stage: COG_STAGE.COMPLETE, flags: allPlaced() };
    }
    if (status === 'notStarted') {
        return { stage: COG_STAGE.NOT_STARTED, flags: new Set() };
    }
    if (status !== 'inProgress') {
        return undefined;
    }
    const progress = parseClockTowerJournal(await Quests.journal(QUEST));
    await Modals.closeIfOpen();
    return progress;
}

function inWhiteRoom(t: { x: number; z: number }): boolean {
    return isUnderground(t) && t.x >= 2574 && t.x <= 2578 && t.z >= 9655 && t.z <= 9658;
}

function inPen(t: { x: number; z: number }): boolean {
    return isUnderground(t) && t.x >= 2579 && t.x <= 2595 && t.z >= 9652 && t.z <= 9660;
}

function inBlueRoom(t: { x: number; z: number }): boolean {
    return isUnderground(t) && t.x >= 2571 && t.x <= 2575 && t.z >= 9630 && t.z <= 9633;
}

/** Each sealed cog room, and the ladder that is its only way out. */
const POCKETS: { name: Colour; inside: (t: { x: number; z: number }) => boolean; stand: Tile }[] = [
    { name: 'white', inside: inWhiteRoom, stand: WHITE_ROOM_LADDER },
    { name: 'blue', inside: inBlueRoom, stand: BLUE_ROOM_LADDER }
];

// Why: a pocket ladder is only right from inside its own pocket, so the leg climbs it itself and `crossHops` never gets the choice.
async function leavePocket(log: (m: string) => void, keep?: Colour): Promise<boolean> {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    const pocket = POCKETS.find(p => p.inside(here));
    if (!pocket || pocket.name === keep) {
        return true;
    }
    log(`clocktower: climbing out of the ${pocket.name} cog room`);
    if (!(await Traversal.walkResilient(pocket.stand, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const ladder = Locs.query().name('Ladder').action('Climb-up').within(4).nearest();
    if (!ladder || !(await ladder.interact('Climb-up'))) {
        log(`clocktower: no ladder out of the ${pocket.name} cog room at (${pocket.stand.x},${pocket.stand.z})`);
        return false;
    }
    return Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && !isUnderground(t);
    }, 10_000);
}

function locById(id: number, within = 6): Loc | null {
    return Locs.query().where(l => l.id === id).within(within).nearest();
}

function cogOnFloor(colour: Colour): GroundItem | null {
    return GroundItems.query().where(g => g.id === COG_OBJ[colour]).within(8).nearest();
}

async function takeCog(colour: Colour, log: (m: string) => void): Promise<boolean> {
    if (heldId(COG_OBJ[colour]) > 0) {
        return true;
    }
    const cog = cogOnFloor(colour);
    if (!cog) {
        log(`clocktower: no ${colour} cog on the floor at (${COG_SPAWN[colour].x},${COG_SPAWN[colour].z})`);
        return false;
    }
    if (!(await cog.interact('Take'))) {
        return false;
    }
    // Why: a refusal arrives as a mesbox, so the wait has to drive it shut before anything else can act.
    return driveUntil(() => heldId(COG_OBJ[colour]) > 0, [], log, 8000);
}

// Why: the cog is red hot until cooled and pouring spends the bucket, so try the Take first and let the refusal ask for the water.
async function takeBlackCog(log: (m: string) => void): Promise<boolean> {
    if (await takeCog('black', log)) {
        return true;
    }
    const cog = cogOnFloor('black');
    const water = Inventory.first(WATER);
    if (!cog || !water) {
        log(`clocktower: black cog still hot and no ${WATER} to cool it`);
        return false;
    }
    log('clocktower: pouring water over the black cog');
    if (!(await water.useOn(cog))) {
        return false;
    }
    if (!(await driveUntil(() => !Inventory.contains(WATER), [], log, 8000))) {
        log('clocktower: the water never poured');
        return false;
    }
    return takeCog('black', log);
}

async function openPenGate(log: (m: string) => void): Promise<boolean> {
    if (locById(LEVER_OPEN, 8)) {
        return true;
    }
    if (!(await walkWithHops(LEVER_STAND, 2, HOPS, log))) {
        return false;
    }
    if (locById(LEVER_OPEN, 8)) {
        return true;
    }
    const lever = locById(LEVER_SHUT, 8);
    if (!lever) {
        log(`clocktower: no rat-cage lever at (${LEVER_STAND.x},${LEVER_STAND.z})`);
        return false;
    }
    log('clocktower: pulling the rat-cage lever');
    if (!(await lever.interact('Pull'))) {
        return false;
    }
    return Execution.delayUntil(() => locById(LEVER_OPEN, 8) !== null, 6000);
}

// Why: the lever opens the gate at runtime, so the last tile is a scene step the baked pathfinder never sees.
async function enterPen(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && inPen(here)) {
        return true;
    }
    if (!(await openPenGate(log))) {
        return false;
    }
    if (!(await walkWithHops(PEN_GATE_OUTSIDE, 0, HOPS, log))) {
        return false;
    }
    await DirectNavigator.walkTo(PEN_GATE_INSIDE, 0, 6000);
    const landed = Game.tile();
    if (!landed || !inPen(landed)) {
        log('clocktower: the rat-cage gate did not let us through');
        return false;
    }
    return true;
}

// Why: the lever deletes the gate while holding it open, so walk out first; the Open op (`check_axis` grants it from the caged side only) is for a gate that has re-shut.
async function leavePen(log: (m: string) => void): Promise<boolean> {
    const outside = (): boolean => {
        const t = Game.tile();
        return t !== null && !inPen(t);
    };
    if (!(await Traversal.walkResilient(PEN_GATE_INSIDE, { radius: 0, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    await DirectNavigator.walkTo(PEN_GATE_OUTSIDE, 0, 6000);
    if (outside()) {
        return true;
    }
    const gate = locById(PEN_GATE, 4);
    if (!gate || !(await gate.interact('Open'))) {
        log('clocktower: cannot leave the rat cage — the gate is neither open nor openable from here');
        return false;
    }
    return Execution.delayUntil(outside, 6000);
}

// Why: the rats are map spawns on a 50-tick respawn, so counting them never says if they're poisoned; the gate's refusal is the only client-visible test.
async function crossRatGate(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(RAT_GATE_STAND, { radius: 0, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const gate = locById(RAT_GATE, 4);
    if (!gate) {
        log(`clocktower: no rat-room gate at (${RAT_GATE_STAND.x},${RAT_GATE_STAND.z})`);
        return false;
    }
    if (!(await gate.interact('Go-through'))) {
        return false;
    }
    const crossed = await Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && inWhiteRoom(t);
    }, 6000);
    if (crossed) {
        // Why: the gate teleports you, and every obj query reads blank for about a tick after the region changes.
        await settleScene();
    }
    return crossed;
}

async function takePoison(log: (m: string) => void): Promise<boolean> {
    if (heldId(RAT_POISON_OBJ) > 0) {
        return true;
    }
    if (!(await walkWithHops(POISON_SPAWN, 2, HOPS, log))) {
        return false;
    }
    const poison = GroundItems.query().where(g => g.id === RAT_POISON_OBJ).within(8).nearest();
    if (!poison) {
        log(`clocktower: no Rat poison at (${POISON_SPAWN.x},${POISON_SPAWN.z})`);
        return false;
    }
    if (!(await poison.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => heldId(RAT_POISON_OBJ) > 0, 8000);
}

async function enterWhiteRoom(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && inWhiteRoom(here)) {
        return true;
    }
    // Why: the poison spawn is in the tower cellar, which the cage can't walk back to, so carry it in before the gate refuses.
    if (!(here && inPen(here)) && !(await takePoison(log))) {
        return false;
    }
    if (!(await enterPen(log))) {
        return false;
    }
    if (await crossRatGate(log)) {
        return true;
    }
    if (heldId(RAT_POISON_OBJ) === 0) {
        log('clocktower: the rat gate is still shut and the pack holds no poison — leaving to fetch some');
        await leavePen(log);
        await Execution.delayTicks(2);
        return false;
    }
    log('clocktower: poisoning the rats at the food trough');
    const poured = await useOnLoc(
        RAT_POISON_OBJ,
        { name: 'Food trough', near: TROUGH_STAND, id: FOOD_TROUGH },
        [],
        () => heldId(RAT_POISON_OBJ) === 0,
        log
    );
    if (!poured) {
        return false;
    }
    return crossRatGate(log);
}

async function enterBlueRoom(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && inBlueRoom(here)) {
        return true;
    }
    if (!(await walkWithHops(SECRET_WALL_STAND, 1, HOPS, log))) {
        return false;
    }
    const wall = locById(SECRET_WALL, 4);
    if (!wall) {
        log(`clocktower: no secret wall at (${SECRET_WALL_STAND.x},${SECRET_WALL_STAND.z})`);
        return false;
    }
    log('clocktower: pushing the secret wall into the blue cog room');
    if (!(await wall.interact('Push'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && inBlueRoom(t);
    }, 8000))) {
        return false;
    }
    await settleScene();
    return true;
}

function fetchLeg(colour: Colour): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        if (!(await leavePocket(log, colour))) {
            return false;
        }
        if (colour === 'white') {
            if (!(await enterWhiteRoom(log))) {
                return false;
            }
        } else if (colour === 'blue') {
            if (!(await enterBlueRoom(log))) {
                return false;
            }
        } else if (!(await walkWithHops(COG_SPAWN[colour], 2, HOPS, log))) {
            return false;
        }
        if (colour === 'white' || colour === 'blue') {
            if (!(await Traversal.walkResilient(COG_SPAWN[colour], { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
                return false;
            }
        }
        return colour === 'black' ? takeBlackCog(log) : takeCog(colour, log);
    };
}

function placeLeg(colour: Colour): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        if (!(await leavePocket(log))) {
            return false;
        }
        if (!(await walkWithHops(SPINDLE_STAND[colour], 1, HOPS, log))) {
            return false;
        }
        log(`clocktower: fitting the ${colour} cog to its spindle`);
        return useOnLoc(
            COG_OBJ[colour],
            { name: 'Clock spindle', near: SPINDLE_STAND[colour], id: SPINDLE_LOC[colour], within: 4 },
            [],
            () => heldId(COG_OBJ[colour]) === 0,
            log
        );
    };
}

/** The hardest hit of the level 53 ogres round the red cog. */
const OGRE_HIT = 7;
// Why: the worst of a thousand simulated walks past the ogres cost 14 hitpoints, so an account that can lose those and still take a hit needs no food.
const NO_FOOD_HITPOINTS = 14 + OGRE_HIT;

/** Food for an account the ogres could kill; null when it needs none or the bank has none. */
function rations(snap: QuestSnapshot): QuestStep | null {
    return (snap.hitpoints ?? NO_FOOD_HITPOINTS) < NO_FOOD_HITPOINTS ? drawQuestRations(snap, FOOD_FLOAT, BANK, OGRE_HIT) : null;
}

/** An account that ate its last food goes back for more before the red cog, but never climbs out of the dungeon for it. */
function outOfRations(snap: QuestSnapshot): boolean {
    return carriedRations(snap) === 0 && !(snap.tile && isUnderground(snap.tile));
}

const TAKE_BUCKET: QuestStep = { kind: 'withdraw', items: [{ name: BUCKET, qty: 1 }] };

function bankedBucket(snap: QuestSnapshot): boolean {
    return (snap.bank?.get(BUCKET.toLowerCase()) ?? 0) > 0;
}

// Why: the quest starts from the bank, and the black cog is first, so a bucket left there is a second walk to the bank and back.

/** What the pack still lacks before the walk to Kojo; a bank nobody has read is only read for the food. */
function packForTheTower(snap: QuestSnapshot): QuestStep | null {
    const wet = snap.inv.has(BUCKET.toLowerCase()) || snap.inv.has(WATER.toLowerCase());
    return rations(snap) ?? (!wet && bankedBucket(snap) ? TAKE_BUCKET : null);
}

function heldCog(snap: QuestSnapshot): Colour | null {
    for (const colour of FETCH_ORDER) {
        if ((snap.invIds?.get(COG_OBJ[colour]) ?? 0) > 0) {
            return colour;
        }
    }
    return null;
}

// Why: one ground spawn is the only bucket near the tower and no Ardougne shop stocks one, so check the bank first; a taken spawn spins the step until it respawns.
export function gatherWater(snap: QuestSnapshot): QuestStep {
    if (!snap.inv.has(BUCKET.toLowerCase())) {
        if (snap.bankKnown !== true) {
            return { kind: 'scanBank' };
        }
        if (bankedBucket(snap)) {
            return TAKE_BUCKET;
        }
        return { kind: 'grabGround', item: BUCKET, anchor: BUCKET_SPAWN, waitIfMissing: true };
    }
    return { kind: 'useOn', item: BUCKET, targetKind: 'loc', target: 'Well', anchor: WELL_STAND, product: WATER };
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return packForTheTower(snap) ?? talkTo(KOJO); }

    const progress = snap.progress;
    if (progress === undefined) { return waitStep('Clock Tower journal stage unavailable'); }

    const held = heldCog(snap);
    if (held !== null) {
        if (hasFlag(progress, `placed-${held}`)) {
            return waitStep(`carrying a ${held} cog whose spindle is already filled`);
        }
        return customStep(`place the ${held} cog`, placeLeg(held));
    }

    const next = FETCH_ORDER.find(colour => !hasFlag(progress, `placed-${colour}`));
    if (next === undefined) { return talkTo(KOJO); }

    const food = !hasFlag(progress, 'placed-red') && outOfRations(snap) ? rations(snap) : null;
    if (food) { return food; }

    if (next === 'black' && !snap.inv.has(WATER.toLowerCase())) {
        return gatherWater(snap);
    }
    return customStep(`fetch the ${next} cog`, fetchLeg(next));
}

export const clocktower: QuestModule = {
    record: questRecord('cog'),
    bank: BANK,
    hops: HOPS,
    tools: ['cog', 'rat poison', 'bucket', 'bucket of water'],
    // Why: only a low account carries food, and it draws its own, so preparation has none to fetch.
    food: 0,
    sustain: { foods: QUEST_RATIONS, eatBelowHp: 0.5 },
    // Why: nothing here has to be killed, and with the option on an account that stands still for a bite fights whatever hits it and walks after it.
    autoRetaliate: false,
    readProgress: readClockTowerProgress,
    decide
};
