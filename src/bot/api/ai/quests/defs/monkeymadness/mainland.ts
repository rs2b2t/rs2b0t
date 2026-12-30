import { reader } from '../../../../../adapter/ClientAdapter.js';
import { Input } from '../../../../../input/Input.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { applyPuzzleMove, isPuzzleSolved, readPuzzleBoard, solvePuzzle, PUZZLE_SIZE, type PuzzleBoard } from '../../../clues/puzzleLogic.js';
import { clearBoxes } from '../../exec/prompts.js';
import { openDialogue, pickPreferred } from '../../exec/primitives.js';
import { flyToKaramja } from '../grandtree/legs.js';
import { inStronghold } from '../grandtree/areas.js';
import {
    CARANOCK, CRASH_ROUND, DAERO_BACK, DAERO_BAR, DAERO_LEAVE, DAERO_NEW, DAERO_OLD, DAERO_TOPICS, LUMDO_CRASH,
    MM_LOC, MM_NPC, MM_OBJ, MM_PUZZLE, MM_QUEST, MM_TILE, NARNODE, NARNODE_SEAL, NARNODE_START, REINIT_PIECE_SLOT, WAYDAR_HANGAR,
    inAtoll, inCrashIsland, inHangar, inHangarNew, inHangarOld, inKaramja, inShipyard, onAtoll
} from './areas.js';
import { DAERO_TRAINING_LINES, MonkeyMadnessConfig } from './config.js';
import { chain, clickWalk, drive, heldId, here, locNear, opLoc, prayerless, stopped, talk, walk, type Log } from './live.js';

/** King Narnode starts the quest ("Yes"). */
export function startQuest(log: Log): Promise<boolean> {
    return talk(NARNODE_START, log, () => Quests.status(MM_QUEST) === 'inProgress');
}

/** King Narnode hands over a spare Royal Seal (only while none is held, worn or banked). */
export function narnodeSeal(log: Log): Promise<boolean> {
    return talk(NARNODE_SEAL, log, () => heldId(MM_OBJ.SEAL) > 0);
}

/** King Narnode's report and orders: no menu but the "I'll be back later." that ends it. */
export function narnodeTalk(log: Log): Promise<boolean> {
    return talk(NARNODE, log);
}

/** Off to Karamja: the King's glider from the stronghold, else a walk. */
async function toKaramja(log: Log): Promise<boolean> {
    const t = here();
    if (inKaramja(t) || inShipyard(t)) return true;
    if (inStronghold(t) && (await flyToKaramja(log))) return true;
    return walk(MM_TILE.karamjaMonkeys, 8, log, undefined, 600_000);
}

// Why: a crossing takes the gate away for 3 ticks (`loc_change(inviswall, 3)`), so a gate not in view is waited for rather than counted as a refusal.
// Why: the gate teleports the account onto its own tile, which is inside, and opening it from there teleports back out, so it is never opened from inside.

/** Through the shipyard's gate (the worker sees the Royal Seal), then Caranock. */
export async function shipyard(log: Log): Promise<boolean> {
    if (!inShipyard(here())) {
        if (heldId(MM_OBJ.SEAL) === 0) {
            log('the Royal Seal is not in the pack');
            return false;
        }
        if (!(await toKaramja(log))) return false;
        let refused = 0;
        let dropped = 0;
        while (!inShipyard(here()) && refused < 3 && dropped < 12 && !stopped()) {
            if (!(await walk(MM_TILE.shipyardGateOut, 2, log, undefined, 300_000))) return false;
            const gate = (): ReturnType<typeof locNear> => locNear([MM_LOC.SHIPYARD_GATE], MM_TILE.shipyardGate, 4);
            if (!gate() && !(await Execution.delayUntil(() => gate() !== null, 90_000))) {
                log('no shipyard gate in view for 90s');
                return false;
            }
            if (!(await gate()?.interact('Open'))) {
                refused++;
                continue;
            }
            const answered = await Execution.delayUntil(() => inShipyard(here()) || ChatDialog.isOpen() || ChatDialog.canContinue() || Modals.isOpen(), 8000);
            if (!answered) {
                dropped++;
                continue;
            }
            if (!inShipyard(here())) {
                await drive([], () => inShipyard(here()), log, 45_000);
            }
            if (!inShipyard(here())) {
                refused++;
                log(`the shipyard's worker did not let the account in (try ${refused} of 3)`);
            }
        }
        if (!inShipyard(here())) return false;
    }
    return talk(CARANOCK, log);
}

