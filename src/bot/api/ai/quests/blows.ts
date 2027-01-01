// docs/reference/quest-fight-step.md
import { MIN_EAT_HP } from '../../combat/food.js';
import { Npcs } from '../../npcs/Npcs.js';
import { Prayer, PROTECT_FROM_MELEE } from '../../prayer/Prayer.js';
import { PrayerFlick } from '../../prayer/PrayerFlick.js';
import { foeByNpc, foePeakHit } from './fight/melee.js';

/** What the npcs on the account take off it when every one of them lands its hardest hit. */
export function blowsComing(): number {
    return Npcs.query()
        .action('Attack')
        .where(npc => npc.targetsMe() && !(npc.health === 0 && npc.snap.totalHealth > 0))
        .results()
        .reduce((sum, npc) => {
            const foe = foeByNpc(npc.id);
            return sum + (foe ? foePeakHit(foe) : 0);
        }, 0);
}

// Why: the host holds a bite back until it heals in full, and on a small bar that can be one blow from empty.
/** Hitpoints at which the host eats whether or not the bite fits. */
export function biteLine(maxHp: number): number {
    if (Prayer.active(PROTECT_FROM_MELEE) || PrayerFlick.running(PROTECT_FROM_MELEE)) return MIN_EAT_HP;
    return Math.max(MIN_EAT_HP, Math.min(blowsComing(), Math.floor(maxHp * 3 / 4)));
}
