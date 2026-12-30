// docs/reference/quest-primitives.md
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { findSceneTarget, Reach } from '../../../walking/Reach.js';
import Tile from '../../../../geometry/Tile.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs, talkOp, type Npc } from '../../../npcs/Npcs.js';
import { Traversal } from '../../../walking/Traversal.js';
import { Reachability } from '../../../../event/webwalk/geometry/Reachability.js';
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';

export { talkOp };

export function pickPreferred(options: string[], prefer: string[]): string | null {
    for (const p of prefer) {
        const hit = options.find(o => o.toLowerCase().includes(p.toLowerCase()));
        if (hit) {
            return hit;
        }
    }
    return null;
}

export interface LineRule {
    /** Lower-case fragment of the NPC's spoken line. */
    whenLine: string;
    /** Option to choose when that fragment is present. */
    choose: string;
}

function flattenLines(lines: string[]): string {
    return lines.join(' ').replace(/@[a-z0-9]{3}@/gi, ' ').replace(/[|\s]+/g, ' ').trim().toLowerCase();
}

export function pickByLine(lines: string[], options: string[], rules: readonly LineRule[]): string | null {
    const said = flattenLines(lines);
    if (said.length === 0) {
        return null;
    }
    // Why: longest-first matching, so an overlapping shorter phrase such as "ar cur" can't win on a line that also contains "cur tanath".
    const hit = [...rules]
        .sort((a, b) => b.whenLine.length - a.whenLine.length)
        .find(rule => said.includes(rule.whenLine.toLowerCase()));
    if (!hit) {
        return null;
    }
    return options.find(o => o.toLowerCase().includes(hit.choose.toLowerCase())) ?? null;
}

export function isUnderground(t: { z: number }): boolean {
    return t.z >= 5000;
}

export function needsHop(here: { z: number }, anchor: { z: number }): boolean {
    return isUnderground(here) !== isUnderground(anchor);
}

export interface LadderHop {
    stand: Tile;
    locName: string;
    op: string;
    arrive: Tile;
    open?: string;
    /** Long-walk dest when `stand` is behind a door the baked graph can't pin. */
    walk?: Tile;
}

export interface NpcStop {
    npc: string;
    anchor: Tile;
    leash: number;
    prefer: string[];
    approach?: Tile[];
    // Why: a scene that walks an npc somewhere and animates it goes quiet for longer than a page turn, and the default tolerance ends the drive mid-scene.
    /** How long a lull may last before the conversation counts as over. */
    gapMs?: number;
    // Why: an npc another player can send away is missing for a known time, and an empty stop fails its step at once: eight fails inside a few seconds park the quest.
    /** How long to wait at the anchor for an npc that is away. */
    awayMs?: number;
}

async function hopLadder(hop: LadderHop, log: (m: string) => void): Promise<boolean> {
    const find = (op: string) => Locs.query().name(hop.locName).action(op).where(l => l.tile().distanceTo(hop.stand) <= 3).nearest();
    let ladder = find(hop.op);
    if (!ladder && hop.open !== undefined) {
        const closed = find(hop.open);
        if (closed && (await closed.interact(hop.open))) {
            ladder = await findSceneTarget(() => find(hop.op), 4);
        }
    }
    if (!ladder) {
        log(`no '${hop.locName}' offering '${hop.op}' near (${hop.stand.x},${hop.stand.z})`);
        return false;
    }
    if (!(await ladder.interact(hop.op))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && t.level === hop.arrive.level && hop.arrive.distanceTo(t) <= 5;
    }, 8000);
}

