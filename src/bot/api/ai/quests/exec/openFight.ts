// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { Execution } from '../../../execution/Execution.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { fightFromCover } from '../coverFight.js';
import type { FightStyle, OpenFight } from '../fight/style.js';
import { runFightStep } from './fight.js';
import { heldId } from './prompts.js';

/** Where a fight is taken by hand, and how long it may last in either style. */
export interface FightGround {
    anchor: Tile;
    /** Tiles round the anchor that count as there. */
    radius?: number;
    /** Ticks before the fight counts as stuck. */
    guard: number;
    retreat?: Tile;
}

const TICK_MS = 600;
const DROP_REACH = 12;
const DROP_TICKS = 6;
const TAKE_MS = 10_000;

/** Fights a foe in the style the account takes: by hand under a flicked Protect from Melee, or with Strikes from its cover. */
export function runOpenFight({ melee, cover }: OpenFight, style: FightStyle, { guard, ...ground }: FightGround, log: (m: string) => void): Promise<boolean> {
    const what = melee.foe.name;
    return style === 'cast'
        ? fightFromCover({ what, cover, guard, log })
        : runFightStep({ kind: 'fight', npc: what, npcId: cover.ids[0], pray: 'melee', budgetMs: guard * TICK_MS, ...ground }, log);
}

/** The item a foe left on the floor. */
export const dropOf = (id: number) => GroundItems.query().where(item => item.id === id).within(DROP_REACH).nearest();

/** Takes what a foe left on the floor, waiting out the ticks it takes to fall. */
export async function takeDrop(id: number, log: (m: string) => void): Promise<boolean> {
    if (heldId(id) > 0) return true;
    await Execution.delayUntilTicks(() => dropOf(id) !== null, DROP_TICKS);
    const drop = dropOf(id);
    if (!drop || !(await drop.interact('Take'))) {
        log(`no drop ${id} to take off the floor`);
        return false;
    }
    return Execution.delayUntil(() => heldId(id) > 0, TAKE_MS);
}
