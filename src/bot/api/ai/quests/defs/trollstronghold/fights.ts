// docs/reference/quest-fight-model.md
import { foodHealAmount } from '../../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc, type Foe } from '../../fight/melee.js';
import { foodBites } from '../../fight/model.js';
import { fightAccount, leastBites, planFight, wearing } from '../../fight/plan.js';
import { fightStyle, handSupplies, type OpenFight } from '../../fight/style.js';
import { FOOD_FLOAT, QUEST_RATIONS, QuestFood } from '../../food.js';
import { strikeCasts, strikesFor, strikesLeft } from '../../strike.js';
import { committed, FALADOR_WEST_BANK, trollZone } from './areas.js';

const DAD_ID = 1125;
const GENERAL_ID = 1116;
const DAD = foeByNpc(DAD_ID)!;
const GENERAL = foeByNpc(GENERAL_ID)!;
/** Twig and Berry once a hand in the pocket has woken them. */
const GUARD: Foe = foeByNpc(1126)!;

// Why: Dad gives up at the blow that leaves him under 20 hitpoints, heals a point in 10 ticks, and is gone 1000 ticks after the gate put him in the arena.
const DAD_HITPOINTS = DAD.hitpoints - 19;
const DAD_CLOCK = { healTicks: 10, lasts: 1000 };
const DAD_FIGHT: OpenFight = {
    melee: { foe: { ...DAD, hitpoints: DAD_HITPOINTS }, flick: true, ...DAD_CLOCK },
    cast: [{ npc: DAD_ID, hitpoints: DAD_HITPOINTS, ...DAD_CLOCK }],
    cover: COVERS.dad
};
const GENERAL_FIGHT: OpenFight = { melee: { foe: GENERAL, flick: true }, cast: [{ npc: GENERAL_ID }], cover: COVERS.trollGeneral };
const FIGHTS = [DAD_FIGHT, GENERAL_FIGHT];
const SHOTS = FIGHTS.flatMap(fight => fight.cast);

/** Whether the account shoots Dad and the general: it would lose to one of them by hand in this kit, and its Strikes bring both down. */
export function shootsTrolls(snap: QuestSnapshot, kit: readonly string[] = []): boolean {
    const kitted = wearing(snap, kit);
    return FIGHTS.some(fight => fightStyle(kitted, fight) === 'cast') && strikeCasts(snap, SHOTS) !== null;
}

/** The step that packs what is left of the two fights; null when the pack wins them, and past the stile while a Strike is left. */
export function trollSupplies(snap: QuestSnapshot, shoots: boolean, dadStands: boolean, keep: readonly string[]): QuestStep | null {
    const climbing = committed(trollZone(snap.tile));
    if (shoots) return climbing && strikesLeft(snap) ? null : strikesFor(snap, dadStands ? SHOTS : GENERAL_FIGHT.cast, keep);
    if (climbing) return null;
    for (const fight of dadStands ? FIGHTS : [GENERAL_FIGHT]) {
        const step = handSupplies(snap, { ...fight, cast: SHOTS }, FALADOR_WEST_BANK);
        if (step) return step;
    }
    return null;
}

/** Whether the pack wins against a woken cell guard. */
export function beatsGuards(snap: QuestSnapshot): boolean {
    const me = fightAccount(snap, GUARD);
    return !me || planFight({ foe: GUARD, flick: true }, me, foodBites(snap.inv, QUEST_RATIONS)).ok;
}

/** Whether a full float of food would win against one in this kit, for an account that has yet to pack it. */
export function couldBeatGuards(snap: QuestSnapshot, kit: readonly string[]): boolean {
    const me = fightAccount(wearing(snap, kit), GUARD);
    return !me || leastBites({ foe: GUARD, flick: true }, me, foodHealAmount(QuestFood.name ?? 'Trout'), FOOD_FLOAT) !== null;
}
