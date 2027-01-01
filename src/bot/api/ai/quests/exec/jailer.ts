// docs/reference/quest-covers.md
import Tile from '../../../../geometry/Tile.js';
import { COVERS } from '../fight/covers.js';
import { foeByNpc } from '../fight/melee.js';
import type { FightStyle, OpenFight } from '../fight/style.js';
import { dropOf, runOpenFight, takeDrop } from './openFight.js';
import { heldId } from './prompts.js';

const JAILER_ID = 201;
const JAIL_KEY = 1591;
const GUARD_TICKS = 1500;
const CORRIDOR = { anchor: new Tile(2932, 9693, 0), radius: 6, guard: GUARD_TICKS };

/** The Jailer outside Velrak's cell in Taverley dungeon. */
export const JAILER_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(JAILER_ID)!, flick: true },
    cast: [{ npc: JAILER_ID }],
    cover: COVERS.jailer
};

/** Kills the Jailer and takes the jail key he drops; one still on the floor saves the fight. */
export async function takeJailKey(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    if (heldId(JAIL_KEY) > 0) return true;
    return (dropOf(JAIL_KEY) !== null || await runOpenFight(JAILER_FIGHT, style, CORRIDOR, log)) && takeDrop(JAIL_KEY, log);
}
