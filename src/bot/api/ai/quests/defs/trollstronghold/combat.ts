import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { afterDialogueAction, pickPreferred } from '../../exec/primitives.js';
import { foodBites } from '../../fight/model.js';
import { holdProtection, QuestPrayerState } from '../../prayer.js';
import { PRAYER_SIP_AT } from './areas.js';

export const PROTECT = {
    melee: { name: 'protect from melee', level: 43 },
    missiles: { name: 'protect from missiles', level: 40 },
    magic: { name: 'protect from magic', level: 37 }
} as const;

export type ProtectKind = keyof typeof PROTECT;

class Protection {
    readonly usable: boolean;
    arms = 0;

    constructor(private readonly kind: ProtectKind) {
        this.usable = Skills.level('prayer') >= PROTECT[kind].level;
    }

    up(): boolean {
        return Prayer.active(PROTECT[this.kind].name);
    }

    async hold(): Promise<boolean> {
        if (!this.usable || Prayer.points() <= 0 || this.up()) {
            return false;
        }
        if (await Prayer.set(PROTECT[this.kind].name, true)) {
            this.arms++;
            return true;
        }
        return false;
    }

    async clear(): Promise<void> {
        if (this.up()) {
            await Prayer.set(PROTECT[this.kind].name, false);
        }
    }
}

// Why: a fixed on-at-A-off-at-B window is wrong at one end; the throwers are behind you before the stronghold door and prayer burnt after that is prayer the fight inside doesn't get.
// Why: the walker pumps `Sustain` every pass, so borrowing the hook for the walk gives a per-tick check: up while something is shooting, down when nothing is.

/** Run `walk` with a protection prayer that tracks the threat. */
export async function protectedWalk(
    kind: ProtectKind,
    threat: () => boolean,
    walk: () => Promise<boolean>,
    log: (m: string) => void
): Promise<boolean> {
    const guard = new Protection(kind);
    const host = Sustain.hook;
    const previousProtection = QuestPrayerState.held;
    Sustain.set(async () => {
        // The crossing drains too, so the same rule applies out here.
        if (guard.usable && needsSip(Prayer.points(), Prayer.max()) && (await sipPrayer(log))) {
            return;
        }
        const nearby = threat();
        if (QuestPrayerState.current) holdProtection(nearby ? kind : previousProtection);
        if (nearby) {
            if (await guard.hold()) {
                log(`holding Protect from ${kind === 'missiles' ? 'Missiles' : kind}`);
            }
        } else if (guard.up()) {
            await guard.clear();
            log(`dropping Protect from ${kind === 'missiles' ? 'Missiles' : kind} — nothing in range`);
        }
        await host?.();
    });
    try {
        return await walk();
    } finally {
        Sustain.set(host);
        holdProtection(previousProtection);
        await guard.clear();
    }
}

/** The tick a prayer potion keeps the player busy (`prayer_potion_consume_messages`: `message_delay` 1). */
export const SIP_BUSY_TICKS = 1;

export function needsSip(points: number, max: number): boolean {
    return max > 0 && points < max * PRAYER_SIP_AT;
}

/** False when there is nothing to drink, so the caller can spend the tick elsewhere. */
async function sipPrayer(log: (m: string) => void): Promise<boolean> {
    const pot = Inventory.items().find(i => {
        const name = (i.name ?? '').toLowerCase();
        return name.startsWith('prayer potion') && i.actions().some(a => /^drink$/i.test(a));
    });
    if (!pot) {
        return false;
    }
    const before = Prayer.points();
    if (!(await pot.interact('Drink'))) {
        return false;
    }
    const drank = await Execution.delayUntil(() => Prayer.points() > before, 3000);
    if (drank) {
        log(`sipped ${pot.name} — prayer ${before} → ${Prayer.points()}`);
        // Why: the potion's `p_delay(1)` lands after the points rise, and a prayer click in that tick is answered with the varp unchanged.
        await Execution.delayTicks(SIP_BUSY_TICKS);
    }
    return drank;
}

