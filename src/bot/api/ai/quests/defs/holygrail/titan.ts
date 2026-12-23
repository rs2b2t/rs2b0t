import { reader } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { HEAL_TICKS } from '../../fight/casts.js';
import { DEFAULT_ATTACK_TICKS, foeByNpc, meleeExchange } from '../../fight/melee.js';
import { fightAccount } from '../../fight/plan.js';
import { unprayed } from '../../prayer.js';
import { eastOfTitan, GRAIL_TILE, ITEM, TITAN_ID } from './areas.js';

const titan = foeByNpc(TITAN_ID)!;
const EXCALIBUR_ID = 35;
/** An hour, which Attack and Strength 20 need half of. */
export const TITAN_GUARD_TICKS = 6000;
/** Ticks a click on him may stay unanswered; Excalibur swings every five. */
const RECLICK_TICKS = 8;

/** Ticks Excalibur takes to bring him down at the account's levels; null while one is unread. */
export function titanTicks(snap: QuestSnapshot): number | null {
    const me = fightAccount(snap, titan, [EXCALIBUR_ID]);
    if (!me) return null;
    const { ourPerSwing } = meleeExchange(me.fighter, titan);
    const hurt = ourPerSwing / (me.fighter.attackTicks ?? DEFAULT_ATTACK_TICKS) - 1 / HEAL_TICKS;
    return hurt > 0 ? titan.hitpoints / hurt : Infinity;
}

export interface TitanLook {
    tick: number;
    /** The account stands side by side with him. */
    beside: boolean;
    /** He has turned on the account. */
    turned: boolean;
}

export type TitanMove = 'swing' | 'back' | 'wait';

// Why: he is `nomove` with a maxrange of 0, so he answers a hit three ticks later, and lets go of a player who by then is two tiles off; the account is back before Excalibur is ready again, so it loses no swing.
/** Hit him, step out of his reach, and back in once he has let go. */
export class TitanDance {
    private clicked = -Infinity;

    next({ tick, beside, turned }: TitanLook): TitanMove {
        if (turned) {
            this.clicked = -Infinity;
            return beside ? 'back' : 'wait';
        }
        if (tick - this.clicked < RECLICK_TICKS) return 'wait';
        this.clicked = tick;
        return 'swing';
    }
}

async function dance(log: (m: string) => void): Promise<boolean> {
    const steps = new TitanDance();
    const started = Game.tick();
    let swings = 0;
    while (Game.tick() - started < TITAN_GUARD_TICKS) {
        if (EventSignal.pending()) return false;
        if (!eastOfTitan(Game.tile())) {
            log(`titan: down after ${swings} swings, teleported past his crossing`);
            return true;
        }
        const foe = Npcs.query().where(n => n.id === TITAN_ID).action('Attack').nearest();
        const here = reader.serverTile() ?? Game.tile();
        if (foe && here) {
            const beside = foe.networkTile().distanceTo(here) <= 1;
            if (!beside) await Sustain.run();
            const move = steps.next({ tick: Game.tick(), beside, turned: foe.targetsMe() });
            if (move === 'back') await DirectNavigator.walk(GRAIL_TILE.TITAN_BACK);
            else if (move === 'swing' && await foe.interact('Attack')) swings++;
        }
        await Execution.delayTicks(1);
    }
    log(`titan: still up after ${swings} swings`);
    return false;
}

// Why: the titan full-heals and drops the stage to 7 for anyone who kills him without Excalibur worn, so the check refuses.
/** Kill the Black Knight Titan wearing Excalibur; the win teleports the account across his crossing, and that is its only proof. */
export async function fightTitan(log: (m: string) => void): Promise<boolean> {
    if (!Equipment.contains(ITEM.EXCALIBUR)) {
        log('refusing to fight the titan without Excalibur wielded: an unarmed kill heals him and sets the quest back');
        return false;
    }
    if (!(await Traversal.walkResilient(GRAIL_TILE.TITAN_BACK, { radius: 0, attempts: 4, timeoutMs: 180_000, log }))) return false;
    Game.setAutoRetaliate(false);
    Game.setCombatStyle('strength');
    try {
        return await unprayed(() => dance(log));
    } finally {
        if (eastOfTitan(Game.tile())) await DirectNavigator.walk(GRAIL_TILE.TITAN_BACK);
    }
}
