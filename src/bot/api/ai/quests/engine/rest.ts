import { Execution } from '../../../execution/Execution.js';

let rested = 0;

// Why: hitpoints are no progress to the engine, so a rest of five minutes read as a quest that had stopped, and the next pass sent it into recovery.

/** Stands still on purpose until `cond` holds or `ms` is over, and keeps that time off the engine's idle clock. */
export async function restUntil(cond: () => boolean, ms: number): Promise<boolean> {
    const from = Date.now();
    try {
        return await Execution.delayUntil(cond, ms);
    } finally {
        rested += Date.now() - from;
    }
}

/** The time rested since the last call. */
export function takeRest(): number {
    const time = rested;
    rested = 0;
    return time;
}
