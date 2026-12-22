// docs/reference/prayer-flicking.md
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import Tile from '../../../../../geometry/Tile.js';
import { runFightStep } from '../../exec/fight.js';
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
    while (!done() && Game.tick() - started < FIGHT_TICKS && !EventSignal.pending()) {
        const won = await runFightStep({ kind: 'fight', npc, pray: 'melee', anchor: here, retreat: here, radius: FIGHT_RADIUS, budgetMs: FIGHT_TICKS * TICK_MS }, log);
        if (won) return Execution.delayUntilTicks(done, PARTING_TICKS);
        await Execution.delayTicks(1);
    }
    return done();
}
