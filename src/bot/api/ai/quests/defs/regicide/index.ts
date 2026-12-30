import { QUEST_FOOD_ITEMS, QUEST_RATIONS, carriedRations, rationLoadout } from '../../food.js';
import { questPickaxes } from '../../pickaxe.js';
import { dropProtected } from '../../engine/dropGuard.js';
import { BANK_SLOTS, ROOM_FOOD_FLOOR } from '../../engine/room.js';
import { customStep as custom, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { formatTile } from '../../engine/trace.js';
import { BOW_IDS, drawGear, meleeCarried, usableBows, wearGear } from '../upass/supplies.js';
import { UP_ITEM, inPassCavern, pastGridTile, upassArea } from '../upass/areas.js';
import {
    RG_ITEM,
    RG_MIXES,
    RG_TILE,
    banked,
    carried,
    countHeld,
    held,
    regicideArea,
    type RegicideArea,
    type RegicideItem
} from './areas.js';
import {
    catchRabbit,
    cookRabbit,
    distilNaphtha,
    fillTar,
    fuseBomb,
    grindQuicklime,
    grindSulphur,
    heatQuicklime,
    mixBomb,
    takeBarrel,
    takePot,
    takeSulphur,
    weaveCloth
} from './bomb.js';
import { feedLazyGuard, fireCatapult, meetArianwyn, reportToIorwerth, reportToLathas } from './finish.js';
import { managePack, type PackPlan } from './pack.js';
import { pocketAt, travelTirannwn } from './pockets.js';
import {
    askIorwerth,
    askTracker,
    briefFromLathas,
    enterCamp,
    followTracks,
    killSoldier,
    meetScouts,
    MESSENGER_WAIT_MS,
    shouldRetreat,
    takeSummons
} from './isafdar.js';
import { RG_FLAG, RG_STAGE, readRegicideProgress } from './journal.js';
import { bridgeGearPending, eastOfChasm, enterTirannwn, leaveTirannwn, onShelf } from './pass.js';
import { COAL_TARGET, FOOD_TARGET, KEEP_IDS, KIT, RETURN_KIT, STILL_FOOD, bowCarried, fromBank, kitShortfall, sourceCoal, sourceKit, type Supply } from './supplies.js';
import { pendantStep } from './pendant.js';

function flag(snap: QuestSnapshot, name: string): boolean {
    return snap.progress?.flags.has(name) ?? false;
}

// Why: Distillation and forest pickups need free slots; deposit only when removable items exist or the planner repeats a no-op bank step.
const SLOTS_NEEDED = 6;
const PASS_LEFTOVERS: readonly number[] = [UP_ITEM.HISTORY.id, UP_ITEM.ZAM_BOTTOM.id, UP_ITEM.ZAM_TOP.id, UP_ITEM.GAUNTLETS.id];

function makeKitRoom(snap: QuestSnapshot, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) return null;
    const full = snap.bankIds?.size === BANK_SLOTS;
    const junk = [...snap.invIds ?? []].some(([id, qty]) => qty > 0 && !KEEP_IDS.includes(id)
        && (!full || snap.bankIds?.has(id) || !PASS_LEFTOVERS.includes(id)));
    return junk ? { kind: 'deposit', keep: QUEST_RATIONS, keepIds: KEEP_IDS, fullBankKeep: PASS_LEFTOVERS, bank: RG_TILE.ARDOUGNE_BANK } : null;
}

/** Everything Tirannwn consumes, drawn and worn while a bank is still reachable. */
function outfit(snap: QuestSnapshot, area: RegicideArea): QuestStep | null {
    if (area !== 'mainland') {
        return null;
    }
    return makeKitRoom(snap, SLOTS_NEEDED) ?? wearGear(snap, 'weapon') ?? sourceKit(snap);
}