// Why: while Tai Bwo Wannai Trio is in progress (`%tbwt_main` 3..5) a Karamja monkey dodges melee and drops a corpse, never bones.
const TBWT_VARP = 320;
const MONKEY_DODGE = /deftly avoids your melee attack/i;

export function monkeysDropCorpses(): boolean {
    const v = reader.varp(TBWT_VARP);
    return v >= 3 && v < 6;
}

/** Kill a Karamja monkey and take its bones. */
export async function monkeyBones(log: Log): Promise<boolean> {
    if (heldId(MM_OBJ.MONKEY_BONES) > 0) return true;
    if (monkeysDropCorpses()) {
        log("Tai Bwo Wannai Trio is in progress, and Karamja's monkeys drop corpses until it is done");
        return false;
    }
    // Why: tribesmen's poisoned spears hunt round the herd by the shipyard, which an account without prayer may meet at 32 hitpoints.
    if (!(await toKaramja(log)) || !(await walk(prayerless() ? MM_TILE.gliderMonkeys : MM_TILE.karamjaMonkeys, 8, log, undefined, 300_000))) return false;
    for (let attempt = 0; attempt < 4 && !stopped(); attempt++) {
        const mark = GameMessages.mark();
        const monkey = Npcs.query().where(n => n.id === MM_NPC.KARAMJA_MONKEY && !n.inCombat).within(15).nearest();
        if (!monkey) {
            await Execution.delayTicks(5);
            continue;
        }
        if (!(await monkey.interact('Attack'))) continue;
        const dead = await Execution.delayUntil(() => {
            void Sustain.run();
            return !monkey.valid() || GameMessages.sawSince(mark, MONKEY_DODGE);
        }, 120_000);
        if (GameMessages.sawSince(mark, MONKEY_DODGE)) {
            log("the monkey dodged the melee attack: Tai Bwo Wannai Trio's monkeys give no bones");
            return false;
        }
        if (!dead) continue;
        await Execution.delayTicks(3);
        const bones = GroundItems.query().where(g => g.id === MM_OBJ.MONKEY_BONES).within(6).nearest();
        if (bones && (await bones.interact('Take'))) {
            await Execution.delayUntil(() => heldId(MM_OBJ.MONKEY_BONES) > 0, 6000);
        }
        if (heldId(MM_OBJ.MONKEY_BONES) > 0) return true;
    }
    log('no monkey bones after 4 monkeys');
    return false;
}

/** The briefing's answer: Leave and "Who is it?" when offered, back out of a topic, else the next topic not yet opened. */
export function daeroBriefPick(options: string[], opened: number): { pick: string; opened: number } | null {
    const leave = pickPreferred(options, DAERO_LEAVE);
    if (leave) return { pick: leave, opened };
    const back = pickPreferred(options, [DAERO_BACK]);
    if (back) return { pick: back, opened };
    const topic = pickPreferred(options, [DAERO_TOPICS[opened % DAERO_TOPICS.length]!]);
    return topic ? { pick: topic, opened: opened + 1 } : null;
}

// Why: a continued page stays up while the server sends the next one, and closing it then ends Daero's script before `%mm_daero` takes the orders.

