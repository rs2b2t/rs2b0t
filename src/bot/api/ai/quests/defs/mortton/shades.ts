// docs/reference/quest-fight-model.md
import { itemName } from '#/bot/data/itemName.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { foodForms } from '../../../../combat/food.js';
import { Game } from '../../../../game/Game.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { heldId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { dropOf, fightByHand, takeDrop } from '../../exec/openFight.js';
import { findSceneTarget, heldId as inPack } from '../../exec/prompts.js';
import { foeByNpc } from '../../fight/melee.js';
import { kittedSupplies, packedStyle, styleNow, upClose, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { inMortton, SM_ID, SM_NPC_ID, SM_STAGE, SM_TILE } from './areas.js';

/** Razmire wants 5 sets of remains in one pack before he takes any. */
export const REMAINS_WANTED = 5;

/** A Loar Shade by hand with Protect from Melee flicked, or with Strikes within its reach. */
export const SHADE_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(SM_NPC_ID.SHADE)!, flick: true },
    cast: [{ npc: SM_NPC_ID.SHADE }]
};

const SEARCH_RADIUS = 15;
/** Ticks before one shade counts as stuck. */
const GUARD = 1000;
const REACH_STEPS = 4096;
const PACK = 28;
/** Slots the diary, the herbs and the vials of the serum take on the approach. */
const SERUM_ROOM = 6;
const KEEP: readonly string[] = [...Object.values(SM_ID).map(id => itemName(id).toLowerCase()), ...QUEST_RATIONS.flatMap(foodForms)];

/** Shades still to kill for Razmire, or the one whose remains the pyre lacks. */
export function shadesOwed(snap: QuestSnapshot, stage: number): number {
    const remains = heldId(snap, SM_ID.REMAINS);
    if (stage > SM_STAGE.KILLED_5) return stage >= SM_STAGE.CREATED_SACRED_OIL && stage < SM_STAGE.LIT_PYRE && remains === 0 ? 1 : 0;
    const killed = Math.max(0, stage - SM_STAGE.KILL_SHADES) / (SM_STAGE.KILLED_1 - SM_STAGE.KILL_SHADES);
    return Math.max(0, REMAINS_WANTED - Math.min(killed, remains));
}

// Why: the way back to a bank is 200 tiles, so an account in the town goes only when its pack loses to the next shade.
/** The step that packs for the shades still to kill, as many of them as one pack beats; null when it is packed. */
export function shadeSupplies(snap: QuestSnapshot, stage: number): QuestStep | null {
    const inTown = inMortton(snap.tile);
    if (inTown && packedStyle(snap, SHADE_FIGHT)) return null;
    const room = Math.max(0, (snap.freeSlots ?? PACK) - (stage < SM_STAGE.KILL_SHADES ? SERUM_ROOM : 1));
    const after = Array<OpenFight>(inTown ? 0 : shadesOwed(snap, stage) - 1).fill(SHADE_FIGHT);
    return kittedSupplies({ ...snap, freeSlots: room }, SHADE_FIGHT, undefined, KEEP, after);
}

// Why: a Loar Shadow becomes a Loar Shade once attacked, keeping its index, so the pair is one target.
const shades = () => Npcs.query()
    .where(npc => npc.id === SM_NPC_ID.SHADOW || npc.id === SM_NPC_ID.SHADE)
    .action('Attack')
    .where(npc => !npc.targetsAnotherPlayer())
    .within(SEARCH_RADIUS);

// Why: a shade 15 tiles off can stand behind a house wall, and one seen from inside a shut house is out of reach, so only a reachable one counts.
/** The shade to fight: one that is on the account, else the nearest it can walk to. */
const quarry = (): Npc | null => shades().where(npc => npc.targetsMe()).nearest()
    ?? shades().where(npc => Reachability.canReach(npc.tile(), { adjacentOk: true, maxSteps: REACH_STEPS })).nearest();

async function findShade(log: (m: string) => void): Promise<Npc | null> {
    let shade = quarry();
    for (const site of [SM_TILE.TOWN, SM_TILE.TEMPLE_DOOR]) {
        if (shade) return shade;
        if (!(await Traversal.walkResilient(site, { radius: 4, attempts: 3, timeoutMs: 180_000, log }))) return null;
        shade = await findSceneTarget(quarry, 6);
    }
    if (!shade) log('no reachable Loar Shadow in town or by the temple');
    return shade;
}

// Why: the kill and the loot are one step, since `decide` cannot see the floor and a set of remains left there is a sixth shade to kill.
/** Kills one shade and pockets what it leaves. */
export function huntShade(snap: QuestSnapshot): (log: (m: string) => void) => Promise<boolean> {
    const plan = styleNow(snap, SHADE_FIGHT) === 'cast' ? upClose(SHADE_FIGHT) : SHADE_FIGHT.melee;
    return async log => {
        const wanted = inPack(SM_ID.REMAINS) + 1;
        if (dropOf(SM_ID.REMAINS)) return takeDrop(SM_ID.REMAINS, log, wanted);
        const shade = await findShade(log);
        const here = Game.tile();
        if (!shade || !here) return false;
        if (!(await fightByHand(plan, shade.id, { anchor: Tile.from(here), radius: SEARCH_RADIUS, guard: GUARD, retreat: SM_TILE.TOWN }, log))) return false;
        await takeDrop(SM_ID.REMAINS, log, wanted);
        return true;
    };
}
