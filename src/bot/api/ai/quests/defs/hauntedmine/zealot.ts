import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { clearBoxes, heldId } from '../../exec/prompts.js';
import { gotoNpc, talkThrough } from '../../exec/primitives.js';
import { HM_ID, HM_NPC, ZEALOT } from './areas.js';
import { leaveMine, where } from './nav.js';

type Log = (m: string) => void;

// Why: zealot.rs2's pickpocket gives the key only once the talk has set the bit his "other way into the mines" answer sets, and adds it with no room check.

/** The Zealot's talk, then his pocket for the lift's key; a pocket that turns up nothing is talked to once more and picked again. */
export async function zealot(log: Log): Promise<void> {
    if ((await where()) !== 'outside' && !(await leaveMine(log))) return;
    const has = (): boolean => heldId(HM_ID.ZEALOT_KEY) > 0;
    for (let attempt = 0; attempt < 2 && !has(); attempt++) {
        if (!(await gotoNpc(ZEALOT, [], log)) || !(await talkThrough(ZEALOT.npc, ZEALOT.prefer, log, ZEALOT.gapMs))) {
            const t = Game.tile();
            log(`hauntedmine: the Zealot was not talked to (the account is at (${t?.x},${t?.z}))`);
            return;
        }
        await clearBoxes();
        if (Inventory.free() < 1) {
            log("hauntedmine: no free slot for the Zealot's key (his pocket has no room check: a full pack loses it)");
            return;
        }
        const npc = Npcs.query().where(n => n.id === HM_NPC.ZEALOT).within(10).nearest();
        if (!npc) {
            log('hauntedmine: no Zealot to pick the pocket of');
            return;
        }
        const mark = GameMessages.mark();
        if (!(await npc.interact('Pickpocket'))) return;
        if (await Execution.delayUntil(has, 12_000)) return;
        const said = GameMessages.since(mark).map(m => m.text).join(' | ');
        if (said.includes('retrieve a small silvery key')) {
            const key = GroundItems.query().where(g => g.id === HM_ID.ZEALOT_KEY).within(3).nearest();
            if (key && (await key.interact('Take')) && (await Execution.delayUntil(has, 6000))) return;
        }
        log(`hauntedmine: the Zealot's pocket gave no key (the server said '${said}')`);
    }
}
