import { customStep, journalStep, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
import { NO_PROGRESS_WARN } from '../engine/watchdog.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Traversal } from '../../../walking/Traversal.js';
import Tile from '../../../../geometry/Tile.js';
import { earnQuestCoinsStep } from '../exec/fundCoins.js';
import type { NpcStop } from '../exec/primitives.js';
import { gotoNpc, talkThrough } from '../exec/primitives.js';
import { driveUntil } from '../exec/prompts.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';

const HETTY: NpcStop = {
    npc: 'Hetty',
    anchor: new Tile(2970, 3207, 0),
    leash: 6,
    prefer: ['I am in search of a quest.', 'Yes help me become one with my darker side.']
};
const CAULDRON = new Tile(2967, 3205, 0);
const RANGE = new Tile(2970, 3209, 0);
const RATS = new Tile(2956, 3203, 0);
// Why: the rats spawn inside the house west of Hetty's, whose door swings shut behind a visit, and one picked through the wall answers "I can't reach that!" forever.
const RAT_HOUSE = { minX: 2953, maxX: 2960, minZ: 3201, maxZ: 3205 };
const ONION_FIELD = new Tile(2950, 3251, 0);
const BETTY_SHOP = { npc: 'Betty', anchor: new Tile(3011, 3260, 0) };
const JATIX_SHOP = { npc: 'Jatix', anchor: new Tile(2899, 3427, 0) };
const WYDIN_SHOP = { npc: 'Wydin', anchor: new Tile(3014, 3204, 0) };
const DRAYNOR_BANK = new Tile(3093, 3243, 0);
// Why: Content @289 renamed the obj from "Rats tail" (274) to "Rat's tail"; name match is apostrophe-exact.
const RATS_TAIL = "Rat's tail";
const HETTY_QUEST = questRecord('hetty').name;

const INGREDIENTS = [RATS_TAIL.toLowerCase(), 'onion', 'eye of newt', 'burnt meat'];
/** The same 4 by id. */
const INGREDIENT_IDS = [300, 1957, 221, 2146];

/** Pure, so the rat pick and the walk share one box. */
export function inRatHouse(tile: { x: number; z: number; level: number } | null | undefined): boolean {
    return Boolean(tile) && tile!.level === 0
        && tile!.x >= RAT_HOUSE.minX && tile!.x <= RAT_HOUSE.maxX
        && tile!.z >= RAT_HOUSE.minZ && tile!.z <= RAT_HOUSE.maxZ;
}

function gpShort(snap: QuestSnapshot, estGp: number): number {
    return Math.max(0, estGp - (snap.inv.get('coins') ?? 0) - snap.bankCoins);
}

/** What the newt's eye or the beef costs at the most. */
const INGREDIENT_GP = 20;

/** The coins for one ingredient earned, or null with enough of them owned. */
function fundIngredient(snap: QuestSnapshot): QuestStep | null {
    if (gpShort(snap, INGREDIENT_GP) === 0) {
        return null;
    }
    return snap.bankKnown ? earnQuestCoinsStep(INGREDIENT_GP, HETTY_QUEST) : { kind: 'scanBank', bank: DRAYNOR_BANK };
}

function startedOr(snap: QuestSnapshot, step: QuestStep): QuestStep {
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (snap.journal === 'notStarted') {
        return talkTo(HETTY);
    }
    return step;
}

export const gatherOnion = (snap: QuestSnapshot): QuestStep =>
    startedOr(snap, { kind: 'pickLoc', loc: 'Onion', op: 'Pick', item: 'Onion', anchor: ONION_FIELD });

export const gatherEyeOfNewt = (snap: QuestSnapshot): QuestStep => {
    const stalled = snap.noProgress >= NO_PROGRESS_WARN && snap.tile && BETTY_SHOP.anchor.distanceTo(snap.tile) <= 3;
    const atJatix = snap.tile && JATIX_SHOP.anchor.distanceTo(snap.tile) <= 3;
    const shop = stalled || atJatix ? JATIX_SHOP : BETTY_SHOP;
    return startedOr(snap, fundIngredient(snap)
        ?? { kind: 'buy', item: 'Eye of newt', qty: 1, shop, estGp: INGREDIENT_GP });
};

export const gatherRatsTail = (snap: QuestSnapshot): QuestStep =>
    startedOr(snap, customStep('kill a rat for its tail', killRatGrabTail));

export const gatherBurntMeat = (snap: QuestSnapshot): QuestStep =>
    startedOr(snap, (snap.inv.has('cooked meat') || snap.inv.has('raw beef'))
        ? customStep('burn the meat on the range', burnMeat)
        : fundIngredient(snap) ?? { kind: 'buy', item: 'Raw beef', qty: 2, shop: WYDIN_SHOP, estGp: INGREDIENT_GP });

async function killRatGrabTail(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(RATS_TAIL)) {
        return true;
    }
    const drop = GroundItems.query().name(RATS_TAIL).within(8).nearest();
    if (drop) {
        log(`picking up the dropped ${RATS_TAIL}`);
        if (!(await drop.interact('Take'))) {
            return false;
        }
        return Execution.delayUntil(() => Inventory.contains(RATS_TAIL), 6000);
    }
    if (!inRatHouse(Game.tile())) {
        log('walking into the Rimmington rat house to get a tail');
        if (!(await Traversal.walkResilient(RATS, { radius: 1, attempts: 3, timeoutMs: 120_000, log })) || !inRatHouse(Game.tile())) {
            log('killRatGrabTail: could not get inside the rat house');
            return false;
        }
    }
    const rat = Npcs.query().name('Rat').action('Attack').where(n => !n.inCombat && inRatHouse(n.tile())).within(10).nearest();
    if (!rat) {
        log('killRatGrabTail: no free Rat inside the rat house, waiting on the respawn');
        await Execution.delayTicks(5);
        return false;
    }
    Game.setCombatStyle('strength');
    log('attacking a Rat for its tail');
    if (!(await rat.interact('Attack'))) {
        return false;
    }
    await Execution.delayUntil(
        () => GroundItems.query().name(RATS_TAIL).within(8).nearest() !== null || Npcs.query().name('Rat').within(1).nearest() === null,
        6000
    );
    return false;
}

