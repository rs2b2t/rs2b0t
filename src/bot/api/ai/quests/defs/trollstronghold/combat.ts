import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Skills } from '../../../../skills/Skills.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { CoverCaster } from '../../coverFight.js';
import type { ProtectionKind } from '../../engine/types.js';
import { eatAtLine, packBites } from '../../exec/fight.js';
import { afterDialogueAction, pickPreferred } from '../../exec/primitives.js';
import type { Cover } from '../../fight/covers.js';
import { foeByNpc, foePeakHit } from '../../fight/melee.js';
import { holdProtection, prayerUpkeep, QuestPrayerState, releaseProtection } from '../../prayer.js';
import { readyStrikes } from '../../strikeCombat.js';

// Why: a fixed on-at-A-off-at-B window is wrong at one end; the throwers are behind you before the stronghold door and prayer burnt after that is prayer the fight inside doesn't get.
// Why: the walker pumps `Sustain` every pass, so borrowing the hook for the walk gives a per-tick check: up while something is shooting, down when nothing is.
// Why: the host's own hook eats, drinks and presses the prayer that is held, so the walk only names it.

/** Run `walk` with a protection prayer that tracks the threat. */
export async function protectedWalk(kind: ProtectionKind, threat: () => boolean, walk: () => Promise<boolean>): Promise<boolean> {
    const host = Sustain.hook;
    Sustain.set(async () => {
        if (threat()) holdProtection(kind);
        else if (QuestPrayerState.held === kind) await releaseProtection();
        await (host ?? prayerUpkeep)();
    });
    try {
        return await walk();
    } finally {
        Sustain.set(host);
        await releaseProtection();
    }
}

export interface FightPlan {
    what: string;
    /** The thing to hit, or null while it is out of range or not spawned. */
    target: () => Npc | null;
    /** True once this fight is over, a corpse, a dropped key, a varp move. */
    won: () => boolean;
    /** Ticks before the fight is declared stuck. */
    guard: number;
    /** Where to shoot it from with Strikes; it is fought hand to hand under Protect from Melee when absent. */
    cover?: Cover;
    // Why: Dad forfeits below 20 hitpoints; `defeat_dad` sets the stage, heals him to full and offers "I'll be going now."
    // Why: leaving that dialogue undrained loses the win.

    /** Options to take when a dialogue opens mid-fight. */
    dialogue?: readonly string[];
    /** Called with the option taken whenever `dialogue` drives a choice. */
    onDialogue?: (chosen: string) => void;
    /** Nothing found to hit: give the caller a chance to re-spawn or re-approach. */
    onMissing?: () => Promise<boolean>;
}

/** The server's answer to a spell on a foe that a fight broken off still claims. */
const CLAIMED = /someone else is fighting that/i;
const REPORT_TICKS = 40;

/** Run one fight to its win condition. */
export async function fight(plan: FightPlan, log: (m: string) => void): Promise<boolean> {
    if (!plan.cover) Game.setAutoRetaliate(true);
    else if (!(await readyStrikes(log))) {
        log(`${plan.what}: no Strike to cast`);
        return false;
    }
    holdProtection(plan.cover ? 'none' : 'melee');
    try {
        return await exchange(plan, log);
    } finally {
        await releaseProtection();
    }
}

// Why: the server runs one op per tick and silently drops the rest, so this loop does one action per tick, in the order dialogue, eat, pray, attack.
async function exchange(plan: FightPlan, log: (m: string) => void): Promise<boolean> {
    const caster = plan.cover ? new CoverCaster(plan.cover, log) : null;
    const started = Game.tick();
    let mark = GameMessages.mark();
    let lastTick = -1;
    let reported = -1;
    let swings = 0;
    let attacking = -1;
    const tally = (): string => caster ? `${caster.casts} casts from cover` : `${swings} attacks`;
    while (Game.tick() - started < plan.guard) {
        if (plan.won()) {
            log(`${plan.what}: done (${tally()})`);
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
        const target = caster && GameMessages.sawSince(mark, CLAIMED) ? null : plan.target();
        const foe = target && !caster ? foeByNpc(target.id) : null;
        if (foe && await eatAtLine(foePeakHit(foe))) continue;
        const food = packBites().length;
        await Sustain.run();
        if (packBites().length < food) continue;
        if (!target) {
            attacking = -1;
            mark = GameMessages.mark();
            if (plan.onMissing && !(await plan.onMissing())) {
                return false;
            }
            await Execution.delayTicks(2);
            continue;
        }
        if (now - reported >= REPORT_TICKS) {
            reported = now;
            log(`${plan.what}: hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')} prayer=${Prayer.points()} ${tally()}`);
        }
        if (caster) {
            if (await caster.act(target)) continue;
            log(`${plan.what}: no Strike left after ${tally()}`);
            return false;
        }
        // Why: melee keeps swinging on its own, so re-clicking the same target spends the tick's one action re-targeting.
        // Why: Dad's slam knocks us 7 tiles clear and drops combat, which is when to re-issue.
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

/** An npc of `name` offering Attack and not already someone else's fight, the one on the account first and then the nearest. */
export function attackable(name: string, within: number): Npc | null {
    const free = () => Npcs.query()
        .name(name)
        .action('Attack')
        .where(n => !n.targetsAnotherPlayer())
        .within(within);
    return free().where(n => n.targetsMe()).nearest() ?? free().nearest();
}
