import { actions, reader } from '../../adapter/ClientAdapter.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Prayer } from '../../api/prayer/Prayer.js';
import { Skills } from '../../api/skills/Skills.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { BotHost } from '../../runtime/BotHost.js';
import { RandomEvents } from '../../runtime/randomevents/RandomEvents.js';
import type { Npc } from '../../api/model/Npc.js';

export const DEFAULT_FLICK_PRAYERS: readonly string[] = ['Ultimate Strength', 'Incredible Reflexes'];
export const PROTECT_PRAYER = 'Protect from Melee';

const PRAYER_COM: Record<string, number> = {
    'Ultimate Strength': 5619,
    'Incredible Reflexes': 5620,
    'Protect from Melee': 5623
};

export type FlickMode = 'off' | 'reset' | 'two-tick' | 'protect' | 'always';

export interface PrayerFlickerOptions {
    mode: FlickMode;
    /** Ticks between timer resets. Must be below the server's 5-tick drain timer. */
    interval?: number;
    prayers?: readonly string[];
    /** Protect mode keeps this prayer up through the single-tick timer reset. */
    keepOn?: string;
    log?: (message: string) => void;
}

/**
 * Why: a toggle clears the interaction, so Attack is re-issued last; the all-off moment clears the 5-tick drain timer.
 * Protect mode splits three prayers over two ticks, staying within the five user events a tick accepts.
 */
export class PrayerFlicker {
    private readonly prayers: readonly string[];
    private readonly keepOn: string | null;
    private readonly log: (message: string) => void;
    private interval: number;
    private mode: FlickMode;
    private target: Npc | null = null;
    private lastReset = -1;
    private lastHit = -1;
    private lastXp = -1;
    private onPhase = false;
    private offPhase = false;
    private stopTick: (() => void) | null = null;
    private lastError = '';
    private debug = false;
    private pendingTrace = false;
    private paused = false;

    /** Why: reading the varp back mid-batch lags one tick, so the flicker tracks the state it queued. */
    private on = new Set<string>();
    private tracked = false;

    constructor(options: PrayerFlickerOptions) {
        this.mode = options.mode;
        this.interval = Math.max(2, options.interval ?? 4);
        this.prayers = options.prayers ?? DEFAULT_FLICK_PRAYERS;
        this.keepOn = options.keepOn ?? null;
        this.log = options.log ?? (() => {});
    }

    start(): void {
        if (this.stopTick !== null) {
            return;
        }
        this.stopTick = BotHost.addTickListener(() => this.tick());
    }

    stop(): void {
        this.stopTick?.();
        this.stopTick = null;
        this.paused = false;
        this.clear();
    }

    /** Stop sending prayer/attack packets while the random-event guardian owns the player. */
    pause(): void {
        this.stopAttacking();
        this.paused = true;
    }

    resume(): void {
        this.paused = false;
        // Why: the guardian can change prayer state while we are paused, so re-read it before the next toggle.
        this.tracked = false;
    }

    /** Stop attacking and switch every prayer off; routing and idle time must not drain prayer. */
    idle(): void {
        this.stopAttacking();
        this.paused = true;
        this.prayersOff();
    }

    setMode(mode: FlickMode): void {
        this.mode = mode;
        if (mode === 'off') {
            this.clear();
        }
    }

    modeNow(): FlickMode {
        return this.mode;
    }

    setInterval(interval: number): void {
        this.interval = Math.max(2, interval);
    }

    setDebug(on: boolean): void {
        this.debug = on;
    }

    prayerNames(): readonly string[] {
        return this.prayers;
    }

    /** Why: the batch needs the raw button call, not the async Prayer.set that waits for the varp. */
    private queue(name: string): boolean {
        const com = PRAYER_COM[name];
        return com !== undefined && actions.ifButton(com);
    }

    /** Queue a toggle only when the tracked state disagrees. */
    private setPrayer(name: string, on: boolean): boolean {
        const current = this.tracked ? this.on.has(name) : this.activeNow(name);
        if (current === on) {
            return true;
        }
        if (!this.queue(name)) {
            return false;
        }
        if (on) {
            this.on.add(name);
        } else {
            this.on.delete(name);
        }
        return true;
    }

