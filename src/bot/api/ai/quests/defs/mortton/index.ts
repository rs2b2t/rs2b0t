import { customStep as custom, decideJournalStage, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { flagValue } from '../../engine/types.js';
import { PACKED_FOODS } from '../../food.js';
import { kitStep, MELEE_KIT_WORDS } from '../../kit.js';
import { underProtection } from '../../prayer.js';
import { STRIKE_RUNES } from '../../strike.js';
import { inMortton, SM_ID, SM_NPC, SM_STAGE, SM_TILE } from './areas.js';
import { readMorttonProgress, SM_FLAG } from './journal.js';
import { bodiedPyre, cremateShade, DOSES_PER_PYRE_LOG, loadedPyre, makePyreLogs } from './pyre.js';
import { huntShade, REMAINS_WANTED, shadesOwed, shadeSupplies } from './shades.js';
import {
    ashesShort,
    fillVial,
    heldId as held,
    kit,
    logsShort,
    makeAshes,
    permSerumVialId,
    recoverSerum,
    recoverPyreSupplies,
    serumsShort,
    SM_TOOLS
} from './supplies.js';
import {
    altarLit,
    lightAltar,
    repairTemple,
    sanctifyOil,
    sanctifySerum,
    SANCTITY_TO_SANCTIFY_SERUM,
    templeRepaired,
    templeSanctity
} from './temple.js';
import {
    buildersOrder,
    dropDown,
    dropJunk,
    generalOrder,
    handoverAndStock,
    identifyTarromin,
    JUNK_IDS,
    mixSerum,
    mixUnfinished,
    RAZMIRE_START_SCRIPT,
    readDiary,
    searchTable,
    setsThatFit,
    shopAtRazmire,
    takeDiary,
    takeVial,
    ULSQUIRE_TEMPLE_SCRIPT,
    visit
} from './town.js';

/** Remains kept past Ulsquire's study: one for the pyre, one against a failed cremation. */
const SPARE_REMAINS = 2;

const razmire = (script: readonly string[]): QuestStep =>
    custom('talk to Razmire', visit(SM_NPC.RAZMIRE, SM_NPC.RAZMIRE_AFFLICTED, SM_TILE.RAZMIRE, script));

const ulsquire = (script: readonly string[]): QuestStep =>
    custom('talk to Ulsquire', visit(SM_NPC.ULSQUIRE, SM_NPC.ULSQUIRE_AFFLICTED, SM_TILE.ULSQUIRE, script));

/** Doses of sacred oil in the pack; a pyre log wants two. */
function sacredDoses(snap: QuestSnapshot): number {
    return held(snap, SM_ID.SACRED_OIL4) * 4 + held(snap, SM_ID.SACRED_OIL3) * 3
        + held(snap, SM_ID.SACRED_OIL2) * 2 + held(snap, SM_ID.SACRED_OIL1);
}

/** Sacred oil, or the pyre logs it became, or the olive oil it comes from. */
function haveOil(snap: QuestSnapshot, madeLogs = true): boolean {
    return (madeLogs && held(snap, SM_ID.PYRE_LOGS) > 0)
        || sacredDoses(snap) >= DOSES_PER_PYRE_LOG
        || held(snap, SM_ID.OLIVE_OIL4) + held(snap, SM_ID.OLIVE_OIL3) + held(snap, SM_ID.OLIVE_OIL2) > 0;
}

// Why: sanctity is a player varp only this character's building earns, and the shell is world state the shades knock down, so a flame leg can owe material either way.

/** True while the flame legs still owe the temple building work. */
function needsTemple(snap: QuestSnapshot): boolean {
    return (flagValue(snap.progress, SM_FLAG.SANCTITY) ?? 0) < SANCTITY_TO_SANCTIFY_SERUM
        || (flagValue(snap.progress, SM_FLAG.REPAIRED) ?? 0) < 100;
}

/** Fresh material for the temple, whether already carried or still in the pool. */
function buildReady(snap: QuestSnapshot): boolean {
    const pool = flagValue(snap.progress, SM_FLAG.RESOURCES) ?? 0;
    const carried = Math.min(
        held(snap, SM_ID.PLANK),
        held(snap, SM_ID.LIMESTONE_BRICK),
        Math.floor(held(snap, SM_ID.SWAMP_PASTE) / 5)
    );
    return carried > 0 || pool > 5;
}

// Why: the shelf, table and 2 vial spawns all sit in Herbi Flax's house and the herb table is a one-shot, so the serum chain runs to completion first.

/** The next step toward the serums this quest still owes, or null when it owes none. */
function serumLeg(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (stage < SM_STAGE.READ_DIARY || serumsShort(snap, stage) === 0) {
        return null;
    }
    if (held(snap, SM_ID.TARROMIN_UNF) > 0) {
        return held(snap, SM_ID.ASHES) > 0
            ? custom('mix serum 207', mixSerum)
            : waitStep('no ashes for the serum');
    }
    if (held(snap, SM_ID.TARROMIN) > 0) {
        if (held(snap, SM_ID.VIAL_WATER) > 0) {
            return custom('mix the unfinished potion', mixUnfinished);
        }
        return held(snap, SM_ID.VIAL_EMPTY) > 0
            ? custom('fill a vial at the sink', fillVial)
            : custom('take an empty vial', takeVial);
    }
    if (held(snap, SM_ID.UNID_TARROMIN) > 0) {
        return custom('identify the tarromin', identifyTarromin);
    }
    return custom('search the smashed table for herbs', searchTable);
}

// Why: the bank is 200 tiles from the town, so what the shades take is packed on the approach, and kit alone is not worth the way back.
/** What the shades still to kill take, or the account's own kit for a stay among them; null once it is packed. */
function gearLeg(snap: QuestSnapshot, stage: number): QuestStep | null {
    const away = !inMortton(snap.tile);
    if (away && !snap.bankKnown) return { kind: 'scanBank' };
    if (shadesOwed(snap, stage) > 0) return shadeSupplies(snap, stage);
    const kit = kitStep(snap);
    return away || kit?.kind !== 'withdraw' ? kit : null;
}

// Why: both counters live behind Razmire's cured face, so anything missing is bought before the leg that needs it; the olive oil waits until the rebuild has spent the 11 slots of plank, brick and paste.

/** The next shopping trip at Razmire's counters, or null when the pack is stocked. */
function shopLeg(snap: QuestSnapshot, want: { building: boolean; oil: boolean; madeLogs?: boolean }): QuestStep | null {
    const wantHammer = want.building && held(snap, SM_ID.HAMMER) === 0;
    const wantOil = want.oil && !haveOil(snap, want.madeLogs);
    if (wantHammer || wantOil) {
        return custom("buy from Razmire's general store", shopAtRazmire(generalOrder({ hammer: wantHammer, oil: wantOil })));
    }
    if (want.building && !buildReady(snap)) {
        const sets = setsThatFit(snap.freeSlots ?? 0);
        if (sets === 0) {
            return waitStep('no pack room for building material');
        }
        return custom('buy temple materials from Razmire', shopAtRazmire(buildersOrder(sets)));
    }
    return null;
}

// Why: the flame has to be alight before either use-on answers, and sanctifying a vial of serum costs no dose and buys a villager who never reverts.

// Why: shades hunt through the work at the temple and every blow of theirs is melee.
const prayed = (leg: (log: (m: string) => void) => Promise<boolean>) => (log: (m: string) => void): Promise<boolean> =>
    underProtection('melee', () => leg(log));

// Why: the lit altar is `loc_change(templefire_altar, 99)` too, so the oil, which moves the stage, goes in first and the optional serum takes what's left of the flame.

/** Light the altar, sanctify the oil, and bank a permanent serum against the last conversation. */
async function altarLeg(log: (m: string) => void): Promise<boolean> {
    // The shades knock the shell down behind the bot, and only a shell at 100% arms the altar.
    if (templeRepaired() < 100 && !(await repairTemple(log))) {
        return false;
    }
    if (!(await lightAltar(log))) {
        return false;
    }
    if (!(await sanctifyOil(log))) {
        return false;
    }
    if (permSerumVialId() === null && templeSanctity() >= SANCTITY_TO_SANCTIFY_SERUM) {
        if (altarLit() === null) {
            await lightAltar(log);
        }
        await sanctifySerum(log);
    }
    return true;
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    if (stage >= SM_STAGE.COMPLETE) {
        return { kind: 'done' };
    }

    const cremating = stage >= SM_STAGE.CREATED_SACRED_OIL && stage < SM_STAGE.LIT_PYRE;
    const madeLogs = stage >= SM_STAGE.CREATED_PYRE_LOGS;
    const remainsPlaced = cremating && bodiedPyre() !== null;
    const logsPlaced = remainsPlaced || (cremating && loadedPyre() !== null);
    if (logsPlaced && held(snap, SM_ID.TINDERBOX) > 0 && (remainsPlaced || held(snap, SM_ID.REMAINS) > 0)) {
        return custom('cremate the shade', cremateShade);
    }
    const supplyStage = cremating && !logsPlaced ? (madeLogs ? SM_STAGE.CREATED_PYRE_LOGS : SM_STAGE.CREATED_SACRED_OIL) : stage;
    if (cremating) {
        const recovery = recoverPyreSupplies(snap,
            madeLogs && !logsPlaced && held(snap, SM_ID.PYRE_LOGS) === 0,
            !logsPlaced && !haveOil(snap, madeLogs),
            !remainsPlaced && held(snap, SM_ID.REMAINS) === 0);
        if (recovery) return recovery;
    }

    const recovery = recoverSerum(snap, supplyStage);
    if (recovery) {
        return recovery;
    }
    const supplies = kit(snap, supplyStage);
    if (supplies) {
        return supplies;
    }
    const gear = gearLeg(snap, stage);
    if (gear) {
        return gear;
    }
    // Why: the ashes and the pyre log both come from the Varrock spawns, so the burn happens once, before the swamp crossing.
    if (ashesShort(snap, supplyStage) > 0 || logsShort(snap, supplyStage) > 0) {
        return custom('burn logs for ashes', makeAshes({
            ashes: held(snap, SM_ID.ASHES) + ashesShort(snap, supplyStage),
            logs: madeLogs && held(snap, SM_ID.PYRE_LOGS) > 0 ? 0 : 1
        }));
    }

    if (stage === SM_STAGE.NOT_STARTED) {
        return held(snap, SM_ID.DIARY) > 0
            ? custom("read Herbi Flax's diary", readDiary)
            : custom("take Herbi Flax's diary", takeDiary);
    }

    const serum = serumLeg(snap, stage);
    if (serum) {
        return serum;
    }
    // The diary has done its job, and a rotted lobster is a slot the temple load needs.
    if (stage >= SM_STAGE.MADE_SERUM && JUNK_IDS.some(id => held(snap, id) > 0)) {
        return custom('drop the diary and the rotten food', dropJunk);
    }
    // Past Ulsquire's study only the pyre wants remains, and a spare covers a failed cremation.
    if (stage >= SM_STAGE.SHADES_TO_ULSQUIRE && held(snap, SM_ID.REMAINS) > SPARE_REMAINS) {
        return custom('drop the spare remains', log => dropDown([{ id: SM_ID.REMAINS, keep: SPARE_REMAINS }], log));
    }

    switch (stage) {
        case SM_STAGE.READ_DIARY:
        case SM_STAGE.MADE_SERUM:
            return razmire(RAZMIRE_START_SCRIPT);
        case SM_STAGE.KILL_SHADES:
        case SM_STAGE.KILLED_1:
        case SM_STAGE.KILLED_2:
        case SM_STAGE.KILLED_3:
        case SM_STAGE.KILLED_4:
            return custom('hunt a Loar Shade', huntShade(snap));
        case SM_STAGE.KILLED_5: {
            if (held(snap, SM_ID.REMAINS) < REMAINS_WANTED) {
                return custom('hunt a Loar Shade', huntShade(snap));
            }
            const wantHammer = held(snap, SM_ID.HAMMER) === 0;
            // Why: the hammer is one slot and wouldn't fit after 11 slots of material, so it's bought first.
            const orders = [
                ...(wantHammer ? [generalOrder({ hammer: true, oil: false })] : []),
                buildersOrder(setsThatFit((snap.freeSlots ?? 0) - (wantHammer ? 1 : 0)))
            ];
            return custom('hand Razmire the remains and stock up', handoverAndStock(orders));
        }
        case SM_STAGE.SHADES_TO_RAZMIRE: {
            const shop = shopLeg(snap, { building: true, oil: false });
            return shop ?? ulsquire([]);
        }
        case SM_STAGE.SHADES_TO_ULSQUIRE:
            return ulsquire(ULSQUIRE_TEMPLE_SCRIPT);
        case SM_STAGE.ULSQUIRE_TEMPLE:
        case SM_STAGE.REBUILD_TEMPLE: {
            const shop = shopLeg(snap, { building: true, oil: false });
            return shop ?? custom('rebuild the Flamtaer temple', prayed(repairTemple));
        }
        case SM_STAGE.CAN_LIGHT_ALTAR: {
            const shop = shopLeg(snap, { building: needsTemple(snap), oil: true });
            return shop ?? custom('light the altar and sanctify the oil', prayed(altarLeg));
        }
        case SM_STAGE.CREATED_SACRED_OIL:
        case SM_STAGE.CREATED_PYRE_LOGS:
        case SM_STAGE.LOGS_ON_PYRE: {
            if (!remainsPlaced && held(snap, SM_ID.REMAINS) === 0) return custom('hunt a Loar Shade', huntShade(snap));
            if (logsPlaced || (madeLogs && held(snap, SM_ID.PYRE_LOGS) > 0)) return custom('cremate the shade', cremateShade);
            if (sacredDoses(snap) >= DOSES_PER_PYRE_LOG) return custom('soak the logs in sacred oil', makePyreLogs);
            const shop = shopLeg(snap, { building: needsTemple(snap), oil: true, madeLogs });
            if (shop) {
                return shop;
            }
            return custom('sanctify more oil in the flame', prayed(altarLeg));
        }
        case SM_STAGE.LIT_PYRE:
            return ulsquire([]);
        default:
            return waitStep(`unmapped stage ${stage}`);
    }
}

export const mortton: QuestModule = {
    record: questRecord('mortton'),
    // Varrock for the approach, Canifis for anything Morytania forces a restock of.
    bank: 'nearest',
    tools: [...SM_TOOLS, ...STRIKE_RUNES, ...MELEE_KIT_WORDS],
    ownsInventory: true,
    readProgress: readMorttonProgress,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.5 },
    decide
};