// Why: past the Arandar palisade there's one shop and no bank, and the way back in is the Underground Pass walked end to end, so a pack short of the kit stops on the mainland and says what's missing.
function readyForTirannwn(snap: QuestSnapshot, kit: readonly Supply[]): QuestStep | null {
    const missing = kitShortfall(snap, kit);
    // Why: The route crosses aggressive soldiers, elf warriors, and a grizzly bear with no equipment source beyond the gate.
    if (!meleeCarried(snap)) {
        missing.push('a melee weapon (the soldiers and the elf warriors), have none');
    }
    return missing.length === 0 ? null : waitStep(`not equipped for Tirannwn: ${missing.join('; ')}`);
}

// Why: the fire arrow is built inside the pass with Koftik's damp cloth in hand, and `make_clotharrow` tests `inv_itemspace` before it deletes the cloth. 2 spare slots is the cloth and the arrow it becomes; a pack that crosses full reads "You don't have space to do that." at the bridge with no bank within an hour's walk.
const FIRE_ARROW_SLOTS = 3;

// Why: the walk back is planned. `sourceKit` only adds, so a pack that finished the still crosses carrying leftover coal and food with no room for the fire arrow. The leftovers have to be banked on the way past, which a kit list can't say and a plan can.
const returnRun = (snap: QuestSnapshot): PackPlan => ({
    what: 'the walk back through the pass',
    allow: [...BOW_IDS],
    caps: [...RETURN_KIT.filter(supply => supply.item !== RG_ITEM.SHORTBOW && supply.item !== RG_ITEM.SHARK),
        ...rationLoadout(FOOD_TARGET, item => carried(snap, item) + banked(snap, item))],
    freeNeeded: FIRE_ARROW_SLOTS
});

const BRIDGE_ITEMS = [
    { id: 464, name: 'Strange fruit', action: 'Eat', keep: 0 },
    { id: 1971, name: 'Kebab', action: 'Eat', keep: 0 },
    { id: 1917, name: 'Beer', action: 'Drop', keep: 1 },
    { id: 2309, name: 'Bread', action: 'Eat', keep: ROOM_FOOD_FLOOR },
    { id: 1891, name: 'Cake', action: 'Drop', keep: ROOM_FOOD_FLOOR }
];

function bridgeRoom(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, UP_ITEM.LIT_ARROW) || held(snap, UP_ITEM.UNLIT_ARROW)) return null;
    const slots = Number(!held(snap, UP_ITEM.DAMP_CLOTH)) + Number(held(snap, UP_ITEM.BRONZE_ARROW) > 1);
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) return null;
    const armour = drawGear(snap, 'armour');
    if (armour) return armour;
    const spare = BRIDGE_ITEMS.find(item => held(snap, item) > item.keep
        && (item.action !== 'Drop' || dropProtected(item.id, 'regicide') === null));
    if (!spare) return waitStep(`need ${slots} free slot(s) for the bridge fire arrow`);
    return custom(`${spare.action.toLowerCase()} a ${spare.name.toLowerCase()} to make room for the fire arrow`, async () => {
        const free = Inventory.free();
        if (free >= slots) return true;
        if (Inventory.count(spare.id, 'unnoted') <= spare.keep) return false;
        if (!(await Inventory.first(spare.id, 'unnoted')?.interact(spare.action))) return false;
        return Execution.delayUntilTicks(() => Inventory.free() > free, 3);
    });
}

