import { customStep as custom, journalStep, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { normalizeJournal as normalize } from '../journalText.js';
// docs/QUESTS.md
import Tile from '../../../../geometry/Tile.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { GroundItems, type GroundItem } from '../../../grounditems/GroundItems.js';
import { Locs, type Loc } from '../../../locs/Locs.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Reach } from '../../../walking/Reach.js';
import { Traversal } from '../../../walking/Traversal.js';
import { followFoe } from '../coverFight.js';
import { questRecord } from '../data/quests.js';
import { hasFlag, type QuestModule, type QuestProgress, type QuestSnapshot, type QuestStep } from '../engine/types.js';
import { runOpenFight, takeDrop, type FightGround } from '../exec/openFight.js';
import { gotoNpc, isUnderground, talkStrict, walkWithHops, type LadderHop, type NpcStop } from '../exec/primitives.js';
import { driveChoice, driveUntil, heldId, settleScene, findSceneTarget } from '../exec/prompts.js';
import { BIO_ITEM } from './biohazard/areas.js';
import { COVERS } from '../fight/covers.js';
import { foeByNpc } from '../fight/melee.js';
import { armedSupplies, styleNow, type FightStyle, type OpenFight } from '../fight/style.js';
import { PACKED_FOODS, QUEST_RATIONS } from '../food.js';

const QUEST = 'Hazeel Cult';

/** `%hazeelcultquest`. 5 is the poison the Carnillean side never pours, and 8 is unused. */
export const HC_STAGE = {
    NOT_STARTED: 0,
    STARTED: 2,
    SPOKEN_CLIVET: 3,
    REFUSED_CULT: 4,
    POURED_POISON: 5,
    KILLED_ALOMONE: 6,
    RETURNED_ARMOUR: 7,
    COMPLETE: 9
} as const;

export const ARMOUR_OBJ = 2405;
const ARMOUR_NAME = 'Carnillean armour';

const RAFT_LOC = 2849;
const CUPBOARD_SHUT = 2850;
const CUPBOARD_OPEN = 2851;

const BANK = new Tile(2655, 3283, 0);
const CAVE_MOUTH = new Tile(2585, 3233, 0);
const SEWER_LANDING = new Tile(2570, 9682, 0);
const FOREST_TOP = new Tile(2587, 3237, 0);
const RAFT_IN = new Tile(2567, 9680, 0);
const RAFT_OUT = new Tile(2606, 9692, 0);
const CUPBOARD = new Tile(2573, 3267, 1);

const ALOMONE_NPC = 891;
/** Alomone, level 13, who holds the armour. */
const ALOMONE: OpenFight = {
    melee: { foe: foeByNpc(ALOMONE_NPC)!, flick: true },
    cast: [{ npc: ALOMONE_NPC, castTicks: 8 }],
    cover: COVERS.alomone
};
const ALOMONE_ROOM: FightGround = { anchor: new Tile(2609, 9669, 0), guard: 1200 };
const [ALOMONE_STAND] = COVERS.alomone.stands;
/** Ticks Alomone may be gone for after somebody else's kill. */
const ALOMONE_BACK = 110;

// Why: the cave mouth is a teleport and the hideout has no walking exit, so these 2 are the only crossings the walker may pick itself.
const HOPS: LadderHop[] = [
    { stand: CAVE_MOUTH, locName: 'Cave entrance', op: 'Enter', arrive: SEWER_LANDING },
    { stand: SEWER_LANDING, locName: 'Stairs', op: 'Climb-up', arrive: FOREST_TOP }
];

const CERIL_START: NpcStop = {
    npc: 'Ceril Carnillean',
    anchor: new Tile(2565, 3269, 0),
    leash: 6,
    prefer: ["what's wrong", 'yes, of course']
};

// Why: "You're crazy" and "No. I won't do it." both reach `clivet_hazeel_cultist_fool`, which locks the Carnillean side in; "Ok, count me in" can't be undone.
const CLIVET: NpcStop = {
    npc: 'Clivet',
    anchor: new Tile(2566, 9682, 0),
    leash: 10,
    prefer: ['what do you mean', "you're crazy", "no. i won't do it"]
};

const CERIL_RETURN: NpcStop = {
    npc: 'Ceril Carnillean',
    anchor: new Tile(2574, 3268, 1),
    leash: 6,
    prefer: []
};

interface Valve {
    id: number;
    op: string;
    tile: Tile;
}

// Why: `_hazeelcult_valve` sets its bit on Turn-left for `sewervalve3` only and Turn-right for the other 4, and `count_correct_valves` counts a prefix, so all 5 must be set before the raft moves.
const VALVES: readonly Valve[] = [
    { id: 2844, op: 'Turn-right', tile: new Tile(2562, 3247, 0) },
    { id: 2845, op: 'Turn-right', tile: new Tile(2572, 3263, 0) },
    { id: 2846, op: 'Turn-left', tile: new Tile(2585, 3245, 0) },
    { id: 2847, op: 'Turn-right', tile: new Tile(2597, 3263, 0) },
    { id: 2848, op: 'Turn-right', tile: new Tile(2609, 3243, 0) }
];

// Why: `%hazeelcult_valves` is `scope=perm` with no transmit, so where the raft stops is the only oracle; this holds what the last ride proved.
let valvesTurned = false;

const EVIL = 'evil';

// Why: the page is cumulative, so the most advanced line wins; the cult-side lines are read only so the module can say why it won't run.
const STAGE_LINES: readonly [string, number, boolean][] = [
    ['quest complete!', HC_STAGE.COMPLETE, false],
    ["i returned the armour, but ceril didn't believe", HC_STAGE.RETURNED_ARMOUR, false],
    ['i found the scroll needed to revive hazeel', HC_STAGE.RETURNED_ARMOUR, true],
    ['i managed to enter the hideout, kill the cult leader', HC_STAGE.KILLED_ALOMONE, false],
    ['told me to find a spell scroll', HC_STAGE.KILLED_ALOMONE, true],
    ['i spoke to clivet and he told me that i had failed', HC_STAGE.POURED_POISON, true],
    ['having decided to assist the cult', HC_STAGE.POURED_POISON, true],
    ['told me the truth about the', HC_STAGE.REFUSED_CULT, true],
    ['he jumped onto a raft and headed into the', HC_STAGE.REFUSED_CULT, false],
    ['he told me a pack of lies about the carnilleans', HC_STAGE.SPOKEN_CLIVET, false],
    ['who were responsible live in a cave', HC_STAGE.STARTED, false],
    ['i can start this quest by talking to', HC_STAGE.NOT_STARTED, false]
];

export function parseHazeelJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    const hit = STAGE_LINES.find(([needle]) => text.includes(needle));
    if (hit === undefined) {
        return undefined;
    }
    return { stage: hit[1], flags: new Set(hit[2] ? [EVIL] : []) };
}

