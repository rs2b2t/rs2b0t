import { customStep, talkTo as talk, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { FOOD_FLOAT, QuestFood } from '../../food.js';
import { isUnderground } from '../../exec/primitives.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { KS_ID, KS_NAME, KS_STAGE, RELDO, SQUIRE, THURGO } from './areas.js';
import { mineBlurite } from './dungeon.js';
import { readKnightsSwordProgress } from './journal.js';
import { fetchPortrait } from './portrait.js';
import {
    bankedId, heldId, ironBarsAt, kit, pickaxeAt, pie, pieDish, pieLeftVarrock, smithKitFromBank, smithKitFromGround
} from './supplies.js';


/**
 * `squire_status_report` at stage 6 has one branch per place the sword can be,
 * and only the pack completes the quest.
 */
function swordStep(snap: QuestSnapshot): QuestStep | null {
    if (snap.wornIds?.has(KS_ID.BLURITE_SWORD) ?? false) {
        return { kind: 'equip', item: KS_NAME.BLURITE_SWORD };
    }
    if (heldId(snap, KS_ID.BLURITE_SWORD) > 0) {
        return talk(SQUIRE);
    }
    if (bankedId(snap, KS_ID.BLURITE_SWORD) > 0) {
        return {
            kind: 'withdraw',
            items: [{ name: KS_NAME.BLURITE_SWORD, qty: 1, id: KS_ID.BLURITE_SWORD }]
        };
    }
    return null;
}

// Why: `search_cupboard` gives nothing while the bank holds a portrait, so a banked one has to come out first; one account searched 60 times without it.

/** Thurgo with a held portrait and what he will want next, a banked portrait withdrawn, else Sir Vyvin's cupboard. */
function portraitStep(snap: QuestSnapshot, miningLevel: number, smithingLevel: number): QuestStep {
    if (heldId(snap, KS_ID.PORTRAIT) > 0) {
        // Why: a run that starts here has read no bank, and `materials` would open one after Thurgo for the same things.
        if (!snap.bankKnown && (heldId(snap, KS_ID.IRON_BAR) < 2 || pickaxeAt(snap, miningLevel))) {
            return { kind: 'scanBank' };
        }
        // Why: this is the last time the quest is in Falador, and from Thurgo the bars are a 400 to 530 tile round trip.
        return smithKitFromBank(snap, miningLevel) ?? smithKitFromGround(snap, miningLevel, smithingLevel) ?? talk(THURGO);
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    if (bankedId(snap, KS_ID.PORTRAIT) > 0) {
        return { kind: 'withdraw', items: [{ name: KS_NAME.PORTRAIT, qty: 1, id: KS_ID.PORTRAIT }] };
    }
    return customStep('take the portrait', fetchPortrait);
}

function materials(snap: QuestSnapshot, miningLevel: number, smithingLevel: number): QuestStep {
    const sword = swordStep(snap);
    if (sword) {
        return sword;
    }
    if (heldId(snap, KS_ID.IRON_BAR) < 2) {
        return ironBarsAt(snap, miningLevel, smithingLevel);
    }
    if (heldId(snap, KS_ID.BLURITE_ORE) === 0) {
        // Stock up above ground; kit() refuses to send the bot back out of the cave.
        return kit(snap) ?? pickaxeAt(snap, miningLevel) ?? customStep('mine blurite', mineBlurite);
    }
    return talk(THURGO);
}

export function decideAt(snap: QuestSnapshot, miningLevel: number, smithingLevel: number): QuestStep {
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
    const food = QuestFood.name;
    const heldFood = food ? (snap.inv.get(food.toLowerCase()) ?? 0) : 0;
    const bankedFood = food ? (snap.bank?.get(food.toLowerCase()) ?? 0) : 0;
    const keep = [...(knightssword.tools ?? []), ...(food && heldFood <= FOOD_FLOAT ? [food] : [])];
    if ((snap.freeSlots ?? 28) < 8 && !(snap.tile && isUnderground(snap.tile))
        && [...snap.inv.keys()].some(name => !keep.some(item => name.toLowerCase().includes(item.toLowerCase())))) {
        return { kind: 'deposit', keep };
    }
    const float = kit(snap, food && bankedFood > 0 ? {
        name: food, held: heldFood, target: Math.min(FOOD_FLOAT, heldFood + bankedFood), low: 4
    } : null);
    if (float) {
        return float;
    }
    switch (stage) {
        case KS_STAGE.NOT_STARTED:
            return talk(SQUIRE);
        case KS_STAGE.STARTED:
            // Why: the dish's only non-members source is a ground spawn 13 tiles from the librarian, so it rides this leg.
            // Why: it goes through supplies so both callers agree where a dish comes from.
            if (heldId(snap, KS_ID.PIE_DISH) === 0 && bankedId(snap, KS_ID.PIE_DISH) === 0) {
                return pieDish(snap);
            }
            return talk(RELDO);
        case KS_STAGE.SPOKEN_RELDO:
            if (heldId(snap, KS_ID.REDBERRY_PIE) > 0) {
                return talk(THURGO);
            }
            // Why: Varrock's banks lie beside the pie's first errands.
            return (pieLeftVarrock(snap) ? null : smithKitFromBank(snap, miningLevel)) ?? pie(snap);
        case KS_STAGE.GIVEN_PIE:
            return talk(THURGO);
        case KS_STAGE.SPOKEN_THURGO:
            // Why: rocks, furnace and pickaxe spawn lie on the way back to Falador: 337 tiles through all three, 304 straight.
            return smithKitFromGround(snap, miningLevel, smithingLevel) ?? talk(SQUIRE);
        case KS_STAGE.LOOKING_PORTRAIT:
            return portraitStep(snap, miningLevel, smithingLevel);
        case KS_STAGE.LOOKING_BLURITE:
            return materials(snap, miningLevel, smithingLevel);
        default:
            return { kind: 'done' };
    }
}

export const decide = (snap: QuestSnapshot): QuestStep => decideAt(snap, Skills.level('mining'), Skills.level('smithing'));

export const knightssword: QuestModule = {
    autoRetaliate: false,
    record: questRecord('squire'),
    // Why: bank contents are global across the 4 towns, so pinning one booth costs a kingdom-crossing on every leg that touches it.
    bank: 'nearest',
    // Why: Keep coins through spillover deposits so purchases do not stop on "need gp".
    tools: [
        'coins', 'pickaxe', 'pie dish', 'pot of flour', 'redberries', 'bucket',
        'pastry dough', 'pie shell', 'uncooked berry pie', 'redberry pie', 'burnt pie',
        'iron ore', 'iron bar', 'blurite ore', 'portrait', 'blurite sword'
    ],
    ownsInventory: true,
    // Why: this object is built at import, when QuestFood.name still holds its default; the host merges the configured food in.
    sustain: { foods: ['Lobster', 'Swordfish', 'Tuna'], eatBelowHp: 0.6 },
    readProgress: readKnightsSwordProgress,
    journalIgnoresPack: true,
    decide
};