async function burnMeat(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains('Burnt meat')) {
        return true;
    }
    if (!(await Traversal.walkResilient(RANGE, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    const oven = () => Locs.query().name('Range').where(l => l.tile().distanceTo(RANGE) <= 6).nearest();
    for (let n = 0; n < 12 && !Inventory.contains('Burnt meat'); n++) {
        if (ChatDialog.isMakeMenu()) {
            if (!(await ChatDialog.make('meat'))) {
                await ChatDialog.make();
            }
            await Execution.delayTicks(2);
            continue;
        }
        const meat = Inventory.first('Cooked meat') ?? Inventory.first('Raw beef');
        if (!meat) {
            return false;
        }
        const range = oven();
        if (!range) {
            return false;
        }
        const cookedBefore = Inventory.count('Cooked meat');
        const burntBefore = Inventory.count('Burnt meat');
        log(meat.name === 'Cooked meat' ? 'burning the cooked meat on the range' : 'cooking the raw beef on the range');
        if (!(await meat.useOn(range))) {
            await Execution.delayTicks(2);
            continue;
        }
        await Execution.delayUntil(
            () => ChatDialog.isMakeMenu() || Inventory.count('Burnt meat') > burntBefore || Inventory.count('Cooked meat') !== cookedBefore,
            6000
        );
    }
    return Inventory.contains('Burnt meat');
}

async function handInAndDrink(log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(HETTY, [], log))) {
        return false;
    }
    log('handing the four ingredients to Hetty');
    await talkThrough('Hetty', [], log);
    if (!(await Traversal.walkResilient(CAULDRON, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const cauldron = Locs.query().name('Cauldron').action('Drink From').within(8).nearest();
    if (!cauldron) {
        log('handInAndDrink: no Cauldron[Drink From] near Hetty — LIVE-VERIFY');
        return false;
    }
    log('drinking from the cauldron to finish the quest');
    if (!(await cauldron.interact('Drink From'))) {
        return false;
    }
    // Why: `hetty_quest_complete` is queued after the drink's `~mesbox` pause returns, so the box must be continued, not closed, for the quest to finish.
    await driveUntil(() => Quests.status(HETTY_QUEST) === 'complete', [], log, 12_000);
    return true;
}

function gatherFor(name: string, snap: QuestSnapshot): QuestStep {
    switch (name) {
        case 'onion': return gatherOnion(snap);
        case RATS_TAIL.toLowerCase(): return gatherRatsTail(snap);
        case 'eye of newt': return gatherEyeOfNewt(snap);
        case 'burnt meat': return gatherBurntMeat(snap);
        default: return waitStep(`no gatherer for ${name}`);
    }
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkTo(HETTY); }
    const need = INGREDIENTS.filter(i => !snap.inv.has(i));
    if (need.length === 0) {
        return customStep('hand in the ingredients and drink the potion', handInAndDrink);
    }
    return gatherFor(need[0], snap);
}

export const hetty: QuestModule = {
    record: questRecord('hetty'),
    travelArea: tile => {
        if (BETTY_SHOP.anchor.distanceTo(tile) <= 3) return 'betty';
        if (JATIX_SHOP.anchor.distanceTo(tile) <= 3) return 'jatix';
        return HETTY.anchor.distanceTo(tile) <= HETTY.leash ? 'hetty' : 'unknown';
    },
    bank: DRAYNOR_BANK,
    grind: ['Rat'],
    tools: ['coins', 'raw beef', 'cooked meat'],
    // Why: a rat drops no second tail while one is in the bank.
    toolIds: INGREDIENT_IDS,
    gather: {
        'onion': gatherOnion,
        [RATS_TAIL.toLowerCase()]: gatherRatsTail,
        'eye of newt': gatherEyeOfNewt,
        'burnt meat': gatherBurntMeat
    },
    decide
};