async function crossHops(here: WorldTile, dest: { z: number }, hops: LadderHop[], log: (m: string) => void): Promise<WorldTile | null> {
    if (!needsHop(here, dest)) {
        return here;
    }
    const near = hops.filter(h => isUnderground(h.stand) === isUnderground(here));
    const hop = near.sort((a, b) => a.stand.distanceTo(here) - b.stand.distanceTo(here))[0];
    if (!hop) {
        log(`no hop from (${here.x},${here.z}) toward z ${dest.z} — trying the baked graph`);
        return here;
    }
    const walkTo = hop.walk ?? hop.stand;
    if (hop.stand.distanceTo(here) > 2 && !(await Traversal.walkResilient(walkTo, { radius: 2, attempts: 3, log }))) {
        return null;
    }
    here = Game.tile() ?? here;
    if (hop.walk && hop.stand.distanceTo(here) > 2 && !(await Traversal.walkResilient(hop.stand, { radius: 1, attempts: 3, log }))) {
        return null;
    }
    if (!(await hopLadder(hop, log))) {
        return null;
    }
    return Game.tile();
}

export async function walkWithHops(dest: Tile, radius: number, hops: LadderHop[], log: (m: string) => void): Promise<boolean> {
    const start = Game.tile();
    if (!start) {
        return false;
    }
    const here = await crossHops(start, dest, hops, log);
    if (!here) {
        return false;
    }
    if (here.level !== dest.level || dest.distanceTo(here) > radius) {
        return Traversal.walkResilient(dest, { radius, attempts: 3, log });
    }
    return true;
}

/** True with the npc on a neighbouring tile and no wall between. */
function besideNpc(name: string): boolean {
    const npc = Npcs.query().name(name).nearest();
    return npc !== null && npc.distance() === 1 && Reachability.canReach(npc.tile(), { adjacentOk: true, maxSteps: 1 });
}

export async function gotoNpc(stop: NpcStop, hops: LadderHop[], log: (m: string) => void): Promise<boolean> {
    let here = Game.tile();
    if (!here) {
        return false;
    }
    const npcNear = (): boolean => {
        const n = Npcs.query().name(stop.npc).nearest();
        return n !== null && n.distance() <= stop.leash;
    };
    const hopped = await crossHops(here, stop.anchor, hops, log);
    if (!hopped) {
        return false;
    }
    here = hopped;
    let approachFailed = false;
    for (const wp of stop.approach ?? []) {
        if (wp.distanceTo(here) > 2) {
            if (!(await Traversal.walkResilient(wp, { radius: 2, attempts: 2, timeoutMs: 45_000, log }))) {
                approachFailed = true;
                here = Game.tile() ?? here;
                break;
            }
            here = Game.tile() ?? here;
        }
    }
    // Why: an npc that wandered out of his house is talked to from where the account stands; the walk to his anchor went in by the door and back out on every try.
    if (!approachFailed && stop.anchor.distanceTo(here) > 1 && !besideNpc(stop.npc)) {
        await Traversal.walkResilient(stop.anchor, { radius: 1, attempts: 2, timeoutMs: 45_000, log });
        here = Game.tile() ?? here;
    }
    if (isUnderground(here) && isUnderground(stop.anchor) && stop.anchor.distanceTo(here) > 2 && stop.anchor.distanceTo(here) <= 20) {
        const back = hops.find(h => isUnderground(h.stand) === isUnderground(here!));
        if (back) {
            log(`trapped landing at (${here.x},${here.z}) — could not reach anchor, climbing back to re-roll`);
            if (back.stand.distanceTo(here) > 1) {
                await Traversal.walkResilient(back.stand, { radius: 1, attempts: 3, log });
            }
            await hopLadder(back, log);
        }
        return false;
    }
    if (approachFailed) {
        return false;
    }
    if (!npcNear() && stop.awayMs !== undefined && stop.anchor.distanceTo(here) <= stop.leash) {
        log(`${stop.npc} is away — waiting up to ${Math.round(stop.awayMs / 1000)}s at the stop`);
        await Execution.delayUntil(() => EventSignal.pending() || npcNear(), stop.awayMs);
    }
    return npcNear();
}

/** A page turn's worth of quiet; a scene that walks an npc about wants its stop to name more. */
const DIALOG_GAP_MS = 1500;

export async function afterDialogueAction(advanced: boolean, fallbackTicks: number): Promise<void> {
    if (advanced && (ChatDialog.canContinue() || ChatDialog.options().length > 0)) return;
    await Execution.delayTicks(fallbackTicks);
}

