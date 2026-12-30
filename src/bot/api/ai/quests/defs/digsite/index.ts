import { customStep as custom, decideJournalStage, waitStep } from '../../engine/questSteps.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { DIG_ID, DIG_ITEM, DIG_NPC, DIG_TILE, DIG_ZONE, inAltarCave, inDigCave, inShaftWest } from './areas.js';
import { barrelLeg, blastLeg, chestLeg, leaveCaveStep, mixStep, tabletLeg, westShaftLeg } from './caves.js';
import { DIG_FULL_BANK_KEEP, bankedId, heldId, useOnNpcId } from './common.js';
import {
    DELIVER_GREEN,
    DELIVER_ORANGE,
    DELIVER_PURPLE,
    answered,
    examReady,
    replaceTrowel,
    searchBush,
    stampLetter,
    studyWithStudents,
    talkToExaminer
} from './exams.js';
import { DIG_STAGE, readDigsiteProgress } from './journal.js';
import {
    DigsiteState,
    SHOP,
    buy,
    digUntil,
    herbloreKit,
    kit,
    panUntil,
    pickpocketWorkman,
    takeSpecimenJar
} from './supplies.js';

/** One pickpocketing session ropes both winches. */
const ROPE_TARGET = 2;

/** Coins in hand that let the shopping start; the whole kit costs about 30. */
const SHOPPING_GP = 200;
/** Trips to the herblore counter that may fail before the quest goes on and leaves it to the step that needs the vial. */
const HERBLORE_MISSES = 3;

function withdraw(name: string, qty: number, id: number): QuestStep {
    return { kind: 'withdraw', items: [{ name, qty, id }], bank: DIG_TILE.VARROCK_BANK };
}

/** Withdraw it when the bank has one, otherwise fall through to the world source. */
function fromBank(snap: QuestSnapshot, id: number, name: string, qty = 1): QuestStep | null {
    return bankedId(snap, id) > 0 ? withdraw(name, qty, id) : null;
}

function useOnExpert(itemId: number, name: string, expect: () => boolean): QuestStep {
    return custom(name, log => useOnNpcId(itemId, DIG_NPC.EXPERT, DIG_TILE.EXPERT, expect, log));
}

function ropeStep(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, DIG_ID.ROPE) > 0) {
        return null;
    }
    const banked = fromBank(snap, DIG_ID.ROPE, DIG_ITEM.ROPE, ROPE_TARGET);
    if (banked) {
        return banked;
    }
    return custom(
        `pickpocket the workmen for ${ROPE_TARGET} ropes`,
        log => pickpocketWorkman(() => Inventory.countById(DIG_ID.ROPE) >= ROPE_TARGET, log)
    );
}

function tinderboxStep(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, DIG_ID.TINDERBOX) > 0) {
        return null;
    }
    return fromBank(snap, DIG_ID.TINDERBOX, DIG_ITEM.TINDERBOX) ?? buy(DIG_ITEM.TINDERBOX, 1, SHOP.GENERAL, 200);
}

function chiselStep(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, DIG_ID.CHISEL) > 0) {
        return null;
    }
    return fromBank(snap, DIG_ID.CHISEL, DIG_ITEM.CHISEL) ?? buy(DIG_ITEM.CHISEL, 1, SHOP.GENERAL, 200);
}

function teaStep(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, DIG_ID.CUP_OF_TEA) > 0) {
        return null;
    }
    return fromBank(snap, DIG_ID.CUP_OF_TEA, DIG_ITEM.CUP_OF_TEA) ?? buy(DIG_ITEM.CUP_OF_TEA, 1, SHOP.TEA, 200);
}

/** Tinderbox, chisel and tea, in the order the counters lie on the way back to the site. */
function varrockKit(snap: QuestSnapshot): QuestStep | null {
    return tinderboxStep(snap) ?? chiselStep(snap) ?? teaStep(snap);
}