/** Into Tirannwn the only way it opens before the deed is done: the pass, and the Well of Voyage. */
function crossIn(snap: QuestSnapshot): QuestStep {
    const carryingBomb = held(snap, RG_ITEM.BARREL_FUSED) > 0 || held(snap, RG_ITEM.BARREL_LID) > 0;
    const kit = carryingBomb ? RETURN_KIT : KIT.filter(supply => supply.item !== RG_ITEM.BALL_OF_WOOL || !clothDone(snap));
    const area = regicideArea(snap.tile);
    // Why: shaped only on the mainland: from inside the pass a bank step aims the walk at Ardougne, the wrong side of every crossing already made.
    if (area === 'mainland') {
        const shaped = (carryingBomb ? managePack(snap, returnRun(snap)) : makeKitRoom(snap, 1))
            ?? wearGear(snap, 'weapon')
            ?? sourceKit(snap, kit);
        if (shaped) {
            return shaped;
        }
    }
    const pass = upassArea(snap.tile);
    const reachedMainCavern = area === 'voyage' || area === 'pit'
        || ['main', 'witch', 'temple', 'dwarves', 'kalrag', 'voyage'].includes(pass);
    const returningPastWell = (carryingBomb || snap.stage === RG_STAGE.SPOKEN_IORWERTH2) && (pass === 'area2'
        || (pass === 'area1' && pastGridTile(snap.tile) && onShelf(snap.tile ?? null)));
    const atBridge = pass === 'area1' && eastOfChasm(snap.tile ?? null);
    const pastBridge = reachedMainCavern || pass === 'area2' || pass === 'gridpit' || (pass === 'area1' && !atBridge);
    const required = kit.filter(({ item }) => {
        if (item === RG_ITEM.BRONZE_ARROW) return !pastBridge;
        if (item === RG_ITEM.SHARK) return !reachedMainCavern && !returningPastWell;
        return true;
    });
    return readyForTirannwn(snap, required)
        ?? (atBridge ? bridgeRoom(snap) : null)
        ?? custom('walk the Underground Pass to the Well of Voyage', enterTirannwn);
}

function inTirannwn(snap: QuestSnapshot, area: RegicideArea, step: QuestStep): QuestStep {
    return area === 'tirannwn' ? step : crossIn(snap);
}

// The bomb

/** True once the barrel is somewhere along the naphtha chain, so a second one is not fetched. */
function barrelInPlay(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.BARREL_TAR) > 0
        || held(snap, RG_ITEM.BARREL_NAPHTHA) > 0
        || countHeld(snap, RG_MIXES) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

function quicklimeDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.QUICKLIME_DUST) > 0
        || held(snap, RG_ITEM.MIX_QUICKLIME) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

function sulphurDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.SULPHUR_DUST) > 0
        || held(snap, RG_ITEM.MIX_SULPHUR) > 0
        || held(snap, RG_ITEM.BARREL_LID) > 0
        || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

function clothDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.CLOTH) > 0 || held(snap, RG_ITEM.BARREL_FUSED) > 0;
}

function rabbitDone(snap: QuestSnapshot): boolean {
    return held(snap, RG_ITEM.RAW_RABBIT) > 0 || held(snap, RG_ITEM.COOKED_RABBIT) > 0;
}

// Why: every raw ingredient is inside Tirannwn and the still that turns tar into naphtha is in Rimmington, so the gathering finishes in one pass through the forest; the way back in is the Underground Pass, and nobody wants to walk it twice for a forgotten ball of wool.

// Why: ordered by where each thing is: the loom, the barrel and the pot are in the elf camp, the tar and the sulphur in the old camp's swamp, and the quarry on the way out to the palisade. What the forest can't finish is left for the mainland leg.

/** True once the quarry is close enough that the generic mining step can walk the rest itself. */
function nearQuarry(tile: QuestSnapshot['tile']): boolean {
    return tile !== null && tile !== undefined
        && Math.max(Math.abs(tile.x - RG_TILE.QUARRY.x), Math.abs(tile.z - RG_TILE.QUARRY.z)) <= 12;
}

