import { isEntNpcId } from '../../../../data/woodcuttingLocations.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Inventory } from '../../../inventory/Inventory.js';
import type { Loc } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';

// Why: "axe" alone also matches a pickaxe, a battleaxe and the "Broken axe" an Ent leaves, and none of them chops.
const CHOPS = /^(rune|adamant|mithril|black|steel|iron|bronze) axe$/i;

/** True while an axe that chops is in the pack or the hand. */
export function axeHeld(): boolean {
    return [...Inventory.items(), ...Equipment.items()].some(item => CHOPS.test(item.name ?? ''));
}

/** For a tree query: false for a tree an Ent has taken the place of. */
export function treeStands(tree: Loc): boolean {
    const at = tree.tile();
    return !Npcs.query().where(npc => isEntNpcId(npc.id) && npc.tile().distanceTo(at) <= 1).nearest();
}

/** True when a chopping loop has to give its step back: the axe is gone, or a random event waits for the host. */
export function chopStopped(log: (m: string) => void): boolean {
    if (!axeHeld()) {
        log('no axe left to chop with');
        return true;
    }
    return EventSignal.pending();
}

// Why: an Ent breaks the axe within a dozen seconds and only the host steps off it, so a wait for the log has to end when one stands there.
/** Click the tree and wait for `got`; also ends when the axe or the tree is lost to an Ent. */
export async function chopTree(tree: Loc, got: () => boolean, timeoutMs: number): Promise<boolean> {
    if (!(await tree.interact('Chop down'))) return false;
    await Execution.delayUntil(() => got() || EventSignal.pending() || !axeHeld(), timeoutMs);
    return got();
}
