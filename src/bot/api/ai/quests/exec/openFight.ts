// docs/reference/quest-fight-model.md
import type Tile from '../../../../geometry/Tile.js';
import { Execution } from '../../../execution/Execution.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Prayer } from '../../../prayer/Prayer.js';
import { fightFromCover, pickFromHerd } from '../coverFight.js';
import type { FightStep } from '../engine/types.js';
import type { Cover } from '../fight/covers.js';
import type { PlannedFight } from '../fight/plan.js';
import { upClose, type FightStyle, type OpenFight } from '../fight/style.js';
import { PROTECTION_NAME } from '../prayer.js';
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
    leave?: FightStep['leave'];
}

/** A reason to leave once the food is gone and no Protect from Melee stands in for it. */
export const outOfFood: NonNullable<FightStep['leave']> = ({ food }) =>
    food === 0 && !Prayer.available(PROTECTION_NAME.melee) ? 'out of food without melee protection' : null;

const TICK_MS = 600;
const DROP_REACH = 12;
const DROP_TICKS = 8;
const TAKE_MS = 10_000;

/** Fights a planned foe within its reach, flicking Protect from Melee when the plan does. */
export function fightByHand({ foe, flick, strikes }: PlannedFight, npcId: number, { guard, ...ground }: FightGround, log: (m: string) => void): Promise<boolean> {
    return runFightStep({ kind: 'fight', npc: foe.name, npcId, foe, pray: flick ? 'melee' : undefined, strikes, budgetMs: guard * TICK_MS, ...ground }, log);
}

/** Fights a foe in the style the account takes: by hand, or with Strikes, from its cover when it has one. */
export function runOpenFight(fight: OpenFight, style: FightStyle, ground: FightGround, log: (m: string) => void): Promise<boolean> {
    const { melee, cast, cover } = fight;
    if (style === 'cast' && cover) return fightFromCover({ what: melee.foe.name, cover, guard: ground.guard, log });
    return fightByHand(style === 'cast' ? upClose(fight) : melee, cover?.ids[0] ?? cast[0]!.npc, ground, log);
}

/** The item a foe left on the floor. */
export const dropOf = (id: number) => GroundItems.query().where(item => item.id === id).within(DROP_REACH).nearest();

/** Shoots at a herd from its stand until one of it has left this on the floor. */
export async function shootHerd(cover: Cover, drop: number, { what, guard }: { what: string; guard: number }, log: (m: string) => void): Promise<boolean> {
    const down = (): boolean => dropOf(drop) !== null;
    if (down()) return true;
    await fightFromCover({ what, cover, foe: () => pickFromHerd(cover), guard, stop: down, log });
    return Execution.delayUntilTicks(down, DROP_TICKS);
}

/** Takes what a foe left on the floor, waiting out the ticks it takes to fall, unless the pack holds `wanted` of it. */
export async function takeDrop(id: number, log: (m: string) => void, wanted = 1): Promise<boolean> {
    const before = heldId(id);
    if (before >= wanted) return true;
    await Execution.delayUntilTicks(() => dropOf(id) !== null, DROP_TICKS);
    const drop = dropOf(id);
    if (!drop || !(await drop.interact('Take'))) {
        log(`no drop ${id} to take off the floor`);
        return false;
    }
    return Execution.delayUntil(() => heldId(id) > before, TAKE_MS);
}
