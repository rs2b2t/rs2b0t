// docs/reference/quest-fight-step.md
import { reader } from '../../../../adapter/ClientAdapter.js';
import { Reachability } from '../../../../event/webwalk/geometry/Reachability.js';
import { Navigator } from '../../../../event/webwalk/Navigator.js';
import { nearestWalkableBankAsync } from '../../../bank/BankLocations.js';
import { foodHealAmount } from '../../../combat/food.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { Npcs, type Npc } from '../../../npcs/Npcs.js';
import { Prayer } from '../../../prayer/Prayer.js';
import { Skills } from '../../../skills/Skills.js';
import { Sustain } from '../../../sustain/Sustain.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { findSceneTarget } from '../../../walking/Reach.js';
import { Traversal } from '../../../walking/Traversal.js';
import { executeTeleportHop } from '../../../../event/webwalk/teleportExecute.js';
import type { FightStep } from '../engine/types.js';
import { decideFight, FIGHT_CAST_MS, FIGHT_RETARGET_MAX, fightEatLine, FightWatch, startGate, type FightReading, type FightView } from '../fight/decide.js';
import { ESCAPE_SENDS, escapeTeleports, walkOutRisk } from '../fight/escape.js';
import { pricedLossPerMinute } from '../fight/leave.js';
import { fighterVs, foeByNpc, foePeakHit, wornBonuses } from '../fight/melee.js';
import { holdProtection, PROTECTION_NAME, raiseProtection, releaseProtection, renewProtection } from '../prayer.js';
import { castableStrike, readyStrikes, spentRune } from '../strikeCombat.js';

/** What the fight loop reads and does, so the loop runs against a script in tests. */
export interface FightEnv {
    look(): FightView;
    attack(): Promise<boolean>;
    /** One pass of the host's sustain; true when it spent the tick on a bite or a prayer. */
    upkeep(): Promise<boolean>;
    /** Raises the step's protection prayer and waits until it shows on; true too when the step holds none. */
    protect(): Promise<boolean>;
    /** Waits one tick; false when the bot must yield. */
    tick(): Promise<boolean>;
    /** Turns the attack to the npc on the account; false when none is in view. */
    retarget(): boolean;
    /** Turns back to the first target once the one turned to is gone; false when it is gone too. */
    resume(): boolean;
    now(): number;
}

type FightOutcome = 'won' | 'left' | 'dropped' | 'refused' | 'stopped' | 'timeout';

export interface FightEnd {
    outcome: FightOutcome;
    why: string;
}

export interface FightLoopOptions {
    label: string;
    peakHit: number;
    priced: number;
    budgetMs: number;
    /** How long one click lasts while hits land; a swing's own when absent. */
    clickLastsMs?: number;
    leave?: (reading: FightReading) => string | null;
    log: (m: string) => void;
}

/** Looks with the target gone before the fight counts as won. */
const MISSING_TO_WIN = 3;
const TOP_UP_LOOKS = 10;
const PROGRESS_EVERY_MS = 30_000;
const DEFAULT_RADIUS = 16;
const DEFAULT_BUDGET_MS = 180_000;
const SPAWN_WAIT_TICKS = 10;
const EAT_ANIM = 829;
const LEVEL_UP = /you just advanced an? \w+ level/i;

/**
 * Why: eating clears the attack, so the loop judges leaving before the bite, eats, and only then sends the attack again.
 * Why: at full hitpoints the top-up spends no tick on upkeep, so the protection is raised and confirmed here or the opening hit lands unprotected.
 */
