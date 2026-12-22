import { customStep, waitStep } from '../../engine/questSteps.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import type Tile from '../../../../../geometry/Tile.js';
import { bankedId, heldId, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { promptLoc, settleScene, useOnLoc } from '../../exec/prompts.js';
import { KATRINE_HANDIN, KATRINE_JOIN, SOA_ID, SOA_LOC, SOA_TILE, TRAMP, inStoreGround, inWeaponStore } from './areas.js';
import { climb, enterBlackArmUpper, leaveBlackArmUpper, leaveWeaponStore, openContainer, walkAndTalk } from './hideout.js';
import { SOA_STAGE } from './journal.js';
import { modalSaid } from './state.js';

const WEAPONSMASTER_NPC = 643;
const KILL_MS = 90_000;
/** `opobj3,phoenix_crossbow` refuses inside 10 tiles of the Weaponsmaster, gang member or not. */
const MASTER_BLOCK = 10;

// Why: the cupboard's lines land as a main modal from `~objbox` / `~mesbox`; the door's "You unlock" is a plain mes and reaches the chat.
const CUPBOARD_BARE = /the cupboard is bare/i;
const UNLOCKED = /you unlock the door/i;

function weaponsmaster(): Npc | null {
    return Npcs.query().where(n => n.id === WEAPONSMASTER_NPC).nearest();
}

/** Unlock the store with the key use-on; plain Open always reports it locked. */
async function unlockStore(log: (m: string) => void): Promise<boolean> {
    if (inWeaponStore(Game.tile())) {
        return true;
    }
    const mark = GameMessages.mark();
    const inside = () => inStoreGround(Game.tile());
    if (inside()) {
        return true;
    }
    if (!(await useOnLoc(
        SOA_ID.STORE_KEY,
        { name: 'Door', near: SOA_TILE.STORE_DOOR, within: 4, id: SOA_LOC.STORE_DOOR },
        [],
        () => inside() || GameMessages.sawSince(mark, UNLOCKED),
        log
    ))) {
        log(`store door refused the key: ${GameMessages.since(mark).map(m => m.text).join(' · ')}`);
        return false;
    }
    await settleScene();
    return inside();
}

/** Not aggressive, so nothing happens until we attack; his respawn is 700 ticks, which covers both takes. */
async function clearWeaponsmaster(log: (m: string) => void): Promise<boolean> {
    const target = weaponsmaster();
    if (!target || target.distance() > MASTER_BLOCK) {
        return true;
    }
    Game.setCombatStyle('strength');
    if (!(await target.interact('Attack'))) {
        return false;
    }
    const deadline = performance.now() + KILL_MS;
    while (performance.now() < deadline) {
        await Sustain.run();
        if (EventSignal.pending()) {
            return false;
        }
        const live = weaponsmaster();
        if (!live || live.distance() > MASTER_BLOCK) {
            log('the Weaponsmaster is down');
            return true;
        }
        await Execution.delayTicks(1);
    }
    log(`the Weaponsmaster outlived ${KILL_MS / 1000}s of combat`);
    return false;
}

async function takeCrossbow(spawn: Tile, log: (m: string) => void): Promise<boolean> {
    const before = Inventory.countById(SOA_ID.CROSSBOW);
    // Why: the fight walks you off the take tile, so every take re-walks to its own spawn first.
    if (!(await Traversal.walkResilient(spawn, { radius: 1, attempts: 3, timeoutMs: 30_000, log }))) {
        return false;
    }
    const drop = GroundItems.query().where(g => g.id === SOA_ID.CROSSBOW).within(3).nearest();
    if (!drop) {
        log(`no crossbow on the floor at (${spawn.x},${spawn.z})`);
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    await Execution.delayUntil(() => Inventory.countById(SOA_ID.CROSSBOW) > before, 6000);
    return Inventory.countById(SOA_ID.CROSSBOW) > before;
}

export async function raidWeaponStore(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(SOA_ID.CROSSBOW) >= 2) {
        return leaveWeaponStore(log);
    }
    if (!inWeaponStore(Game.tile())) {
        if (!(await unlockStore(log))) {
            return false;
        }
        if (!(await climb(SOA_LOC.STORE_LADDER, 'Climb-up', SOA_TILE.STORE_LADDER, SOA_TILE.STORE_LADDER_TOP, log))) {
            return false;
        }
    }
    if (!(await clearWeaponsmaster(log))) {
        return false;
    }
    for (const spawn of [SOA_TILE.CROSSBOW_WEST, SOA_TILE.CROSSBOW_EAST]) {
        if (Inventory.countById(SOA_ID.CROSSBOW) >= 2) {
            break;
        }
        if (!(await takeCrossbow(spawn, log))) {
            // Why: one spawn may still be on its 100-tick respawn, so this is a retry.
            log(`crossbow at (${spawn.x},${spawn.z}) not taken this pass`);
        }
        await clearWeaponsmaster(log);
    }
    if (Inventory.countById(SOA_ID.CROSSBOW) < 2) {
        return false;
    }
    return leaveWeaponStore(log);
}

export async function takeBlackArmHalf(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(SOA_ID.SHIELD_BLACKARM) > 0) {
        await leaveBlackArmUpper(log);
        return true;
    }
    if (!(await enterBlackArmUpper(log))) {
        log('could not get through the gang door and up the stairs to the cupboard');
        return false;
    }
    // Why: the cupboard renders as 2 locs; on the open one Search is op2 and Shut is op1.
    if (!(await openContainer('Cupboard', SOA_LOC.CUPBOARD_SHUT, SOA_LOC.CUPBOARD_OPEN, SOA_TILE.CUPBOARD_STAND, log))) {
        await leaveBlackArmUpper(log);
        return false;
    }

    await promptLoc({
        name: 'Cupboard',
        op: 'Search',
        near: SOA_TILE.CUPBOARD_STAND,
        id: SOA_LOC.CUPBOARD_OPEN,
        within: 6,
        expect: () => Inventory.countById(SOA_ID.SHIELD_BLACKARM) > 0 || modalSaid(CUPBOARD_BARE)
    }, log);
    const bare = modalSaid(CUPBOARD_BARE);
    await Modals.close();

    if (Inventory.countById(SOA_ID.SHIELD_BLACKARM) === 0) {
        log(bare
            ? 'the cupboard is bare — a half is already held or banked, or the quest is complete'
            : 'the cupboard search landed nothing');
        await leaveBlackArmUpper(log);
        return false;
    }
    // Why: the half in the pack is the work; the next pass's early branch retries a failed climb down.
    if (!(await leaveBlackArmUpper(log))) {
        log('half taken, but the climb down did not land — retrying next pass');
    }
    return true;
}

