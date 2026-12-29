import { bus } from '../api/events/EventBus.js';

export class ScriptAborted extends Error {
    constructor() {
        super('script stopped');
        this.name = 'ScriptAborted';
    }
}

type ScriptState = 'running' | 'paused' | 'stopping' | 'stopped' | 'crashed';

type LogLevel = 'info' | 'warn' | 'error';

export interface LogLine {
    time: number;
    level: LogLevel;
    msg: string;
}

export type WaiterSpec = { kind: 'time'; dueAt: number } | { kind: 'tick'; dueTick: number } | { kind: 'cond'; cond: () => boolean; timeoutAt: number | null };

export type Waiter = WaiterSpec & {
    resolve: (value: boolean) => void;
    reject: (err: Error) => void;
};

const LOG_RING_CAPACITY = 500;

export class ScriptContext {
    state: ScriptState = 'running';
    waiters: Waiter[] = [];

    startupComplete = false;
    loopInFlight = false;
    /** Wall-clock eligibility (0 = no wall-clock gate). */
    nextLoopAt = 0;
    /** Server-tick eligibility via `BotHost.tickCount` (0 = no tick gate); when set, both this and `nextLoopAt` must pass before the next loop. */
    nextLoopTick = 0;
    loopCount = 0;

    lastProgressAt = performance.now();
    lastReportedProgressAt = 0;
    watchdogWarned = false;

    restartOnRepair?: ReadonlySet<string>;
    crashError: Error | null = null;

    /** Why {@link ScriptRunner.stop} was called. Survives into the next run's log. */
    stopReason: string | null = null;

    activeEvent: string | null = null;
    loopHeldAt: number | null = null;

    /** Expected work on the host queue, such as random-event handling. */
    watchdogHold: string | null = null;

    startedAt = performance.now();
    private pausedAt = 0;

    log: LogLine[] = [];
    private logListeners = new Set<(line: LogLine) => void>();

    get aborted(): boolean {
        return this.state === 'stopping' || this.state === 'stopped' || this.state === 'crashed';
    }

    addLog(level: LogLevel, msg: string): void {
        const line = { time: Date.now(), level, msg };
        this.log.push(line);
        if (this.log.length > LOG_RING_CAPACITY) {
            this.log.splice(0, this.log.length - LOG_RING_CAPACITY);
        }

        for (const listener of this.logListeners) {
            try {
                listener(line);
            } catch {
                // A broken log listener must not take down the script it is watching.
            }
        }
    }

    onLog(cb: (line: LogLine) => void): () => void {
        this.logListeners.add(cb);
        return () => this.logListeners.delete(cb);
    }

    progress(): void {
        this.lastProgressAt = performance.now();
        this.watchdogWarned = false;
    }

    noteProgress(): void {
        this.lastReportedProgressAt = performance.now();
        this.progress();
    }

    pause(): void {
        if (this.state !== 'running') {
            return;
        }

        this.state = 'paused';
        this.pausedAt = performance.now();
    }

    resume(): void {
        if (this.state !== 'paused') {
            return;
        }

        const pausedFor = performance.now() - this.pausedAt;
        for (const waiter of this.waiters) {
            if (waiter.kind === 'time') {
                waiter.dueAt += pausedFor;
            } else if (waiter.kind === 'cond' && waiter.timeoutAt !== null) {
                waiter.timeoutAt += pausedFor;
            }
        }
        this.nextLoopAt += pausedFor;
        this.state = 'running';
        this.progress();
        if (this.startupComplete && this.loopHeldAt === null) {
            bus.emit('script.loopResumed', { heldMs: pausedFor, event: null });
        }
    }

    abortWaiters(): void {
        const pending = this.waiters;
        this.waiters = [];
        for (const waiter of pending) {
            waiter.reject(new ScriptAborted());
        }
    }
}