/** The orders to Daero, his 3 topics, then Leave: the blindfold takes the account to the hangar. */
export async function daeroBrief(log: Log): Promise<boolean> {
    if (inHangar(here())) return true;
    if (!(await walk(MM_TILE.daeroBar, 4, log)) || !(await openDialogue(DAERO_BAR.npc, log))) return false;
    let opened = 0;
    let pending = 0;
    let quiet = 0;
    const deadline = performance.now() + 180_000;
    while (performance.now() < deadline && !stopped()) {
        if (inHangar(here())) {
            await Execution.delayTicks(4);
            await clearBoxes();
            return true;
        }
        if (ChatDialog.canContinue()) {
            await ChatDialog.continue();
            await Execution.delayTicks(1);
            quiet = pending = 0;
            continue;
        }
        const options = ChatDialog.options();
        if (ChatDialog.isOpen() && options.length === 0 && pending < 15) {
            pending++;
            await Execution.delay(400);
            continue;
        }
        pending = 0;
        if (options.length > 0) {
            const answer = daeroBriefPick(options, opened);
            if (!answer) {
                log(`no briefing answer in [${options.join(' | ')}]`);
                return false;
            }
            opened = answer.opened;
            await ChatDialog.chooseOption(answer.pick);
            await Execution.delayTicks(2);
            quiet = 0;
            continue;
        }
        if (++quiet > 25) break;
        await Execution.delay(400);
    }
    if (inHangar(here())) return true;
    log(`Daero's talk ended short of the blindfold (${opened} topics opened)`);
    return false;
}

/** Daero at the bar: "Yes", and the blindfold to the hangar (the old one before reinitialisation, the powered one after). */
export function toHangar(log: Log): Promise<boolean> {
    return talk(DAERO_BAR, log, () => inHangar(here()));
}

/** Daero, in the old hangar, introduces Waydar. */
export function hangarTalk(log: Log): Promise<boolean> {
    return talk(DAERO_OLD, log);
}

function reinitBoard(): PuzzleBoard | null {
    if (reader.puzzleBoardComId() !== MM_PUZZLE.COM || reader.puzzleBoardSize() !== PUZZLE_SIZE) return null;
    return readPuzzleBoard(reader.puzzleBoard().map(s => ({ slot: s.slot, id: s.id })), REINIT_PIECE_SLOT);
}

// Why: the engine drops an OPHELD sent on a stale slot, so the board is read again and the plan re-made after every move.

/** The red panel's sliding puzzle; its last piece runs a cutscene into the powered hangar. */
export async function reinit(log: Log): Promise<boolean> {
    const powered = (): boolean => inHangarNew(here());
    for (let attempt = 0; attempt < 3 && !powered() && !stopped(); attempt++) {
        if (!reinitBoard() && !(await opLoc([MM_LOC.CONTROL_PANEL], 'Operate', MM_TILE.controlPanel, 6, log))) return false;
        if (!(await Execution.delayUntil(() => reinitBoard() !== null, 6000))) {
            log(`the reinitialisation puzzle never opened on interface ${MM_PUZZLE.COM}`);
            continue;
        }
        let stalled = 0;
        for (let moves = 0; moves < 600 && stalled < 8 && !powered(); moves++) {
            const board = reinitBoard();
            if (!board) break;
            if (isPuzzleSolved(board)) break;
            const plan = solvePuzzle(board);
            if (!plan || plan.length === 0) {
                stalled++;
                await Execution.delayTicks(1);
                continue;
            }
            const piece = reader.puzzleBoard().find(s => s.slot === plan[0]);
            if (!piece || !Input.heldOp(piece.id, piece.slot, MM_PUZZLE.COM, MM_PUZZLE.OP)) {
                stalled++;
                await Execution.delayTicks(1);
                continue;
            }
            const want = board.slice();
            applyPuzzleMove(want, plan[0]!);
            const landed = await Execution.delayUntil(() => {
                const live = reinitBoard();
                return powered() || (live !== null && live.every((v, slot) => v === want[slot]));
            }, 2000);
            stalled = landed ? 0 : stalled + 1;
        }
        await Execution.delayUntil(powered, 40_000);
    }
    if (!powered()) {
        await Modals.closeIfOpen();
        log('the puzzle was not solved into the powered hangar');
        return false;
    }
    await Execution.delayTicks(3);
    return true;
}

/** Daero in the powered hangar orders Waydar to fly; Waydar's "Yes" and the glider to Crash Island. */
export async function fly(log: Log): Promise<boolean> {
    await talk(DAERO_NEW, log);
    return talk(WAYDAR_HANGAR, log, () => inCrashIsland(here()));
}

// Why: the journal cannot tell Crash Island's talks apart (it is cut at 49 lines), so every pass is the whole round.