export async function fightLoop(env: FightEnv, o: FightLoopOptions): Promise<FightEnd> {
    const stopped: FightEnd = { outcome: 'stopped', why: 'the bot had to yield' };
    for (let i = 0; i < TOP_UP_LOOKS; i++) {
        const v = env.look();
        const gate = startGate(v.hp, v.maxHp, v.food, o.peakHit);
        if (gate === 'go') break;
        if (gate === 'refuse') return { outcome: 'refused', why: `hitpoints ${v.hp}/${v.maxHp} with no food left` };
        if (!(await env.upkeep())) break;
        if (!(await env.tick())) return stopped;
    }
    if (!(await env.protect())) o.log(`fight: ${o.label}: the protection prayer is not up before the first attack, fighting on food alone`);
    const start = env.now();
    let watch = new FightWatch(o.peakHit, o.priced, o.clickLastsMs);
    const engage = async (): Promise<boolean> => {
        watch = new FightWatch(o.peakHit, o.priced, o.clickLastsMs);
        watch.observe(env.now(), env.look());
        if (!(await env.attack())) return false;
        watch.clicked(env.now());
        return true;
    };
    if (!(await engage())) return { outcome: 'dropped', why: 'the attack could not be sent' };
    let turns = 0;
    let turned = false;
    let missing = 0;
    let logged = start;
    while (env.now() - start < o.budgetMs) {
        if (!(await env.tick())) return stopped;
        const v = env.look();
        if (!v.alive) {
            if (turned && env.resume()) {
                turned = false;
                await engage();
                continue;
            }
            if (++missing >= MISSING_TO_WIN) return { outcome: 'won', why: '' };
            continue;
        }
        missing = 0;
        const now = env.now();
        const r = watch.observe(now, v);
        r.canRetarget = r.canRetarget && turns < FIGHT_RETARGET_MAX;
        if (now - logged >= PROGRESS_EVERY_MS) {
            logged = now;
            const bar = v.total > 0 ? `its health ${v.health}/${v.total}` : 'no hit on it yet';
            o.log(`fight: ${o.label} after ${Math.round((now - start) / 1000)}s: ${bar}; hitpoints ${v.hp}/${v.maxHp}, ${v.food} food, losing ${r.rate.toFixed(0)} a minute (priced ${r.priced.toFixed(0)})`);
        }
        const verdict = decideFight(r, o.leave);
        if (verdict.action === 'leave' || verdict.action === 'drop') {
            return { outcome: verdict.action === 'leave' ? 'left' : 'dropped', why: verdict.why };
        }
        if (verdict.action === 'retarget') {
            if (env.retarget()) {
                turns++;
                turned = true;
                o.log(`fight: ${verdict.why}: turning to it`);
                await engage();
                continue;
            }
            turns = FIGHT_RETARGET_MAX;
        }
        if (await env.upkeep()) continue;
        if (verdict.action === 'attack' && await env.attack()) watch.clicked(now);
    }
    return { outcome: 'timeout', why: `still fighting after ${Math.round(o.budgetMs / 1000)}s` };
}

function attackable(npc: Npc): boolean {
    return npc.actions().some(op => /^attack$/i.test(op));
}

const WALK_STEPS = 4096;

/** Whether no walk leads up to an npc from here; false too where the scene cannot tell. */
const walledOff = (npc: Npc): boolean =>
    Reachability.probeable(npc.tile()) && !Reachability.canReach(npc.tile(), { adjacentOk: true, maxSteps: WALK_STEPS });

// Why: the Lava eel can be eaten, and Heroes' Quest carries it past the Ice Queen to hand it in.
const LAVA_EEL = 2149;

export const packBites = () => Inventory.items().filter(item => !item.noted && item.id !== LAVA_EEL && item.actions().some(op => /^eat$/i.test(op)));

function packFood(): { bites: number; heal: number } {
    const food = packBites();
    return { bites: food.length, heal: food.reduce((sum, item) => sum + foodHealAmount(item.name ?? ''), 0) };
}

// Why: the host holds a bite back until it heals in full, and a small bar can be two of the foe's hits from empty before that.
/** Eats the strongest bite when two of the foe's hardest hits would kill; true when it did. */
export async function eatAtLine(peakHit: number): Promise<boolean> {
    if (peakHit <= 0 || Skills.effective('hitpoints') > fightEatLine(Skills.level('hitpoints'), peakHit)) return false;
    const [strongest] = packBites().sort((a, b) => foodHealAmount(b.name ?? '') - foodHealAmount(a.name ?? ''));
    return Boolean(await strongest?.interact('Eat'));
}