    private activeNow(name: string): boolean {
        return Prayer.active(name);
    }

    private sync(): void {
        this.on.clear();
        for (const name of this.prayers) {
            if (this.activeNow(name)) {
                this.on.add(name);
            }
        }
        this.tracked = true;
    }

    private xpNow(): number {
        return Skills.xp('attack') + Skills.xp('strength') + Skills.xp('defence');
    }

    private offensive(): readonly string[] {
        return this.keepOn === null ? this.prayers : this.prayers.filter(name => name !== this.keepOn);
    }

    /** Turn the prayers on before the first target, so startup hits are blocked too. */
    hold(): void {
        if ((this.mode !== 'protect' && this.mode !== 'always') || this.keepOn === null) {
            return;
        }
        if (!this.tracked) {
            this.sync();
        }
        for (const name of this.prayers) {
            this.setPrayer(name, true);
        }
        if (this.lastReset < 0) {
            // Why: the first tick does a full reset, so the timer cannot fire before the cycle starts.
            this.lastReset = BotHost.tickCount - this.interval + 1;
        }
        this.lastXp = this.xpNow();
        actions.flushOut();
    }

    /** Begin attacking this NPC and start the reset cycle. */
    engage(target: Npc): void {
        if (this.mode === 'off') {
            return;
        }
        const first = this.lastReset < 0;
        this.target = target;
        this.offPhase = false;
        this.onPhase = false;
        if (!this.tracked) {
            this.sync();
        }
        if (this.mode === 'protect' || this.mode === 'always') {
            for (const name of this.prayers) {
                this.setPrayer(name, true);
            }
            if (first) {
                this.lastReset = BotHost.tickCount;
                this.lastXp = this.xpNow();
            }
            this.attackNow(target);
            return;
        }
        this.resetAndAttack(target);
        this.lastReset = BotHost.tickCount;
    }

    /** True while the flicker owns a live target. */
    hasTarget(): boolean {
        return this.target !== null;
    }

    /** Stop attacking but keep the protection cycle (and its timer resets) running. */
    stopAttacking(): void {
        this.target = null;
        if (this.mode === 'off') {
            this.prayersOff();
        }
    }

    clear(): void {
        this.target = null;
        this.lastReset = -1;
        this.lastHit = -1;
        this.lastXp = -1;
        this.offPhase = false;
        this.onPhase = false;
        if (this.mode !== 'off') {
            this.prayersOff();
        }
    }

    private tick(): void {
        if (this.paused) {
            return;
        }
        if (RandomEvents.busy()) {
            this.pause();
            return;
        }
        if (this.mode === 'off' || this.mode === 'always') {
            return;
        }
        if (this.blocked()) {
            return;
        }
        const target = this.target;
        if (target === null) {
            if (this.mode === 'protect' && this.tracked) {
                this.protectTick(null, BotHost.tickCount);
            }
            return;
        }
        const live = Npcs.all().find(npc => npc.index === target.index);
        if (live) {
            this.target = live;
        }
        if (this.debug && this.pendingTrace) {
            this.pendingTrace = false;
            this.log(`flick after: ${this.prayers.map(name => `${name}=${this.on.has(name) ? 'on' : 'off'}/${Prayer.active(name) ? 'A' : '-'}`).join(' ')} t=${BotHost.tickCount}`);
        }
        const tick = BotHost.tickCount;
        if (this.lastReset < 0) {
            this.lastReset = tick;
            return;
        }
        if (this.mode === 'protect') {
            this.protectTick(live ?? target, tick);
            return;
        }
        if (tick - this.lastReset < this.interval) {
            return;
        }
        if (this.mode === 'reset') {
            this.resetAndAttack(live ?? target);
            this.lastReset = tick;
            return;
        }
        // Two-tick fallback: off + attack, then on + attack on the next tick.
        if (!this.offPhase) {
            this.offAndAttack(live ?? target);
            this.offPhase = true;
        } else {
            this.onAndAttack(live ?? target);
            this.offPhase = false;
            this.lastReset = tick;
        }
    }