// Why: every conversation goes through Reach; the shared `talk` step's `gotoNpc` approaches on a leash and its crossHops calls a stand 2 tiles off "arrived", which makes the Katrine hand-in flaky.
function say(stop: typeof TRAMP, name: string): QuestStep {
    return { kind: 'custom', name, run: log => walkAndTalk(stop, stop.prefer, log) };
}

export function blackarmStep(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage ?? SOA_STAGE.NOT_STARTED;

    switch (stage) {
        // Why: the Tramp sends on anyone who has not joined the Phoenix Gang, so a run that asked Reldo first starts here too.
        case SOA_STAGE.NOT_STARTED:
        case SOA_STAGE.TOLD_OF_BOOK:
        case SOA_STAGE.READ_BOOK:
        case SOA_STAGE.SENT_TO_BARAEK:
        case SOA_STAGE.FIND_STRAVEN:
            return say(TRAMP, 'ask the Tramp about the alley');

        case SOA_STAGE.TRAMP_TOLD:
            return say(KATRINE_JOIN, 'ask Katrine to join the Black Arm Gang');

        case SOA_STAGE.KATRINE_TASK:
            // Why: the store door is out of the nav graph, so a bot left inside after the raid has no route to Katrine and every path reads unreachable; leave first.
            if (inStoreGround(snap.tile) || inWeaponStore(snap.tile)) {
                return customStep('leave the weapon store', leaveWeaponStore);
            }
            if (heldId(snap, SOA_ID.CROSSBOW) >= 2) {
                return say(KATRINE_HANDIN, 'hand the crossbows to Katrine');
            }
            if (heldId(snap, SOA_ID.STORE_KEY) > 0) {
                return customStep('steal two crossbows from the weapon store', raidWeaponStore);
            }
            // Why: a key traded over on an earlier run gets banked with everything else, and an unread bank can still hold it.
            if (bankedId(snap, SOA_ID.STORE_KEY) > 0) {
                return { kind: 'withdraw', items: [{ name: 'Key', qty: 1, id: SOA_ID.STORE_KEY }] };
            }
            // Why: the store door yields only to phoenixkey2, which only Straven issues, so a keyless bot has to be given one.
            return { kind: 'wait', cooperative: true, reason: 'needs a Phoenix weapon-store key from a partner' };

        case SOA_STAGE.BLACKARM_JOINED:
            if (heldId(snap, SOA_ID.SHIELD_BLACKARM) > 0) {
                return { kind: 'wait', cooperative: true, reason: 'black arm half held — the other half is not this leg' };
            }
            // Why: `[oploc2,blackarmcupboardopen]` counts the bank, so a banked half leaves the cupboard bare for good.
            if (bankedId(snap, SOA_ID.SHIELD_BLACKARM) > 0) {
                return { kind: 'withdraw', items: [{ name: 'Broken shield', qty: 1, id: SOA_ID.SHIELD_BLACKARM }] };
            }
            return customStep('search the Black Arm cupboard', takeBlackArmHalf);

        default:
            return waitStep(`black arm leg has nothing for stage ${stage}`);
    }
}
