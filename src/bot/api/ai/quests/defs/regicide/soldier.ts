// docs/decisions/quest-pitfalls-34.md
import Tile from '../../../../../geometry/Tile.js';
import { itemName } from '../../../../../data/itemName.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { fightByHand, runOpenFight, type FightGround } from '../../exec/openFight.js';
import { findSceneTarget } from '../../exec/prompts.js';
import type { CastFoe } from '../../fight/casts.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { fightStyle, fightSupplies, type FightStyle, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { underProtection } from '../../prayer.js';
import { strikesLeft } from '../../strike.js';
import { readyStrikes } from '../../strikeCombat.js';
import { RG_LOC, RG_NPC, RG_TILE } from './areas.js';
import { walkTo } from './isafdar.js';
import { RG_STAGE } from './journal.js';
import { pocketAt } from './pockets.js';
import { FIRE_ARROW_SLOTS, FOOD_TARGET, KEEP_IDS } from './supplies.js';

type Log = (m: string) => void;

const STAGE = RG_STAGE.SPOKEN_TRACKER2;
const PACK = 28;
const SIGHT = 14;
const OUT_MS = 15_000;
/** Below this, with an empty pack, the fight is not worth the walk back. */
const BAIL_HP = 0.4;
/** Ticks either guard stays for, less the walk to where he is shot from. */
const STAYS = 480;
const GUARD: CastFoe = { npc: RG_NPC.CAMP_GUARD, castTicks: 6, lasts: STAYS };

// Why: the way back for more is the pass all over again, so the Strikes are packed for two of him, and by hand he is taken on the half of the food that its traps leave.
/** The level 110 guard the quest wants dead, the one at the camp crossing or his fellow at the old camp. */
export const SOLDIER: OpenFight = {
    melee: { foe: foeByNpc(RG_NPC.CAMP_GUARD)!, flick: true, lasts: STAYS },
    cast: [GUARD, GUARD],
    cover: COVERS.tyrasGuard,
    most: FOOD_TARGET / 2
};

/** Where each is fought by hand, and a tile of the same pocket past the nine he follows to. */
const GROUND: Record<number, FightGround & { retreat: Tile }> = {
    [RG_NPC.OLD_CAMP_GUARD]: { anchor: RG_TILE.OLD_CAMP_WEST, radius: SIGHT, guard: STAYS, retreat: new Tile(2214, 3151, 0) },
    [RG_NPC.CAMP_GUARD]: { anchor: RG_TILE.CAMP_ENTRANCE, radius: SIGHT, guard: STAYS, retreat: COVERS.tyrasGuard.stands[0] }
};

const KEEP = KEEP_IDS.map(id => itemName(id).toLowerCase());

/** The step that packs for the guard while a bank is in reach; null when the pack has what he takes, or he is dead. */
export function soldierSupplies(snap: QuestSnapshot): QuestStep | null {
    if ((snap.stage ?? 0) >= RG_STAGE.DEFEATED_GUARD) return null;
    const byHand = fightStyle(snap, SOLDIER) === 'melee';
    const freeSlots = Math.max(0, (snap.freeSlots ?? PACK) - (byHand ? FIRE_ARROW_SLOTS : 0));
    return fightSupplies({ ...snap, freeSlots }, SOLDIER, RG_TILE.ARDOUGNE_BANK, KEEP);
}

/** By hand, unless the account packed Strikes for him. */
export const soldierStyle = (snap: QuestSnapshot): FightStyle => strikesLeft(snap) ? fightStyle(snap, SOLDIER) : 'melee';

export function shouldRetreat(): boolean {
    return Skills.hpFraction() < BAIL_HP && !QUEST_RATIONS.some(name => Inventory.count(name) > 0);
}

const soldierNear = (...ids: readonly number[]): Npc | null =>
    Npcs.query().where(npc => ids.includes(npc.id)).action('Attack').within(SIGHT).nearest();
const anyNear = (): Npc | null => soldierNear(RG_NPC.OLD_CAMP_GUARD, RG_NPC.CAMP_GUARD);

// Why: he is set down on the account and turns on it when his line is clicked away. A walk or an attack closes the line instead, and until something hits him he stands there.
/** Has the guard of the camp crossing step out, on the way there under Protect from Melee from the one at the old camp. */
async function callGuard(log: Log): Promise<boolean> {
    if (!(await underProtection('melee', () => walkTo(RG_TILE.CAMP_ENTRANCE, 1, STAGE, log)))) return false;
    const crossing = await findSceneTarget(() => Locs.query().where(loc => loc.id === RG_LOC.CAMP_CROSSING).action('Enter').within(8).nearest());
    if (!crossing || !(await crossing.interact('Enter'))) {
        log('no camp crossing to draw the guard out');
        return false;
    }
    return Execution.delayUntil(() => soldierNear(RG_NPC.CAMP_GUARD) !== null, OUT_MS);
}

// Why: `spawn_tyras_guard` sets the old camp's guard on the account once, so the one at the crossing, who steps out at every try, is the fallback that always works.
/** The guard to fight by hand, walked to or called out. */
async function findSoldier(log: Log): Promise<Npc | null> {
    if (pocketAt(Game.tile()) !== 'old-camp-west') {
        if (!(await walkTo(RG_TILE.OLD_CAMP_WEST, 1, STAGE, log))) return null;
        const posted = await findSceneTarget(anyNear, 4);
        if (posted) return posted;
    }
    return await callGuard(log) ? anyNear() : null;
}

/** Shoots the camp's guard from past his leash. */
async function shootSoldier(log: Log): Promise<boolean> {
    // Why: metal comes off before he is called out, as he stays for five hundred ticks only.
    if (!(await readyStrikes(log))) return false;
    if (!soldierNear(RG_NPC.CAMP_GUARD) && !(await callGuard(log))) return false;
    return runOpenFight(SOLDIER, 'cast', GROUND[RG_NPC.CAMP_GUARD]!, log);
}

/** Kill the soldier that stands between the tracks and Tyras's camp. */
export const killSoldier = (snap: QuestSnapshot) => async (log: Log): Promise<boolean> => {
    const near = anyNear();
    const casting = soldierStyle(snap) === 'cast';
    // Why: the one at the crossing never gets at an account that shoots him, so only the way there needs the hitpoints.
    if (shouldRetreat() && !(casting && near?.id === RG_NPC.CAMP_GUARD)) {
        if (near?.targetsMe()) await walkTo(GROUND[near.id]!.retreat, 1, STAGE, log);
        return false;
    }
    if (casting) return shootSoldier(log);
    const soldier = near ?? await findSoldier(log);
    return soldier !== null && fightByHand(SOLDIER.melee, soldier.id, GROUND[soldier.id]!, log);
};