/** The next thing the forest still owes the bomb, or null once the pack can leave. */
function gatherLeg(snap: QuestSnapshot): QuestStep | null {
    if (!clothDone(snap)) {
        return custom('weave the balls of wool into cloth', weaveCloth);
    }
    if (!quicklimeDone(snap) && held(snap, RG_ITEM.POT) === 0) {
        return custom('take a pot from the elf camp', takePot);
    }
    if (!barrelInPlay(snap)) {
        return held(snap, RG_ITEM.BARREL) === 0
            ? custom('take an empty barrel from the elf camp', takeBarrel)
            : custom('fill the barrel from the coal-tar seep', fillTar);
    }
    if (!rabbitDone(snap)) {
        return custom('catch a rabbit for the catapult guard', catchRabbit);
    }
    if (!sulphurDone(snap)) {
        return held(snap, RG_ITEM.SULPHUR) === 0
            ? custom('break a lump off a sulphur formation', takeSulphur)
            : custom('grind the sulphur to dust', grindSulphur);
    }
    if (!quicklimeDone(snap) && held(snap, RG_ITEM.QUICKLIME) === 0 && held(snap, RG_ITEM.LIMESTONE) === 0) {
        // Why: the quarry is on the Arandar side of the palisade and `regicideArea` still calls that Tirannwn, so the gathering leg owns it, but the walk crosses a seam. A bare `mineRock` anchors a plain `walkResilient`, which from any forest pocket answers "no path to (2323,3269): unreachable" and mines nothing.
        if (nearQuarry(snap.tile)) return { kind: 'mineRock', rock: 'Limestone', item: RG_ITEM.LIMESTONE.name, qty: 1, anchor: RG_TILE.QUARRY };
        const step = custom('cross out to the Arandar quarry', log =>
            travelTirannwn(RG_TILE.QUARRY, 3, RG_STAGE.SPOKEN_IORWERTH2, log, { quarryRun: step }));
        return step;
    }
    return null;
}


// Why: the coal run carries the chain, the 2 tools that build it and a short food float. Coal doesn't stack, so the 12 the still burns want 12 slots free before the first swing, and the kit is 24 slots and leaves 4.
// Why: the room asked for is what's left to mine. Coal accumulates in the pack, so a plan still asking for 12 free once 6 are held parks a leg one swing from finishing: "needs 12 free slot(s) and the pack has 11".
const coalRun = (snap: QuestSnapshot): PackPlan => ({
    what: 'the coal run',
    allow: [
        RG_ITEM.BARREL_TAR.id, RG_ITEM.BARREL_NAPHTHA.id, RG_ITEM.CLOTH.id,
        RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id, RG_ITEM.POT.id,
        RG_ITEM.COOKED_RABBIT.id, ...questPickaxes.map(p => p.id), RG_ITEM.PESTLE.id, RG_ITEM.COAL.id
    ],
    caps: rationLoadout(STILL_FOOD, item => carried(snap, item) + banked(snap, item)),
    freeNeeded: Math.max(0, COAL_TARGET - carried(snap, RG_ITEM.COAL))
});

/** The chemistry the forest can't do: a furnace, a range, coal, and Rimmington's still. */
function mainlandLeg(snap: QuestSnapshot): QuestStep {
    if (held(snap, RG_ITEM.RAW_RABBIT) > 0) {
        return custom('cook the rabbit on the Ardougne range', cookRabbit);
    }
    if (!quicklimeDone(snap)) {
        if (held(snap, RG_ITEM.QUICKLIME) > 0) return custom('grind the quicklime into a pot', grindQuicklime);
        if (held(snap, RG_ITEM.LIMESTONE) > 0) return custom('burn the limestone to quicklime', heatQuicklime);
        return fromBank(snap, RG_ITEM.QUICKLIME_DUST, 1)
            ?? fromBank(snap, RG_ITEM.QUICKLIME, 1)
            ?? fromBank(snap, RG_ITEM.LIMESTONE, 1)
            ?? crossIn(snap);
    }
    if (held(snap, RG_ITEM.BARREL_LID) > 0 || held(snap, RG_ITEM.BARREL_FUSED) > 0) {
        return held(snap, RG_ITEM.BARREL_FUSED) > 0
            ? crossIn(snap)
            : custom('stuff the cloth through the barrel as a fuse', fuseBomb);
    }
    if (held(snap, RG_ITEM.BARREL_NAPHTHA) > 0 || countHeld(snap, RG_MIXES) > 0) {
        return custom('mix the powders into the naphtha', mixBomb);
    }
    if (!sulphurDone(snap)) {
        if (!rabbitDone(snap)) {
            return fromBank(snap, RG_ITEM.COOKED_RABBIT, 1) ?? fromBank(snap, RG_ITEM.RAW_RABBIT, 1) ?? crossIn(snap);
        }
        return fromBank(snap, RG_ITEM.SULPHUR_DUST, 1) ?? crossIn(snap);
    }
    if (carried(snap, RG_ITEM.COAL) < COAL_TARGET) {
        const shaped = managePack(snap, coalRun(snap));
        if (shaped) {
            return shaped;
        }
    }
    return sourceCoal(snap) ?? custom('distil the coal tar into naphtha', distilNaphtha);
}