/** What a later step would draw from the bank. The Examiner hands the trowel over himself. */
const BANKABLE: readonly { id: number; name: string; qty: number }[] = [
    { id: DIG_ID.ROPE, name: DIG_ITEM.ROPE, qty: ROPE_TARGET },
    { id: DIG_ID.SPECIMEN_JAR, name: DIG_ITEM.SPECIMEN_JAR, qty: 1 },
    { id: DIG_ID.SPECIMEN_BRUSH, name: DIG_ITEM.SPECIMEN_BRUSH, qty: 1 },
    { id: DIG_ID.CHISEL, name: DIG_ITEM.CHISEL, qty: 1 },
    { id: DIG_ID.TINDERBOX, name: DIG_ITEM.TINDERBOX, qty: 1 },
    { id: DIG_ID.VIAL, name: DIG_ITEM.VIAL, qty: 1 },
    { id: DIG_ID.PESTLE, name: DIG_ITEM.PESTLE, qty: 1 },
    { id: DIG_ID.CUP_OF_TEA, name: DIG_ITEM.CUP_OF_TEA, qty: 1 }
];

// Why: the letter takes everybody to Varrock once. From there the counters are 753 tiles more than the straight way back; fetched at the steps that need them they are three trips from the site, 1911 tiles.
// Why: the guide refuses every first pan until he has had his tea (`[oploc1,panning_point]`), so it is wanted for certain.

/** Everything the later stages would leave the site for, while the quest is in Varrock anyway; null when the pack has it or the purse is too thin. */
function shoppingRound(snap: QuestSnapshot): QuestStep | null {
    const banked = BANKABLE.filter(item => heldId(snap, item.id) === 0 && bankedId(snap, item.id) > 0);
    if (banked.length > 0) {
        return {
            kind: 'withdraw',
            items: banked.map(item => ({ ...item, qty: Math.min(item.qty, bankedId(snap, item.id)) })),
            bank: DIG_TILE.VARROCK_BANK
        };
    }
    if (heldId(snap, DIG_ID.COINS) < SHOPPING_GP) {
        return null;
    }
    const needVial = heldId(snap, DIG_ID.VIAL) === 0;
    const needPestle = heldId(snap, DIG_ID.PESTLE) === 0;
    if ((needVial || needPestle) && DigsiteState.herbloreMisses < HERBLORE_MISSES) {
        return earlyHerbloreKit(needVial, needPestle);
    }
    return varrockKit(snap);
}

function earlyHerbloreKit(needVial: boolean, needPestle: boolean): QuestStep {
    const step = herbloreKit(needVial, needPestle);
    return custom(step.name, async log => {
        const bought = await step.run(log);
        DigsiteState.herbloreMisses = bought ? 0 : DigsiteState.herbloreMisses + 1;
        return bought;
    });
}

function trowelStep(snap: QuestSnapshot): QuestStep | null {
    if (heldId(snap, DIG_ID.TROWEL) > 0) {
        return null;
    }
    return fromBank(snap, DIG_ID.TROWEL, DIG_ITEM.TROWEL) ?? replaceTrowel();
}

// Why: the guide only steps in on a pan he objects to, so the refused attempt is what asks for the tea, and that has to be remembered for one purchase.

/** The cup of tea a refused pan asked for, or null while the river is open. */
function panningGate(snap: QuestSnapshot): QuestStep | null {
    if (!DigsiteState.teaWanted || heldId(snap, DIG_ID.CUP_OF_TEA) > 0) {
        return null;
    }
    // Why: a quest taken up after the letter has to go to Varrock for the tea, and the general store there is 90 tiles more, against 475 for the chisel later.
    return heldId(snap, DIG_ID.COINS) < SHOPPING_GP ? teaStep(snap) : varrockKit(snap);
}

function panFor(id: number, label: string): QuestStep {
    return custom(label, log => panUntil(() => Inventory.countById(id) > 0, log));
}

/** Exam 1 is 3 errands: a stolen sample, a sample in a bush and a sample in the river. */
function firstExamPlan(snap: QuestSnapshot): QuestStep {
    if (!answered(snap, 'green-answered')) {
        if (heldId(snap, DIG_ID.ROCK_SAMPLE_GREEN) > 0) {
            return DELIVER_GREEN();
        }
        return custom(
            "pickpocket the workmen for the green student's sample",
            log => pickpocketWorkman(() => Inventory.countById(DIG_ID.ROCK_SAMPLE_GREEN) > 0, log)
        );
    }
    if (!answered(snap, 'purple-answered')) {
        if (heldId(snap, DIG_ID.ROCK_SAMPLE_PURPLE) > 0) {
            return DELIVER_PURPLE();
        }
        return searchBush();
    }
    if (!answered(snap, 'orange-answered')) {
        if (heldId(snap, DIG_ID.ROCK_SAMPLE_ORANGE) > 0) {
            return DELIVER_ORANGE();
        }
        return panningGate(snap) ?? panFor(DIG_ID.ROCK_SAMPLE_ORANGE, "pan the river for the orange student's sample");
    }
    return talkToExaminer('sit the first Earth Sciences exam');
}

