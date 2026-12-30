import { Prayer, togglePrayer } from '../../api/prayer/Prayer.js';

const boosts = [
    [[43, 'Protect from melee'], [28, 'Steel skin'], [10, 'Rock skin'], [1, 'Thick skin']],
    [[31, 'Ultimate strength'], [13, 'Superhuman strength'], [4, 'Burst of strength']],
    [[34, 'Incredible reflexes'], [16, 'Improved reflexes'], [7, 'Clarity of thought']]
] as const;

export function meleePrayers(level: number): string[] {
    return boosts.flatMap(group => {
        const best = group.find(([required]) => level >= required);
        return best ? [best[1]] : [];
    });
}

export class PrayerFlick {
    private next = -1;
    private last = -1;
    private resetAt = -1;
    private enabled: string[] = [];
    private cleanup = true;
    private checkAt = -1;
    cycles = 0;

    get active(): boolean {
        return this.enabled.length > 0;
    }

    open(tick: number, speed: number): void {
        if (this.next >= 0 || tick < this.checkAt || !Prayer.points()) return;
        this.last = tick;
        this.cycle(tick, speed);
    }

    tick(tick: number, fighting: boolean, speed = 5): boolean {
        if (tick === this.last) return false;
        this.last = tick;
        if (!fighting || !Prayer.points()) {
            this.stop();
            if (this.cleanup && tick >= this.checkAt && Prayer.points() > 0) {
                const pending = meleePrayers(Prayer.max()).filter(name => Prayer.active(name));
                for (const name of pending) togglePrayer(name);
                this.cleanup = pending.length > 0;
                if (this.cleanup) this.checkAt = tick + 2;
            }
            return false;
        }
        return this.cycle(tick, speed);
    }

    private cycle(tick: number, speed: number): boolean {
        if (tick < this.next && tick < this.resetAt) return false;
        const wanted = meleePrayers(Prayer.max());
        if (!wanted.length) return false;
        this.cleanup = false;
        if (tick < this.next) {
            // Why: the attack and its movement request need two slots on the swing tick.
            const observed = wanted.filter(name => Prayer.active(name));
            const active = observed.length ? observed : this.enabled;
            const [protect] = wanted;
            this.enabled = active.filter(name => name !== protect && !togglePrayer(name));
            const retained = active.includes(protect) && !togglePrayer(protect);
            if (retained || togglePrayer(protect)) this.enabled.unshift(protect);
            this.resetAt = tick + 2;
            this.cycles++;
            return false;
        }
        const active = this.next < 0 && tick >= this.checkAt ? wanted.filter(name => Prayer.active(name)) : this.enabled;
        this.enabled = wanted.filter(name => active.includes(name) || togglePrayer(name));
        this.next = tick + speed;
        this.resetAt = tick + 2;
        return true;
    }

    stop(): void {
        if (this.enabled.length) {
            if (Prayer.points() > 0) for (const name of this.enabled) togglePrayer(name);
            this.cleanup = true;
            this.checkAt = this.last + 2;
        }
        this.enabled = [];
        this.next = -1;
        this.resetAt = -1;
    }
}
