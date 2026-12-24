// docs/QUESTS.md
import { customStep, journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT, QuestFood } from '../../food.js';
import {
    OBSERVATORY_TOOLS, OBS_ID, OBS_ITEM, OBS_STAGE, OBS_TILE, PLANKS_NEEDED, PROFESSOR
} from './areas.js';
import { fetchLensMould, useTelescope } from './dungeon.js';
import { readObservatoryStage } from './journal.js';
import {
    fromBank, heldId, ore, oreShort, planks, sand, smeltBronze, smeltGlass, sodaAsh
} from './supplies.js';

export { parseObservatoryJournal, readObservatoryStage } from './journal.js';

const talkProfessor: QuestStep = talkTo(PROFESSOR);

const fetchMould: QuestStep = customStep('fetch the lens mould', fetchLensMould);

/** `professor_mould` hands the molten glass back and refuses outright on a full pack. */
const HANDBACK_SLOT = 1;

/** What the professor still has to be handed, worked out from the stage he is on. */
interface Wanted {
    planks: boolean;
    bar: boolean;
    glass: boolean;
    mould: boolean;
}

// Why: the professor only accepts the item his current stage names, so hand-overs can't be batched but the errands can, and each opens as soon as its stage is in reach.
// Why: the order below follows the map: sand by the reception, the pickaxe and seam south-east, the planks and seaweed north, then one furnace visit for both bars on the way home.
// Why: ordering by quest walks the map 3 times, since the planks and the seaweed are 200 tiles apart and everything else is south of both.

/** The next errand this loop owes, or null when the pack is ready for the professor. */
function supply(snap: QuestSnapshot, want: Wanted): QuestStep | null {
    const glassShort = want.glass && heldId(snap, OBS_ID.MOLTEN_GLASS) === 0;
    const barShort = want.bar && heldId(snap, OBS_ID.BRONZE_BAR) === 0;
    const planksShort = want.planks && heldId(snap, OBS_ID.PLANK) < PLANKS_NEEDED;
    const mouldShort = want.mould && heldId(snap, OBS_ID.LENS_MOULD) === 0;

    // A finished item in the bank is worth more than every rung that would rebuild it.
    if (glassShort) {
        const banked = fromBank(snap, OBS_ID.MOLTEN_GLASS, OBS_ITEM.MOLTEN_GLASS, 1);
        if (banked) { return banked; }
    }
    if (barShort) {
        const banked = fromBank(snap, OBS_ID.BRONZE_BAR, OBS_ITEM.BRONZE_BAR, 1);
        if (banked) { return banked; }
    }
    if (mouldShort) {
        const banked = fromBank(snap, OBS_ID.LENS_MOULD, OBS_ITEM.LENS_MOULD, 1);
        if (banked) { return banked; }
    }

    if (glassShort && heldId(snap, OBS_ID.BUCKET_OF_SAND) === 0 && heldId(snap, OBS_ID.SODA_ASH) === 0) {
        return sand(snap);
    }
    if (barShort && oreShort(snap)) {
        return ore(snap);
    }
    if (planksShort) {
        return planks(snap);
    }
    if (glassShort && heldId(snap, OBS_ID.SODA_ASH) === 0) {
        return sodaAsh(snap);
    }
    if (glassShort) {
        return heldId(snap, OBS_ID.BUCKET_OF_SAND) === 0 ? sand(snap) : smeltGlass;
    }
    if (barShort) {
        return smeltBronze;
    }
    if (mouldShort) {
        return fetchMould;
    }
    return null;
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') { return talkProfessor; }

    const stage = snap.stage;
    if (stage === undefined) { return waitStep('Observatory Quest journal stage unavailable'); }
    if (stage >= OBS_STAGE.COMPLETE) { return { kind: 'done' }; }

    if (stage === OBS_STAGE.SENT_TELESCOPE) {
        return customStep('look through the telescope', useTelescope);
    }

    if (stage === OBS_STAGE.GIVEN_MOULD) {
        if (heldId(snap, OBS_ID.LENS) > 0) { return talkProfessor; }
        // Why: `professor_glass` removes the glass and `professor_mould` immediately returns it, so it should be present at stage 5.
        const rebuild = supply(snap, { planks: false, bar: false, glass: true, mould: true });
        if (rebuild) { return rebuild; }
        return {
            kind: 'useOn',
            item: OBS_ITEM.LENS_MOULD,
            targetKind: 'item',
            target: OBS_ITEM.MOLTEN_GLASS,
            anchor: OBS_TILE.PROFESSOR,
            product: OBS_ITEM.LENS
        };
    }

    const errand = supply(snap, {
        planks: stage <= OBS_STAGE.STARTED,
        bar: stage <= OBS_STAGE.GIVEN_PLANKS,
        glass: stage <= OBS_STAGE.GIVEN_BRONZE,
        mould: stage <= OBS_STAGE.GIVEN_GLASS
    });
    if (errand) { return errand; }

    if (stage === OBS_STAGE.GIVEN_GLASS && snap.freeSlots !== undefined && snap.freeSlots < HANDBACK_SLOT) {
        return { kind: 'deposit', keep: [...OBSERVATORY_TOOLS] };
    }
    return talkProfessor;
}

/** The goblin guard's level; an account above it goes down with whatever food is left. */
const GUARD_LEVEL = 42;

/** The Ardougne side of the walk to the reception, where the furnace stands 65 tiles from the bank. */
const ARDOUGNE_SOUTH_Z = 3250;

// Why: the float is drawn once, before the errands, and the guard comes after every one of them.
// Why: asked at the furnace it is 103 tiles more; from the reception it would be 275 there and 275 back.

/** True when an account no stronger than the goblin guard is about to go down to him with less than half its food. */
export function observatoryFoodAgain(snap: QuestSnapshot, food: string | null = QuestFood.name): boolean {
    const key = food?.trim().toLowerCase();
    return !!key && (snap.inv.get(key) ?? 0) < FOOD_FLOAT / 2
        && snap.combatLevel !== undefined && snap.combatLevel <= GUARD_LEVEL
        && !!snap.tile && snap.tile.level === 0 && snap.tile.z >= ARDOUGNE_SOUTH_Z && snap.tile.z < 6400
        && decide(snap) === fetchMould;
}

// Why: the server gates nothing here, `craft_telescope_disc` has no level check, but the quest is listed at Crafting 10 and an account short of it is short of the rest of the trip too.
const OBS_PROVEN_SKILLS = { crafting: 10, mining: 1, smithing: 1, cooking: 1 } as const;

export function warnObservatoryReadiness(): string | null {
    const short = (Object.keys(OBS_PROVEN_SKILLS) as (keyof typeof OBS_PROVEN_SKILLS)[])
        .filter(s => Skills.level(s) < OBS_PROVEN_SKILLS[s])
        .map(s => `${s} ${Skills.level(s)}/${OBS_PROVEN_SKILLS[s]}`);
    if (short.length === 0) {
        return null;
    }
    return `below the proven profile (${short.join(', ')}); headed PASS at 70s across the board. `
        + 'The goblin guard on the keep gate is level 42 and turns on the bot the moment the gate moves.';
}

export const observatory: QuestModule = {
    record: questRecord('itgronigen'),
    bank: OBS_TILE.BANK,
    food: FOOD_FLOAT,
    foodAgain: snap => observatoryFoodAgain(snap),
    tools: [...OBSERVATORY_TOOLS],
    readStage: readObservatoryStage,
    journalIgnoresPack: true,
    warnReadiness: warnObservatoryReadiness,
    decide
};
