// docs/reference/prayer-flicking.md
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import Tile from '../../../../../geometry/Tile.js';
import type { FightStep } from '../../engine/types.js';
import { runFightStep } from '../../exec/fight.js';
import { LQ_NPC } from './areas.js';
import { PRAYER_POTIONS } from './supplies.js';

export interface FightPlan {
    /** Display name of the thing to hit. */
    npc: string;
    /** True once the fight is over: a stage change, an item, a corpse. */
    done: () => boolean;
}

/** Drink one dose of prayer restore, if the pack has any. */
export async function drinkPrayer(log: (m: string) => void): Promise<boolean> {
    const dose = Inventory.items().find(item => PRAYER_POTIONS.some(p => p.id === item.id));
    if (!dose) {
        return false;
    }
    if (!(await dose.interact('Drink'))) {
        return false;
    }
    log('drank a prayer potion');
    await Execution.delayTicks(1);
    return true;
}

/** How long a called demon stays. */
const DEMON_TICKS = 500;
/** nezikchened.rs2 to a blow at a demon somebody else called. */
const NOT_OURS = /not after you/i;
/** Demons that answered so, by npc index, with the tick they did. */
const strangers = new Map<number, number>();

const isStranger = (index: number): boolean => {
    const heard = strangers.get(index);
    return heard !== undefined && Game.tick() - heard < DEMON_TICKS;
};

// Why: a demon whose caller has left stands his ticks out facing nobody, so only his answer to a blow tells him from this account's own.

/** Whether a Nezikchened that may be this account's stands within `radius`. */
export function demonNear(radius = 14): boolean {
    return Npcs.query().name(LQ_NPC.NEZIKCHENED).within(radius).where(npc => !npc.targetsAnotherPlayer() && !isStranger(npc.index)).exists();
}

const TICK_MS = 600;
/** The demon is called for 500 ticks, and a guardian takes no longer at the levels that beat him. */
const FIGHT_TICKS = 700;
const FIGHT_RADIUS = 14;
/** What the demon says between his last hitpoint and his end. */
const PARTING_TICKS = 40;

// Why: at arm's length the demon and the guardians only swing, so the flicked prayer stops all of it; he follows 40 tiles and none of the pockets has a quick way out, so a fight that looks lost is taken up again where it stands.
/** Fight one named NPC to a goal by hand, flicking Protect from Melee. */
export async function fight({ npc, done }: FightPlan, log: (m: string) => void): Promise<boolean> {
    const at = Game.tile();
    if (!at) return false;
    const here = Tile.from(at);
    const started = Game.tick();
    let stranger = false;
    const others: FightStep['others'] = npc !== LQ_NPC.NEZIKCHENED ? undefined : {
        refusal: NOT_OURS,
        has: isStranger,
        add(index) {
            strangers.set(index, Game.tick());
            stranger = true;
        }
    };
    while (!done() && Game.tick() - started < FIGHT_TICKS && !EventSignal.pending()) {
        const won = await runFightStep({ kind: 'fight', npc, pray: 'melee', anchor: here, retreat: here, radius: FIGHT_RADIUS, budgetMs: FIGHT_TICKS * TICK_MS, others }, log);
        if (won) return Execution.delayUntilTicks(done, PARTING_TICKS);
        // Why: with only the stranger here `done` reads true, and no demon of this account's was beaten.
        if (stranger && done()) return false;
        stranger = false;
        await Execution.delayTicks(1);
    }
    return done();
}