export interface FightPlan {
    what: string;
    /** The thing to hit, or null while it is out of range or not spawned. */
    target: () => Npc | null;
    /** True once this fight is over, a corpse, a dropped key, a varp move. */
    won: () => boolean;
    protect: ProtectKind;
    retreat?: {
        maxHit: number;
        disableRetaliationBeforeAttack?: boolean;
        foodFloor?: number;
        minOpeningHeal?: number;
        panicHp?: (bestHeal: number, nextHeal: number | undefined, hitGap: number) => number;
        foods: readonly string[];
        leave: () => Promise<boolean>;
    };
    /** Ticks before the fight is declared stuck. */
    guard: number;
    // Why: Dad forfeits below 20 hitpoints; `defeat_dad` sets the stage, heals him to full and offers "I'll be going now."
    // Why: leaving that dialogue undrained loses the win.

    /** Options to take when a dialogue opens mid-fight. */
    dialogue?: readonly string[];
    /** Called with the option taken whenever `dialogue` drives a choice. */
    onDialogue?: (chosen: string) => void;
    /** Nothing found to hit: give the caller a chance to re-spawn or re-approach. */
    onMissing?: () => Promise<boolean>;
}

async function disableRetaliation(): Promise<void> {
    if (Game.autoRetaliateOn() && Game.setAutoRetaliate(false)) await Execution.delayTicks(1);
}

// Why: the server runs one op per tick and silently drops the rest, so this loop does one action per tick, in the order dialogue, pray, eat, attack.
// Why: prayer goes before food because it is free once the varp says it is up, and a loop that eats first spends every damaged tick on food and never re-arms.