    /**
     * Why: the off batch clears the 5-tick drain timer and re-enables Protect before the NPC phase; the offensive
     * prayers can trail by one tick, since only Protect affects incoming damage.
     */
    private protectTick(target: Npc | null, tick: number): void {
        const xp = Skills.xp('attack') + Skills.xp('strength') + Skills.xp('defence');
        const hit = this.lastXp >= 0 && xp > this.lastXp;
        this.lastXp = xp;
        if (hit) {
            this.lastHit = tick;
        }
        if (this.onPhase) {
            this.onOffensive(target);
            this.onPhase = false;
            this.lastReset = tick;
            return;
        }
        const due = tick - this.lastReset >= this.interval;
        if (hit || due) {
            this.resetOff(target);
            this.onPhase = true;
            this.lastReset = tick;
        }
    }

    private resetAndAttack(target: Npc): void {
        if (this.debug) {
            this.pendingTrace = true;
            this.log(`flick before: ${this.prayers.map(name => `${name}=${this.on.has(name) ? 'on' : 'off'}`).join(' ')} t=${BotHost.tickCount} target=${target.index}`);
        }
        for (const name of this.prayers) {
            this.setPrayer(name, false);
        }
        for (const name of this.prayers) {
            this.setPrayer(name, true);
        }
        this.attackNow(target);
    }

    /** Why: all off clears the timer, on Protect keeps the NPC hit blocked, and Attack is last because toggles clear it. */
    private resetOff(target: Npc | null): void {
        this.sync();
        if (this.debug) {
            this.pendingTrace = true;
            this.log(`flick off: ${this.prayers.map(name => `${name}=${this.on.has(name) ? 'on' : 'off'}/${Prayer.active(name) ? 'A' : '-'}`).join(' ')} t=${BotHost.tickCount} target=${target?.index ?? 'none'}`);
        }
        for (const name of this.prayers) {
            this.setPrayer(name, false);
        }
        if (this.keepOn !== null) {
            this.setPrayer(this.keepOn, true);
        }
        this.queueAttack(target);
        actions.flushOut();
    }

    /** Why: the offensive prayers can come back a tick late, but Attack must still be the last packet. */
    private onOffensive(target: Npc | null): void {
        for (const name of this.offensive()) {
            this.setPrayer(name, true);
        }
        this.queueAttack(target);
        actions.flushOut();
    }

    private offAndAttack(target: Npc): void {
        for (const name of this.prayers) {
            this.setPrayer(name, false);
        }
        this.attackNow(target);
    }

    private onAndAttack(target: Npc): void {
        for (const name of this.prayers) {
            this.setPrayer(name, true);
        }
        this.attackNow(target);
    }

    private prayersOff(): void {
        let queued = false;
        for (const name of this.prayers) {
            const active = this.tracked ? this.on.has(name) : this.activeNow(name);
            if (active) {
                this.queue(name);
                queued = true;
            }
        }
        this.on.clear();
        // Why: the queued offs are about to land, so the tracked model is "all off"; reading the varp back would see the old state.
        this.tracked = true;
        if (queued) {
            actions.flushOut();
        }
    }

    private queueAttack(target: Npc | null): void {
        if (target === null) {
            return;
        }
        const ok = target.interact('Attack');
        if (ok === false) {
            this.warnOnce('the flicker could not queue Attack');
            this.stopAttacking();
        }
    }

    private attackNow(target: Npc | null): void {
        this.queueAttack(target);
        actions.flushOut();
    }

    private blocked(): boolean {
        return reader.modals().main !== -1 || ChatDialog.isOpen() || ChatDialog.canContinue();
    }

    private warnOnce(message: string): void {
        if (message === this.lastError) {
            return;
        }
        this.lastError = message;
        this.log(`prayer flick: ${message}`);
    }
}
