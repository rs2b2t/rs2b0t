import { Execution } from '../../../../execution/Execution.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { runFightStep } from '../../exec/fight.js';
import { promptLoc, type LocPrompt } from '../../exec/prompts.js';
import { PROTECTION_NAME } from '../../prayer.js';
import { SV_NPC } from './areas.js';

const TRIES = 4;
/** Tries lost to one Undead One before it is killed, and how many one spot stops to kill. */
const LOST_BEFORE_KILL = 2;
const KILLS = 3;
// Why: an Undead One has up to 59 hitpoints, and a fight stopped short is the spot's last and leaves it standing there nearly dead. One whose bar stops falling ends by itself well before this.
const KILL_BUDGET_MS = 300_000;

/** The zombies leave a green mist that hurts, and so closes the chat, for four puffs after the death. */
const ZOMBIES: readonly number[] = [504, 505];
const MIST_TICKS = 18;

/** The skeletons' and the zombies' swing animations, and the ticks from one swing to the next. */
const SWINGS: readonly number[] = [260, 299];
const SWING_TICKS = 4;
/** Two swings and the longest aim: an Undead One that has not swung by then is not waited for. */
const SWING_WAIT = 2 * SWING_TICKS + 3;

export interface UndeadRetry {
    /** Ticks after a swing the first click is sent on; each later try is sent a tick of the swing earlier. */
    aim: number;
    tries?: number;
    /** Ask again after a lost try with no Undead One about as well. */
    alone?: boolean;
}

function undeadOnPlayer(): Npc | undefined {
    return Npcs.all().find(npc => npc.name === SV_NPC.UNDEAD_ONE && npc.targetsMe() && npc.distance() <= 2);
}

// Why: the swing animation plays on a hit, a miss and a prayed blow alike, so its first tick dates every later swing.

/** Holds the click back until it falls `aim` ticks after a swing of the Undead One on the player; at once with none about. */
async function awaitSwing(aim: number): Promise<void> {
    let swung: number | null = null;
    let swinging = true;
    for (let tick = 0; tick < SWING_WAIT; tick++) {
        const foe = undeadOnPlayer();
        if (!foe) {
            return;
        }
        const now = SWINGS.includes(foe.snap.anim);
        if (now && !swinging) {
            swung = tick;
        }
        swinging = now;
        if (swung !== null && (tick - swung) % SWING_TICKS === aim) {
            return;
        }
        await Execution.delayTicks(1);
    }
}

async function killForChat(foe: Npc, what: string, log: (m: string) => void): Promise<boolean> {
    log(`an Undead One closes the chat of the ${what}: killing it first`);
    if (!(await runFightStep({ kind: 'fight', npc: SV_NPC.UNDEAD_ONE, npcId: foe.id, anchor: foe.tile(), radius: 5, pray: 'melee', escape: 'unsafe', budgetMs: KILL_BUDGET_MS }, log))) {
        return false;
    }
    if (ZOMBIES.includes(foe.id)) {
        await Execution.delayTicks(MIST_TICKS);
    }
    return true;
}

// Why: every melee swing runs `if_close` first, prayed or not, and comes every 4 ticks, so a chat answered a page a tick fits between two swings only when its click falls on the right tick.
// Why: a link slower than the tick moves that tick, so a lost try is asked again a tick earlier. Ah Za Rhoon is single-way and a killed one is away 100 ticks, so two lost tries are worth a kill under Protect from Melee.

/** `promptLoc` timed between the swings of the Undead One on the player, which is killed once it has closed the chat twice. */
export async function promptPastUndead(prompt: LocPrompt, log: (m: string) => void, retry: UndeadRetry): Promise<boolean> {
    const tries = retry.tries ?? TRIES;
    let lost = 0;
    let kills = 0;
    for (let attempt = 0; ; attempt++) {
        if (undeadOnPlayer() && await Traversal.walkResilient(prompt.near, { radius: 1, attempts: 2, timeoutMs: 90_000, log })) {
            await awaitSwing((retry.aim + (SWING_TICKS - 1) * attempt) % SWING_TICKS);
        }
        if (await promptLoc(prompt, log)) {
            return true;
        }
        const foe = undeadOnPlayer();
        if (attempt + 1 >= tries || (!foe && !retry.alone)) {
            return false;
        }
        log(`the ${prompt.name} gave nothing${foe ? ' under the swings of an Undead One' : ''} (try ${attempt + 1} of ${tries})`);
        if (foe && ++lost >= LOST_BEFORE_KILL && kills < KILLS && Prayer.available(PROTECTION_NAME.melee)) {
            kills = await killForChat(foe, prompt.name, log) ? kills + 1 : KILLS;
            lost = 0;
        }
        await Sustain.run();
    }
}
