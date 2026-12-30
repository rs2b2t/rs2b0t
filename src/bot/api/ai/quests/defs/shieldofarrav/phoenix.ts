import { customStep, fightStep, waitStep } from '../../engine/questSteps.js';
import { CANT_REACH, GameMessages } from '../../../../chatbox/gameMessages.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { bankedId, heldId, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { earnQuestCoinsStep } from '../../exec/fundCoins.js';
import { promptLoc } from '../../exec/prompts.js';
import { BARAEK, RELDO, SOA_ID, SOA_LOC, SOA_TILE, STRAVEN_HANDIN, STRAVEN_JOIN } from './areas.js';
import { ArravConfig } from './config.js';
import { enterHideout, enterPhoenixInner, leaveHideout, openContainer, talkInHideout, talkUntil, walkAndTalk } from './hideout.js';
import { SOA_STAGE } from './journal.js';
import { liveItem, modalSaid } from './state.js';

/** Baraek wants 20; the float covers a death and a second attempt. */
const BRIBE_GP = 20;
const COIN_FLOAT = 500;

const JONNY_NPC = 645;
const KILL_MS = 60_000;
const WALK_MS = 120_000;

// Why: the chest lines land as a main modal from `~objbox` / `~mesbox`, so they never reach the chat.
const CHEST_EMPTY = /the chest is empty/i;

/** Check the bookcase and continue its line and mesbox before waiting for the book. */
export async function takeBook(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(SOA_ID.BOOK) > 0) {
        return true;
    }
    const took = await promptLoc({
        name: 'Bookcase',
        op: 'Check',
        near: SOA_TILE.BOOKCASE,
        id: SOA_LOC.BOOKCASE,
        within: 6,
        expect: () => Inventory.countById(SOA_ID.BOOK) > 0,
        expectMs: 15_000
    }, log);
    await Modals.close();
    if (!took && Inventory.countById(SOA_ID.BOOK) === 0) {
        log('the quest bookcase gave up no book');
        return false;
    }
    return true;
}

export async function readBook(log: (m: string) => void): Promise<boolean> {
    const book = liveItem(SOA_ID.BOOK);
    if (!book) {
        log('no book in the pack to read');
        return false;
    }
    if (!(await book.interact('Read'))) {
        return false;
    }
    await Execution.delayUntilTicks(() => Modals.isOpen(), 3);
    await Modals.close();
    return true;
}

function jonny(): Npc | null {
    return Npcs.query().where(n => n.id === JONNY_NPC).nearest();
}

/** Jonny is level 2 and drops the report unconditionally; his respawn is 74 ticks, so a missed window retries. */
export async function killJonny(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(SOA_ID.REPORT) > 0) {
        return true;
    }
    const drop = GroundItems.query().where(g => g.id === SOA_ID.REPORT).within(12).nearest();
    if (drop) {
        const mark = GameMessages.mark();
        if (!(await drop.interact('Take'))) {
            return false;
        }
        await Execution.delayUntil(() => Inventory.countById(SOA_ID.REPORT) > 0 || GameMessages.sawSince(mark, CANT_REACH), 6000);
        return Inventory.countById(SOA_ID.REPORT) > 0;
    }

    const target = jonny();
    if (!target) {
        log('no Jonny the beard in the scene — walking to the Blue Moon Inn');
        return Traversal.walkResilient(SOA_TILE.JONNY, { radius: 3, attempts: 3, timeoutMs: WALK_MS, log });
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
        if (!jonny()) {
            log('Jonny the beard died');
            // Why: the report lands as a ground drop, and taking it is the next pass's work.
            return true;
        }
        await Execution.delayTicks(1);
    }
    log(`Jonny outlived ${KILL_MS / 1000}s of combat`);
    return false;
}

export async function joinPhoenixGang(log: (m: string) => void): Promise<boolean> {
    return talkInHideout(STRAVEN_JOIN, STRAVEN_JOIN.prefer, log);
}

/** Straven takes the report by dialogue and hands back the weapon-store key; that proves the join. */
export async function handInReport(log: (m: string) => void): Promise<boolean> {
    if (!(await talkInHideout(STRAVEN_HANDIN, [], log))) {
        return false;
    }
    return Inventory.countById(SOA_ID.REPORT) === 0;
}

export async function recoverStoreKey(log: (m: string) => void): Promise<boolean> {
    const held = (): boolean => Inventory.countById(SOA_ID.STORE_KEY) > 0;
    if (!held() && (!(await enterHideout(log)) || !(await talkUntil(STRAVEN_HANDIN, [], held, log)))) return false;
    return leaveHideout(log);
}

