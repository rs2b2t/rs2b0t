import { EventSignal } from '../../../../execution/EventSignal.js';
import type { Npc } from '../../../../model/Npc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { fight } from './fight.js';
import type { GujuoTalk } from './jungle.js';
import { ENDED_TICKS } from './scene.js';

// Why: `playerhit_n_melee` shuts the chat before it looks at the protection prayer, so even a blocked swing cuts Gujuo off, and the roarer's noise is what sets the jungle's animals on the player.

/** Tiles within which an animal facing the player can swing. */
const SWING_RANGE = 2;

function onPlayer(npc: Npc): boolean {
    return npc.targetsMe() && npc.distance() <= SWING_RANGE && !(npc.health === 0 && npc.snap.totalHealth > 0);
}

/** The animal swinging at the player, if there is one. */
export function hunter(): Npc | null {
    return Npcs.query().action('Attack').where(onPlayer).nearest();
}

const HUNTERS_MAX = 3;
const HUNTER_MS = 180_000;

/** Fight off whatever is on the player, and say whether nothing is any more. */
export async function clearHunters(log: (m: string) => void): Promise<boolean> {
    for (let i = 0; i < HUNTERS_MAX && !EventSignal.pending(); i++) {
        const foe = hunter();
        if (!foe) {
            return true;
        }
        log(`${foe.name} on us, and its blows shut every page Gujuo says: it goes first`);
        const until = performance.now() + HUNTER_MS;
        const off = (): boolean => !Npcs.query().where(npc => npc.index === foe.index && onPlayer(npc)).exists();
        await fight({ npc: foe.name ?? '', done: () => off() || EventSignal.pending() || performance.now() > until }, log);
    }
    return !EventSignal.pending() && hunter() === null;
}

/** How one talk ended: `cut` when a blow shut it short of its goal. */
export type Heard = GujuoTalk | 'cut';

// Why: every retry costs a talk and can cost another fight, so one step asks a bounded number of times.
const TALK_TRIES = 5;

/** Ask again after each cut talk, but only once more when nothing was seen on the player. */
export async function hearOut(hunted: () => boolean, ask: () => Promise<Heard>): Promise<GujuoTalk> {
    let unseen = 0;
    for (let i = 0; i < TALK_TRIES && unseen < 2; i++) {
        const heard = await ask();
        if (heard !== 'cut') {
            return heard;
        }
        if (!hunted()) {
            unseen++;
        }
    }
    return 'nodialog';
}

// Why: a blow shuts the chat and nothing opens it again, so a goal that has not come once the pages stop is not coming.

/** The goal, or the silence after a talk that had already opened. */
export function goalOrQuiet(goal: () => boolean): () => boolean {
    let quiet = 0;
    return () => {
        quiet = ChatDialog.isOpen() || ChatDialog.canContinue() || Modals.isOpen() ? 0 : quiet + 1;
        return goal() || quiet >= ENDED_TICKS;
    };
}
