import { Execution } from '../../../../execution/Execution.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { runFightStep } from '../../exec/fight.js';
import { promptLoc, type LocPrompt } from '../../exec/prompts.js';
import { PROTECTION_NAME } from '../../prayer.js';
import { SV_NPC } from './areas.js';

const TRIES = 4;

/** The zombies leave a green mist that hurts, and so closes the chat, for four puffs after the death. */
const ZOMBIES: readonly number[] = [504, 505];
const MIST_TICKS = 18;

function undeadOnPlayer(): Npc | undefined {
    return Npcs.all().find(npc => npc.name === SV_NPC.UNDEAD_ONE && npc.targetsMe() && npc.distance() <= 2);
}

// Why: every melee swing runs `if_close` first, prayed or not, so asking again under the same swings loses every time. Ah Za Rhoon is single-way and a killed one is away 100 ticks, time for the chat.

/** `promptLoc` that kills the Undead One whose swings closed the chat, under Protect from Melee, before asking again. */
export async function promptPastUndead(prompt: LocPrompt, log: (m: string) => void): Promise<boolean> {
    for (let attempt = 1; !(await promptLoc(prompt, log)); attempt++) {
        const foe = undeadOnPlayer();
        if (!foe || attempt === TRIES || !Prayer.available(PROTECTION_NAME.melee)) {
            return false;
        }
        log(`an Undead One closes the chat of the ${prompt.name}: killing it first (try ${attempt} of ${TRIES})`);
        if (!(await runFightStep({ kind: 'fight', npc: SV_NPC.UNDEAD_ONE, npcId: foe.id, anchor: foe.tile(), radius: 5, pray: 'melee', escape: 'unsafe' }, log))) {
            return false;
        }
        if (ZOMBIES.includes(foe.id)) {
            await Execution.delayTicks(MIST_TICKS);
        }
        await Sustain.run();
    }
    return true;
}
