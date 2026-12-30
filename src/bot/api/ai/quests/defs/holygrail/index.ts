import { customStep as custom, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import { FOOD_FLOAT, QuestFood } from '../../food.js';
import { gpShort } from '../../engine/provisioning.js';
import { bankedName as banked, heldName as held, wornName as worn } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { ARMOUR_KEEP, armourWanted } from './armour.js';
import {
    GALAHAD,
    GRAIL_TILE,
    HIGH_PRIEST,
    ITEM,
    KING_ARTHUR_FINISH,
    KING_ARTHUR_START,
    LADY_OF_THE_LAKE,
    eastOfTitan,
    inBlightedRealm,
    inFisherRealm,
    inRenewedRealm,
    onKaramja
} from './areas.js';
import { GRAIL_STAGE, readHolyGrailProgress } from './journal.js';
import {
    TITAN_FOODS,
    draynorWhistles,
    freePercival,
    merlinLeg,
    realmLeg,
    takeGrail,
    titanFoodForms,
    unequipAll,
    wearArmour,
    whistleIn,
    whistleOut
} from './legs.js';

const EXCALIBUR_PRICE = 500;

/** The highest combat level the Poison Scorpions by the six heads hunt: twice their own 20. */
const SCORPION_HUNT = 40;

/** Merlin's Crystal doesn't consume Excalibur, so the bank almost always has it. */
export function excaliburPlan(snap: QuestSnapshot): QuestStep {
    if (held(snap, ITEM.EXCALIBUR) > 0 || worn(snap, ITEM.EXCALIBUR)) {
        return { kind: 'equip', item: ITEM.EXCALIBUR };
    }
    if (!snap.bankKnown) return { kind: 'scanBank' };
    if (banked(snap, ITEM.EXCALIBUR) > 0) {
        return { kind: 'withdraw', items: [{ name: ITEM.EXCALIBUR, qty: 1 }] };
    }
    if (held(snap, ITEM.COINS) >= EXCALIBUR_PRICE) {
        return talkTo(LADY_OF_THE_LAKE);
    }
    if (gpShort(snap, EXCALIBUR_PRICE) > 0) {
        return waitStep(`need ${EXCALIBUR_PRICE} gp to buy Excalibur back from the Lady of the Lake`);
    }
    return { kind: 'withdraw', items: [{ name: ITEM.COINS, qty: EXCALIBUR_PRICE }] };
}

// Why: the monk's search covers held and worn alike, so the pack has to be down to coin and food before walking to the boat.
const ENTRANA_KEEP = [ITEM.COINS.toLowerCase()];

function entranaSpillover(snap: QuestSnapshot, food: string | null): string[] {
    const keep = food ? [...ENTRANA_KEEP, food.toLowerCase()] : ENTRANA_KEEP;
    return [...snap.inv.keys()].filter(name => !keep.includes(name));
}

// Why: the gear comes off before the deposit; stripping after puts it straight back in the pack and buys a second bank trip.
function entranaLeg(snap: QuestSnapshot, food: string | null): QuestStep {
    if (snap.worn.size > 0) {
        return custom('remove weapons and armour for Entrana', unequipAll);
    }
    if (entranaSpillover(snap, food).length > 0) {
        return {
            kind: 'deposit',
            keep: food ? [ITEM.COINS, food] : [ITEM.COINS],
            bank: GRAIL_TILE.DRAYNOR_BANK,
            exactKeep: true
        };
    }
    return talkTo(HIGH_PRIEST);
}

/** Re-arm after the Entrana strip: Excalibur first, then whatever armour the bank holds. */
function armStep(snap: QuestSnapshot): QuestStep | null {
    if (!worn(snap, ITEM.EXCALIBUR)) {
        if (held(snap, ITEM.EXCALIBUR) === 0) {
            return excaliburPlan(snap);
        }
        return { kind: 'equip', item: ITEM.EXCALIBUR };
    }
    const wanted = armourWanted(snap);
    if (wanted.length === 0) {
        return null;
    }
    const carried = wanted.filter(name => held(snap, name) > 0);
    if (carried.length > 0) {
        return custom(`wear ${carried.join(', ')}`, log => wearArmour(carried, log));
    }
    return { kind: 'withdraw', items: wanted.map(name => ({ name, qty: 1 })) };
}

/** What a bank visit outside Entrana leaves in the pack. */
const TOOLS = [
    ITEM.EXCALIBUR.toLowerCase(),
    ITEM.NAPKIN.toLowerCase(),
    ITEM.WHISTLE.toLowerCase(),
    ITEM.BELL.toLowerCase(),
    ITEM.GRAIL.toLowerCase(),
    'coins',
    ...ARMOUR_KEEP
];

function mainlandKeep(food: string | null): string[] {
    return food ? [...TOOLS, food.toLowerCase()] : TOOLS;
}

// Why: Galahad's napkin is an `inv_add` after his mesbox with no room check, so a full pack heard the line and got nothing.

function napkinStep(snap: QuestSnapshot, food: string | null): QuestStep | null {
    if (held(snap, ITEM.NAPKIN) > 0) {
        return null;
    }
    if (banked(snap, ITEM.NAPKIN) > 0) {
        return { kind: 'withdraw', items: [{ name: ITEM.NAPKIN, qty: 1 }] };
    }
    if ((snap.freeSlots ?? 28) === 0) {
        return { kind: 'deposit', keep: mainlandKeep(food) };
    }
    return talkTo(GALAHAD);
}

// Why: the whistles are the way in and the way home, and the door only drops them for a character carrying the napkin, so every leg that needs one has to check the cloth first.
// Why: Galahad only replaces a lost napkin at stages 4 and 7, so past that a missing one parks with a reason.

/** The door drops two at a time. */
const WHISTLE_PAIR = 2;

/** Withdraw the napkin if needed, then fetch whistles; null once `want` are in the pack. */
function whistleStep(snap: QuestSnapshot, want: number, food: string | null): QuestStep | null {
    if (held(snap, ITEM.WHISTLE) >= want) {
        return null;
    }
    if (held(snap, ITEM.NAPKIN) === 0) {
        if (banked(snap, ITEM.NAPKIN) > 0) {
            return { kind: 'withdraw', items: [{ name: ITEM.NAPKIN, qty: 1 }] };
        }
        return waitStep('no Holy table napkin, and Galahad replaces one only before Sir Percival is the errand');
    }
    // Why: a full pack takes nothing off the floor, so what the quest can spare is banked before the walk; the last slots come from food at the door.
    const keep = mainlandKeep(food);
    const spare = [...snap.inv.keys()].some(name => !keep.some(kept => name.includes(kept)));
    if (spare && (snap.freeSlots ?? 28) < WHISTLE_PAIR - held(snap, ITEM.WHISTLE)) {
        return { kind: 'deposit', keep };
    }
    return custom('collect Magic whistles from Draynor Manor', log => draynorWhistles(WHISTLE_PAIR, log));
}

/** Stages 4 and 7 are the same errand: arm, fetch 2 whistles, cross, and see the Fisher King. */
function crossingLeg(snap: QuestSnapshot, food: string | null): QuestStep {
    if (inBlightedRealm(snap.tile)) {
        // Excalibur is needed on the far side of the titan and cannot be fetched from in here.
        if (eastOfTitan(snap.tile) && !worn(snap, ITEM.EXCALIBUR)) {
            if (held(snap, ITEM.EXCALIBUR) > 0) {
                return { kind: 'equip', item: ITEM.EXCALIBUR };
            }
            return custom('leave the realm to fetch Excalibur', whistleOut);
        }
        return custom('cross the realm to the Fisher King', realmLeg);
    }
    if (inRenewedRealm(snap.tile)) {
        return custom('leave the renewed realm', whistleOut);
    }
    const napkin = napkinStep(snap, food);
    if (napkin) {
        return napkin;
    }
    const arm = armStep(snap);
    if (arm) {
        return arm;
    }
    // Why: 2, one for Sir Percival's ride home and one for the only way out of the realm.
    const whistles = whistleStep(snap, WHISTLE_PAIR, food);
    if (whistles) return whistles;
    if (food && !titanFoodForms(food).some(name => held(snap, name) > 0)) {
        const qty = Math.min(FOOD_FLOAT, banked(snap, food));
        if (qty > 0) return { kind: 'withdraw', items: [{ name: food, qty }] };
        return { kind: 'wait', reason: 'restock food for the Black Knight Titan', prepareFood: { item: food, count: FOOD_FLOAT } };
    }
    return custom("blow the whistle at Karamja's six heads", whistleIn);
}

function percivalLeg(snap: QuestSnapshot, food: string | null): QuestStep {
    if (inFisherRealm(snap.tile)) {
        return custom('leave the realm to find Sir Percival', whistleOut);
    }
    return whistleStep(snap, 1, food) ?? custom('free Sir Percival from the Goblin Village sacks', freePercival);
}

function grailLeg(snap: QuestSnapshot, food: string | null): QuestStep {
    if (held(snap, ITEM.GRAIL) > 0) {
        return inFisherRealm(snap.tile)
            ? custom('carry the Grail out of the realm', whistleOut)
            : talkTo(KING_ARTHUR_FINISH);
    }
    if (inRenewedRealm(snap.tile)) {
        return custom('take the Holy Grail from the round table', takeGrail);
    }
    if (inBlightedRealm(snap.tile)) {
        return custom('leave the blighted realm', whistleOut);
    }
    return whistleStep(snap, 1, food) ?? custom("blow the whistle at Karamja's six heads", whistleIn);
}

function selectedFood(): string | null {
    const food = QuestFood.name?.trim();
    return food ? food : null;
}

export function decide(snap: QuestSnapshot, food: string | null = selectedFood()): QuestStep {
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (snap.journal === 'complete') {
        return { kind: 'done' };
    }
    const stage = snap.progress?.stage ?? snap.stage;
    if (stage === undefined) {
        return waitStep('quest stage not readable');
    }
    // Why: `ownsInventory` is off, but the armour planner reads the bank, and an unread bank looks empty.
    if (!snap.bankKnown && !inFisherRealm(snap.tile)) {
        return { kind: 'scanBank' };
    }
    switch (stage) {
        case GRAIL_STAGE.NOT_STARTED:
            return talkTo(KING_ARTHUR_START);
        case GRAIL_STAGE.STARTED:
            return custom("talk to Merlin in Camelot's workshop", merlinLeg);
        case GRAIL_STAGE.SPOKEN_MERLIN:
            return entranaLeg(snap, food);
        case GRAIL_STAGE.SPOKEN_CRONE:
        case GRAIL_STAGE.FAILED_TITAN:
            return crossingLeg(snap, food);
        case GRAIL_STAGE.FINDING_PERCIVAL:
            return percivalLeg(snap, food);
        case GRAIL_STAGE.GIVEN_WHISTLE:
            return grailLeg(snap, food);
        default:
            return waitStep(`unmapped Holy Grail stage ${stage}`);
    }
}

// Why: the float is drawn once, at the start, and the first crossing and the titan eat it, while the last whistle sends the account past the Poison Scorpions of Karamja again, whose poison runs to 30 hitpoints.
// Why: asked between the Goblin Village and the ship, where a bank lies by the way; on Karamja it would cost the crossing back.

/** True when the way back to the renewed realm wants the food float once more. */
export function grailFoodAgain(snap: QuestSnapshot, food: string | null = selectedFood()): boolean {
    const stage = snap.progress?.stage ?? snap.stage;
    return stage === GRAIL_STAGE.GIVEN_WHISTLE
        && held(snap, ITEM.GRAIL) === 0
        && !inFisherRealm(snap.tile) && !onKaramja(snap.tile)
        && snap.combatLevel !== undefined && snap.combatLevel <= SCORPION_HUNT
        && food !== null && held(snap, food) < FOOD_FLOAT / 2;
}

export const holygrail: QuestModule = {
    record: questRecord('grail'),
    // Why: the quest crosses Camelot, Entrana, Seers', Draynor, Karamja and the Goblin Village, so no one bank is near enough to pin.
    bank: 'nearest',
    travelArea: tile => inRenewedRealm(tile) ? 'renewedRealm' : 'unknown',
    resumeAt: tile => tile.level >= 0 && tile.level <= 2 && inFisherRealm(tile),
    food: FOOD_FLOAT,
    foodAgain: snap => grailFoodAgain(snap),
    grind: ['Black Knight Titan'],
    tools: TOOLS,
    sustain: { foods: TITAN_FOODS, eatBelowHp: 0.5 },
    gather: { excalibur: excaliburPlan },
    readProgress: readHolyGrailProgress,
    warnReadiness: () => 'Holy Grail fights a level-120 Black Knight Titan (142 hp, 91 defence); the proven floor is 70 combat in rune with Lobsters',
    decide
};

export { GRAIL_STAGE };