/** The live client behind a `FightEnv`, starting on `first`. */
function liveEnv(first: Npc, peakHit: number, { pray, strikes }: Pick<FightStep, 'pray' | 'strikes'>): FightEnv {
    let target = first;
    let lastAnim = reader.selfAnim();
    /** The rune the last cast burns and how many of it the pack held as it was sent. */
    let sent: { rune: string; held: number } | null = null;
    const gone = (): boolean => sent !== null && Inventory.count(sent.rune) < sent.held;
    const attacker = (): Npc | undefined => Npcs.all().find(npc => npc.index !== target.index && npc.targetsMe() && npc.distance() <= 2 && attackable(npc));
    return {
        look(): FightView {
            // Why: a boss changes form under one npc index, so the target is followed by index and its id read afresh.
            const npc = Npcs.all().find(n => n.index === target.index);
            const anim = reader.selfAnim();
            const swung = anim !== -1 && anim !== lastAnim && anim !== EAT_ANIM && reader.selfFaceEntity() === target.index;
            lastAnim = anim;
            const food = packFood();
            const total = npc?.snap.totalHealth ?? 0;
            const health = npc?.health ?? 0;
            const unhit = total === 0 && npc !== undefined && !npc.inCombat;
            if (npc && npc.health < target.health) Execution.noteProgress();
            if (npc) target = npc;
            return {
                alive: npc !== undefined && !(health === 0 && total > 0),
                npcId: target.id,
                health,
                total,
                inCombat: npc?.inCombat ?? false,
                hp: Skills.effective('hitpoints'),
                maxHp: Skills.level('hitpoints'),
                food: food.bites,
                foodHeal: food.heal,
                swung,
                otherAttacker: attacker() !== undefined,
                unreachable: unhit && walledOff(npc),
                levelUp: ChatDialog.isOpen() && ChatDialog.texts().some(text => LEVEL_UP.test(text))
            };
        },
        async attack(): Promise<boolean> {
            const spell = strikes ? castableStrike() : null;
            if (!spell) return Boolean(await target.interact('Attack'));
            renewProtection();
            sent = { rune: spentRune(spell), held: Inventory.count(spentRune(spell)) };
            return Game.castOnNpc(spell, target);
        },
        async upkeep(): Promise<boolean> {
            if (await eatAtLine(peakHit)) return true;
            if (gone()) renewProtection();
            const state = (): string => `${packFood().bites}|${Prayer.points()}|${pray ? Prayer.active(PROTECTION_NAME[pray]) : ''}`;
            const before = state();
            await Sustain.run();
            return state() !== before;
        },
        async protect(): Promise<boolean> {
            if (!pray) return true;
            if (strikes) return raiseProtection(pray);
            const name = PROTECTION_NAME[pray];
            return Prayer.active(name) || await Prayer.set(name, true);
        },
        async tick(): Promise<boolean> {
            await Execution.delayTicks(1);
            return !EventSignal.pending();
        },
        retarget(): boolean {
            const other = attacker();
            if (other) target = other;
            return other !== undefined;
        },
        resume(): boolean {
            const again = Npcs.all().find(n => n.index === first.index);
            if (again) target = again;
            return again !== undefined;
        },
        now: () => performance.now()
    };
}

/** The npc to fight: one already on the account, else the nearest it can walk to, else the nearest. */
function pickTarget(step: FightStep, radius: number): Npc | null {
    const matches = Npcs.all().filter(npc => (step.npcId !== undefined ? npc.id === step.npcId : npc.name === step.npc)
        && attackable(npc) && npc.distance() <= radius && !npc.targetsAnotherPlayer() && !step.others?.has(npc.index) && !(npc.health === 0 && npc.snap.totalHealth > 0));
    matches.sort((a, b) => a.distance() - b.distance());
    return matches.find(npc => npc.targetsMe()) ?? matches.find(npc => !walledOff(npc)) ?? matches[0] ?? null;
}

/** The fight's price and the foe's hardest hit from its stats; 0 when the npc has none. */
function priceFor(npcId: number, step: FightStep): { priced: number; peakHit: number } {
    const foe = step.foe ?? foeByNpc(npcId);
    if (!foe) return { priced: step.pricedPerMinute ?? 0, peakHit: 0 };
    const levels = { attack: Skills.level('attack'), strength: Skills.level('strength'), defence: Skills.level('defence'), magic: Skills.level('magic') };
    const fighter = fighterVs(levels, wornBonuses(Equipment.items().map(item => item.id)), foe);
    return { priced: step.pricedPerMinute ?? pricedLossPerMinute(foe, fighter, step.pray), peakHit: foePeakHit(foe) };
}

async function walkOut(step: FightStep, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    const bank = here && !step.retreat ? await nearestWalkableBankAsync(here, async (from, to) => {
        const path = await Navigator.findPath(from, to);
        return path.ok ? path.cost : null;
    }) : null;
    const dest = step.retreat ?? bank?.tile;
    if (dest && await Traversal.walkResilient(dest, { radius: 3, attempts: 2, timeoutMs: 120_000, log })) return true;
    log('fight: no walk out of the fight landed');
    return false;
}

function packCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const item of Inventory.items()) {
        if (item.name) counts.set(item.name.toLowerCase(), (counts.get(item.name.toLowerCase()) ?? 0) + item.count);
    }
    return counts;
}

/** Why: a teleport that did not land is sent again by the next way out, as a rub whose menu closed would fail the same way twice. */
async function teleportOut(log: (m: string) => void): Promise<boolean> {
    for (let send = 0; send < ESCAPE_SENDS; send++) {
        const ways = escapeTeleports({ items: packCounts(), magic: Skills.effective('magic'), questDone: quest => Quests.status(quest) === 'complete', from: Game.tile(), worn: Equipment.items().map(item => item.name ?? '') });
        const way = ways[send % Math.max(ways.length, 1)];
        if (!way) {
            log('fight: no teleport the pack pays for from here');
            return false;
        }
        if (reader.modals().main !== -1) await Modals.close();
        const landed = await executeTeleportHop({
            kind: 'teleport', teleportId: way.teleportId, action: way.family === 'spell' ? 'Cast' : 'Rub', locName: way.label,
            locX: 0, locZ: 0, toTile: way.to, toLevel: way.to.level
        }, log);
        if (landed) return true;
    }
    return false;
}

/** How a left fight got out: by teleport when the step declares an escape and the walk could kill, else on foot. */
async function leaveFight(step: FightStep, peakHit: number, log: (m: string) => void): Promise<string> {
    if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
    const risk = step.escape
        ? walkOutRisk({ hp: Skills.effective('hitpoints'), maxHp: Skills.level('hitpoints'), food: packFood().bites, peakHit }, step.escape)
        : null;
    if (risk) {
        log(`fight: teleporting out: ${risk}`);
        if (await teleportOut(log)) return 'teleported out';
        log('fight: no teleport landed, walking out');
    }
    if (await walkOut(step, log)) return 'walked out';
    // Why: a walk that did not land leaves the account where it was losing, so a declared escape is tried even when the walk looked safe.
    if (step.escape && !risk && await teleportOut(log)) return 'teleported out after the walk failed';
    return 'no way out landed';
}

let lostFight: string | null = null;

/** The last fight step's lost fight, for the engine's near-death count; reading it clears it. */
export function takeLostFight(): string | null {
    const why = lostFight;
    lostFight = null;
    return why;
}

export async function runFightStep(step: FightStep, log: (m: string) => void): Promise<boolean> {
    lostFight = null;
    const radius = step.radius ?? DEFAULT_RADIUS;
    const here = Game.tile();
    const near = here !== null && here.level === step.anchor.level && step.anchor.distanceTo(here) <= radius;
    if (!near && !(await Traversal.walkResilient(step.anchor, { radius: 3, attempts: 3, timeoutMs: 90_000, log }))) return false;
    if (step.strikes && !(await readyStrikes(log))) {
        log(`fight: no Strike to throw at ${step.npc}`);
        return false;
    }
    const first = await findSceneTarget(() => pickTarget(step, radius), SPAWN_WAIT_TICKS);
    if (!first) {
        log(`fight: no ${step.npc} in reach of (${step.anchor.x},${step.anchor.z})`);
        return false;
    }
    const { priced, peakHit } = priceFor(first.id, step);
    const mark = GameMessages.mark();
    const refused = (): boolean => step.others !== undefined && GameMessages.sawSince(mark, step.others.refusal);
    if (step.pray) holdProtection(step.pray, step.strikes);
    try {
        const end = await fightLoop(liveEnv(first, peakHit, step), {
            label: step.npc, peakHit, priced, budgetMs: step.budgetMs ?? DEFAULT_BUDGET_MS, clickLastsMs: step.strikes ? FIGHT_CAST_MS : undefined, log,
            leave: reading => (refused() ? 'it is another player\'s' : step.leave?.(reading) ?? null)
        });
        if (step.others && refused()) {
            step.others.add(first.index);
            log(`fight: this ${step.npc} is another player's: left to stand`);
            return false;
        }
        if (end.outcome === 'won') return true;
        log(`fight: ${step.npc} ${end.outcome}${end.why ? `: ${end.why}` : ''}`);
        if (end.outcome === 'left') lostFight = `${end.why}; ${await leaveFight(step, peakHit, log)}`;
        return false;
    } finally {
        await releaseProtection();
    }
}