export async function readHazeelProgress(): Promise<QuestProgress | undefined> {
    const status = Quests.status(QUEST);
    if (status === 'complete') {
        return { stage: HC_STAGE.COMPLETE, flags: new Set() };
    }
    if (status === 'notStarted') {
        return { stage: HC_STAGE.NOT_STARTED, flags: new Set() };
    }
    if (status !== 'inProgress') {
        return undefined;
    }
    const progress = parseHazeelJournal(await Quests.journal(QUEST));
    await Modals.closeIfOpen();
    return progress;
}

// Why: both boxes are the walkable components from the baked collision pack, since the 4 sewer islands and the mansion cellar share the mapsquare.

/** The cult hideout, a pocket whose only way out is the raft beside it. */
export function inHideout(t: { x: number; z: number }): boolean {
    return isUnderground(t) && t.x >= 2601 && t.x <= 2612 && t.z >= 9666 && t.z <= 9693;
}

/** Where the cave entrance drops you: Clivet, the stairs back up, and the raft in. */
export function atCaveMouth(t: { x: number; z: number }): boolean {
    return isUnderground(t) && t.x >= 2565 && t.x <= 2571 && t.z >= 9680 && t.z <= 9685;
}

function locById(id: number, within = 6): Loc | null {
    return Locs.query().where(l => l.id === id).within(within).nearest();
}

