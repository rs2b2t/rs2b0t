import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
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