function bombLeg(snap: QuestSnapshot, area: RegicideArea): QuestStep {
    if (held(snap, RG_ITEM.BARREL_FUSED) > 0) {
        if (area !== 'tirannwn') {
            return crossIn(snap);
        }
        // Why: `regicide_cross_over3` clears `^regicide_given_rabbit` whenever it's taken inside mapsquare 34_49 and the walk from the Isafdar entry to the catapult takes that crossing, so the rabbit is handed over beside the catapult, never before setting out.
        return held(snap, RG_ITEM.COOKED_RABBIT) > 0
            ? custom('give the cooked rabbit to the catapult guard', feedLazyGuard)
            : custom('fire the barrel bomb over the trees', fireCatapult);
    }
    if (area === 'tirannwn') {
        const gather = gatherLeg(snap);
        if (gather) {
            return gather;
        }
        return custom('leave Tirannwn through the Arandar palisade', log => leaveTirannwn(RG_TILE.ARDOUGNE_BANK, RG_STAGE.SPOKEN_IORWERTH2, log));
    }
    if (area === 'mainland') {
        return mainlandLeg(snap);
    }
    return crossIn(snap);
}

const EAT_BELOW = 0.7;

// Why: `killSoldier` breaks off hurt and without food, and the forest has no bank: an account that stays there waits for hitpoints that come back one a minute, then meets him again with nothing to eat.
// Why: judged on the line the quest eats at and not on the one he is left at, so the walk out is not given up half way for one more hitpoint.

/** Too hurt to meet the soldier with a pack that holds nothing to eat. */
const starved = (snap: QuestSnapshot): boolean => carriedRations(snap) === 0 && Skills.hpFraction() < EAT_BELOW;

