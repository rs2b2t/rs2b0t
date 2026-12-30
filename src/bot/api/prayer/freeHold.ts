// docs/reference/free-prayer-hold.md
import { reader } from '../../adapter/ClientAdapter.js';
import { BotHost } from '../../runtime/BotHost.js';
import { Scheduler } from '../../runtime/Scheduler.js';
import { Execution } from '../execution/Execution.js';
import { Prayer, pressPrayer } from './Prayer.js';

// Why: `prayer_activate` starts a five-tick drain timer when none runs, and `prayer_deactivate` clears it with the last prayer. Both run as the buttons are read, before any npc's turn, so a prayer pressed down and up in one tick stops every blow and is not charged for.

/** Ticks between two renewals, two under the server's five for a tick that comes late. */
const RENEW_TICKS = 3;
/** Why: a tab that slept gets its missed ticks in one go, and presses sent for each would be read five to a tick, with the prayer left down between two of them. */
const RENEW_MS = 900;
/** Why: the server answers down and then up, and a look between the two reads a prayer that is up as down. */
const ANSWER_TICKS = 2;

export interface HoldLook {
    tick: number;
    now: number;
    /** The prayer reads as up. */
    up: boolean;
    points: number;
    /** A press would cost the leg something now. */
    busy: boolean;
}

export interface Renewal {
    tick: number;
    at: number;
}

const NEVER: Renewal = { tick: -Infinity, at: -Infinity };

/** True when the prayer is to be pressed down and up on this tick, `ticks` or more after the last time. */
export function renewDue(look: HoldLook, last: Renewal, ticks = RENEW_TICKS): boolean {
    return look.up && look.points > 0 && !look.busy && look.tick - last.tick >= ticks && look.now - last.at >= Math.min(RENEW_MS, ticks * RENEW_MS / 2);
}

export interface HoldOptions {
    /** Why: the button drops the click that still walks to its target and the spell that waits for its turn, so no press is sent while this is true. A plain walk goes on. */
    quiet?: () => boolean;
    /** Sent right behind the presses, to be read in the same tick: the attack they dropped. */
    after?: () => void;
}

interface Run extends HoldOptions {
    prayer: string;
    script: typeof Scheduler.active;
    unsubscribe: () => void;
}

let run: Run | null = null;
let last: Renewal = NEVER;

function look(r: Run): HoldLook {
    const modals = reader.modals();
    return {
        tick: BotHost.tickCount,
        now: performance.now(),
        up: Prayer.active(r.prayer),
        points: Prayer.points(),
        // Why: the button closes any open box.
        busy: modals.main !== -1 || modals.chat !== -1 || r.quiet?.() === true
    };
}

function press(r: Run, ticks?: number): boolean {
    const seen = look(r);
    if (!renewDue(seen, last, ticks)) return false;
    last = { tick: seen.tick, at: seen.now };
    pressPrayer(r.prayer);
    pressPrayer(r.prayer);
    return true;
}

function detach(): void {
    run?.unsubscribe();
    run = null;
}

function onTick(): void {
    if (!run) return;
    if (run.script !== Scheduler.active || run.script?.aborted === true) {
        detach();
        return;
    }
    if (press(run)) run.after?.();
}

/**
 * Keeps a protection prayer that something else raised from draining. Missed ticks cost what a plain hold costs.
 * @see docs/reference/free-prayer-hold.md
 */
export const FreeHold = {
    start(prayer: string, options: HoldOptions = {}): void {
        detach();
        last = NEVER;
        run = { ...options, prayer, script: Scheduler.active, unsubscribe: BotHost.addTickListener(onTick) };
    },

    /** A renewal in front of a click of the caller's own, which goes out behind it in the same tick. */
    renew(): boolean {
        return run !== null && press(run, 1);
    },

    /** Whether the prayer is up, a renewal the server has not answered yet included. */
    up(prayer: string): boolean {
        return Prayer.active(prayer) || (run?.prayer === prayer && BotHost.tickCount - last.tick < ANSWER_TICKS);
    },

    /** Ends the renewals and leaves the prayer as it is, once the last one is answered. */
    async end(): Promise<void> {
        if (!run) return;
        detach();
        if (BotHost.tickCount - last.tick < ANSWER_TICKS) await Execution.delayTicks(ANSWER_TICKS);
    }
};