export async function driveDialog(prefer: string[], log: (m: string) => void, gapMs = DIALOG_GAP_MS): Promise<boolean> {
    for (let i = 0; i < 120; i++) {
        if (EventSignal.pending()) {
            return false;
        }
        if (!ChatDialog.isOpen() && !ChatDialog.canContinue()) {
            if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), gapMs))) {
                break;
            }
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        const opts = ChatDialog.options();
        if (opts.length > 0) {
            const pick = pickPreferred(opts, prefer);
            if (!pick) {
                log(`WARN: no preferred option in [${opts.join(' | ')}] — taking the last`);
            }
            await afterDialogueAction(await ChatDialog.chooseOption(pick ?? opts[opts.length - 1]), 2);
            continue;
        }
        await Execution.delayTicks(1);
    }
    return !ChatDialog.isOpen();
}

const DIALOGUE_OPEN_MS = 8000;

export async function openDialogue(npcName: string, log: (m: string) => void): Promise<boolean> {
    const dialogReady = (): boolean => ChatDialog.isOpen() || ChatDialog.canContinue();
    if (dialogReady()) {
        return true;
    }
    const find = (): Npc | null => Npcs.query().name(npcName).where(n => talkOp(n.actions()) !== null).nearest();
    const npc = await findSceneTarget(find);
    if (dialogReady()) return true;
    if (!npc) {
        log(`no '${npcName}' nearby to talk to`);
        return false;
    }
    // Why: an NPC who wandered behind a shut door is in the scene and inside the leash yet unreachable, so Reach opens the door.
    const status = await Reach.entityOp({
        find,
        op: talkOp(npc.actions())!,
        expect: dialogReady,
        openWhenUnreachable: true,
        expectMs: DIALOGUE_OPEN_MS,
        what: npcName,
        log
    });
    if (status !== 'done') {
        log(`'${npcName}' never opened a dialogue`);
        return false;
    }
    return true;
}

export async function talkThrough(npcName: string, prefer: string[], log: (m: string) => void, gapMs?: number): Promise<boolean> {
    if (!(await openDialogue(npcName, log))) {
        return false;
    }
    return driveDialog(prefer, log, gapMs);
}

// Why: guessing bites: several ogres offer "I have come to kill you" as the alternative.

/**
 * Like `talkThrough`, but abandons the dialogue instead of guessing when no preferred option matches.
 * @see docs/reference/quest-primitives.md
 */
export function talkStrict(npcName: string, prefer: string[], log: (m: string) => void): Promise<boolean> {
    return talkChoosingBy(npcName, [], prefer, log);
}

/**
 * Drive a dialogue whose correct option depends on what the NPC said.
 * @see docs/reference/quest-primitives.md
 */
export async function talkChoosingBy(
    npcName: string,
    rules: readonly LineRule[],
    prefer: string[],
    log: (m: string) => void
): Promise<boolean> {
    if (!(await openDialogue(npcName, log))) {
        return false;
    }
    let spoken: string[] = [];
    for (let i = 0; i < 120; i++) {
        if (EventSignal.pending()) {
            return false;
        }
        const opts = ChatDialog.options();
        // Why: the options page is itself made of text components, so capturing the NPC's line while an option list is up would overwrite the phrase the rules match against.
        if (opts.length === 0 && ChatDialog.isOpen()) {
            const texts = ChatDialog.texts();
            if (texts.length > 0) {
                spoken = texts;
            }
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (opts.length > 0) {
            const pick = pickByLine(spoken, opts, rules) ?? pickPreferred(opts, prefer);
            if (!pick) {
                log(`no rule or preference matched [${opts.join(' | ')}] after "${spoken.join(' ')}"`);
                return false;
            }
            await afterDialogueAction(await ChatDialog.chooseOption(pick), 2);
            continue;
        }
        if (!ChatDialog.isOpen()) {
            break;
        }
        await Execution.delayTicks(1);
    }
    return !ChatDialog.isOpen();
}