/** Exam 3's third errand is an opal, which the river gives up uncut. */
function thirdExamPlan(snap: QuestSnapshot): QuestStep {
    if (heldId(snap, DIG_ID.OPAL) > 0) {
        return studyWithStudents(DIG_STAGE.THIRD_EXAM);
    }
    if (heldId(snap, DIG_ID.UNCUT_OPAL) > 0) {
        return chiselStep(snap) ?? { kind: 'useOn', item: DIG_ITEM.CHISEL, targetKind: 'item', target: DIG_ITEM.UNCUT_OPAL, anchor: DIG_TILE.STUDENTS, product: DIG_ITEM.OPAL };
    }
    return fromBank(snap, DIG_ID.OPAL, DIG_ITEM.OPAL)
        ?? fromBank(snap, DIG_ID.UNCUT_OPAL, DIG_ITEM.UNCUT_OPAL)
        ?? panningGate(snap)
        ?? panFor(DIG_ID.UNCUT_OPAL, 'pan the river for an opal');
}

/** Stage 5: find something on the site worth showing the expert, and take his letter to a workman. */
function impressPlan(snap: QuestSnapshot): QuestStep {
    if (heldId(snap, DIG_ID.EXPERT_SCROLL) > 0) {
        return custom('show the invitation letter to a workman', log =>
            useOnNpcId(DIG_ID.EXPERT_SCROLL, DIG_NPC.WORKMAN, DIG_TILE.WORKMEN, () => Inventory.countById(DIG_ID.EXPERT_SCROLL) === 0, log));
    }
    if (heldId(snap, DIG_ID.TALISMAN) > 0) {
        return useOnExpert(DIG_ID.TALISMAN, 'show the Zarosian talisman to the expert', () => Inventory.countById(DIG_ID.EXPERT_SCROLL) > 0);
    }
    const trowel = trowelStep(snap);
    if (trowel) {
        return trowel;
    }
    if (heldId(snap, DIG_ID.SPECIMEN_JAR) === 0) {
        return fromBank(snap, DIG_ID.SPECIMEN_JAR, DIG_ITEM.SPECIMEN_JAR)
            ?? custom('search the sacks for a specimen jar', takeSpecimenJar);
    }
    if (heldId(snap, DIG_ID.SPECIMEN_BRUSH) === 0) {
        return fromBank(snap, DIG_ID.SPECIMEN_BRUSH, DIG_ITEM.SPECIMEN_BRUSH)
            ?? custom('pickpocket the workmen for a specimen brush', log =>
                pickpocketWorkman(() => Inventory.countById(DIG_ID.SPECIMEN_BRUSH) > 0, log));
    }
    return custom('dig the level 3 site for a find', log =>
        digUntil(DIG_ZONE.LEVEL3, () => Inventory.countById(DIG_ID.TALISMAN) > 0, log));
}

