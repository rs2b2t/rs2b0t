import { customStep, journalStep, talkTo } from '../engine/questSteps.js';
import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs, type Loc } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { findSceneTarget } from '../../../walking/Reach.js';
import Tile from '../../../../geometry/Tile.js';
import { talkThrough, walkWithHops, type NpcStop } from '../exec/primitives.js';
import { driveUntil } from '../exec/prompts.js';
import { bankedId, type QuestModule, type QuestSnapshot, type QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';
import { WIZARD_HOPS } from './runemysteries.js';

const AMULET = 'Ghostspeak amulet';
const AMULET_ID = 552;
const SKULL = 'Skull';
const DRAYNOR_BANK = new Tile(3093, 3243, 0);

const AERECK: NpcStop = { npc: 'Father Aereck', anchor: new Tile(3244, 3206, 0), leash: 6, prefer: ["I'm looking for a quest!"] };
const URHNEY: NpcStop = {
    npc: 'Father Urhney', anchor: new Tile(3235, 3154, 0), leash: 6,
    prefer: ['Father Aereck sent me to talk to you.', "He's got a ghost haunting his graveyard.", "I've lost the amulet."]
};
const GHOST_PREFER = ['Yep, now tell me what the problem is.'];
const COFFIN_STAND = new Tile(3250, 3193, 0);
const SKULL_TILE = new Tile(3120, 9565, 0);

/** Longest the lid takes: the walk up to it, the animation and the swapped loc. */
const LID_MS = 5000;

const coffin = (op: 'Open' | 'Close'): Loc | null => Locs.query().name('Coffin').action(op).within(6).nearest();

// Why: `[oploc1,shutghostcoffin]` waits out the walk and the animation before it swaps the loc, and a skull used on the shut lid gets "Maybe I should open it first." and stays in the pack.

/** Open the coffin; true once the open one stands there. */
async function ensureCoffinOpen(): Promise<boolean> {
    const shut = coffin('Open');
    if (shut && !(await shut.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => coffin('Close') !== null, LID_MS);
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
    const ghost = () => Npcs.query().name('Restless ghost').within(8).nearest();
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
    if (!(await ensureCoffinOpen())) {
        log('the coffin did not open, trying again');
        return false;
    }
    const open = coffin('Close');
    const skull = Inventory.first(SKULL);
    if (!open || !skull) {
        return false;
    }
    if (!(await skull.useOn(open))) {
        return false;
    }
    // Why: the script takes the skull only once "You put the skull in the coffin." is clicked away.
    return driveUntil(() => !Inventory.contains(SKULL), [], log, 8000);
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
    hops: WIZARD_HOPS,
    decide
};
