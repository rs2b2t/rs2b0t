import { customStep, journalStep, talkTo, waitStep } from '../engine/questSteps.js';
import { normalizeJournal as normalize } from '../journalText.js';
// docs/QUESTS.md
import { DirectNavigator } from '../../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../geometry/Tile.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Locs } from '../../../locs/Locs.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { Npcs, type Npc } from '../../../npcs/Npcs.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Traversal } from '../../../walking/Traversal.js';
import { questRecord } from '../data/quests.js';
import type { QuestModule, QuestProgress, QuestSnapshot, QuestStep } from '../engine/types.js';
import { gotoNpc, talkStrict, talkThrough, type NpcStop } from '../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId, settleScene } from '../exec/prompts.js';
import { gatherMilk } from './cooksassistant.js';

const QUEST = "Gertrude's Cat";

/** `%fluffs`. */
export const FLUFFS_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    PAID_BOY: 2,
    GAVE_MILK: 3,
    GAVE_SARDINE: 4,
    RESCUED: 5,
    COMPLETE: 6
} as const;

export const FLUFFS_OBJ = {
    doogleLeaves: 1573,
    rawSardine: 327,
    seasonedSardine: 1552,
    bucketOfMilk: 1927,
    kitten: 1554
} as const;

/** Fluffs herself, and the 6 crates that might hold her kitten. */
const CAT_NPC = 759;
const CRATE_NPC = 767;

const BOY_PAYMENT = 100;
/** Enough for the boy plus the sardine, with change. */
const COIN_TOPUP = 1000;
const SARDINE_GP = 100;

const BANK = new Tile(3185, 3440, 0);

const GERTRUDE: NpcStop = {
    npc: 'Gertrude',
    anchor: new Tile(3151, 3410, 0),
    leash: 8,
    prefer: ['Well, I suppose I could']
};

const MARKET = new Tile(3221, 3434, 0);
// Why: option 2 buys the location; option 1 threatens the boy and option 3 walks away, and both end the dialogue with nothing learnt.
const PAY_PREFER = ['What will make you tell me?', "I'll pay"];

const DOOGLE_WOODS = new Tile(3153, 3400, 0);
const SARDINE_SHOP = { npc: 'Gerrant', anchor: new Tile(3016, 3223, 0) };

const YARD_ENTRY = new Tile(3305, 3496, 0);
const LADDER_BASE = new Tile(3310, 3509, 0);
const LADDER_TOP = new Tile(3310, 3509, 1);
const CAT_STAND = new Tile(3306, 3512, 1);

// Why: the server routes here from every crate, the ladder and the fence; aim anywhere else from beside a crate and the walk is silently refused.

/** The yard's hub: every leg inside it starts and ends here. */
const YARD_HUB = new Tile(3305, 3504, 0);

// Why: the 6th crate sits in the corner behind the shed and the route is long enough that the server's finder gives up 9 tiles short with no refusal.
// Why: it's searched first since the walk in only works from the open ground by the fence.

/** Waypoints into and out of that corner, each short enough for the server to route in one go. */
const NW_CORNER_IN: Tile[] = [YARD_HUB, new Tile(3304, 3511, 0), new Tile(3300, 3512, 0), new Tile(3298, 3513, 0)];
const NW_CORNER_OUT: Tile[] = [new Tile(3300, 3512, 0), new Tile(3304, 3511, 0), YARD_HUB];
/** The way south, through the hub. */
const YARD_EXIT: Tile[] = [YARD_HUB, YARD_ENTRY];

interface CrateStop {
    tile: Tile;
    /** Legs to walk before the Search, and back out afterwards. */
    approach?: { in: Tile[]; out: Tile[] };
}

/** `%fluffs_crate` picks one of these 6 at random when the sardine is eaten. */
const CRATES: CrateStop[] = [
    { tile: new Tile(3298, 3514, 0), approach: { in: NW_CORNER_IN, out: NW_CORNER_OUT } },
    { tile: new Tile(3307, 3507, 0) },
    { tile: new Tile(3311, 3511, 0) },
    { tile: new Tile(3303, 3506, 0) },
    { tile: new Tile(3305, 3500, 0) },
    { tile: new Tile(3310, 3499, 0) }
];

