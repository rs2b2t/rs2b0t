import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type Tile from '../../../../../geometry/Tile.js';
import { driveBoxes } from '../../exec/prompts.js';
import { fightEatLine } from '../../fight/decide.js';
import { foeByNpc, foeMaxHit } from '../../fight/melee.js';
import { QUEST_FOOD_ITEMS } from '../../food.js';
import type { CustomStepProgress } from '../../engine/types.js';

export const PASS_EAT_BELOW_HP = 0.8;

export async function recoverHp(min: number, before: string, log: (m: string) => void, progress?: CustomStepProgress): Promise<boolean> {
    let hp = Skills.effective('hitpoints');
    while (hp < min) {
        if (hp <= 0 || EventSignal.pending()) return false;
        await Sustain.run();
        if (Skills.effective('hitpoints') === hp && !EventSignal.pending()) {
            log(`pass: resting at ${hp} HP before ${before}`);
            await Execution.delayUntil(() => EventSignal.pending() || Skills.effective('hitpoints') !== hp, 90_000);
        }
        const next = Skills.effective('hitpoints');
        if (EventSignal.pending()) {
            if (progress) progress.interruptedHealHp = hp;
            return false;
        }
        if (next <= hp) return false;
        Execution.noteProgress();
        if (progress) progress.progressAt = Date.now();
        hp = next;
    }
    return !EventSignal.pending();
}

function fightingWithoutFood(): boolean {
    return Game.inCombat() && !Inventory.items().some(item => QUEST_FOOD_ITEMS.some(food => food.id === item.id));
}

async function retreat(to: Tile, log: (m: string) => void): Promise<null> {
    log(`leaving combat at ${Skills.effective('hitpoints')} HP with no food`);
    const disabled = Game.autoRetaliateOn() && Game.setAutoRetaliate(false);
    const arrived = await Traversal.walkResilient(to, { radius: 1, attempts: 2, ...Traversal.pureWalk, log });
    if (disabled && arrived && !Game.inCombat()) Game.setAutoRetaliate(true);
    return null;
}

export async function recoverForFight(
    before: string, retreatTo: Tile, log: (m: string) => void, progress?: CustomStepProgress
): Promise<number | null> {
    const base = Skills.level('hitpoints');
    // Why: Three hits on the shelf can exhaust 9 HP even when that's above 80%.
    const min = Math.max(10, Math.ceil(base * PASS_EAT_BELOW_HP));
    const hp = Skills.effective('hitpoints');
    if (base < min || hp <= 0 || EventSignal.pending()) return null;
    if (hp < min && fightingWithoutFood()) return retreat(retreatTo, log);
    return await recoverHp(min, before, log, progress) ? min : null;
}

export async function waitForFight(npcId: number, range: number, retreatTo: Tile, log: (m: string) => void): Promise<boolean | null> {
    const foe = foeByNpc(npcId);
    const retreatHp = fightEatLine(Skills.level('hitpoints'), foe ? foeMaxHit(foe) : 0);
    let shouldLeave = false;
    const done = await driveBoxes(() => {
        if (EventSignal.pending() || Skills.effective('hitpoints') <= 0) return true;
        const live = Npcs.query().where(npc => npc.id === npcId).within(range).nearest();
        if (!live) return true;
        if (live.snap.totalHealth > 0 && live.health === 0) return false;
        shouldLeave = Skills.effective('hitpoints') <= retreatHp && fightingWithoutFood();
        return shouldLeave;
    }, 180_000, [], log);
    if (EventSignal.pending() || Skills.effective('hitpoints') <= 0) return null;
    if (shouldLeave) return retreat(retreatTo, log);
    return done;
}
