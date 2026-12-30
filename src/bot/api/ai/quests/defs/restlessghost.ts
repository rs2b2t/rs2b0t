import { customStep, journalStep, talkTo } from '../engine/questSteps.js';
import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { findSceneTarget } from '../../../walking/Reach.js';
import Tile from '../../../../geometry/Tile.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { talkThrough, walkWithHops, type NpcStop } from '../exec/primitives.js';
import { bankedId, type QuestModule, type QuestSnapshot, type QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';
import { WIZARD_HOPS } from './runemysteries.js';

const AMULET = 'Ghostspeak amulet';
const AMULET_ID = 552;
const SKULL = 'Skull';
const SKULL_ID = 553;
const DRAYNOR_BANK = new Tile(3093, 3243, 0);

const AERECK: NpcStop = { npc: 'Father Aereck', anchor: new Tile(3244, 3206, 0), leash: 6, prefer: ["I'm looking for a quest!"] };
const URHNEY: NpcStop = {
    npc: 'Father Urhney', anchor: new Tile(3235, 3154, 0), leash: 6,
    prefer: ['Father Aereck sent me to talk to you.', "He's got a ghost haunting his graveyard.", "I've lost the amulet."]
};
const GHOST_PREFER = ['Yep, now tell me what the problem is.'];
const COFFIN_STAND = new Tile(3250, 3193, 0);
const SKULL_TILE = new Tile(3120, 9565, 0);

async function ensureCoffinOpen(_log: (m: string) => void): Promise<void> {
    const shut = Locs.query().name('Coffin').action('Open').within(6).nearest();
    if (shut) {
        await shut.interact('Open');
        await Execution.delayTicks(2);
    }
}

const findGhost = () => Npcs.query().name('Restless ghost').within(8).nearest();

// Why: the server only calls the ghost when the lid opens or the coffin is searched, and it leaves after a minute while the lid stays up.

/** Search a coffin that is already open, which brings the ghost back. */
async function callGhost(): Promise<void> {
    const coffin = Locs.query().name('Coffin').action('Search').within(6).nearest();
    if (!coffin || !(await coffin.interact('Search'))) {
        return;
    }
    await Execution.delayUntil(() => findGhost() !== null, 3000);
    await Execution.delayUntil(() => Modals.isOpen(), 1200);
    await Modals.closeIfOpen();
}

async function grabSkull(log: (m: string) => void): Promise<boolean> {
    for (let cycle = 0; cycle < 10; cycle++) {
        const skull = GroundItems.query().name(SKULL).within(10).nearest();
        if (skull) {
            await skull.interact('Take');
            if (await Execution.delayUntil(() => Inventory.contains(SKULL), 8000)) {
                return true;
            }
            log('lost the skull to another quester — waiting for it to respawn');
        } else {
            log('altar skull already taken — waiting for the shared spawn to respawn');
        }
        await Execution.delayUntil(() => !!GroundItems.query().name(SKULL).within(10).nearest(), 70000);
    }
    log('altar skull never returned — re-entering to re-check the ghost trip');
    return false;
}

async function ghostAndSkull(log: (m: string) => void): Promise<boolean> {
    if (!(await walkWithHops(COFFIN_STAND, 2, WIZARD_HOPS, log))) {
        return false;
    }
    const ghost = findGhost;
    if (!ghost()) await callGhost();
    if (!ghost()) {
        const coffin = await findSceneTarget(() => Locs.query().name('Coffin').within(6).nearest());
        if (!coffin) return false;
        // Why: The ghost can despawn before the coffin resets. Closing it also summons the ghost.
        const action = coffin.actions().find(op => op === 'Open' || op === 'Close');
        if (!action || !(await coffin.interact(action))) return false;
        if (!(await findSceneTarget(ghost, 5))) {
            log(`no ghost after ${action} on the coffin`);
            return false;
        }
    }
    if (!(await talkThrough('Restless ghost', GHOST_PREFER, log))) {
        return false;
    }
    if (!(await walkWithHops(SKULL_TILE, 2, WIZARD_HOPS, log))) {
        return false;
    }
    return grabSkull(log);
}

async function returnSkull(log: (m: string) => void): Promise<boolean> {
    if (!(await walkWithHops(COFFIN_STAND, 2, WIZARD_HOPS, log))) {
        return false;
    }
    await ensureCoffinOpen(log);
    const coffin = Locs.query().name('Coffin').within(6).nearest();
    const skull = Inventory.first(SKULL);
    if (!coffin || !skull) {
        return false;
    }
    if (!(await skull.useOn(coffin))) {
        return false;
    }
    return Execution.delayUntil(() => !Inventory.contains(SKULL), 8000);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkTo(AERECK); }
    if (snap.inv.has('skull')) { return customStep('return skull', returnSkull); }
    const amuletLower = AMULET.toLowerCase();
    if (!snap.inv.has(amuletLower) && !snap.worn.has(amuletLower)) {
        if (!snap.bankKnown) return { kind: 'scanBank', bank: DRAYNOR_BANK };
        if (bankedId(snap, AMULET_ID) > 0) {
            return { kind: 'withdraw', items: [{ name: AMULET, id: AMULET_ID, qty: 1 }], bank: DRAYNOR_BANK };
        }
        return talkTo(URHNEY);
    }
    if (!snap.worn.has(amuletLower)) {
        return { kind: 'equip', item: AMULET };
    }
    return customStep('ghost + skull', ghostAndSkull);
}

export const restlessghost: QuestModule = {
    record: questRecord('priest'),
    travelArea: tile => SKULL_TILE.distanceTo(tile) <= 3 ? 'skull' : 'unknown',
    bank: DRAYNOR_BANK,
    tools: ['ghostspeak amulet', 'skull'],
    // Why: the altar hands out no second skull while one is in the bank.
    toolIds: [SKULL_ID],
    hops: WIZARD_HOPS,
    decide
};