/** Search result message used to reject wrong crates without waiting for the kitten timeout. */
const FOUND_NOTHING = /you find nothing/i;

/** Long enough for the server to walk the yard's full width before the 4-tick search starts. */
const CRATE_SEARCH_MS = 30_000;
/** A repeated search starts beside the crate, so it only waits for the search itself. */
const CRATE_RETRY_MS = 8_000;
const CRATE_TRIES = 3;

// Why: talking freezes both boys beside the player, where their gap can stay 2 until the player moves.
const BROTHER_GAP = 3;

const PAY_ATTEMPTS = 6;
const SEASON_ATTEMPTS = 3;
const OFFER_ATTEMPTS = 3;
/** `p_delay(1) + p_delay(0) + p_delay(1) + p_delay(4)` in the hand-over, plus a tick of slack. */
const CUTSCENE_TICKS = 8;

// Why: the pages are cumulative, so test the newest sentence first.
export function parseGertrudesCatJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    const at = (stage: number): QuestProgress => ({ stage, flags: new Set() });
    if (text.includes('quest complete!')) {
        return at(FLUFFS_STAGE.COMPLETE);
    }
    if (text.includes('i gave fluffs her kitten back')) {
        return at(FLUFFS_STAGE.RESCUED);
    }
    if (text.includes('i gave the cat milk and sardines')) {
        return at(FLUFFS_STAGE.GAVE_SARDINE);
    }
    if (text.includes('i found the lost cat but it')) {
        return at(FLUFFS_STAGE.GAVE_MILK);
    }
    if (text.includes('go to their play area')) {
        return at(FLUFFS_STAGE.PAID_BOY);
    }
    if (text.includes('i accepted the challenge of finding')) {
        return at(FLUFFS_STAGE.STARTED);
    }
    if (text.includes('i can start this quest by talking to')) {
        return at(FLUFFS_STAGE.NOT_STARTED);
    }
    return undefined;
}

export async function readGertrudesCatProgress(): Promise<QuestProgress | undefined> {
    const status = Quests.status(QUEST);
    if (status === 'complete') {
        return { stage: FLUFFS_STAGE.COMPLETE, flags: new Set() };
    }
    if (status === 'notStarted') {
        return { stage: FLUFFS_STAGE.NOT_STARTED, flags: new Set() };
    }
    if (status !== 'inProgress') {
        return undefined;
    }
    const progress = parseGertrudesCatJournal(await Quests.journal(QUEST));
    await Modals.closeIfOpen();
    return progress;
}

function inYard(t: { x: number; z: number; level: number }): boolean {
    return t.level === 0 && t.x >= 3288 && t.x <= 3327 && t.z >= 3494 && t.z <= 3527;
}

// Why: the yard's inner walls make the walk south unplannable from where the crate legs end; the walker spent 5 repaths clicking the fence approach from 9 tiles away.
/** Walk back to the fence side, where a route out can be planned. */
async function leaveYard(log: (m: string) => void): Promise<boolean> {
    if (!(await climbDownToYard(log))) {
        return false;
    }
    return walkVia(YARD_EXIT, log);
}

