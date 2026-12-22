// docs/reference/quest-covers.md
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { dropOf, fightByHand, shootHerd, takeDrop } from '../../exec/openFight.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { fightStyle, kittedSupplies, type FightStyle, type OpenFight } from '../../fight/style.js';
import { strikesLeft } from '../../strike.js';
import { CB_ID, CB_TILE } from './areas.js';
import { ARROW_TARGET, heldId, keepList } from './supplies.js';

const COVER = COVERS.feldipWolf;
const [WOLF] = COVER.ids;
const wolf = foeByNpc(WOLF)!;

// Why: played on the packed ground a cast lands on one of the pack every six to eight ticks, with the gap after a kill counted in; 10 leaves room.
/** A wolf by hand with Protect from Melee flicked, or with Strikes from the ledge none of the pack follows to. */
export const WOLF_FIGHT: OpenFight = { melee: { foe: wolf, flick: true }, cast: [{ npc: WOLF, castTicks: 10 }], cover: COVER };

const GUARD = 2000;
// Why: a wolf's bones cut into two to six tips, and a wolf packed for in vain costs less than a second trip for its runes.
/** Arrow tips one wolf is counted for. */
const TIPS = 3;
const PACK = 28;
/** Slots left free for what the arrow making picks up and turns out. */
const ARROW_SLOTS = 8;
/** Tiles round the pack that the arrow making keeps to. */
const GROVE_REACH = 40;

/** Wolves still to kill for the arrow tips. */
export function wolvesLeft(snap: QuestSnapshot): number {
    const covered = heldId(snap, CB_ID.ARROW) + heldId(snap, CB_ID.ARROWTIPS) + TIPS * heldId(snap, CB_ID.WOLF_BONES);
    return Math.max(0, Math.ceil((ARROW_TARGET - covered) / TIPS));
}

/** The step that packs for the wolves still to kill, or for as many of them as one pack wins; null when it is packed. */
export function wolfSupplies(snap: QuestSnapshot): QuestStep | null {
    const left = wolvesLeft(snap);
    if (left === 0) return null;
    const near = snap.tile ? CB_TILE.WOLVES.distanceTo(snap.tile) <= GROVE_REACH : false;
    // Why: the runes are packed for every wolf at once, and one that takes more than its share is no reason to cross the map for a few.
    if (near && fightStyle(snap, WOLF_FIGHT) === 'cast' && strikesLeft(snap)) return null;
    const roomy = { ...snap, freeSlots: Math.max(0, (snap.freeSlots ?? PACK) - ARROW_SLOTS) };
    const keep = [...snap.inv.keys()].filter(name => keepList().some(kept => name.includes(kept)));
    for (let after = near ? 0 : left - 1; ; after--) {
        const step = kittedSupplies(roomy, WOLF_FIGHT, CB_TILE.YANILLE_BANK, keep, Array<OpenFight>(after).fill(WOLF_FIGHT));
        if (step?.kind !== 'wait' || after === 0) return step;
    }
}

async function fell(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    if (style === 'cast') return shootHerd(COVER, CB_ID.WOLF_BONES, { what: wolf.name, guard: GUARD }, log);
    return await Traversal.walkResilient(CB_TILE.WOLVES, { radius: 12, attempts: 3, timeoutMs: 180_000, log })
        && fightByHand(WOLF_FIGHT.melee, WOLF, { anchor: CB_TILE.WOLVES, guard: GUARD, retreat: COVER.stands[0] }, log);
}

/** Kills one wolf and takes its bones, or takes those already on the floor. */
export async function killWolf(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    return (dropOf(CB_ID.WOLF_BONES) !== null || await fell(style, log)) && takeDrop(CB_ID.WOLF_BONES, log);
}
