// docs/reference/quest-fight-step.md
import { MIN_EAT_HP } from '../../../combat/food.js';
import { lastQuarter, leaveOnRate, threatened } from './leave.js';
import { fightStartHp, foeEatLine } from './model.js';
import { FightRace, RACE_WARMUP_MS, raceLost, scriptedLoss, type RaceReading } from './race.js';

/** Bites eaten with the target's bar never falling before the fight is called lost. */
export const FIGHT_STALL_EATS = 6;
/** Why: an attack click closes any modal and paths again, so it is never sent faster than this. */
export const FIGHT_CLICK_MIN_MS = 1500;
/** The target may go this long without a hitmark before the attack is sent again. */
export const FIGHT_CLICK_IDLE_MS = 3000;
/** The longest the attack goes unsent even while hits land, against a click the server dropped. */
export const FIGHT_CLICK_ANY_MS = 8000;
/** Why: a click throws one spell, five ticks after the last at the soonest, and one sent a tick early waits its turn on the server. */
export const FIGHT_CAST_MS = 2100;
/** Why: a fight draws a hitmark, even a 0, every attack, so this long without one is the server refusing the attack. */
export const FIGHT_UNHIT_MS = 90_000;
/** Hitmarks landing this long with the bar never falling: the account cannot hurt the target. */
export const FIGHT_STUCK_MS = 120_000;
/** Why: in a single-way area another npc on the account gets every attack refused, so the attack turns to it after this. */
export const FIGHT_RETARGET_UNHIT_MS = 6000;
export const FIGHT_RETARGET_STUCK_MS = 15_000;
/** How many times one fight may turn to another npc. */
export const FIGHT_RETARGET_MAX = 3;
/** No route to an unhit target this long drops it: the pick was wrong, not the fight lost. */
export const FIGHT_UNREACHABLE_MS = 6000;

const MINUTE_MS = 60_000;

/** One look at a fight. */
export interface FightView {
    alive: boolean;
    npcId: number;
    /** The target's bar as its last hitmark drew it; total 0 until one has landed. */
    health: number;
    total: number;
    /** A hitmark landed on the target inside the client's combat window. */
    inCombat: boolean;
    hp: number;
    maxHp: number;
    /** Bites of food in the pack, and what they heal in all. */
    food: number;
    foodHeal: number;
    /** An attack animation of the account's started since the previous look. */
    swung: boolean;
    /** Another npc is on the account. */
    otherAttacker: boolean;
    /** No route reaches the target; false when unknown. */
    unreachable: boolean;
    /** A level-up box is open. */
    levelUp?: boolean;
}

/** What `decideFight` judges, folded from the looks so far by `FightWatch`. */
export interface FightReading {
    hp: number;
    maxHp: number;
    food: number;
    eatLine: number;
    eatsSinceProgress: number;
    sinceClickMs: number;
    ateSinceClick: boolean;
    targetInCombat: boolean;
    /** Time since the first attack with no hitmark ever on the target; 0 once one landed. */
    unhitMs: number;
    /** Time hitmarks have landed without the bar falling; 0 before the first and after a fall. */
    stuckMs: number;
    swung: boolean;
    hitByOther: boolean;
    canRetarget: boolean;
    unreachableMs: number;
    /** The content scripts this fight to be lost, so no leave rule applies. */
    scripted: boolean;
    /** Hitpoints lost a minute since the fight began; 0 inside the race's warm-up. */
    rate: number;
    /** Hitpoints a minute the fight is priced to cost; 0 when unpriced. */
    priced: number;
    race: RaceReading;
    levelUp?: boolean;
    /** How long one click lasts while hits land; `FIGHT_CLICK_ANY_MS` when absent. */
    clickLastsMs?: number;
}

type FightAction = 'on' | 'attack' | 'retarget' | 'leave' | 'drop';

interface FightVerdict {
    action: FightAction;
    why: string;
}

/** The hitpoints the account must not fight under with its last bite: twice the foe's peak hit, never under a quarter of max HP. */
export function fightEatLine(maxHp: number, peakHit: number): number {
    return foeEatLine(Math.max(MIN_EAT_HP, Math.floor(maxHp / 4)), peakHit, maxHp);
}

