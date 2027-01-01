import { afterDialogueAction } from '../../exec/primitives.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { heldId } from '../../exec/prompts.js';
import { fightFromCover } from '../../coverFight.js';
import type { FightStep } from '../../engine/types.js';
import { packBites, runFightStep } from '../../exec/fight.js';
import { outOfFood } from '../../exec/openFight.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import type { FightStyle, OpenFight } from '../../fight/style.js';
import { PROTECTION_NAME } from '../../prayer.js';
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
    kind: 'fight', npc: warlord.name, npcId: WARLORD_ID, anchor: TG_TILE.WARLORD, pray: 'melee', budgetMs: 900_000, retreat: TG_TILE.BANK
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

const bare = (): boolean => packBites().length === 0 && !Prayer.available(PROTECTION_NAME.melee);

/** Leaves him for the bank once neither food nor protection is left. */
async function breakOff(log: (m: string) => void): Promise<false> {
    if (!Game.inCombat()) return false;
    log('out of food without melee protection, leaving the warlord to restock');
    if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
    await Traversal.walkResilient(TG_TILE.BANK, { radius: 3, attempts: 3, timeoutMs: 240_000, log });
    return false;
}

async function meleeWarlord(unfed: boolean, log: (m: string) => void): Promise<boolean> {
    if (unfed) return runFightStep(WARLORD_STEP, log);
    if (bare()) return breakOff(log);
    if (await runFightStep({ ...WARLORD_STEP, leave: outOfFood }, log)) return true;
    return bare() ? breakOff(log) : false;
}

/** `defeat_warlord` hands the orbs over on his death, so the pack is the oracle. `unfed` is an account that wins without food. */
export async function killTheWarlord(style: FightStyle, log: (m: string) => void, unfed = false): Promise<boolean> {
    if (heldId(TG_ITEM.ORBS.id) > 0) return true;
    const down = style === 'cast'
        ? await fightFromCover({ what: warlord.name, cover: COVERS.khazardWarlord, guard: CAST_GUARD, log })
        : await meleeWarlord(unfed, log);
    return down && takeOrbs();
}