/** Stage 6: 4 chemicals, 2 of them out of the shaft and the river bank. */
function compoundPlan(snap: QuestSnapshot, underground: boolean): QuestStep {
    const held = (id: number): number => heldId(snap, id);
    const mixed = held(DIG_ID.PRE_CHARCOAL) > 0 || held(DIG_ID.POST_CHARCOAL) > 0;
    const haveNitrate = held(DIG_ID.AMMONIUM_NITRATE) > 0 || mixed;
    const haveNitro = held(DIG_ID.NITROGLYCERIN) > 0 || mixed;
    const haveGround = held(DIG_ID.GROUND_CHARCOAL) > 0 || held(DIG_ID.POST_CHARCOAL) > 0;

    if (held(DIG_ID.COMPOUND) > 0) {
        const tinderbox = underground ? null : tinderboxStep(snap);
        if (tinderbox) {
            return tinderbox;
        }
        const rope = underground ? null : ropeStep(snap);
        if (rope) {
            return rope;
        }
        return blastLeg(true);
    }

    const needKey = held(DIG_ID.CHEST_KEY) === 0 && held(DIG_ID.POWDER) === 0 && !haveNitrate;
    const needRoot = held(DIG_ID.ARCENIA_ROOT) === 0;
    if (needKey || needRoot) {
        if (underground) {
            return inShaftWest(snap.tile) ? westShaftLeg(needKey, needRoot) : leaveCaveStep();
        }
        return ropeStep(snap) ?? westShaftLeg(needKey, needRoot);
    }
    if (underground) {
        return leaveCaveStep();
    }

    // Why: the tinderbox counter is in Varrock and the vial counter in Taverley on the same road, so buying each at the step that needs it walks that road 3 times.
    const tinderbox = tinderboxStep(snap);
    if (tinderbox) {
        return tinderbox;
    }
    const needVial = held(DIG_ID.VIAL) === 0 && held(DIG_ID.LIQUID) === 0 && !haveNitro;
    const needPestle = held(DIG_ID.PESTLE) === 0 && !haveGround;
    if (needVial || needPestle) {
        const bankedVial = needVial ? fromBank(snap, DIG_ID.VIAL, DIG_ITEM.VIAL) : null;
        const bankedPestle = needPestle ? fromBank(snap, DIG_ID.PESTLE, DIG_ITEM.PESTLE) : null;
        if (bankedVial ?? bankedPestle) {
            return (bankedVial ?? bankedPestle)!;
        }
        return herbloreKit(needVial, needPestle);
    }

    if (!haveNitrate) {
        if (held(DIG_ID.POWDER) > 0) {
            return useOnExpert(DIG_ID.POWDER, 'have the expert identify the powder', () => Inventory.countById(DIG_ID.AMMONIUM_NITRATE) > 0);
        }
        return chestLeg();
    }
    if (!haveNitro) {
        if (held(DIG_ID.LIQUID) > 0) {
            return useOnExpert(DIG_ID.LIQUID, 'have the expert identify the liquid', () => Inventory.countById(DIG_ID.NITROGLYCERIN) > 0);
        }
        const trowel = trowelStep(snap);
        if (trowel) {
            return trowel;
        }
        return barrelLeg();
    }
    if (!mixed) {
        return mixStep('mix the nitrate into the nitroglycerin', DIG_ID.AMMONIUM_NITRATE, DIG_ID.NITROGLYCERIN, DIG_ID.PRE_CHARCOAL);
    }
    if (!haveGround) {
        if (held(DIG_ID.CHARCOAL) === 0) {
            const trowel = trowelStep(snap);
            if (trowel) {
                return trowel;
            }
            return fromBank(snap, DIG_ID.CHARCOAL, DIG_ITEM.CHARCOAL)
                ?? custom('dig the training site for charcoal', log =>
                    digUntil(DIG_ZONE.TRAINING, () => Inventory.countById(DIG_ID.CHARCOAL) > 0, log));
        }
        return mixStep('grind the charcoal to a powder', DIG_ID.CHARCOAL, DIG_ID.PESTLE, DIG_ID.GROUND_CHARCOAL);
    }
    if (held(DIG_ID.POST_CHARCOAL) === 0) {
        return mixStep('mix the ground charcoal in', DIG_ID.PRE_CHARCOAL, DIG_ID.GROUND_CHARCOAL, DIG_ID.POST_CHARCOAL);
    }
    return mixStep('mix the arcenia root in', DIG_ID.POST_CHARCOAL, DIG_ID.ARCENIA_ROOT, DIG_ID.COMPOUND);
}