/** Before the first blow: go, eat up to the start line, or refuse a fight the leave rule would end at once. */
export function startGate(hp: number, maxHp: number, food: number, peakHit: number): 'go' | 'eat' | 'refuse' {
    if (maxHp <= 0 || hp >= fightStartHp(maxHp, peakHit)) return 'go';
    if (food > 0) return 'eat';
    return hp <= fightEatLine(maxHp, peakHit) ? 'refuse' : 'go';
}

/** Whether the bar went down between two looks; a bar read for the first time counts, a bar that went up does not. */
function healthFell(prev: { health: number; total: number }, cur: { health: number; total: number }): boolean {
    if (cur.total <= 0) return false;
    if (prev.total <= 0) return cur.health < cur.total;
    return cur.health < prev.health;
}

const secs = (ms: number): string => `${Math.round(ms / 1000)}s`;

/** Folds the looks at one target into readings; a new target starts a new watch. */
export class FightWatch {
    private readonly race = new FightRace();
    private started = false;
    private start = 0;
    private foodSeen = 0;
    private eats = 0;
    private bar = { health: 0, total: 0 };
    private lastClick = Number.NEGATIVE_INFINITY;
    private ateSinceClick = false;
    private hitAt = -1;
    private fellAt = -1;
    private swung = false;
    private unreachAt = -1;

    constructor(private readonly peakHit: number, private readonly priced: number, private readonly clickLastsMs?: number) {}

    observe(now: number, v: FightView): FightReading {
        if (!this.started) {
            this.started = true;
            this.start = now;
            this.foodSeen = v.food;
        }
        if (v.swung) this.swung = true;
        if (v.food < this.foodSeen) {
            this.eats += this.foodSeen - v.food;
            this.ateSinceClick = true;
        }
        this.foodSeen = v.food;
        if (this.hitAt < 0 && (v.total > 0 || v.inCombat)) this.hitAt = now;
        const cur = { health: v.health, total: v.total };
        if (healthFell(this.bar, cur)) {
            this.eats = 0;
            this.fellAt = now;
        }
        if (cur.total > 0) this.bar = cur;
        if (!v.unreachable) this.unreachAt = -1;
        else if (this.unreachAt < 0) this.unreachAt = now;
        this.race.observe(now, v.hp);
        const elapsed = this.race.elapsedMs(now);
        const unhitMs = this.hitAt < 0 ? now - this.start : 0;
        const stuckMs = this.hitAt < 0 ? 0 : now - (this.fellAt < 0 ? this.hitAt : this.fellAt);
        return {
            hp: v.hp,
            maxHp: v.maxHp,
            food: v.food,
            eatLine: fightEatLine(v.maxHp, this.peakHit),
            eatsSinceProgress: this.eats,
            sinceClickMs: now - this.lastClick,
            ateSinceClick: this.ateSinceClick,
            targetInCombat: v.inCombat,
            unhitMs,
            stuckMs,
            swung: this.swung,
            hitByOther: v.otherAttacker && this.race.taken() > 0,
            canRetarget: v.otherAttacker,
            unreachableMs: this.unreachAt < 0 ? 0 : now - this.unreachAt,
            scripted: scriptedLoss(v.npcId),
            rate: elapsed >= RACE_WARMUP_MS ? this.race.taken() / (elapsed / MINUTE_MS) : 0,
            priced: this.priced,
            levelUp: v.levelUp,
            clickLastsMs: this.clickLastsMs,
            race: { elapsedMs: elapsed, taken: this.race.taken(), foeHealth: this.bar.health, foeTotal: this.bar.total, hp: v.hp, foodHeal: v.foodHeal, peakHit: this.peakHit }
        };
    }

    clicked(now: number): void {
        this.lastClick = now;
        this.ateSinceClick = false;
    }
}

const on: FightVerdict = { action: 'on', why: '' };