function stageStep(snap: QuestSnapshot, area: RegicideArea, stage: number): QuestStep {
    if (area === 'pass' && bridgeGearPending()) return custom('restore gear after the bridge shot', enterTirannwn);
    const gear = drawGear(snap, 'weapon');
    if (gear) {
        return gear;
    }
    switch (stage) {
        case RG_STAGE.NOT_STARTED: {
            const step = custom("wait for the King's messenger", log => takeSummons(log, step.waitMs));
            step.waitMs = MESSENGER_WAIT_MS;
            step.timeoutReason = "King's messenger timed out. If the summons hasn't arrived, log back in after completing Underground Pass to start the messenger timer.";
            return outfit(snap, area) ?? step;
        }
        case RG_STAGE.RECEIVED_MESSAGE:
            return outfit(snap, area) ?? custom('take the commission from King Lathas', briefFromLathas);
        case RG_STAGE.SPOKEN_LATHAS:
            return outfit(snap, area)
                ?? inTirannwn(snap, area, custom('stand still for the elf scouts', meetScouts));
        case RG_STAGE.SPOKEN_SCOUTS:
            return inTirannwn(snap, area, custom('report to Lord Iorwerth', log => askIorwerth(stage, log)));
        case RG_STAGE.SPOKEN_IORWERTH:
            return inTirannwn(snap, area, custom('find the tracker at the old camp', log => askTracker(stage, log)));
        case RG_STAGE.SPOKEN_TRACKER:
            // Why: the tracker wants proof, and Iorwerth only hands the pendant over once he's been asked.
            return pendantStep(snap, area) ?? inTirannwn(
                snap,
                area,
                carried(snap, RG_ITEM.PENDANT) > 0 || flag(snap, RG_FLAG.PENDANT)
                    ? custom('show the tracker the crystal pendant', log => askTracker(stage, log))
                    : custom('ask Lord Iorwerth for a token of his trust', log => askIorwerth(stage, log))
            );
        case RG_STAGE.SHOWN_PENDANT:
            return inTirannwn(snap, area, custom('search the west end of the old camp', followTracks));
        case RG_STAGE.FOUND_FOOTPRINTS:
            return inTirannwn(snap, area, custom('ask the tracker how to follow the tracks', log => askTracker(stage, log)));
        case RG_STAGE.SPOKEN_TRACKER2: {
            if (area === 'tirannwn' && starved(snap)) {
                return custom('leave Tirannwn for food before the soldier', log => leaveTirannwn(RG_TILE.ARDOUGNE_BANK, stage, log));
            }
            const step = custom('kill the soldier in the dense wood', log => killSoldier(log, step));
            return inTirannwn(snap, area, step);
        }
        case RG_STAGE.DEFEATED_GUARD:
            return inTirannwn(snap, area, custom("squeeze into King Tyras's camp", enterCamp));
        case RG_STAGE.ENTERED_CAMP:
            return inTirannwn(snap, area, custom('tell Lord Iorwerth where the camp is', log => askIorwerth(stage, log)));
        case RG_STAGE.SPOKEN_IORWERTH2:
            return bombLeg(snap, area);
        case RG_STAGE.KILLED_TYRAS:
            return inTirannwn(snap, area, custom('tell Lord Iorwerth the deed is done', reportToIorwerth));
        case RG_STAGE.REPORTED_IORWERTH:
            if (area === 'pit' || area === 'voyage' || (snap.tile && inPassCavern(snap.tile))) {
                return custom('return to Tirannwn before crossing Arandar', enterTirannwn);
            }
            return area === 'tirannwn'
                ? custom('leave Tirannwn through the Arandar palisade', log => leaveTirannwn(RG_TILE.ARDOUGNE_BANK, stage, log))
                : custom('take the Ardougne road past Arianwyn', meetArianwyn);
        case RG_STAGE.SPOKEN_ARIANWYN:
            return area === 'tirannwn'
                ? custom('leave Tirannwn through the Arandar palisade', log => leaveTirannwn(RG_TILE.ARDOUGNE_BANK, stage, log))
                : custom('hand King Lathas the letter', reportToLathas);
        default:
            return waitStep(`Regicide stage ${stage} is not implemented`);
    }
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    const area = regicideArea(snap.tile);
    if (area === 'unknown') {
        return waitStep('player location unavailable');
    }
    if (snap.journal === 'complete' || (snap.stage ?? -1) >= RG_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.stage === undefined) {
        return waitStep('Regicide journal stage unavailable');
    }
    return stageStep(snap, area, snap.stage);
}