/** Walk in through the broken fence, the yard's only way in. */
async function enterYard(log: (m: string) => void): Promise<boolean> {
    if (!(await climbDownToYard(log))) {
        return false;
    }
    const here = Game.tile();
    if (here && inYard(here)) {
        return true;
    }
    if (!(await Traversal.walkResilient(YARD_ENTRY, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    const landed = Game.tile();
    return landed !== null && inYard(landed);
}

/** Fluffs sits on the yard's raised walkway, which the baked graph has no edge onto. */
function onPlatform(): boolean {
    const here = Game.tile();
    return here !== null && here.level === LADDER_TOP.level && LADDER_TOP.distanceTo(here) <= 20;
}

async function climbToCat(log: (m: string) => void): Promise<boolean> {
    if (onPlatform()) {
        return true;
    }
    // Why: from outside the yard this is the fence route; from beside a crate it is the one leg the server will walk.
    if (!(await walkVia([YARD_HUB], log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(LADDER_BASE, { radius: 1, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const ladder = await findSceneTarget(() => Locs.query().name('Ladder').action('Climb-up').within(4).nearest());
    if (!ladder) {
        log(`gertrudescat: no ladder up to Fluffs at (${LADDER_BASE.x},${LADDER_BASE.z})`);
        return false;
    }
    if (!(await ladder.interact('Climb-up'))) {
        return false;
    }
    const up = await Execution.delayUntil(onPlatform, 10_000);
    if (up) {
        await settleScene();
    }
    return up;
}

async function climbDownToYard(log: (m: string) => void): Promise<boolean> {
    if (!onPlatform()) {
        return true;
    }
    if (!(await Traversal.walkResilient(LADDER_TOP, { radius: 1, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const ladder = Locs.query().name('Ladder').action('Climb-down').within(4).nearest();
    if (!ladder) {
        log(`gertrudescat: no ladder down off the platform at (${LADDER_TOP.x},${LADDER_TOP.z})`);
        return false;
    }
    if (!(await ladder.interact('Climb-down'))) {
        return false;
    }
    const down = await Execution.delayUntil(() => !onPlatform(), 10_000);
    if (down) {
        await settleScene();
    }
    return down;
}

// Why: Pick-up and Stroke both make Fluffs claw for 3 damage and give nothing, so every interaction here is a use-on.
function offerToCat(objId: number, what: string): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        const gone = (): boolean => heldId(objId) === 0;
        if (gone()) {
            return true;
        }
        if (!(await climbToCat(log))) {
            return false;
        }
        const findCat = (): Npc | null => Npcs.query().where(n => n.id === CAT_NPC).nearest();
        if (!findCat()) {
            await Traversal.walkResilient(CAT_STAND, { radius: 2, attempts: 2, timeoutMs: 30_000, log });
            await settleScene();
        }
        // Why: the first use lands while the ladder still has you delayed and the engine drops it, which looks the same as a refusal.
        for (let attempt = 0; attempt < OFFER_ATTEMPTS && !gone(); attempt++) {
            const cat = findCat();
            const held = Inventory.items().find(item => item.id === objId);
            if (!cat || !held) {
                log(`gertrudescat: no Fluffs in reach, or no ${what} to offer her`);
                return false;
            }
            log(`gertrudescat: offering Fluffs the ${what}`);
            if (!(await held.useOn(cat))) {
                return false;
            }
            await driveUntil(gone, [], log, 12_000);
        }
        if (!gone()) {
            return false;
        }
        await settleCutscene(log);
        return true;
    };
}

// Why: the kitten leaves the pack 6 ticks before the hand-over cutscene ends, so a pack watch returns while Fluffs is still walking home.
// Why: holding the closing mesbox blocks all movement; the walker spent 100s clicking 3 tiles away.
async function settleCutscene(log: (m: string) => void): Promise<void> {
    await Execution.delayTicks(CUTSCENE_TICKS);
    await driveUntil(() => !ChatDialog.isOpen() && !ChatDialog.canContinue(), [], log, 15_000);
    await Modals.closeIfOpen();
}

// Why: which crate holds the kitten is a server-side coord the client never sees, so search them all.
// Why: the yard is one scene and every crate blocks its own tile, so Search is sent from wherever the bot stands and the server walks the rest.
async function searchCratesForKitten(log: (m: string) => void): Promise<boolean> {
    const found = (): boolean => heldId(FLUFFS_OBJ.kitten) > 0;
    if (found()) {
        return true;
    }
    if (!(await enterYard(log))) {
        return false;
    }
    for (const stop of CRATES) {
        if (await walkVia(stop.approach?.in ?? [], log)) {
            await searchCrate(stop.tile, found, log);
        }
        // Why: the corner is as hard to leave as to enter, and the next leg's walk assumes you're out.
        await walkVia(stop.approach?.out ?? [], log);
        if (found()) {
            return true;
        }
    }
    log('gertrudescat: none of the six crates held the kitten');
    return false;
}

// Why: inside the yard the planner and the server disagree, so the raw walk packet lets the server route a leg the planner gave up on.
async function walkVia(waypoints: readonly Tile[], log: (m: string) => void): Promise<boolean> {
    for (const wp of waypoints) {
        if (await Traversal.walkResilient(wp, { radius: 1, attempts: 2, timeoutMs: 45_000, log })) {
            continue;
        }
        log(`gertrudescat: the planner gave up short of (${wp.x},${wp.z}) — walking there directly`);
        if (!(await DirectNavigator.walkTo(wp, 1, 12_000))) {
            return false;
        }
    }
    return true;
}

// Why: every search ends in the kitten or "You find nothing.", so a crate that gave neither was never searched, and passing over the right one costs a second round of the yard.
async function searchCrate(spot: Tile, found: () => boolean, log: (m: string) => void): Promise<void> {
    for (let attempt = 0; attempt < CRATE_TRIES && !EventSignal.pending(); attempt++) {
        const crate = Npcs.query().where(n => n.id === CRATE_NPC).withinOf(spot, 0).nearest();
        if (!crate) {
            log(`gertrudescat: no crate standing at (${spot.x},${spot.z})`);
            return;
        }
        log(`gertrudescat: searching the crate at (${spot.x},${spot.z})`);
        const mark = GameMessages.mark();
        const answered = (): boolean => found() || GameMessages.sawSince(mark, FOUND_NOTHING);
        if (await crate.interact('Search')
            && await driveUntil(answered, [], log, attempt === 0 ? CRATE_SEARCH_MS : CRATE_RETRY_MS)) {
            return;
        }
        log(`gertrudescat: the crate at (${spot.x},${spot.z}) gave no answer`);
        await Execution.delayTicks(1);
    }
}

// Why: this runs the tick after Gerrant's shop closes, and a half-shut shop screen swallows the use with no refusal; the pack is untouched and the wait times out.
async function seasonSardine(log: (m: string) => void): Promise<boolean> {
    const seasoned = (): boolean => heldId(FLUFFS_OBJ.seasonedSardine) > 0;
    for (let attempt = 0; attempt < SEASON_ATTEMPTS && !seasoned(); attempt++) {
        await Modals.closeIfOpen();
        await Execution.delayTicks(1);
        const leaves = Inventory.items().find(item => item.id === FLUFFS_OBJ.doogleLeaves);
        const raw = Inventory.items().find(item => item.id === FLUFFS_OBJ.rawSardine);
        if (!leaves || !raw) {
            log('gertrudescat: no doogle leaves or no raw sardine to rub them over');
            return false;
        }
        if (!(await leaves.useOn(raw))) {
            return false;
        }
        // Why: "You rub the doogle leaves over the sardine." is a mesbox, and the seasoned sardine only lands once it is dismissed.
        await driveUntil(seasoned, [], log, 8000);
    }
    return seasoned();
}

async function reportToGertrude(log: (m: string) => void): Promise<boolean> {
    // Why: a resumed session can pick the quest up holding the hand-over's closing mesbox, and nothing walks until it is shut.
    await driveUntil(() => !ChatDialog.isOpen() && !ChatDialog.canContinue(), [], log, 5000);
    const here = Game.tile();
    if (onPlatform() || (here !== null && inYard(here))) {
        if (!(await leaveYard(log))) {
            return false;
        }
    }
    if (!(await gotoNpc(GERTRUDE, [], log))) {
        return false;
    }
    return talkThrough(GERTRUDE.npc, GERTRUDE.prefer, log);
}

async function payBrothers(log: (m: string) => void): Promise<boolean> {
    const paired = (): Npc | null => {
        const shilop = Npcs.query().name('Shilop').nearest();
        const wilough = Npcs.query().name('Wilough').nearest();
        if (!shilop || !wilough) {
            return null;
        }
        const from = shilop.networkTile();
        const to = wilough.networkTile();
        return from.distanceTo(to) <= BROTHER_GAP && Reachability.lineOfSight(from, to) ? shilop : null;
    };
    for (let attempt = 0; attempt < PAY_ATTEMPTS; attempt++) {
        if (!(await Traversal.walkResilient(MARKET, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) {
            return false;
        }
        await settleScene();
        if (!(await Execution.delayUntil(() => paired() !== null, 60_000))) {
            log('gertrudescat: Shilop and Wilough never wandered within earshot of each other');
            continue;
        }
        const before = Inventory.count('Coins');
        if (!(await talkStrict('Shilop', PAY_PREFER, log))) {
            continue;
        }
        // Why: the brothers drift apart mid-dialogue and that branch ends with no options, so only the payment proves the location was bought.
        if (await Execution.delayUntil(() => Inventory.count('Coins') <= before - BOY_PAYMENT, 5000)) {
            return true;
        }
        log('gertrudescat: the dialogue ended without paying');
    }
    return false;
}

/** Doogle leaves first: they grow behind Gertrude's house, and the sardine is a walk to Port Sarim. */
function gatherSeasonedSardine(snap: QuestSnapshot): QuestStep | null {
    if ((snap.invIds?.get(FLUFFS_OBJ.seasonedSardine) ?? 0) > 0) {
        return null;
    }
    if ((snap.invIds?.get(FLUFFS_OBJ.doogleLeaves) ?? 0) === 0) {
        return { kind: 'grabGround', item: 'Doogle leaves', anchor: DOOGLE_WOODS, waitIfMissing: true };
    }
    if ((snap.invIds?.get(FLUFFS_OBJ.rawSardine) ?? 0) === 0) {
        return { kind: 'buy', item: 'Raw sardine', qty: 1, shop: SARDINE_SHOP, estGp: SARDINE_GP };
    }
    return customStep('season the sardine with doogle leaves', seasonSardine);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkTo(GERTRUDE); }

    const progress = snap.progress;
    if (progress === undefined) { return waitStep(`${QUEST} journal stage unavailable`); }

    switch (progress.stage) {
        case FLUFFS_STAGE.STARTED: {
            if ((snap.inv.get('coins') ?? 0) < BOY_PAYMENT) {
                return { kind: 'withdraw', items: [{ name: 'Coins', qty: COIN_TOPUP }], bank: BANK };
            }
            return customStep('buy the play area out of Shilop', payBrothers);
        }
        // Why: the sardine's shop and herb are both on the way out on the milk leg; coming back for them is a second lap of the map.
        case FLUFFS_STAGE.PAID_BOY: {
            const sardine = gatherSeasonedSardine(snap);
            if (sardine !== null) { return sardine; }
            if (!snap.inv.has('bucket of milk')) { return gatherMilk(snap); }
            return customStep('give Fluffs the milk', offerToCat(FLUFFS_OBJ.bucketOfMilk, 'bucket of milk'));
        }
        case FLUFFS_STAGE.GAVE_MILK: {
            const sardine = gatherSeasonedSardine(snap);
            if (sardine !== null) { return sardine; }
            return customStep('give Fluffs the doogle sardine', offerToCat(FLUFFS_OBJ.seasonedSardine, 'seasoned sardine'));
        }
        case FLUFFS_STAGE.GAVE_SARDINE: {
            if ((snap.invIds?.get(FLUFFS_OBJ.kitten) ?? 0) === 0) {
                return customStep('search the crates for the kitten', searchCratesForKitten);
            }
            return customStep('give Fluffs her kitten', offerToCat(FLUFFS_OBJ.kitten, 'kitten'));
        }
        case FLUFFS_STAGE.RESCUED:
            return customStep('take the news back to Gertrude', reportToGertrude);
        default:
            return waitStep(`unexpected ${QUEST} stage ${progress.stage}`);
    }
}

export const gertrudescat: QuestModule = {
    record: questRecord('fluffs'),
    bank: BANK,
    // Why: nothing here fights, but the legs cross Port Sarim and the Lumbridge farms, and a death mid-quest costs the item chain.
    food: 4,
    // Why: the milk, herb and sardine are all consumed mid-quest, so the module fetches each on its leg and the provisioner doesn't refetch all 3 on every resume.
    tools: ['coins', 'bucket', 'doogle leaves', 'sardine', "fluffs' kitten"],
    readProgress: readGertrudesCatProgress,
    decide
};
