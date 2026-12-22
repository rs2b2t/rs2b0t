// docs/reference/quest-fight-model.md
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { kittedSupplies, packedStyle, type FightStyle, type OpenFight } from '../../fight/style.js';
import { kitStep } from '../../kit.js';
import { bestBanked, bestHeld } from '../../weapons.js';
import { SEERS_BANK } from './areas.js';

/** The Earth elemental that mining a Pile of Rock sets down on the account. */
export const ROCK_ELEMENTAL = 1023;
/** Ticks it stays. */
export const ROCK_LIFE = 500;
/** Ticks of those that a caster spends on the way out of its leash. */
const WALK_OUT = 20;

export const ROCK_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(ROCK_ELEMENTAL)!, lasts: ROCK_LIFE, flick: true },
    cast: [{ npc: ROCK_ELEMENTAL, castTicks: 6, lasts: ROCK_LIFE - WALK_OUT }],
    cover: COVERS.rockElemental
};

/** How the pack takes the fight as it stands. */
export const rockStyle = (snap: QuestSnapshot): FightStyle => packedStyle(snap, ROCK_FIGHT) ?? 'cast';

// Why: the armour and food for it cost a strong account more time at the bank than they save it in the fight, a weapon does not.
/** The step that packs what the fight takes; null when the pack has it. */
export function rockSupplies(snap: QuestSnapshot, keep: readonly string[] = []): QuestStep | null {
    const weapon = bestHeld(snap) ?? bestBanked(snap);
    const wield = weapon ? kitStep(snap, [weapon]) : null;
    if (wield) return wield;
    return packedStyle(snap, ROCK_FIGHT) ? null : kittedSupplies(snap, ROCK_FIGHT, SEERS_BANK, keep);
}