export const regicide: QuestModule = {
    travelArea: tile => {
        const area = regicideArea(tile);
        if (area === 'tirannwn' && nearQuarry(tile)) return 'quarry';
        if (area !== 'pass' && area !== 'mainland') return area;
        const pass = upassArea(tile);
        if (pass !== 'area1' || !pastGridTile(tile)) return pass;
        return onShelf(tile) ? 'temple-shelf' : 'orb-corridor';
    },
    record: questRecord('regicide'),
    bank: RG_TILE.ARDOUGNE_BANK,
    fullBankKeep: PASS_LEFTOVERS,
    fullBankTools: snap => {
        const tools: number[] = [RG_ITEM.PESTLE.id];
        const bow = [...usableBows(snap.ranged)].find(id => snap.bankIds?.get(id) === 1 && !snap.invIds?.has(id));
        const food = QUEST_FOOD_ITEMS.find(item => banked(snap, item) === 1);
        if (bow !== undefined) tools.push(bow);
        if (food) tools.push(food.id);
        return tools;
    },
    fullBankFallback: { id: RG_ITEM.ROPE.id, qty: 2 },
    ownsInventory: true,
    readProgress: readRegicideProgress,
    autoRetaliate: snap => regicideArea(snap.tile) !== 'tirannwn'
        || (snap.stage !== undefined && snap.stage !== RG_STAGE.SPOKEN_TRACKER2)
        || !shouldRetreat(),
    // Why: the forest's traps are timer damage taken while crossing a chokepoint, a failed pitfall jump is a flat 15 and the tripwires poison, so the eat threshold is high.
    sustain: { foods: QUEST_RATIONS, eatBelowHp: EAT_BELOW },
    warnReadiness: () =>
        `Regicide needs Underground Pass complete, Agility 56 and Crafting 10, and burns about ${COAL_TARGET} coal at the still.`,
    // Why: `no inventory change` alone hid a ground-decor refusal and a missing letter, so a parked leg says where it is, what it carries that the step is keyed on, and what the server last said. The refusal is almost always already in the chat.
    // Why: 3 lines, joined: the harness surfaces a bounded number of log lines per poll, so one line per item arrives as the last line and reads as silence.
    observe: (snap, step) => {
        const at = snap.tile;
        const pocket = at && at.level === 0 ? pocketAt(at) : null;
        // Why: hand-labelled, because the 5 barrel states all begin with "Barrel" and a name-derived key prints `barrel=0 barrel=0 barrel=0`, saying nothing about where along the chain the bomb is.
        const kit = (label: string, item: RegicideItem): string => `${label}=${held(snap, item)}`;
        const said = GameMessages.recent(3).map(m => m.text).join(' / ');
        return [
            `regicide: stage=${snap.stage ?? '?'} ${formatTile(at)} area=${regicideArea(at)}${pocket ? `/${pocket}` : ''}`
                + ` step=${step.kind === 'custom' ? step.name : step.kind} free=${snap.freeSlots ?? '?'} hp=${Math.round(Skills.hpFraction() * 100)}%`,
            `regicide: ${[kit('summons', RG_ITEM.SUMMONS), kit('letter', RG_ITEM.MESSAGE), kit('pendant', RG_ITEM.PENDANT),
                kit('spade', RG_ITEM.SPADE), kit('rope', RG_ITEM.ROPE), kit('arrows', RG_ITEM.BRONZE_ARROW),
                `bow=${Number(bowCarried(snap))}`, kit('tinderbox', RG_ITEM.TINDERBOX), kit('coal', RG_ITEM.COAL),
                kit('rabbit', RG_ITEM.COOKED_RABBIT), `food=${carriedRations(snap)}`].join(' ')}`
                + ` | bomb: ${[kit('empty', RG_ITEM.BARREL), kit('tar', RG_ITEM.BARREL_TAR), kit('naphtha', RG_ITEM.BARREL_NAPHTHA),
                    kit('lidded', RG_ITEM.BARREL_LID), kit('fused', RG_ITEM.BARREL_FUSED), kit('cloth', RG_ITEM.CLOTH),
                    kit('sulphur', RG_ITEM.SULPHUR_DUST), kit('quicklime', RG_ITEM.QUICKLIME_DUST)].join(' ')}`,
            said === '' ? 'regicide: the server has said nothing recently' : `regicide: last said — ${said}`
        ];
    },
    decide
};
