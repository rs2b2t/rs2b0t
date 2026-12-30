// docs/reference/quest-primitives.md
import { reader } from '../../../../adapter/ClientAdapter.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../locs/Locs.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { Reach } from '../../../walking/Reach.js';
import { Traversal } from '../../../walking/Traversal.js';
import type Tile from '../../../../geometry/Tile.js';
import type { JungleHerb } from '../data/jungleHerbs.js';
import { talkStrict, type NpcStop } from './primitives.js';
import { driveChoice, heldId, promptLoc, settleScene } from './prompts.js';

const CLIMB_MS = 12_000;
const WALK_MS = 120_000;

// Why: the scene keeps the shut id for a tick after the Open lands, so one check calls a successful open a failure.

/** Open a shut container and wait for its open twin to appear in the scene. */
export async function openContainer(
    name: string,
    shutId: number,
    openId: number,
    stand: Tile,
    log: (m: string) => void
): Promise<boolean> {
    const open = () => Locs.query().within(6).where(l => l.id === openId).nearest();
    for (let attempt = 0; attempt < 3; attempt++) {
        if (open()) {
            return true;
        }
        await promptLoc({
            name,
            op: 'Open',
            near: stand,
            id: shutId,
            within: 6,
            expect: () => open() !== null
        }, log);
        await settleScene();
    }
    if (open()) {
        return true;
    }
    log(`the shut ${name.toLowerCase()} (${shutId}) never became ${openId}`);
    return false;
}

/** Climb a loc that changes level, proven by the arrival level. */
export async function climb(
    locId: number,
    op: string,
    stand: Tile,
    arrive: Tile,
    log: (m: string) => void
): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === arrive.level) {
        return true;
    }
    if (!(await Traversal.walkResilient(stand, { radius: 1, attempts: 3, timeoutMs: WALK_MS, log }))) {
        return false;
    }
    const loc = Locs.query().action(op).within(4).where(l => l.id === locId).nearest();
    if (!loc) {
        log(`no loc ${locId} offering '${op}' near (${stand.x},${stand.z})`);
        return false;
    }
    if (!(await loc.interact(op))) {
        log(`loc ${locId} refused '${op}'`);
        return false;
    }
    await Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && t.level === arrive.level;
    }, CLIMB_MS);
    await settleScene();
    if (Game.tile()?.level === arrive.level) {
        return true;
    }
    log(`'${op}' on loc ${locId} never reached level ${arrive.level}`);
    return false;
}

// Why: `talkThrough` never walks, and `gotoNpc`'s shared hop calls a stand 2 tiles off "arrived" without moving.

/** Walk to a stop and drive its dialogue. */
export async function walkAndTalk(
    stop: NpcStop,
    prefer: readonly string[],
    log: (m: string) => void
): Promise<boolean> {
    const here = Game.tile();
    if (!here || stop.anchor.distanceTo(here) > stop.leash || here.level !== stop.anchor.level) {
        await Traversal.walkResilient(stop.anchor, { radius: 2, attempts: 3, timeoutMs: WALK_MS, log });
    }
    const status = await Reach.npcDialog({ name: stop.npc, near: stop.anchor, log });
    if (status !== 'done') {
        log(`could not open a dialogue with ${stop.npc} (${status})`);
        return false;
    }
    return driveChoice([...prefer], log);
}

// Why: `opheldu` is declared on one item of a pair and the client can't tell which, so a one-direction combine fails on half the recipes.

/** Use one carried item on another and wait for the product, trying both directions. */
export async function combineById(
    aId: number,
    bId: number,
    productId: number,
    log: (m: string) => void
): Promise<boolean> {
    if (heldId(productId) > 0) {
        return true;
    }
    for (const [useId, ontoId] of [[aId, bId], [bId, aId]]) {
        const source = Inventory.first(useId);
        const target = Inventory.first(ontoId);
        if (!source || !target) {
            log(`cannot combine ${aId} with ${bId} — one of them is not in the pack`);
            return false;
        }
        if (await source.useOn(target)) {
            if (await Execution.delayUntil(() => heldId(productId) > 0, 8_000)) {
                return true;
            }
        }
    }
    log(`combining ${aId} with ${bId} produced no ${productId}`);
    return false;
}

// Why: a conversation that signs off with `~mesbox` leaves a main modal up, and it silently swallows the next leg's player, npc or trade click.

/** Walk to a stop, drive its dialogue, and clear whatever modal it signed off with. */
export async function talkAndClose(
    stop: NpcStop,
    prefer: readonly string[],
    log: (m: string) => void
): Promise<boolean> {
    const ok = await walkAndTalk(stop, prefer, log);
    if (reader.modals().main !== -1) {
        await Modals.close();
    }
    return ok;
}

// Why: `~mesbox` and `~objbox` build a main modal no dialogue driver can see, and the curator and the king both use them mid-conversation, so a chat-only driver stalls on the first one.

/** Drive a conversation that mixes chat with mesboxes, until the goal lands. */
export async function talkUntil(
    stop: NpcStop,
    prefer: readonly string[],
    expect: () => boolean,
    log: (m: string) => void,
    ms = 45_000
): Promise<boolean> {
    if (expect()) {
        return true;
    }
    await walkAndTalk(stop, prefer, log);
    const deadline = performance.now() + ms;
    while (performance.now() < deadline && !expect()) {
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            await driveChoice([...prefer], log);
            continue;
        }
        if (reader.modals().main !== -1) {
            if (!(await Modals.close())) await Execution.delayTicks(1);
            continue;
        }
        await Execution.delayTicks(1);
    }
    // Why: the closing mesbox stays up after the goal lands, and a main modal blocks the next leg's player interaction.
    if (reader.modals().main !== -1) {
        await Modals.close();
    }
    if (!expect()) {
        log(`${stop.npc} conversation ended without the expected result`);
    }
    return expect();
}

export function identifyHerb(herb: JungleHerb): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        if (heldId(herb.id) > 0) {
            return true;
        }
        const unid = Inventory.first(herb.unidId);
        if (!unid) {
            log(`no unidentified ${herb.name} in the pack`);
            return false;
        }
        if (!(await unid.interact('Identify'))) {
            return false;
        }
        return Execution.delayUntil(() => heldId(herb.id) > 0, 6000);
    };
}

export function locById(ids: readonly number[] | number, op: string | null, within = 10): Loc | null {
    const wanted = new Set(typeof ids === 'number' ? [ids] : ids);
    const base = Locs.query().where(loc => wanted.has(loc.id));
    return (op === null ? base : base.action(op)).within(within).nearest();
}

export async function walkTo(to: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === to.level && to.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(to, { radius, attempts: 3, timeoutMs: 180_000, log });
}

export async function talkAt(
    npc: string,
    near: Tile,
    prefer: string[],
    log: (m: string) => void,
    radius = 2
): Promise<boolean> {
    if (!(await walkTo(near, radius, log))) {
        return false;
    }
    await settleScene();
    if ((await Reach.npcDialog({ name: npc, near, log })) !== 'done') {
        log(`no dialogue with ${npc} near (${near.x},${near.z})`);
        return false;
    }
    return talkStrict(npc, prefer, log);
}

export async function wearAvailable(
    names: readonly string[],
    log: (m: string) => void,
    unwearable?: Set<string>,
    delayTicks = 0
): Promise<boolean> {
    for (const name of names) {
        if (Equipment.contains(name)) continue;
        if (!(await Equipment.equip(name))) {
            log(`cannot wear ${name}, moving on without it`);
            unwearable?.add(name.toLowerCase());
        }
        if (delayTicks) await Execution.delayTicks(delayTicks);
    }
    return true;
}