/** Click through whatever `~mesbox` the last action put on the chat interface. */
function clearBoxes(log: (m: string) => void): Promise<boolean> {
    return driveUntil(() => !ChatDialog.isOpen() && !ChatDialog.canContinue(), [], log, 8000);
}

async function boardRaft(within: number, log: (m: string) => void): Promise<boolean> {
    const from = Game.tile();
    const raft = locById(RAFT_LOC, within);
    if (!from || !raft) {
        log('hazeelcult: no raft within reach');
        return false;
    }
    if (!(await raft.interact('Board'))) {
        return false;
    }
    // Why: with the valves wrong the raft stays put and says so in chat, so where you end up separates a ride from a refusal.
    const start = Tile.from(from);
    const rode = await Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && start.distanceTo(t) > 4;
    }, 10_000);
    await clearBoxes(log);
    if (rode) {
        await settleScene();
    }
    return rode;
}

// Why: `Reach.locOp` walks then gives up when the loc starts out of scene, and the 5 valves stand 20 tiles apart, so a leg that bailed there would walk valve to valve and never turn one.
const REACH_TRIES = 3;

async function turnValve(valve: Valve, log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < REACH_TRIES; attempt++) {
        // Why: Close the previous valve's result box before using the next box as confirmation.
        await clearBoxes(log);
        const status = await Reach.locOp({
            name: 'Sewer valve',
            op: valve.op,
            near: valve.tile,
            id: valve.id,
            within: 6,
            expect: () => ChatDialog.isOpen() || ChatDialog.canContinue(),
            log
        });
        if (status === 'done') {
            await clearBoxes(log);
            return true;
        }
        if (status === 'unreachable') {
            break;
        }
    }
    log(`hazeelcult: the valve at (${valve.tile.x},${valve.tile.z}) would not turn`);
    return false;
}

async function turnValves(log: (m: string) => void): Promise<boolean> {
    for (const valve of VALVES) {
        if (!(await turnValve(valve, log))) {
            return false;
        }
    }
    log('hazeelcult: all five sewer valves are set');
    return true;
}

