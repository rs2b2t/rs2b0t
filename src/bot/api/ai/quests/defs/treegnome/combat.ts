import { afterDialogueAction } from '../../exec/primitives.js';
import { Execution } from '../../../../execution/Execution.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { fightFromCover } from '../../coverFight.js';
import type { FightStep } from '../../engine/types.js';
import { runFightStep } from '../../exec/fight.js';
import { heldId } from '../../exec/prompts.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import type { FightStyle, OpenFight } from '../../fight/style.js';
import { TG_ITEM, TG_TILE } from './areas.js';

const WARLORD_ID = 477;
const warlord = foeByNpc(WARLORD_ID)!;

// Why: hit from past his leash he runs to the far wall and wanders back, which played out on the packed ground lets a cast reach him every 10 ticks; 20 leaves room.
/** By hand with Protect from Melee flicked, or with Strikes from where he never follows. */
export const WARLORD_FIGHT: OpenFight = {
    melee: { foe: warlord, flick: true },
    cast: [{ npc: WARLORD_ID, castTicks: 20 }],
    cover: COVERS.khazardWarlord
};

const WARLORD_STEP: FightStep = {
    kind: 'fight', npc: warlord.name, npcId: WARLORD_ID, anchor: TG_TILE.WARLORD, pray: 'melee', budgetMs: 900_000
};
const CAST_GUARD = 5000;
const ORB_TICKS = 20;

/** Reads the message his death opens to its end. */
async function takeOrbs(): Promise<boolean> {
    for (let i = 0; i < ORB_TICKS && !(heldId(TG_ITEM.ORBS.id) > 0 && !ChatDialog.isOpen()); i++) {
        if (ChatDialog.canContinue()) await afterDialogueAction(await ChatDialog.continue(), 1);
        else await Execution.delayTicks(1);
    }
    return heldId(TG_ITEM.ORBS.id) > 0;
}

/** `defeat_warlord` hands the orbs over on his death, so the pack is the oracle. */
export async function killTheWarlord(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    if (heldId(TG_ITEM.ORBS.id) > 0) return true;
    const down = style === 'cast'
        ? await fightFromCover({ what: warlord.name, cover: COVERS.khazardWarlord, guard: CAST_GUARD, log })
        : await runFightStep(WARLORD_STEP, log);
    return down && takeOrbs();
}
