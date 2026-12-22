// docs/reference/quest-covers.md
import type { QuestSnapshot, QuestStep } from '../engine/types.js';
import { COVERS } from '../fight/covers.js';
import { foeByNpc } from '../fight/melee.js';
import { altarStep, packWins } from '../fight/plan.js';
import { fightStyle, stillShooting, type FightStyle, type OpenFight } from '../fight/style.js';
import { QUEST_RATIONS } from '../food.js';
import { questPickaxe } from '../pickaxe.js';
import { STRIKE_RUNES, strikesFor } from '../strike.js';

export const CAPTAIN_ID = 830;

export const CAPTAIN_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(CAPTAIN_ID)!, flick: true },
    cast: [{ npc: CAPTAIN_ID }],
    cover: COVERS.mercenaryCaptain
};

// Why: the gate behind him lets a pickaxe through and no other weapon or armour, so the quest wears nothing else from the pass on.
/** The account as it meets the captain. */
function atTheCamp(snap: QuestSnapshot): QuestSnapshot {
    const pick = questPickaxe(snap, { wield: true });
    return { ...snap, worn: new Set(pick ? [pick.name.toLowerCase()] : []), wornIds: new Set(pick ? [pick.id] : []) };
}

export const captainStyle = (snap: QuestSnapshot): FightStyle => fightStyle(atTheCamp(snap), CAPTAIN_FIGHT);

/** The runes his fight takes from an account that shoots him. */
export const captainRunes = (snap: QuestSnapshot): readonly string[] => captainStyle(snap) === 'cast' ? STRIKE_RUNES : [];

/** The step that packs what his fight takes: Strikes, a full prayer bar, or the quest's own food from `ration`; null when the pack has it. */
export function captainSupplies(snap: QuestSnapshot, keep: readonly string[], ration: () => QuestStep | null): QuestStep | null {
    const met = atTheCamp(snap);
    if (captainStyle(snap) === 'cast') {
        return stillShooting(met, COVERS.mercenaryCaptain) ? null : strikesFor(met, CAPTAIN_FIGHT.cast, keep);
    }
    if (packWins(met, [CAPTAIN_FIGHT.melee], QUEST_RATIONS)) return null;
    return altarStep(snap) ?? ration();
}
