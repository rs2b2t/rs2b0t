// docs/reference/quest-covers.md
import { ITEMS_BY_ID } from '../../../../../data/itemIndex.js';
import type Tile from '../../../../../geometry/Tile.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { fightByHand, runOpenFight, takeDrop } from '../../exec/openFight.js';
import { findSceneTarget, settleScene } from '../../exec/prompts.js';
import { COVERS, type Cover } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { leastFood, packWins, rationStep, type PlannedFight } from '../../fight/plan.js';
import type { FightStyle, OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS, carriedRations } from '../../food.js';
import { strikesFor, strikesLeft } from '../../strike.js';
import { UP_ITEM, UP_NPC, UP_TILE, held, type UpassItem } from './areas.js';
import { walkTo } from './bridge.js';
import { UP_FLAG, UP_STAGE } from './journal.js';
import { KEEP_IDS } from './supplies.js';

type Log = (m: string) => void;

/** A fight of the pass that can be taken from out of the foe's reach, by what it leaves for the quest. */
export interface PassFight extends OpenFight {
    drop: UpassItem;
    at: Tile;
}

function passFight(cover: Cover, drop: UpassItem, at: Tile, castTicks?: number): PassFight {
    const npc = cover.ids[0]!;
    return { melee: { foe: foeByNpc(npc)!, flick: true }, cast: [{ npc, castTicks }], cover, drop, at };
}

// Why: past his leash a paladin runs from each hit and is out of sight for a while, so a cast at him takes longer than the spell does.
export const PALADINS: readonly PassFight[] = [
    passFight(COVERS.sirJerro, UP_ITEM.BADGE_JERRO, UP_TILE.PALADINS, 7),
    passFight(COVERS.sirCarl, UP_ITEM.BADGE_CARL, UP_TILE.PALADINS, 14),
    passFight(COVERS.sirHarry, UP_ITEM.BADGE_HARRY, UP_TILE.PALADINS, 10)
];

export const DEMONS: readonly PassFight[] = [
    passFight(COVERS.doomion, UP_ITEM.AMULET_DOOMION, UP_TILE.DOOMION),
    passFight(COVERS.holthion, UP_ITEM.AMULET_HOLTHION, UP_TILE.HOLTHION),
    passFight(COVERS.othainian, UP_ITEM.AMULET_OTHAINIAN, UP_TILE.OTHAINIAN)
];

// Why: thirty blessed spiders roam her cave and hunt an account she is not hitting, and one of them on it refuses every cast at her, so she has no cover that serves.
const KALRAG: PlannedFight = { foe: foeByNpc(UP_NPC.KALRAG)!, flick: true };

/** Attack, Strength and Defence at which Kalrag falls to a sword and the food the pack has room for. */
const KALRAG_BY_FOOD = 50;
/** Rations that leave the pack room for the orbs and what else the quest hands out. */
const MOST_FOOD = 14;

const HAND_TICKS = 1500;
const CAST_TICKS = 3000;
/** The slowest of them is back on its feet in a hundred. */
const RESPAWN_TICKS = 110;
const SIGHT = 20;

/** Whether the account needs no protection prayer to win the pass's fights. */
export const winsWithoutPrayer = (): boolean => ['attack', 'strength', 'defence'].every(skill => Skills.level(skill) >= KALRAG_BY_FOOD);

interface Ahead {
    shot: PassFight[];
    kalrag: boolean;
}

/** The fights still before the account, as far as the journal and the pack tell. */
function ahead(snap: QuestSnapshot): Ahead {
    const has = (flag: string): boolean => snap.progress?.flags.has(flag) ?? false;
    const owed = (fights: readonly PassFight[]): PassFight[] => fights.filter(({ drop }) => held(snap, drop) === 0);
    const finished = has(UP_FLAG.DOLL_COMPLETE);
    const paladins = (snap.stage ?? 0) < UP_STAGE.ENTERED_MAIN_AREA;
    const demons = !finished && !has(UP_FLAG.SHADOW_ON_DOLL) && held(snap, UP_ITEM.SHADOW) === 0;
    return { shot: [...paladins ? owed(PALADINS) : [], ...demons ? owed(DEMONS) : []], kalrag: !finished && !has(UP_FLAG.BLOOD_ON_DOLL) };
}

const plansOf = ({ shot, kalrag }: Ahead): PlannedFight[] => [...shot.map(({ melee }) => melee), ...kalrag ? [KALRAG] : []];

function rations(snap: QuestSnapshot, plans: readonly PlannedFight[]): QuestStep | null {
    if (plans.length === 0) return null;
    const room = Math.max(0, Math.min(snap.freeSlots ?? MOST_FOOD, MOST_FOOD - carriedRations(snap)));
    const step = rationStep({ ...snap, freeSlots: room }, plans, QUEST_RATIONS, UP_TILE.ARDOUGNE_BANK);
    if (step?.kind !== 'wait' || step.prepareFood) return step;
    return { ...step, reason: `${step.reason}; Protect from Melee, Prayer 43, spares most of that food` };
}

/** The step that packs what the fights ahead take: food where the account wins them all by hand, else food for Kalrag and Strikes for the rest. */
export function passSupplies(snap: QuestSnapshot): QuestStep | null {
    const fights = ahead(snap);
    const byHand = leastFood(snap, plansOf(fights), foodHealAmount(UP_ITEM.LOBSTER.name), MOST_FOOD) !== null;
    if (byHand) return rations(snap, plansOf(fights));
    const keep = KEEP_IDS.flatMap(id => ITEMS_BY_ID.get(id)?.name.toLowerCase() ?? []);
    return rations(snap, plansOf({ ...fights, shot: [] })) ?? strikesFor(snap, fights.shot.flatMap(({ cast }) => cast), keep);
}

/** How the account takes the fights that can be shot: with the Strikes it packed, unless its pack wins what is ahead by hand. */
export const passStyle = (snap: QuestSnapshot): FightStyle =>
    strikesLeft(snap) && !packWins(snap, plansOf(ahead(snap)), QUEST_RATIONS) ? 'cast' : 'melee';

async function standing(npc: number, name: string, log: Log): Promise<boolean> {
    const foe = await findSceneTarget(() => Npcs.query().where(other => other.id === npc).within(SIGHT).nearest(), RESPAWN_TICKS);
    if (!foe) log(`no ${name} within ${SIGHT} tiles after ${RESPAWN_TICKS} ticks`);
    return foe !== null;
}

/** Wins one of the fights that can be shot, and takes what it is fought for. */
export async function winDrop(fight: PassFight, style: FightStyle, log: Log): Promise<boolean> {
    const stand = fight.cover.stands[0]!;
    if (!(await walkTo(style === 'cast' ? stand : fight.at, 4, log))) return false;
    await settleScene();
    const { name } = fight.melee.foe;
    if (!(await standing(fight.cover.ids[0]!, name, log))) return false;
    const guard = style === 'cast' ? CAST_TICKS : HAND_TICKS;
    return await runOpenFight(fight, style, { anchor: fight.at, guard, retreat: stand }, log) && takeDrop(fight.drop.id, log);
}

/** Kills Kalrag hand to hand. */
export async function fightKalrag(log: Log): Promise<boolean> {
    if (!(await walkTo(UP_TILE.KALRAG, 5, log))) return false;
    await settleScene();
    return await standing(UP_NPC.KALRAG, KALRAG.foe.name, log)
        && fightByHand(KALRAG, UP_NPC.KALRAG, { anchor: UP_TILE.KALRAG, guard: HAND_TICKS, retreat: UP_TILE.TUNNEL_FROM_KALRAG }, log);
}