/** Ride in, re-setting the valves whenever the raft proves them wrong. */
async function toHideout(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    if (inHideout(here)) {
        return true;
    }
    if (isUnderground(here) && !atCaveMouth(here)) {
        log('hazeelcult: stranded on a sewer island, riding back to the cave mouth');
        valvesTurned = false;
        await boardRaft(10, log);
        return false;
    }
    if (!valvesTurned) {
        if (isUnderground(here)) {
            await walkWithHops(CAVE_MOUTH, 3, HOPS, log);
            return false;
        }
        if (!(await turnValves(log))) {
            return false;
        }
        valvesTurned = true;
    }
    // Why: the cave entrance is a teleport and the client pathfind burns 5 repaths while the scene is unbuilt, so land the hop first and walk the last 3 tiles after it settles.
    if (!(await walkWithHops(SEWER_LANDING, 5, HOPS, log))) {
        return false;
    }
    await settleScene();
    if (!(await Traversal.walkResilient(RAFT_IN, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    if (!(await boardRaft(4, log))) {
        log('hazeelcult: the raft would not move — the sewer valves are wrong');
        valvesTurned = false;
        return false;
    }
    if (inHideout(Game.tile() ?? SEWER_LANDING)) {
        return true;
    }
    log('hazeelcult: the raft stopped short of the hideout — re-setting the valves');
    valvesTurned = false;
    return false;
}

/** The raft out is the pocket's only exit, so every leg above ground starts here. */
async function leaveHideout(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here || !inHideout(here)) {
        return true;
    }
    if (!(await Traversal.walkResilient(RAFT_OUT, { radius: 1, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    log('hazeelcult: riding the raft back out of the hideout');
    return boardRaft(4, log);
}

/** Climb out of the sewer, so a leg above ground can let `Reach` own its own approach. */
async function toSurface(log: (m: string) => void): Promise<boolean> {
    if (!(await leaveHideout(log))) {
        return false;
    }
    const here = Game.tile();
    if (!here || !isUnderground(here)) {
        return true;
    }
    return walkWithHops(FOREST_TOP, 3, HOPS, log);
}

const armourOnFloor = (): GroundItem | null => GroundItems.query().where(g => g.id === ARMOUR_OBJ).within(16).nearest();

// Why: `defeat_alomone_hazeel_cultist` drops the armour on every kill while no copy exists, so a despawned drop is recovered by fighting him again.
async function slayAlomone(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(ALOMONE_STAND, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    if (!(await findSceneTarget(followFoe(COVERS.alomone.ids), ALOMONE_BACK))) {
        log('hazeelcult: no Alomone in the hideout');
        return false;
    }
    if (style === 'melee') Game.setCombatStyle('strength');
    return runOpenFight(ALOMONE, style, ALOMONE_ROOM, log);
}

const fetchArmour = (snap: QuestSnapshot) => async (log: (m: string) => void): Promise<boolean> => {
    if (heldId(ARMOUR_OBJ) > 0) {
        return true;
    }
    if (!(await toHideout(log))) {
        return false;
    }
    if (!armourOnFloor() && !(await slayAlomone(styleNow(snap, ALOMONE), log))) {
        return false;
    }
    return takeDrop(ARMOUR_OBJ, log);
};

function chat(stop: NpcStop): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        if (!(await leaveHideout(log))) {
            return false;
        }
        if (!(await gotoNpc(stop, HOPS, log))) {
            return false;
        }
        return talkStrict(stop.npc, stop.prefer, log);
    };
}

const askCeril = chat(CERIL_START);
const refuseClivet = chat(CLIVET);

// Why: `hazeelcult_fake_complete` opens the reward scroll on a main modal part-way through, so the chat driver returns with Ceril's lines unread; the stage is already 7 by then.
const returnArmour = chat(CERIL_RETURN);

// Why: every loc query reads empty for a tick after a level change, so the climb and the open take 2 tries, same as the valves.
async function openCupboard(log: (m: string) => void): Promise<boolean> {
    for (let attempt = 0; attempt < REACH_TRIES; attempt++) {
        if (locById(CUPBOARD_OPEN, 6)) {
            return true;
        }
        const status = await Reach.locOp({
            name: 'Cupboard',
            op: 'Open',
            near: CUPBOARD,
            id: CUPBOARD_SHUT,
            within: 6,
            // Why: a transforming loc keeps its old id for a tick, so poll for the open half.
            expect: () => locById(CUPBOARD_OPEN, 6) !== null,
            log
        });
        if (status === 'done') {
            return true;
        }
        if (status === 'unreachable') {
            break;
        }
        await settleScene();
    }
    return false;
}

function questDone(): boolean {
    return Quests.status(QUEST) === 'complete';
}

/** Quiet ticks before the accusation counts as the short branch. */
const CHAT_QUIET_TICKS = 4;

// Why: the short branch ends in silence, so a plain `driveUntil` on the journal burns its full budget whenever Ceril or Jones is out of range; quiet chat means the short branch.
async function driveToComplete(log: (m: string) => void): Promise<boolean> {
    const deadline = performance.now() + 120_000;
    let quiet = 0;
    while (performance.now() < deadline) {
        if (questDone()) {
            return true;
        }
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            quiet = 0;
            await driveChoice([], log);
            continue;
        }
        if (++quiet >= CHAT_QUIET_TICKS) {
            log('hazeelcult: the accusation stopped short — Ceril or Jones was out of earshot');
            return false;
        }
        await Execution.delayTicks(1);
    }
    return questDone();
}

// Why: `oploc1,hazeelcbopen` bails silently unless Ceril and Jones are both inside `npc_find(..., 6, 0)`, so the leg runs again.
async function searchCupboard(log: (m: string) => void): Promise<boolean> {
    if (!(await toSurface(log))) {
        return false;
    }
    if (!(await openCupboard(log))) {
        log(`hazeelcult: no cupboard to open at (${CUPBOARD.x},${CUPBOARD.z},${CUPBOARD.level})`);
        return false;
    }
    const status = await Reach.locOp({
        name: 'Cupboard',
        op: 'Search',
        near: CUPBOARD,
        id: CUPBOARD_OPEN,
        within: 6,
        expect: () => questDone() || ChatDialog.isOpen() || ChatDialog.canContinue(),
        log
    });
    if (status !== 'done') {
        return false;
    }
    return driveToComplete(log);
}

function holdsArmour(snap: QuestSnapshot): boolean {
    return (snap.invIds?.get(ARMOUR_OBJ) ?? 0) > 0 || (snap.wornIds?.has(ARMOUR_OBJ) ?? false);
}

const KEEP = [ARMOUR_NAME, 'Coins', ...QUEST_RATIONS].map(name => name.toLowerCase());

// Why: the hideout and the sewer islands have no way out but the raft, so nothing is fetched from there.
/** The step that packs for Alomone while a bank is in reach; null when the pack beats him. */
function packForAlomone(snap: QuestSnapshot): QuestStep | null {
    const { tile } = snap;
    return tile && isUnderground(tile) && !atCaveMouth(tile) ? null : armedSupplies(snap, ALOMONE, undefined, KEEP);
}

// Why: `~obj_gettotal` counts the bank too, so a banked suit stops Alomone dropping another and withdrawing is the only way on.
function armourLeg(snap: QuestSnapshot): QuestStep {
    if (holdsArmour(snap)) {
        return custom('return the armour to Ceril upstairs', returnArmour);
    }
    // Why: no bank is reachable from the pocket, so the drop on the floor beside us comes before any bank question.
    if (snap.tile && inHideout(snap.tile)) {
        return fetchLeg(snap);
    }
    if (snap.bankKnown !== true) {
        return { kind: 'scanBank' };
    }
    if ((snap.bankIds?.get(ARMOUR_OBJ) ?? 0) > 0) {
        return { kind: 'withdraw', items: [{ name: ARMOUR_NAME, id: ARMOUR_OBJ, qty: 1 }] };
    }
    return packForAlomone(snap) ?? fetchLeg(snap);
}

const fetchLeg = (snap: QuestSnapshot): QuestStep => custom('take the Carnillean armour from the cult hideout', fetchArmour(snap));

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    const progress = snap.progress;
    if (progress === undefined) {
        return waitStep('Hazeel Cult journal stage unavailable');
    }
    if (hasFlag(progress, EVIL)) {
        return waitStep('this character joined the cult; the module runs the Carnillean side only');
    }
    switch (progress.stage) {
        // Why: the bank is a walk east of everything the quest visits, so the one fight is packed for before the first of it.
        case HC_STAGE.NOT_STARTED:
            return packForAlomone(snap) ?? custom('ask Ceril Carnillean about the stolen armour', askCeril);
        case HC_STAGE.STARTED:
        case HC_STAGE.SPOKEN_CLIVET:
            return packForAlomone(snap) ?? custom('refuse Clivet at the cult cave', refuseClivet);
        case HC_STAGE.REFUSED_CULT:
            return packForAlomone(snap) ?? fetchLeg(snap);
        case HC_STAGE.KILLED_ALOMONE:
            return armourLeg(snap);
        case HC_STAGE.RETURNED_ARMOUR:
            return custom("search Jones' cupboard for the evidence", searchCupboard);
        default:
            return waitStep(`Hazeel Cult stage ${progress.stage} is not implemented`);
    }
}

export const hazeelcult: QuestModule = {
    record: questRecord('hazeelcult'),
    bank: BANK,
    hops: HOPS,
    tools: [ARMOUR_NAME.toLowerCase()],
    fullBankKeep: [BIO_ITEM.MOURNER_KEY.id, BIO_ITEM.DOCTOR_GOWN.id, 1127, 1079],
    // Why: Alomone's fight packs what it takes, and a quest that eats is otherwise given eight rations before it starts.
    food: 0,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.5 },
    readProgress: readHazeelProgress,
    // Why: the quest ends in the mansion, but a run killed and resumed mid-fight can finish holding the armour inside the hideout, which has no walking exit.
    exit: leaveHideout,
    decide
};
