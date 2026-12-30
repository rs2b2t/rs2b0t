import { customStep as custom, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import { hasFlag, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { CAVE_HOPS, COMMANDER, COMMANDER_INSPECT, FALADOR_WEST_BANK, MC_FOOD_TARGET, MC_OBJ, NULODION, handOverBank } from './areas.js';
import { MC_FLAG, MC_STAGE, readDwarfCannonProgress } from './journal.js';
import { fetchRemains, fixRailings, inCave, repairCannon, rescueChild } from './repair.js';

export { MCANNON_QUEST, MC_FLAG, MC_STAGE, parseDwarfCannonJournal, readDwarfCannonProgress } from './journal.js';
export { CANNON_PARTS, MC_OBJ, MC_TILE, RAILINGS } from './areas.js';

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage;
    if (snap.journal === 'complete' || (stage ?? 0) >= MC_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (stage === undefined) {
        return waitStep('Dwarf Cannon journal stage unavailable');
    }

    if (stage === MC_STAGE.NOT_STARTED) {
        return talkTo(COMMANDER);
    }
    if (stage === MC_STAGE.RAILINGS) {
        return hasFlag(snap.progress, MC_FLAG.RAILINGS_DONE)
            ? talkTo(COMMANDER)
            : custom('replace the six broken railings', fixRailings);
    }
    if (stage === MC_STAGE.GUARD_TOWER) {
        return heldId(snap, MC_OBJ.REMAINS.id) > 0
            ? talkTo(COMMANDER)
            : custom('take the dwarf remains from the watchtower', fetchRemains);
    }
    if (stage === MC_STAGE.GOBLIN_CAVE || stage === MC_STAGE.FIND_CHILD) {
        return custom("search the goblin cave crate for Gilob's son", log => rescueChild(false, log));
    }
    if (stage === MC_STAGE.CHILD_RESCUED) {
        return inCave(snap.tile)
            ? custom('leave the goblin cave by the mud pile', log => rescueChild(true, log))
            : talkTo(COMMANDER);
    }
    if (stage === MC_STAGE.FIX_CANNON) {
        // Why: The Commander replaces lost toolkits at stages 6 and 7.
        return heldId(snap, MC_OBJ.TOOLKIT.id) > 0
            ? custom('repair the broken multicannon', repairCannon)
            : talkTo(COMMANDER);
    }
    if (stage === MC_STAGE.CANNON_FIXED) {
        return talkTo(COMMANDER_INSPECT);
    }
    if (stage === MC_STAGE.SEE_NULODION) {
        return talkTo(NULODION);
    }
    if (stage === MC_STAGE.RETURN_NOTES) {
        // Why: Nulodion re-issues whichever of the 2 is missing, one a talk, and the Commander refuses the hand-over without both.
        const missing = [MC_OBJ.NOTES, MC_OBJ.MOULD].filter(item => heldId(snap, item.id) === 0);
        // Why: a quest begun in between banks the pack, and Nulodion stands a mountain away from the Commander.
        if (missing.length > 0 && missing.every(item => bankedId(snap, item.id) > 0)) {
            return { kind: 'withdraw', items: missing.map(item => ({ name: item.name, id: item.id, qty: 1 })), bank: handOverBank(snap.tile) };
        }
        return talkTo(missing.length === 0 ? COMMANDER : NULODION);
    }
    return waitStep(`unrecognized Dwarf Cannon stage ${stage}`);
}

function warnDwarfCannonReadiness(): string | null {
    const bits: string[] = [];
    if (Skills.level('crafting') < 40 && Skills.level('smithing') < 40) {
        bits.push('every railing and cannon part is a Crafting/Smithing roll — below 40 in both, expect repeated failures and self-damage');
    }
    if (Skills.level('hitpoints') < 30) {
        bits.push(`the goblin cave is twenty goblins deep (hp=${Skills.level('hitpoints')})`);
    }
    return bits.length > 0 ? `Dwarf Cannon: ${bits.join('; ')}` : null;
}

// Why: QuestEngine only reads `tools` for the spillover keep list and never provisions it, so a resume mid-quest doesn't bank its own state.
// Why: the quest buys nothing, and a float would walk to the pinned bank on every activation, which from the goblin cave is a route that doesn't exist and costs 90s to prove.

export const dwarfcannon: QuestModule = {
    record: questRecord('mcannon'),
    bank: FALADOR_WEST_BANK,
    hops: [...CAVE_HOPS],
    food: MC_FOOD_TARGET,
    coinFloat: 0,
    tools: ['coins', 'tool kit', 'dwarf remains', "nulodion's notes", 'ammo mould', 'railing'],
    readProgress: readDwarfCannonProgress,
    sustain: { foods: ['Lobster', 'Trout', 'Bread'], eatBelowHp: 0.6 },
    warnReadiness: warnDwarfCannonReadiness,
    decide
};