/** Waydar, Lumdo, Waydar, Lumdo on Crash Island; the chapter 2 cutscene and Lumdo's boat end it on the atoll. */
export async function crash(log: Log): Promise<boolean> {
    const atoll = (): boolean => inAtoll(here());
    for (let pass = 0; pass < 2 && !atoll() && !stopped(); pass++) {
        for (const stop of CRASH_ROUND) {
            if (atoll()) break;
            if (!inCrashIsland(here())) {
                // Why: the cutscene plays at the Karamja shipyard and puts the account back on Crash Island at its end.
                const back = (): boolean => inCrashIsland(here()) || atoll();
                const until = performance.now() + 120_000;
                while (!back() && performance.now() < until && !stopped()) {
                    await chain([], back, log, until - performance.now());
                    if (!back()) await Execution.delay(600);
                }
                if (!inCrashIsland(here()) && !atoll()) {
                    log(`the cutscene did not return the account to Crash Island (at ${here()})`);
                    return false;
                }
            }
            await talk(stop, log, atoll, 240_000);
        }
    }
    if (atoll()) {
        await Execution.delayTicks(4);
        await clearBoxes();
        return true;
    }
    log('the account is still on Crash Island after 2 rounds');
    return false;
}

/** The hangar's teleportation device out to the Gnomeball pitch. */
export async function leaveHangar(log: Log): Promise<boolean> {
    const at = inHangarNew(here()) ? MM_TILE.bunkerNew : MM_TILE.bunkerOld;
    return opLoc([MM_LOC.BUNKER_FLOOR, MM_LOC.BUNKER_CORNER], 'Operate', at, 4, log, t => !inHangar(t), 12_000);
}

/** The way in: Daero's blindfold to the powered hangar, Waydar's glider, Lumdo's boat. */
export async function toAtoll(log: Log): Promise<boolean> {
    for (let hop = 0; hop < 6 && !stopped(); hop++) {
        const t = here();
        if (onAtoll(t)) return true;
        if (inCrashIsland(t)) await talk(LUMDO_CRASH, log, () => inAtoll(here()));
        else if (inHangarNew(t)) await talk(WAYDAR_HANGAR, log, () => inCrashIsland(here()));
        else if (inHangarOld(t)) await leaveHangar(log);
        else if (!(await toHangar(log))) return false;
        await Execution.delayTicks(2);
        await clearBoxes();
    }
    return onAtoll(here());
}

// Why: the training is a 20-tick cutscene that sets the varp only at its end, so it is told by the Defence experience it pays (20,000 or 35,000), not the journal.
const TRAINING_XP = 20_000;

/** King Narnode's reward (3 free slots), then the training the player picked from Daero, who gives it once. */
export async function finish(log: Log): Promise<boolean> {
    for (let attempt = 0; attempt < 3 && Quests.status(MM_QUEST) !== 'complete' && !stopped(); attempt++) {
        await talk(NARNODE, log);
        await Execution.delayTicks(3);
        await clearBoxes();
    }
    if (Quests.status(MM_QUEST) !== 'complete') {
        log('King Narnode did not complete the quest (3 free slots?)');
        return false;
    }
    const { training } = MonkeyMadnessConfig;
    if (training === 'Leave it') {
        log("Daero's training is left: talk to him at the Grand Tree's bar to take it");
        return true;
    }
    const before = Skills.xp('defence');
    await talk({ ...DAERO_BAR, prefer: [DAERO_TRAINING_LINES[training]] }, log);
    const took = await Execution.delayUntil(() => Skills.xp('defence') - before >= TRAINING_XP, 40_000);
    await Execution.delayTicks(3);
    await clearBoxes();
    // Why: a menu without that line is still open here, and another quest's talk would answer it with its last option, so a step shuts it.
    if (ChatDialog.isOpen()) await clickWalk(DAERO_BAR.anchor, () => !ChatDialog.isOpen(), 3000);
    log(took ? `Daero's training taken: ${training}` : `Daero's training for ${training} was not seen to pay: talk to him at the Grand Tree's bar for it`);
    return true;
}
