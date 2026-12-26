import { inventoryAndBankCount as owned, heldId as held, wornId } from '../../engine/snapshotItems.js';
import { flagValue, type QuestSnapshot } from '../../engine/types.js';
import { fighterVs, foeByNpc, foePeakHit, foePerAttack, rollHit, wornBonuses, type Fighter, type Foe } from '../../fight/melee.js';
import { FIGHT_INCOMING_SCALE } from '../../fight/model.js';
import { DS_ID } from '../dragonslayer/areas.js';
import { WT_ITEM } from './areas.js';
import { WATCHTOWER_STAGE } from './journal.js';

const BLUE_DRAGON = 55;
const GREATER_DEMON = 83;
const OGRE_CHIEFTAIN = 852;

/** Rune armour's level; an account under it has its stay in the enclave priced, and its pack made up for it. */
const LOW_DEFENCE = 40;
/** The rest of the food is spilled by bites over full hitpoints. */
const FOOD_USED = 0.9;

/** A stay in the enclave in ticks, and those of them spent in reach of a hunter of each kind. */
interface Stay {
    ticks: number;
    dragon: number;
    demon: number;
    chieftain: number;
}

// Why: measured against the 289 server content, over its map from the guard to the exit cave, one tile a tick, with every hunter at its spawn.
const SHAMANS_AND_ROCK: Stay = { ticks: 253, dragon: 240, demon: 102, chieftain: 90 };
const ROCK: Stay = { ticks: 112, dragon: 76, demon: 68, chieftain: 12 };
const ROBE: Stay = { ticks: 90, dragon: 50, demon: 0, chieftain: 28 };

/** What the enclave is still wanted for, or null when it is not, or not yet. */
function stay(snap: QuestSnapshot): Stay | null {
    if ((snap.stage ?? snap.progress?.stage) !== WATCHTOWER_STAGE.MADE_POTION) return null;
    const left = flagValue(snap.progress, 'shamans-left') ?? 6;
    if (left > 0) {
        if (held(snap, WT_ITEM.MAGIC_OGRE_POTION.id) === 0) return null;
        const part = (all: number, rock: number): number => rock + (all - rock) * Math.min(left, 6) / 6;
        return {
            ticks: part(SHAMANS_AND_ROCK.ticks, ROCK.ticks),
            dragon: part(SHAMANS_AND_ROCK.dragon, ROCK.dragon),
            demon: part(SHAMANS_AND_ROCK.demon, ROCK.demon),
            chieftain: part(SHAMANS_AND_ROCK.chieftain, ROCK.chieftain)
        };
    }
    if (owned(snap, WT_ITEM.CRYSTAL4.id) === 0) return ROCK;
    return owned(snap, WT_ITEM.CRYSTAL3.id) === 0 ? ROBE : null;
}

function against(snap: QuestSnapshot, foe: Foe): Fighter {
    return fighterVs({ attack: 1, strength: 1, defence: snap.defence ?? 1, magic: snap.magic ?? 1 }, wornBonuses(snap.wornIds ?? []), foe);
}

// Why: `dragon_ai_opplayer2` breathes one attack in four, for up to 30, or up to 50 when its magic roll beats the armour, and the shield holds a breath at 5.
function blueDragon(snap: QuestSnapshot): Foe {
    const foe = foeByNpc(BLUE_DRAGON)!;
    const { defence, defenceBonus = 0 } = against(snap, foe);
    const burnt = rollHit((foe.magic + 9) * 64, (defence + 8) * (defenceBonus + 64));
    return { ...foe, zap: { max: wornId(snap, DS_ID.SHIELD) ? 5 : 30 + 20 * burnt, share: 1 / 4, lands: 'sure' } };
}

// Why: no zone of the enclave is multiway, and outside one `npc_check_notcombat` holds the others back while a monster is on the account.

/** Hitpoints a stay costs, one attacker at a time: every tick at the price of the worst whose reach is left. */
function stayCost(snap: QuestSnapshot, { ticks, dragon, demon, chieftain }: Stay): number {
    const hunters = [
        { foe: blueDragon(snap), reach: dragon },
        { foe: foeByNpc(GREATER_DEMON)!, reach: demon },
        { foe: foeByNpc(OGRE_CHIEFTAIN)!, reach: chieftain }
    ].map(({ foe, reach }) => ({ reach, perTick: foePerAttack(foe, against(snap, foe)) * FIGHT_INCOMING_SCALE / foe.attackTicks }))
        .sort((a, b) => b.perTick - a.perTick);
    let left = ticks;
    let cost = 0;
    for (const { reach, perTick } of hunters) {
        const struck = Math.min(reach, left);
        cost += struck * perTick;
        left -= struck;
    }
    return cost;
}

/** An account with too little Defence for the enclave's dragons, at the stages that send it there. */
export function frailVisitor(snap: QuestSnapshot): boolean {
    return snap.defence !== undefined && snap.defence < LOW_DEFENCE && (snap.stage ?? snap.progress?.stage ?? 0) >= WATCHTOWER_STAGE.MADE_POTION;
}

/** True while the pack is the one a frail account takes into the enclave. */
export function packedForVisit(snap: QuestSnapshot): boolean {
    return frailVisitor(snap) && stay(snap) !== null;
}

/** Hitpoints of food the next stay wants with two of the hardest hits to spare; 0 for an account that goes in with the usual food. */
export function visitFood(snap: QuestSnapshot): number {
    const next = frailVisitor(snap) ? stay(snap) : null;
    if (!next) return 0;
    return Math.max(0, stayCost(snap, next) + 2 * foePeakHit(blueDragon(snap)) - (snap.hitpoints ?? 10)) / FOOD_USED;
}