/** Run one fight to its win condition. */
export async function fight(plan: FightPlan, log: (m: string) => void): Promise<boolean> {
    const prayers = new Protection(plan.protect);
    if (!prayers.usable) {
        log(`prayer below ${PROTECT[plan.protect].level} — the ${plan.what} will land hits this fight`);
    }
    await prayers.hold();
    const manual = plan.retreat?.disableRetaliationBeforeAttack && !prayers.up() && plan.target()?.inCombat === false;
    if (manual) await disableRetaliation();
    else Game.setAutoRetaliate(true);
    let lastTick = -1;
    let lastHp = 0;
    let lastHit = -Infinity;
    let reported = -1;
    let swings = 0;
    let attacking = -1;
    let dadInReach = false;
    const previousProtection = QuestPrayerState.held;
    if (QuestPrayerState.current) holdProtection(plan.protect);
    try {
        for (let i = 0; i < plan.guard; i++) {
            if (plan.won()) {
                log(`${plan.what}: done (${swings} attacks, ${prayers.arms} prayer re-arms)`);
                return true;
            }
            // Why: the host answers random events, and this loop owns the tick budget until it returns.
            if (EventSignal.pending()) {
                log(`${plan.what}: yielding to a random event`);
                return false;
            }
            const now = Game.tick();
            if (now === lastTick) {
                await Execution.delayTicks(1);
                continue;
            }
            lastTick = now;

            if (plan.dialogue && (ChatDialog.isOpen() || ChatDialog.canContinue())) {
                await drainDialogue(plan.dialogue, plan.onDialogue, log);
                continue;
            }
            // Sip first: prayer cannot be re-armed on an empty bar.
            if (prayers.usable && needsSip(Prayer.points(), Prayer.max()) && (await sipPrayer(log))) {
                continue;
            }
            if (prayers.usable && !prayers.up() && Prayer.points() > 0) {
                await prayers.hold();
                continue;
            }
            const hp = Skills.effective('hitpoints');
            const retreat = plan.retreat;
            const exposed = retreat && hp > 0 && !prayers.up();
            const opening = exposed && retreat.foodFloor && attacking === -1 && !plan.target()?.inCombat;
            const arriving = opening && lastHp === 0;
            const damaged = hp < lastHp;
            const hitGap = damaged ? now - lastHit : Infinity;
            if (damaged) lastHit = now;
            const foodFloor = damaged || arriving ? retreat?.foodFloor ?? 0 : 0;
            lastHp = hp;
            if (exposed && (opening || hp <= retreat.maxHit || foodFloor > 0)) {
                let remaining = 0;
                const food = new Map<string, number>();
                for (const item of Inventory.items()) {
                    const name = item.name?.toLowerCase();
                    if (item.noted || !name || !retreat.foods.includes(name)) continue;
                    if (!item.actions().some(action => /^eat$/i.test(action))) continue;
                    remaining++;
                    food.set(name, (food.get(name) ?? 0) + 1);
                }
                const bites = foodBites(food, retreat.foods).sort((a, b) => b - a);
                const [bestHeal = 0, nextHeal] = bites;
                const hasFood = remaining > 0;
                const shortOnArrival = arriving && (
                    remaining < foodFloor || bites.reduce((sum, heal) => sum + heal, 0) < (retreat.minOpeningHeal ?? 0)
                );
                const critical = hp <= (retreat.panicHp?.(bestHeal, nextHeal, hitGap) ?? 0) || remaining < foodFloor;
                if (hasFood && critical && !shortOnArrival && (!Game.inCombat() || !plan.target())) {
                    await Sustain.run();
                    continue;
                }
                if (!hasFood || shortOnArrival || critical) {
                    log(`${plan.what}: leaving at ${hp} HP without protection${hasFood ? '' : ' or food'}`);
                    await disableRetaliation();
                    await retreat.leave();
                    return false;
                }
            }
            if (hp > 0 && hp < Skills.level('hitpoints')) {
                await Sustain.run();
                if (Game.tick() !== now || Skills.effective('hitpoints') !== hp) {
                    if (manual) attacking = -1;
                    continue;
                }
            }

            const target = plan.target();
            if (!target) {
                attacking = -1;
                if (plan.onMissing && !(await plan.onMissing())) {
                    return false;
                }
                await Execution.delayTicks(2);
                continue;
            }
            if (now - reported >= 40) {
                reported = now;
                log(`${plan.what}: hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')}`
                    + ` prayer=${Prayer.points()} attacks=${swings}`);
            }
            // Why: Dad's slam breaks melee while the client's combat flag stays up for six seconds.
            if (target.name === 'Dad') {
                const inReach = target.distance() <= Math.floor(target.size / 2) + 1;
                if (dadInReach && !inReach) attacking = -1;
                dadInReach = inReach;
            }
            if (target.index === attacking && Game.inCombat()) {
                await Execution.delayTicks(1);
                continue;
            }
            if (await target.interact('Attack')) {
                attacking = target.index;
                swings++;
            }
            await Execution.delayTicks(1);
        }
        log(`${plan.what}: gave up after ${plan.guard} ticks`);
        return false;
    } finally {
        holdProtection(previousProtection);
        if (plan.won()) {
            await prayers.clear();
        }
    }
}

async function drainDialogue(
    prefer: readonly string[],
    onChosen: ((chosen: string) => void) | undefined,
    log: (m: string) => void
): Promise<void> {
    for (let i = 0; i < 20; i++) {
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        const opts = ChatDialog.options();
        if (opts.length === 0) {
            return;
        }
        const pick = pickPreferred(opts, [...prefer]);
        if (!pick) {
            log(`WARN: mid-fight dialogue had no preferred option in [${opts.join(' | ')}]`);
            return;
        }
        await afterDialogueAction(await ChatDialog.chooseOption(pick), 2);
        onChosen?.(pick);
    }
}

/** Nearest NPC of `name` offering Attack and not already someone else's fight. */
export function attackable(name: string, within: number): Npc | null {
    return Npcs.query()
        .name(name)
        .action('Attack')
        .where(n => !n.targetsAnotherPlayer())
        .within(within)
        .nearest();
}
