// docs/reference/quest-fight-model.md
import { foodHealAmount } from '../../../../combat/food.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc, type Foe } from '../../fight/melee.js';
import { foodBites } from '../../fight/model.js';
import { fightAccount, leastBites, planFight, wearing } from '../../fight/plan.js';
import { fightStyle, handSupplies, type FightStyle, type OpenFight } from '../../fight/style.js';
import { FOOD_FLOAT, QUEST_RATIONS, QuestFood } from '../../food.js';
import { strikesFor, strikesLeft } from '../../strike.js';
import { committed, FALADOR_WEST_BANK, FOOD_FLOOR, trollZone } from './areas.js';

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
// Why: Dad and the throwers eat from the same pack before him, so he is taken by hand on what still fits beside their share.
const GENERAL_FIGHT: OpenFight = { melee: { foe: GENERAL, flick: true }, cast: [{ npc: GENERAL_ID }], cover: COVERS.trollGeneral, most: 16 };
/** Slots the runes of a Strike fill. */
const RUNE_SLOTS = 3;

/** How the account takes each of the two. */
export interface TrollStyles {
    dad: FightStyle;
    general: FightStyle;
}

// Why: Dad heals faster than the Strikes under Magic 15 hurt him and the general falls to them from level 1, so each is judged alone. An account that shoots Dad may have left its armour in the bank, and shoots the general as well.
/** How the account takes Dad and the general in this kit. */
export function trollStyles(snap: QuestSnapshot, kit: readonly string[] = []): TrollStyles {
    const kitted = wearing(snap, kit);
    const dad = fightStyle(kitted, DAD_FIGHT);
    return { dad, general: dad === 'cast' ? dad : fightStyle(kitted, GENERAL_FIGHT) };
}

/** The snapshot with this many of its weakest rations fewer in the pack. */
function sparing(snap: QuestSnapshot, bites: number): QuestSnapshot {
    const inv = new Map(snap.inv);
    for (const name of QUEST_RATIONS.map(ration => ration.toLowerCase()).reverse()) {
        const held = inv.get(name) ?? 0;
        const spared = Math.min(bites, held);
        inv.set(name, held - spared);
        bites -= spared;
    }
    return { ...snap, inv };
}

// Why: the throwers stand between the two trolls, and an account that comes to them with fewer bites than the floor turns back to the bank.
/** The step that packs what is left of the two fights; null when the pack wins them, and past the stile while a Strike is left for the one that is shot. */
export function trollSupplies(snap: QuestSnapshot, { dad, general }: TrollStyles, dadStands: boolean, keep: readonly string[]): QuestStep | null {
    const ahead = [...(dadStands ? [{ fight: DAD_FIGHT, style: dad }] : []), { fight: GENERAL_FIGHT, style: general }];
    const shots = ahead.flatMap(({ fight, style }) => style === 'cast' ? fight.cast : []);
    const packed = shots.length === 0 || strikesLeft(snap);
    if (committed(trollZone(snap.tile))) return packed ? null : strikesFor(snap, shots, keep);
    const [first, ...after] = ahead.flatMap(({ fight, style }) => style === 'melee' ? [fight] : []);
    const pack = { ...sparing(snap, FOOD_FLOOR), freeSlots: Math.max(0, (snap.freeSlots ?? 0) - (packed ? 0 : RUNE_SLOTS)) };
    return (first ? handSupplies(pack, first, FALADOR_WEST_BANK, after) : null) ?? (shots.length > 0 ? strikesFor(snap, shots, keep) : null);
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