/** Why: retreat is judged before the attack, as a fight being lost is not made better by clicking again. */
export function decideFight(r: FightReading, own?: (r: FightReading) => string | null): FightVerdict {
    if (!r.scripted) {
        const off = giveUp(r, own);
        if (off) return off;
    }
    if (r.sinceClickMs < FIGHT_CLICK_MIN_MS) return on;
    if (r.ateSinceClick) return { action: 'attack', why: 'eating cleared the attack' };
    // Why: the server holds an account's blows back for as long as a chat box is open, and the click closes it.
    if (r.levelUp) return { action: 'attack', why: 'a level-up holds the blows back' };
    if (!r.targetInCombat && r.sinceClickMs >= FIGHT_CLICK_IDLE_MS) return { action: 'attack', why: 'no hit on the target' };
    if (r.sinceClickMs >= (r.clickLastsMs ?? FIGHT_CLICK_ANY_MS)) return { action: 'attack', why: 'the attack is due again' };
    return on;
}

function giveUp(r: FightReading, own?: (r: FightReading) => string | null): FightVerdict | null {
    if (r.eatLine > 0 && r.maxHp > 0 && r.hp <= r.eatLine && r.food <= 1) {
        return { action: 'leave', why: `hitpoints ${r.hp}/${r.maxHp} are at the eat line (${r.eatLine}) with ${r.food} food left` };
    }
    const mine = own?.(r);
    if (mine) return { action: 'leave', why: mine };
    if (r.eatsSinceProgress >= FIGHT_STALL_EATS) {
        return { action: 'leave', why: `ate ${r.eatsSinceProgress} times and the target's health has not gone down` };
    }
    const race = raceLost(r.race);
    if (r.hitByOther && r.unhitMs > 0) {
        if (r.canRetarget && r.unhitMs >= FIGHT_RETARGET_UNHIT_MS) return { action: 'retarget', why: `no hit on it in ${secs(r.unhitMs)} and another npc is on the account` };
        if (r.unhitMs >= FIGHT_UNHIT_MS) return { action: 'drop', why: `no hit on it in ${secs(r.unhitMs)} while another npc fought the account` };
        if (race.lost) return { action: 'drop', why: `another npc is on the account and no hit has landed on this one (${race.why})` };
    }
    const unhurt = r.race.foeTotal <= 0 || r.race.foeHealth >= r.race.foeTotal;
    if (r.hitByOther && r.unhitMs === 0 && r.stuckMs > 0 && unhurt) {
        if (r.canRetarget && r.stuckMs >= FIGHT_RETARGET_STUCK_MS) return { action: 'retarget', why: `its bar has not moved in ${secs(r.stuckMs)} and another npc is on the account` };
        if (race.lost) return { action: 'drop', why: `another npc is on the account and this one's bar has not moved (${race.why})` };
    }
    if (r.unhitMs > 0 && r.unreachableMs >= FIGHT_UNREACHABLE_MS) return { action: 'drop', why: 'no route reaches it and no hit has landed on it' };
    if (r.unhitMs >= FIGHT_UNHIT_MS) {
        return r.swung
            ? { action: 'drop', why: `attacked it for ${secs(r.unhitMs)} and not one hit landed: the attack is refused` }
            : { action: 'drop', why: `clicked Attack for ${secs(r.unhitMs)} and the account never swung: its weapon or ammunition cannot attack` };
    }
    if (r.stuckMs >= FIGHT_STUCK_MS) return { action: 'drop', why: `hits landed for ${secs(r.stuckMs)} and its health has not gone down` };
    if (leaveOnRate(r.rate, r.priced, r.hp, r.maxHp, r.food, lastQuarter(r.race.foeHealth, r.race.foeTotal, r.food))) {
        const price = r.priced > 0 ? `a price of ${r.priced.toFixed(0)}` : 'no price';
        return { action: 'leave', why: `losing ${r.rate.toFixed(0)} hitpoints a minute against ${price}, at ${r.hp}/${r.maxHp} with ${r.food} food` };
    }
    return race.lost && threatened(r.rate, r.hp, r.maxHp, r.food) ? { action: 'leave', why: race.why } : null;
}
