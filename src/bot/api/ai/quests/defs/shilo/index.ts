import { customStep as step, waitForJournal, waitStep } from '../../engine/questSteps.js';
import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { questRecord } from '../../data/quests.js';
import { flagValue, hasFlag, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { FOOD_FLOAT } from '../../food.js';
import { SV_ITEM, SV_TILE, shiloArea, type ShiloArea, type ShiloItem } from './areas.js';
import {
    CrumpledMemo,
    buryZadimus,
    crossCaveIn,
    crumpledMove,
    digMound,
    enterFissure,
    leaveAhZaRhoon,
    lightFissure,
    readScroll,
    resetCrumpledMemo,
    ropeFissure,
    takeCrumpledScroll,
    takeTatteredScroll,
    takeZadimusCorpse
} from './ahzarhoon.js';
import {
    craftBoneBeads,
    craftBoneKey,
    craftDeadBeads,
    deliverCorpse,
    leaveBerviriusTomb,
    searchBerviriusDolmen
} from './cairn.js';
import { prepareFindsTrip } from './finds.js';
import { SV_STAGE, readShiloProgress } from './journal.js';
import {
    TOMB_LOW_HP,
    climbRashRocks,
    enterRashTomb,
    leaveRashTomb,
    leaveTombChamber,
    passGate,
    placeBone,
    searchCarvedDoors,
    unlockCarvedDoors,
    workTheDolmen
} from './rashtomb.js';
import { startQuest, takeWampumBelt } from './start.js';
import { combatGear, resetCombatGear } from './gear.js';
import {
    FOOD_FALLBACKS,
    KARAMJA_PURSE,
    banked,
    foodHeld,
    held,
    owned,
    scanBank,
    sourceBones,
    sourceBronzeWire,
    sourceCoins,
    sourceFood,
    sourceLitCandle,
    sourceTools,
    withdrawFrom,
    worn
} from './supplies.js';

/** 3 recesses in the tomb door, one bone each. */
const TOMB_BONES = 3;

/** Enough to survive a Nazastarool phase and the Undead Ones between them. */
const TOMB_FOOD = FOOD_FLOAT;

// Why: a top-up is a return crossing to Ardougne, so a pack a few short still goes in; below this the tomb isn't worth entering.
const TOMB_FOOD_MIN = 4;

// Why: only coins, bones and food come from off the island, and there's no bank here until the quest opens Shilo's, so provisioning only runs on the mainland.

/** True while on Karamja, loosely bounded. */
function onKaramja(tile: WorldTile | null | undefined): boolean {
    if (!tile) {
        return false;
    }
    return tile.x >= 2735 && tile.x <= 3010 && tile.z >= 2870 && tile.z <= 3245;
}

function climbOut(): QuestStep {
    const exit = step('climb out of Ah Za Rhoon', log => leaveAhZaRhoon(log, exit));
    return exit;
}

// Why: a step that assumes open ground from inside a pocket sends the walker at a tile on the wrong side of a one-way crossing and spends 3 passes proving it unreachable.

/** A step out of the current sealed pocket, or null when on open ground. */
function escapePocket(area: ShiloArea): QuestStep | null {
    switch (area) {
        case 'ahZaRhoonNorth':
        case 'ahZaRhoonSouth':
            return climbOut();
        case 'berviriusTomb':
            return step("climb out of Bervirius' tomb", leaveBerviriusTomb);
        case 'rashInner':
            return step('leave the tomb chamber', leaveTombChamber);
        case 'rashLedge':
            return step('open the ancient gate back out', log => passGate('out', log));
        case 'rashEntry':
            return step("unlock Rashiliyia's tomb exit", leaveRashTomb);
        default:
            return null;
    }
}

/** Take `stepIfOpen` only once we are somewhere it can start from. */
function inTheOpen(area: ShiloArea, stepIfOpen: QuestStep): QuestStep {
    return escapePocket(area) ?? stepIfOpen;
}

/** For steps that enter their own pocket; escaping unconditionally would climb straight back out of the tomb the step walked into. */
function inTheOpenOrIn(area: ShiloArea, ownPocket: ShiloArea, stepIfOk: QuestStep): QuestStep {
    return area === ownPocket ? stepIfOk : inTheOpen(area, stepIfOk);
}

// Why: coins, bones and food can't be had on Karamja and the nearest bank is an ocean away, so all 3 are settled before the crossing.

/** Provision coins, bones and food before the crossing, or null. */
function provision(snap: QuestSnapshot, area: ShiloArea): QuestStep | null {
    if (area !== 'karamja' || onKaramja(snap.tile)) {
        return null;
    }
    const coins = sourceCoins(snap, KARAMJA_PURSE);
    if (coins) return coins;
    const wanted = bonesWanted(snap);
    const bones = sourceBones(snap, wanted);
    if (bones && bones.kind !== 'custom') return bones;
    const missingBones = Math.max(0, wanted - held(snap, SV_ITEM.BONES.id));
    const food = sourceFood(snap, TOMB_FOOD, missingBones);
    // Why: an empty larder is only fatal at the tomb door, so it waits there.
    return food && food.kind !== 'wait' ? food : bones;
}

/** Bank-first for anything the quest may have left behind on a previous run. */
function recoverFromBank(snap: QuestSnapshot, item: { id: number; name: string }): QuestStep | null {
    if (held(snap, item.id) > 0 || banked(snap, item.id) === 0) {
        return null;
    }
    return withdrawFrom([{ name: item.name, id: item.id, qty: 1 }]);
}

function stageStart(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    if (held(snap, SV_ITEM.WAMPUM_BELT.id) > 0) {
        return inTheOpen(area, step('show the Wampum belt to Trufitus', startQuest));
    }
    return recoverFromBank(snap, SV_ITEM.WAMPUM_BELT)
        ?? inTheOpen(area, step('ask Mosol Rei for the Wampum belt', takeWampumBelt));
}

/** Everything Jiminua stocks that the rest of the quest still wants, so one shop trip covers the fissure sequence and both crafts. */
function toolsFrom(stage: number): ShiloItem[] {
    const need: ShiloItem[] = [];
    if (stage <= SV_STAGE.SEARCHED_MOUND) need.push(SV_ITEM.SPADE);
    if (stage <= SV_STAGE.DUG_MOUND) need.push(SV_ITEM.CANDLE, SV_ITEM.TINDERBOX);
    if (stage <= SV_STAGE.LIT_MOUND) need.push(SV_ITEM.ROPE);
    need.push(SV_ITEM.CHISEL, SV_ITEM.BRONZE_BAR, SV_ITEM.HAMMER);
    return need;
}

function stageMound(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    const kit = sourceTools(snap, toolsFrom(SV_STAGE.STARTED));
    return kit ? inTheOpen(area, kit) : inTheOpen(area, step('dig the mound of earth open', digMound));
}

function stageLight(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    const candle = sourceLitCandle(snap, toolsFrom(SV_STAGE.DUG_MOUND));
    return candle
        ? inTheOpen(area, candle)
        : inTheOpen(area, step('drop a lit candle into the fissure', lightFissure));
}

function stageRope(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    const kit = sourceTools(snap, toolsFrom(SV_STAGE.LIT_MOUND));
    return kit ? inTheOpen(area, kit) : inTheOpen(area, step('tie the rope to the fissure', ropeFissure));
}

/** A step down into Ah Za Rhoon for a find, once the pack has room for every find and none of them is banked. */
function findsTrip(snap: QuestSnapshot, area: ShiloArea, take: QuestStep): QuestStep {
    const prep = prepareFindsTrip(snap, area === 'ahZaRhoonNorth' || area === 'ahZaRhoonSouth');
    return prep ? inTheOpen(area, prep) : take;
}

// Why: stages 7 to 9 render the same journal block until the Bervirius dolmen is searched, so this branch runs on flags and what is carried.

/** The next step for the stage 7-9 block. */
function stageMiddle(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    const inCaves = area === 'ahZaRhoonNorth' || area === 'ahZaRhoonSouth';

    if (!hasFlag(snap.progress, 'pommel-taken')) {
        // Why: Scroll progress disappears from the journal after the dolmen, so read each scroll before that point.
        if (!hasFlag(snap.progress, 'read-tattered')) {
            if (held(snap, SV_ITEM.TATTERED_SCROLL.id) > 0) {
                return step('read the tattered scroll', readScroll(SV_ITEM.TATTERED_SCROLL.id));
            }
            return findsTrip(snap, area, step('find the tattered scroll behind the loose rocks', takeTatteredScroll));
        }
        if (!hasFlag(snap.progress, 'read-crumpled')) {
            if (held(snap, SV_ITEM.CRUMPLED_SCROLL.id) > 0) {
                return step('read the crumpled scroll', readScroll(SV_ITEM.CRUMPLED_SCROLL.id));
            }
            return findsTrip(snap, area, step('search the old sacks for the crumpled scroll', takeCrumpledScroll));
        }
        if (held(snap, SV_ITEM.BONE_SHARD.id) === 0 && held(snap, SV_ITEM.BONE_KEY.id) === 0) {
            if (held(snap, SV_ITEM.ZADIMUS_CORPSE.id) > 0) {
                return inTheOpen(area, step("bury Zadimus on Tai Bwo Wannai's sacred ground", buryZadimus));
            }
            return findsTrip(snap, area, step('take the corpse from the ancient gallows', takeZadimusCorpse));
        }
        return inTheOpenOrIn(area, 'berviriusTomb', step("search the dolmen in Bervirius' tomb", searchBerviriusDolmen));
    }

    if (!hasFlag(snap.progress, 'found-door')) {
        return inTheOpen(area, step('search the carved doors for their lock', searchCarvedDoors));
    }

    if (held(snap, SV_ITEM.BONE_SHARD.id) === 0 && held(snap, SV_ITEM.BONE_KEY.id) === 0) {
        const banked = recoverFromBank(snap, SV_ITEM.BONE_KEY) ?? recoverFromBank(snap, SV_ITEM.BONE_SHARD);
        if (banked) return inTheOpen(area, banked);
        return held(snap, SV_ITEM.ZADIMUS_CORPSE.id) > 0
            ? inTheOpen(area, step("bury Zadimus on Tai Bwo Wannai's sacred ground", buryZadimus))
            : findsTrip(snap, area, step('take the corpse from the ancient gallows', takeZadimusCorpse));
    }

    if (inCaves) {
        return climbOut();
    }

    const craft = craftChain(snap, area, true);
    if (craft) {
        return craft;
    }
    return inTheOpen(area, step('unlock the carved doors with the bone key', unlockCarvedDoors));
}

/** The necklace and the key share a chisel; the beads are refused until the crumpled scroll is read, the key until the door is searched. */
function craftChain(snap: QuestSnapshot, area: ShiloArea, wantKey: boolean): QuestStep | null {
    // Why: past the carved doors the key is optional, since they stay unlocked and the tomb exit refuses anyone still carrying it.
    const needKey = wantKey && held(snap, SV_ITEM.BONE_KEY.id) === 0;
    const needBeads = owned(snap, SV_ITEM.DEAD_BEADS.id) === 0 && !worn(snap, SV_ITEM.DEAD_BEADS.id);
    if (!needKey && !needBeads) {
        return null;
    }
    // One trip: the chisel cuts both the key and the beads, and the bar and hammer are the necklace's wire.
    const need: ShiloItem[] = [SV_ITEM.CHISEL];
    if (needBeads && held(snap, SV_ITEM.BRONZE_WIRE.id) === 0) {
        need.push(SV_ITEM.BRONZE_BAR, SV_ITEM.HAMMER);
    }
    const kit = sourceTools(snap, need);
    if (kit) {
        return inTheOpen(area, kit);
    }
    if (needKey) {
        if (held(snap, SV_ITEM.BONE_SHARD.id) === 0) {
            return recoverFromBank(snap, SV_ITEM.BONE_SHARD)
                ?? findsTrip(snap, area, step('take the corpse from the ancient gallows', takeZadimusCorpse));
        }
        return step('cut the bone shard into a key', craftBoneKey);
    }
    if (held(snap, SV_ITEM.BONE_BEADS.id) === 0) {
        if (held(snap, SV_ITEM.SWORD_POMMEL.id) === 0) {
            return recoverFromBank(snap, SV_ITEM.SWORD_POMMEL)
                ?? inTheOpenOrIn(area, 'berviriusTomb', step("search the dolmen in Bervirius' tomb", searchBerviriusDolmen));
        }
        return step('carve the ivory pommel into beads', craftBoneBeads);
    }
    const wire = sourceBronzeWire(snap);
    if (wire) {
        return inTheOpen(area, wire);
    }
    return crumpledStep(snap, area) ?? step('thread the beads into the Beads of the Dead', craftDeadBeads);
}

/** Read the crumpled scroll before the wire when no journal line still shows it was read. */
function crumpledStep(snap: QuestSnapshot, area: ShiloArea): QuestStep | null {
    const scroll = SV_ITEM.CRUMPLED_SCROLL;
    switch (crumpledMove({
        journalRead: hasFlag(snap.progress, 'read-crumpled'),
        readThisRun: CrumpledMemo.read,
        refused: CrumpledMemo.refused,
        held: held(snap, scroll.id) > 0,
        banked: banked(snap, scroll.id) > 0,
        bankKnown: snap.bankKnown === true,
        nearBank: !onKaramja(snap.tile)
    })) {
        case 'read':
            return step('read the crumpled scroll', readScroll(scroll.id));
        case 'withdraw':
            return inTheOpen(area, withdrawFrom([{ name: scroll.name, id: scroll.id, qty: 1 }]));
        case 'scanBank':
            return inTheOpen(area, scanBank());
        case 'sacks':
            return step('search the old sacks for the crumpled scroll', takeCrumpledScroll);
        default:
            return null;
    }
}

/** How many recesses are still empty, per the journal. */
function bonesWanted(snap: QuestSnapshot): number {
    return Math.max(0, TOMB_BONES - (flagValue(snap.progress, 'bones-placed') ?? 0));
}

/** Nothing can be fetched from inside, so the bones and the food go in with us. */
function tombSupplies(snap: QuestSnapshot, bones: number): QuestStep | null {
    const food = foodHeld(snap) < TOMB_FOOD_MIN ? sourceFood(snap, TOMB_FOOD) : null;
    return (bones > 0 ? sourceBones(snap, bones) : null) ?? food;
}

/** Beads on before anything else: the gate summons Rashiliyia for anyone without them. */
function needBeads(snap: QuestSnapshot, area: ShiloArea): QuestStep | null {
    if (worn(snap, SV_ITEM.DEAD_BEADS.id)) {
        return null;
    }
    if (held(snap, SV_ITEM.DEAD_BEADS.id) > 0) {
        return { kind: 'equip', item: SV_ITEM.DEAD_BEADS.name };
    }
    return recoverFromBank(snap, SV_ITEM.DEAD_BEADS)
        ?? craftChain(snap, area, false)
        ?? waitStep('no Beads of the Dead to wear');
}

/** Engine stages 10 and 11: through the hillside doors, past the gate, down the rocks. */
function stageTomb(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    const craft = craftChain(snap, area, false);
    if (craft) {
        return craft;
    }
    const beads = needBeads(snap, area);
    if (beads) {
        return beads;
    }
    const wanted = bonesWanted(snap);
    // Bones come from Ardougne, so being short inside the tomb means walking back out.
    if (held(snap, SV_ITEM.BONES.id) < wanted && area !== 'karamja') {
        return escapePocket(area) ?? waitStep('short of bones and nowhere to go');
    }
    if (area === 'rashInner') {
        // The third bone opens the doors and pushes us through, so nothing is left once the journal catches up.
        return wanted > 0
            ? step('place a bone in the tomb door', placeBone)
            : waitStep('all three bones are placed — waiting for the journal');
    }
    if (area === 'rashLedge') {
        return step('climb down to the tomb chamber', log => climbRashRocks('down', log));
    }
    if (area === 'rashEntry') {
        return step('open the ancient gate', log => passGate('in', log));
    }
    const supplies = tombSupplies(snap, wanted);
    if (supplies) {
        return inTheOpen(area, supplies);
    }
    return inTheOpen(area, step("enter Rashiliyia's tomb", enterRashTomb));
}

/** Engine stages 12 and 14: the three Nazastarool forms, then the remains. */
function stageBoss(snap: QuestSnapshot, area: ShiloArea): QuestStep {
    if (owned(snap, SV_ITEM.RASH_CORPSE.id) > 0) {
        if (held(snap, SV_ITEM.RASH_CORPSE.id) === 0) {
            return recoverFromBank(snap, SV_ITEM.RASH_CORPSE) ?? waitStep('the remains are unreachable');
        }
        return inTheOpenOrIn(area, 'berviriusTomb', step("lay the remains on Bervirius' dolmen", deliverCorpse));
    }
    const collecting = area === 'rashInner' && hasFlag(snap.progress, 'naza:3');
    if (!collecting && foodHeld(snap) === 0) {
        const restock = escapePocket(area) ?? sourceFood(snap, TOMB_FOOD);
        if (restock) return restock;
    }
    if (area === 'rashInner') {
        return step('search the tomb dolmen', workTheDolmen);
    }
    if (area === 'rashLedge') {
        return step('climb down to the tomb chamber', log => climbRashRocks('down', log));
    }
    if (area === 'rashEntry') {
        return step('open the ancient gate', log => passGate('in', log));
    }
    const beads = needBeads(snap, area);
    if (beads) {
        return beads;
    }
    const supplies = tombSupplies(snap, 0);
    if (supplies) {
        return inTheOpen(area, supplies);
    }
    return inTheOpen(area, step("enter Rashiliyia's tomb", enterRashTomb));
}

export function decide(snap: QuestSnapshot): QuestStep {
    const area = shiloArea(snap.tile);

    if (snap.journal === 'complete' || (snap.stage ?? -1) >= SV_STAGE.COMPLETE) {
        return escapePocket(area) ?? { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (snap.stage === undefined) {
        return waitStep('Shilo Village journal stage unavailable');
    }
    if (area === 'unknown') {
        return waitStep('player location unavailable');
    }

    const gear = combatGear(snap);
    if (gear) {
        return gear.kind === 'custom' ? gear : inTheOpen(area, gear);
    }

    const supplies = provision(snap, area);
    if (supplies) {
        return supplies;
    }

    switch (snap.stage) {
        case SV_STAGE.NOT_STARTED:
            return stageStart(snap, area);

        case SV_STAGE.STARTED:
        case SV_STAGE.SEARCHED_MOUND:
            return stageMound(snap, area);

        case SV_STAGE.DUG_MOUND:
            return stageLight(snap, area);

        case SV_STAGE.LIT_MOUND:
            return stageRope(snap, area);

        case SV_STAGE.ROPED_MOUND:
            return inTheOpen(area, step('climb down the fissure into Ah Za Rhoon', enterFissure));

        case SV_STAGE.ENTERED_AH_ZA_RHOON:
            return stageMiddle(snap, area);

        case SV_STAGE.UNLOCKED_RASH_TOMB:
            return stageTomb(snap, area);

        case SV_STAGE.UNLOCKED_TOMBDOOR:
            return stageBoss(snap, area);

        default:
            return waitStep(`Shilo Village stage ${snap.stage} is not implemented`);
    }
}

export const shilo: QuestModule = {
    record: questRecord('zombiequeen'),
    travelArea: tile => {
        if (tile.level === 0 && shiloArea(tile) === 'rashInner') return 'rashInner';
        return SV_TILE.PALM_TREES.distanceTo(tile) <= 2 ? 'rashTombPalms' : 'unknown';
    },
    onStart: () => {
        resetCombatGear();
        resetCrumpledMemo();
    },
    exit: leaveBerviriusTomb,
    recover: tile => tile.level === 0 && Quests.status('Shilo Village') === 'complete' ? escapePocket(shiloArea(tile)) : null,
    resumeAt: tile => tile.level === 0 && ['ahZaRhoonNorth', 'ahZaRhoonSouth', 'berviriusTomb', 'rashEntry', 'rashLedge', 'rashInner'].includes(shiloArea(tile)),
    bank: SV_TILE.ARDOUGNE_BANK,
    ownsInventory: true,
    readProgress: readShiloProgress,
    // This object is built at import, before the food setting is read; the host merges the configured food in.
    sustain: { foods: [...FOOD_FALLBACKS], eatBelowHp: TOMB_LOW_HP },
    decide
};

export { crossCaveIn, onKaramja };
