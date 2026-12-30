import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { runFightStep } from '../../exec/fight.js';
import { SM_NPC, SM_NPC_ID } from './areas.js';
import { fightShade } from './shades.js';

const BESIDE = 2;
const MAX_FIGHTS = 4;
const FIGHT_BUDGET_MS = 90_000;
const READ_TRIES = 3;
const SPARED: readonly string[] = [SM_NPC.RAZMIRE, SM_NPC.RAZMIRE_AFFLICTED, SM_NPC.ULSQUIRE, SM_NPC.ULSQUIRE_AFFLICTED];

/** The nearest npc fighting the player at arm's length; never the two villagers the quest needs, nor one behind a wall. */
export function pickAttacker(npcs: readonly Npc[], reachable: (npc: Npc) => boolean): Npc | null {
    return npcs
        .filter(npc => npc.targetsMe() && npc.distance() <= BESIDE && npc.actions().some(op => /^attack$/i.test(op))
            && !SPARED.includes(npc.name ?? '') && reachable(npc))
        .sort((a, b) => a.distance() - b.distance())[0] ?? null;
}

const attacker = (): Npc | null =>
    pickAttacker(Npcs.all(), npc => Reachability.canReach(npc.tile(), { adjacentOk: true, maxSteps: 4096 }));

/** Fight off whatever is on the player; false when a fight was left or not won. */
export async function clearAttackers(log: (m: string) => void): Promise<boolean> {
    for (let i = 0; i < MAX_FIGHTS; i++) {
        const npc = attacker();
        if (!npc) {
            return true;
        }
        log(`${npc.name} is attacking: fighting it off first`);
        const won = npc.id === SM_NPC_ID.SHADE || npc.id === SM_NPC_ID.SHADOW
            ? await fightShade(npc, log)
            : await runFightStep({ kind: 'fight', npc: npc.name ?? '', npcId: npc.id, anchor: npc.tile(), radius: 4, budgetMs: FIGHT_BUDGET_MS }, log);
        if (!won) {
            return false;
        }
    }
    return attacker() === null;
}

interface Guard {
    clear(log: (m: string) => void): Promise<boolean>;
    attacked(): boolean;
}

const LIVE_GUARD: Guard = { clear: clearAttackers, attacked: () => attacker() !== null };

// Why: a blow closes the book, and a reader that opens it again with the attacker still there is stopped on the same pages for ever.

/** Run a read that a blow can cut short, with the attackers fought off before each try. */
export async function undisturbed(read: () => Promise<boolean>, log: (m: string) => void, guard: Guard = LIVE_GUARD): Promise<boolean> {
    for (let i = 0; i < READ_TRIES; i++) {
        if (!(await guard.clear(log))) {
            return false;
        }
        if (await read()) {
            return true;
        }
        if (!guard.attacked()) {
            return false;
        }
    }
    return false;
}