function plan(snap: QuestSnapshot, stage: number, underground: boolean): QuestStep {
    // Why: every leg but the shaft ones starts on the surface, and a bot left down a one-way winch spends 3 passes proving a surface tile unreachable.
    const surface = (step: QuestStep): QuestStep => (underground ? leaveCaveStep() : step);

    switch (stage) {
        case DIG_STAGE.NOT_STARTED:
            return surface(talkToExaminer('ask the Examiner about the Earth Sciences exams'));

        case DIG_STAGE.STAMPING:
            if (heldId(snap, DIG_ID.STAMPED_LETTER) > 0) {
                return surface(shoppingRound(snap) ?? talkToExaminer('hand the stamped letter to the Examiner'));
            }
            if (heldId(snap, DIG_ID.PLAIN_LETTER) > 0) {
                return surface(stampLetter());
            }
            return surface(
                fromBank(snap, DIG_ID.STAMPED_LETTER, DIG_ITEM.STAMPED_LETTER)
                ?? fromBank(snap, DIG_ID.PLAIN_LETTER, DIG_ITEM.PLAIN_LETTER)
                ?? talkToExaminer('ask the Examiner to replace the lost letter')
            );

        case DIG_STAGE.FIRST_EXAM:
            return surface(examReady(snap) ? talkToExaminer('sit the first Earth Sciences exam') : firstExamPlan(snap));

        case DIG_STAGE.SECOND_EXAM:
            return surface(examReady(snap)
                ? talkToExaminer('sit the second Earth Sciences exam')
                : studyWithStudents(DIG_STAGE.SECOND_EXAM));

        case DIG_STAGE.THIRD_EXAM:
            return surface(examReady(snap) ? talkToExaminer('sit the third Earth Sciences exam') : thirdExamPlan(snap));

        case DIG_STAGE.IMPRESS_EXPERT:
            return surface(impressPlan(snap));

        case DIG_STAGE.MINESHAFT_PERMIT:
            return compoundPlan(snap, underground);

        case DIG_STAGE.POURED_COMPOUND: {
            if (inAltarCave(snap.tile)) {
                return tabletLeg();
            }
            const tinderbox = underground ? null : tinderboxStep(snap);
            if (tinderbox) {
                return tinderbox;
            }
            const rope = underground ? null : ropeStep(snap);
            if (rope) {
                return rope;
            }
            return blastLeg(false);
        }

        case DIG_STAGE.REMOVED_BLOCKAGE: {
            if (heldId(snap, DIG_ID.STONE_TABLET) > 0) {
                return surface(useOnExpert(DIG_ID.STONE_TABLET, 'show the stone tablet to the expert', () => Inventory.countById(DIG_ID.STONE_TABLET) === 0));
            }
            if (underground && !inAltarCave(snap.tile)) {
                return leaveCaveStep();
            }
            const rope = inAltarCave(snap.tile) ? null : ropeStep(snap);
            if (rope) {
                return rope;
            }
            return tabletLeg();
        }

        default:
            return waitStep(`nothing planned for stage ${stage}`);
    }
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    // Why: `ownsInventory` skips the engine's provisioning, so nothing else opens a booth and a banked trowel or vial stays invisible until one read happens.
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: DIG_TILE.VARROCK_BANK };
    }
    const underground = inDigCave(snap.tile);
    // Why: coins and food are the module's own business here, and a shaft has no booth to draw them from.
    const supplies = underground ? null : kit(snap);
    if (supplies) {
        return supplies;
    }
    return plan(snap, stage, underground);
}

function region(snap: QuestSnapshot): string {
    if (inAltarCave(snap.tile)) return 'altar cave';
    if (inShaftWest(snap.tile)) return 'west shaft';
    if (inDigCave(snap.tile)) return 'east shaft';
    return 'surface';
}

export const digsite: QuestModule = {
    record: questRecord('itexam'),
    // Why: the quest sits between Varrock and the dig site, and the east booth is the only one either end walks past.
    bank: DIG_TILE.VARROCK_BANK,
    // Why: 9 of the 10 items are stolen, panned, dug or mixed at the stage that needs them, which the engine's up-front provisioning can't express.
    ownsInventory: true,
    fullBankKeep: DIG_FULL_BANK_KEEP,
    fullBankFallback: { id: DIG_ID.ROPE, qty: ROPE_TARGET },
    fullBankTools: [DIG_ID.CHISEL, DIG_ID.PESTLE, DIG_ID.TINDERBOX],
    tools: ['coins', 'trowel', 'specimen jar', 'specimen brush', 'panning tray', 'rope', 'vial', 'pestle and mortar', 'tinderbox', 'chisel', 'cup of tea'],
    // Literals: this object is built at import, when QuestFood.name still holds its default.
    sustain: { foods: ['Lobster', 'Swordfish', 'Tuna'], eatBelowHp: 0.5 },
    readProgress: readDigsiteProgress,
    journalIgnoresPack: true,
    observe: (snap, step) => [
        `stage ${snap.progress?.stage ?? snap.stage ?? '?'} · ${region(snap)} · flags [${[...(snap.progress?.flags ?? [])].join(', ')}]`,
        `step '${step.kind === 'custom' ? step.name : step.kind}' · teaWanted=${DigsiteState.teaWanted}`
    ],
    decide
};

export { DIG_STAGE };