export async function takePhoenixHalf(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(SOA_ID.SHIELD_PHOENIX) > 0) {
        await leaveHideout(log);
        return true;
    }
    if (!(await enterPhoenixInner(log))) {
        log('could not get through the gang door to the chest');
        return false;
    }
    // Why: the chest renders as 2 locs and only the open one carries Search.
    if (!(await openContainer('Chest', SOA_LOC.CHEST_SHUT, SOA_LOC.CHEST_OPEN, SOA_TILE.CHEST_STAND, log))) {
        await leaveHideout(log);
        return false;
    }

    await promptLoc({
        name: 'Chest',
        op: 'Search',
        near: SOA_TILE.CHEST_STAND,
        id: SOA_LOC.CHEST_OPEN,
        within: 6,
        expect: () => Inventory.countById(SOA_ID.SHIELD_PHOENIX) > 0 || modalSaid(CHEST_EMPTY)
    }, log);
    const empty = modalSaid(CHEST_EMPTY);
    await Modals.close();

    if (Inventory.countById(SOA_ID.SHIELD_PHOENIX) === 0) {
        log(empty
            ? 'the chest is empty — a half is already held or banked, or the quest is complete'
            : 'the chest search landed nothing');
        await leaveHideout(log);
        return false;
    }
    // Why: the half in the pack is the work; the next pass's early branch retries a failed climb out, and failing here would throw away a half you're holding.
    if (!(await leaveHideout(log))) {
        log('half taken, but the climb back to the surface did not land — retrying next pass');
    }
    return true;
}

// Why: every conversation goes through Reach; the shared `talk` step's gotoNpc approaches on a leash and calls a stand 2 tiles off "arrived".
function say(stop: typeof RELDO, name: string): QuestStep {
    return { kind: 'custom', name, run: log => walkAndTalk(stop, stop.prefer, log) };
}

/** The half, and the key a partner is owed, when the last bank read holds them and the pack does not. */
function bankedRecovery(snap: QuestSnapshot): { name: string; qty: number; id: number }[] {
    const out: { name: string; qty: number; id: number }[] = [];
    if (heldId(snap, SOA_ID.SHIELD_PHOENIX) === 0 && bankedId(snap, SOA_ID.SHIELD_PHOENIX) > 0) {
        out.push({ name: 'Broken shield', qty: 1, id: SOA_ID.SHIELD_PHOENIX });
    }
    const owed = ArravConfig.partner.trim().length > 0;
    if (owed && heldId(snap, SOA_ID.STORE_KEY) === 0 && bankedId(snap, SOA_ID.STORE_KEY) > 0) {
        out.push({ name: 'Key', qty: 1, id: SOA_ID.STORE_KEY });
    }
    return out;
}

export function phoenixStep(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage ?? SOA_STAGE.NOT_STARTED;
    const flags = snap.progress?.flags ?? new Set<string>();

    switch (stage) {
        case SOA_STAGE.NOT_STARTED:
            return say(RELDO, 'ask Reldo for a quest');

        case SOA_STAGE.TOLD_OF_BOOK:
            if (heldId(snap, SOA_ID.BOOK) > 0) {
                return customStep('read The Shield of Arrav', readBook);
            }
            // Why: 9 other Bookcase locs stand within 4 tiles, and only this one carries Check.
            return customStep('check the palace bookcase', takeBook);

        case SOA_STAGE.READ_BOOK:
            return say(RELDO, 'ask Reldo for a quest');

        case SOA_STAGE.SENT_TO_BARAEK:
            if (heldId(snap, SOA_ID.COINS) < BRIBE_GP) {
                if (!snap.bankKnown) {
                    return { kind: 'scanBank' };
                }
                return heldId(snap, SOA_ID.COINS) + snap.bankCoins >= BRIBE_GP
                    ? { kind: 'withdraw', items: [{ name: 'Coins', qty: Math.min(COIN_FLOAT, snap.bankCoins), id: SOA_ID.COINS }] }
                    : earnQuestCoinsStep(BRIBE_GP, 'Shield of Arrav');
            }
            return say(BARAEK, 'bribe Baraek for the hideout');

        // Why: Straven lives in a sealed underground pocket, and the shared hop walks to a stand 2 tiles off, calls it arrived, and never climbs.
        case SOA_STAGE.FIND_STRAVEN:
            return customStep('offer Straven your services', joinPhoenixGang);

        case SOA_STAGE.KILL_JONNY:
            if (heldId(snap, SOA_ID.REPORT) > 0 || flags.has('report-held')) {
                return customStep('hand the report to Straven', handInReport);
            }
            return fightStep('kill Jonny the beard for the report', killJonny);

        case SOA_STAGE.PHOENIX_JOINED: {
            // Why: `[oploc1,phoenixopenchest]` and `~obj_gettotal` both count the bank, so a banked half or key is never re-issued and only a withdraw gets it back.
            // Why: the guard reads the pack, so a stale bank read can't make this and a deposit undo each other.
            const recover = bankedRecovery(snap);
            if (recover.length > 0) {
                return { kind: 'withdraw', items: recover };
            }
            if (heldId(snap, SOA_ID.SHIELD_PHOENIX) > 0) {
                return { kind: 'wait', cooperative: true, reason: 'phoenix half held — the other half is not this leg' };
            }
            return customStep('search the Phoenix hideout chest', takePhoenixHalf);
        }

        default:
            return waitStep(`phoenix leg has nothing for stage ${stage}`);
    }
}
