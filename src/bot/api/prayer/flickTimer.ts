// docs/reference/prayer-flicking.md

/** What one server tick showed. */
export interface FlickLook {
    tick: number;
    /** Blows that landed on the account this tick, a blocked one included. */
    blows: number;
    /** One of them took hitpoints. */
    hurt: boolean;
    /** The npc on the account; -1 with none in reach. */
    foe: number;
    /** Ticks between that npc's attacks; 0 when unknown. */
    rate: number;
    /** Npcs on the account within reach. */
    attackers: number;
    /** The account is attacking an npc. */
    engaged: boolean;
    /** The protection is up, as the server last said. */
    up: boolean;
    points: number;
}

/** `renew` is two presses in one tick, down and up again. */
export type FlickPress = 'on' | 'off' | 'renew' | 'none';

/** One tick for the press to arrive and one to spare. */
const LEAD_TICKS = 2;
/** Ticks a protection stays up before it is pressed afresh; the server charges it at the fifth. */
const RENEW_TICKS = 3;
/** Blows seen in step before the protection is timed; until then it is held. */
const STEP_BLOWS = 2;
/** Why: below this the protection would have to go up in the tick it goes down. */
const MIN_RATE = 3;
/** Why: the button is a toggle, so a press still on its way is not sent twice. */
export const SETTLE_TICKS = 2;

// Why: the server reads a tick's packets, then runs its npcs, and an npc reads the protection as it swings; a press sent on seeing tick T is up for the swings of T+1.
// Why: an npc's next swing is never sooner than its attack rate after its last, so between a blow and that wait's last tick no protection is needed.
// Why: raising a prayer starts a five-tick timer, the points go when it fires, and dropping the last prayer clears it, so a protection up for two ticks a swing is never charged, nor is one pressed down and up inside a single tick.

/** Times one protection prayer to one foe's swings, and holds it, pressed afresh, whenever that is not safe. */
export class FlickTimer {
    private foe = -1;
    private met = false;
    private lastBlow = -1;
    private inStep = 0;
    private beaten = false;
    private done = false;
    private sent: { tick: number; on: boolean } | null = null;
    private raisedAt = Number.NEGATIVE_INFINITY;

    /** `timed` is false for arrows and spells, whose hitmarks do not show the foe's beat. */
    constructor(private readonly timed = true) {}

    /** What to press on this look. */
    next(look: FlickLook): FlickPress {
        this.follow(look);
        const want = this.wants(look);
        if (want === look.up) {
            this.sent = null;
            return want && this.stale(look) ? this.press(look.tick, 'renew') : 'none';
        }
        if (want && look.points <= 0) return 'none';
        if (this.sent?.on === want && look.tick - this.sent.tick < SETTLE_TICKS) return 'none';
        return this.press(look.tick, want ? 'on' : 'off');
    }

    /** The protection is being timed rather than held. */
    timing(): boolean {
        return this.timed && !this.beaten && this.inStep >= STEP_BLOWS;
    }

    /** From here on it only wants the protection down. */
    release(): void {
        this.done = true;
    }

    private press(tick: number, press: 'on' | 'off' | 'renew'): FlickPress {
        const on = press !== 'off';
        this.sent = { tick, on };
        if (on) this.raisedAt = tick;
        return press;
    }

    /** Why: a press drops whatever the account is doing and only an attack is sent again behind it, so a walk to a door keeps a prayer that drains. */
    private stale({ tick, engaged, attackers }: FlickLook): boolean {
        return engaged && attackers > 0 && tick - this.raisedAt >= RENEW_TICKS;
    }

    private follow(look: FlickLook): void {
        if (look.foe !== this.foe) {
            this.foe = look.foe;
            this.met ||= look.foe !== -1;
            this.lastBlow = -1;
            this.inStep = 0;
            this.beaten = false;
        }
        if (look.blows === 0) return;
        if (look.hurt && this.timing()) this.beaten = true;
        const early = this.lastBlow >= 0 && look.tick - this.lastBlow < look.rate;
        this.inStep = early || look.blows > 1 ? 0 : this.inStep + 1;
        this.lastBlow = look.tick;
    }

    private wants(look: FlickLook): boolean {
        if (this.done) return false;
        // Why: a shooter's first arrow is decided before it shows on the account, so a leg past several keeps the prayer up between them.
        if (look.attackers === 0) return !this.timed || !this.met;
        if (!look.engaged || look.attackers > 1 || look.rate < MIN_RATE || !this.timing()) return true;
        return look.tick >= this.lastBlow + look.rate - LEAD_TICKS;
    }
}
