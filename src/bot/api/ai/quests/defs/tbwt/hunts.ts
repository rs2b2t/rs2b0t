// docs/reference/quest-covers.md
import { Execution } from '../../../../execution/Execution.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { dropOf, fightByHand, runOpenFight, shootHerd, takeDrop } from '../../exec/openFight.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { packWins } from '../../fight/plan.js';
import { armedSupplies, styleNow, upClose, type FightStyle, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { strikesFor } from '../../strike.js';
import { onKaramja, TB_ID, TB_SPEAR_DROPS, TB_TILE } from './areas.js';
import { takeGround } from './crafting.js';
import { walkTo, type Log } from './talk.js';

const RIVER_BANK = COVERS.jogre;
const [JOGRE] = RIVER_BANK.ids;
const HOBGOBLIN = 122;
const MONKEY = 132;

// Why: played on the packed ground a cast lands on one of the Jogres every seven to nine ticks; 10 leaves room.
/** A Jogre by hand with Protect from Melee flicked, or with Strikes from the river bank that none of them follows to. */
export const JOGRE_FIGHT: OpenFight = { melee: { foe: foeByNpc(JOGRE)!, flick: true }, cast: [{ npc: JOGRE, castTicks: 10 }], cover: RIVER_BANK };

// Why: the Hobgoblins of level 28 leave a spear above bronze 4 times in 128, as often as a Jogre does, and have half its hitpoints.
/** A Hobgoblin south of the Holy Lake, for a spear Tamayu takes. */
export const HOBGOBLIN_FIGHT: OpenFight = { melee: { foe: foeByNpc(HOBGOBLIN)!, flick: true }, cast: [{ npc: HOBGOBLIN }] };

/** Ticks before one of these fights counts as stuck. */
const GUARD = 2000;
/** Hobgoblins packed for at the bank, a third of what a spear takes on average. */
const HUNT_ROW = 10;
/** Tiles round the account that a Hobgoblin is looked for in. */
const HUNT_REACH = 16;
/** Ticks until the last of the three Hobgoblins is back. */
const RESPAWN = 110;

/** The fights the hunts lead to; a monkey never strikes back. */
export const HUNT_FIGHTS = { jogre: JOGRE_FIGHT, spear: HOBGOBLIN_FIGHT, monkey: null } as const;

/** The step that packs for a hunt: a row of Hobgoblins at the bank and one of them on the island, a Jogre, or Strikes for a monkey no bow is carried for. */
export function huntSupplies(snap: QuestSnapshot, hunt: keyof typeof HUNT_FIGHTS, keep: readonly string[]): QuestStep | null {
    const fight = HUNT_FIGHTS[hunt];
    if (!fight) return strikesFor(snap, [{ npc: MONKEY }], keep, []);
    const after = hunt === 'spear' && !onKaramja(snap.tile) ? HUNT_ROW - 1 : 0;
    return armedSupplies(snap, fight, TB_TILE.ARDOUGNE_BANK, keep, Array<OpenFight>(after).fill(fight));
}

async function fellJogre(style: FightStyle, log: Log): Promise<boolean> {
    if (style === 'cast') return shootHerd(RIVER_BANK, TB_ID.JOGRE_BONES, { what: 'a Jogre', guard: GUARD }, log);
    return await walkTo(TB_TILE.JOGRES, 5, log)
        && fightByHand(JOGRE_FIGHT.melee, JOGRE, { anchor: TB_TILE.JOGRES, guard: GUARD, retreat: RIVER_BANK.stands[0] }, log);
}

// Why: the bones are burnt next, which holds the account still for up to fifty ticks, and the other Jogres hunt from two tiles.
/** Kills a Jogre and takes its bones out of the others' reach. */
export function huntJogre(snap: QuestSnapshot): (log: Log) => Promise<boolean> {
    const style = styleNow(snap, JOGRE_FIGHT);
    return async log => {
        if (dropOf(TB_ID.JOGRE_BONES) === null && !(await fellJogre(style, log))) return false;
        if (!(await takeDrop(TB_ID.JOGRE_BONES, log))) return false;
        await walkTo(RIVER_BANK.stands[0], 0, log);
        return true;
    };
}

/** How many Hobgoblins the pack beats one after the other, up to the row it is packed for. */
function rowWon(snap: QuestSnapshot, style: FightStyle): number {
    const plan = style === 'cast' ? upClose(HOBGOBLIN_FIGHT) : HOBGOBLIN_FIGHT.melee;
    let won = 1;
    while (won < HUNT_ROW && packWins(snap, Array(won + 1).fill(plan), QUEST_RATIONS)) won++;
    return won;
}

const spearTaken = (): Promise<boolean> => takeGround(TB_SPEAR_DROPS, 'a spear', () => undefined);
const hobgoblinNear = (): boolean => Npcs.all().some(npc => npc.id === HOBGOBLIN && npc.distance() <= HUNT_REACH);

/** Kills Hobgoblins until one leaves a spear or the pack has beaten as many as it can. */
export function huntSpear(snap: QuestSnapshot): (log: Log) => Promise<boolean> {
    const style = styleNow(snap, HOBGOBLIN_FIGHT);
    const kills = rowWon(snap, style);
    return async log => {
        for (let kill = 0; kill < kills; kill++) {
            if (await spearTaken()) return true;
            if (!(await walkTo(TB_TILE.HOBGOBLINS, HUNT_REACH, log))) return false;
            await Execution.delayUntilTicks(hobgoblinNear, RESPAWN);
            if (!(await runOpenFight(HOBGOBLIN_FIGHT, style, { anchor: TB_TILE.HOBGOBLINS, radius: HUNT_REACH, guard: GUARD }, log))) return false;
            await Execution.delayTicks(2);
        }
        if (!(await spearTaken())) log(`${kills} Hobgoblins left no spear above bronze`);
        return true;
    };
}

// Why: during the quest a monkey dodges every swing, a spell or an arrow hits it, and it never strikes back.
/** Kills a monkey with the worn bow or with Strikes, and takes its corpse. */
export function shootMonkey(strikes: boolean): (log: Log) => Promise<boolean> {
    return async log => {
        if (dropOf(TB_ID.MONKEY_CORPSE) === null) {
            if (!(await walkTo(TB_TILE.MONKEYS, 5, log))) return false;
            if (!(await fightByHand({ foe: foeByNpc(MONKEY)!, strikes }, MONKEY, { anchor: TB_TILE.MONKEYS, guard: GUARD }, log))) return false;
        }
        return takeDrop(TB_ID.MONKEY_CORPSE, log);
    };
}
