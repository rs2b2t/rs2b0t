// docs/reference/quest-engine.md#quest-state
import { reader, type WorldTile } from '../../../../adapter/ClientAdapter.js';
import { type Task } from '../../../bot/Bot.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Bank } from '../../../bank/Bank.js';
import { nearestBank } from '../../../bank/BankLocations.js';
import { NEARBY_BANK_RADIUS } from '../../../bank/Banking.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { evaluate } from '../EligibilityEvaluator.js';
import { QUESTS } from '../data/quests.js';
import { QUEST_DEFS, defById } from '../defs/index.js';
import { isPeerBankStage } from '../defs/fremenniktrials/seer.js';
import { IKOV_STAGE } from '../defs/ikov/journal.js';
import { SOA_STAGE } from '../defs/shieldofarrav/journal.js';
import { canResumeAgilityBatch } from '../defs/tbwt/loadout.js';
import { executeStep, awaitSpawn } from '../exec/steps.js';
import { takeLostFight } from '../exec/fight.js';
import { fetchDeathPile, pathTiles } from '../exec/deathPile.js';
import { FOOD_FLOAT, QuestFood, foodTarget } from '../food.js';
import { dressAgain } from '../shopGear.js';
import { pileRefusal, pileWanted, type DeathPile, type PileItem } from './deathPile.js';
import { ESCAPE_DRAWS, escapeDraw } from './escapeKit.js';
import { STASH_BANK_TILES, STASH_KIT, fightAhead, fightStash, stashBack, type StashedItem } from './fightStash.js';
import { LoopWatch } from './loopWatch.js';
import { NearDeathLedger } from './nearDeaths.js';
import { WalkOut } from '../exec/walkout.js';
import { prepareQuestRetaliation } from './retaliation.js';
import type { BankInventorySnapshot, PlayerState, QuestEligibility, QuestRecord } from '../types.js';
import { COIN_FLOAT, FOOD_REDRAW_KIT, coinFloatPlan, floatDrawPlan, foodRedrawPlan, planProvisioning, shouldFreshenPack, spilloverStep } from './provisioning.js';
import { BANKED_DRAW_CAP, BANKED_DRAW_KIT, decisionKey, drawBankedQuestItems } from './bankedDraw.js';
import { guardModules } from './dropGuard.js';
import { customStep } from './questSteps.js';
import { RoomNotes, UNBANKABLE_IDS } from './room.js';
import { SetAsideLedger, type Retry } from './setAside.js';
import { SourceLedger, type ItemSource } from './sourceLedger.js';
import { prepareSource, sourceRecordItems, sourceStep, type SourceContext } from './sourcing.js';

export { COIN_FLOAT };
import { nextQuest, nextToPrepare, queueRows, type QueueRow } from './queue.js';
import { resumePreparation } from './resumePreparation.js';
import type { QuestIncident, QuestModule, QuestProgress, QuestSnapshot, QuestStep } from './types.js';
import { takeRest } from './rest.js';
import { NO_PROGRESS_PARK, NO_PROGRESS_WARN, ProgressWatchdog, progressSignature } from './watchdog.js';
import { flasksHeld, prayerFlaskDraw, prayerUpkeep } from '../prayer.js';
import { FAIL_WARN, StepTracker, formatDuration, formatTile, invDelta } from './trace.js';
import { GameMessages } from '../../../chatbox/gameMessages.js';
import { fragileCargoReason, QuestBankReset } from './recovery.js';
import { questPreparationRequest } from './preparationPolicy.js';
import { StrandLedger, pocketAt, pocketQuests, tileKey } from './stranded.js';
import { PreparationError, type QuestPreparationRequest, type QuestPreparationResult } from './preparationTypes.js';
/** What the engine needs from whatever script is driving it. */
export interface QuestHost {
    log(msg: string): void;
    verbose(): boolean;
    foodItem(): string | null;
    pickedIds(): Set<string>;
    skipPending(): boolean;
    consumeSkip(): boolean;
    consumeDeath(): boolean | { preparationStep: string };
    /** Where the account died and with what, for the death consumed last. */
    deathPile?(): DeathPile | null;
    noteState(rows: QueueRow[], runningId: string | null, stepDesc: string, noProgress: number, parked: number): void;
    /** Why: the engine only reports it's out of work; stopping the run is the script's call. */
    finish(reason: string): void;
    /** True when another script runs this one, which has other work to go to while a quest waits for its next try. */
    readonly delegated?: boolean;
    reportQuest?(event: QuestIncident): void;
    automaticRecovery?(): boolean;
    restartPending?(): boolean;
    consumeRestart?(): boolean;
    prepare?(request: QuestPreparationRequest): Promise<QuestPreparationResult>;
    makeBankRoom?(id: 'legends' | 'death' | 'viking', log: (message: string) => void): Promise<void>;
    preparationActivity?(): string | undefined;
    preparationStatus?(): string;
    stopPreparation?(): void;
    inPreparationArena?(): boolean;
    exitPreparation?(): Promise<void>;
    waitingForPartner?(id: string): boolean;
    partnerInvited?(id: string): boolean;
    seekPartner?(id: string, stalled?: boolean): boolean;
    partnerEvidence?(id: string): Record<string, unknown> | undefined;
    partnerProgressKey?(id: string): string;
}

const PARK_GIVE_UP = 3;

const WAIT_PARK = 15;
const COMBAT_STALL_MS = 60_000;
const QUEST_STALL_MS = 300_000;
const PARTNER_STALL_MS = 600_000;

/** Walks back to a bank to try before leaving the character where it finished. */
const RETREAT_GIVE_UP = 4;

/** Bank trips to try emptying the pack before a quest starts on whatever it is carrying. */
const FRESH_GIVE_UP = 3;

/** How long a tile whose banks the planner routed to is not asked again after another failed bank walk. */
const ROUTABLE_RECHECK_MS = 60_000;

/** Deaths at one stage before the quest is set aside. */
const DEATH_GIVE_UP = 3;

/** Deaths at one stage after which it is tried with more food and armour in every slot. */
const HARDEN_AFTER = 2;
const MAX_EXTRA_FOOD = 6;

/** Steps spent putting lost gear back on before the quest goes on without the rest. */
const DRESS_STEPS = 12;

/** How long the quest list may leave a quest out before the queue stops waiting for it. */
const JOURNAL_WAIT_MS = 120_000;

/** Steps a way out of a quest area may take, all of them working, before it counts as going nowhere. */
const RECOVERY_STEPS = 25;

/** Errors thrown in a row before the quest is set aside instead of the script crashing. */
const THROW_GIVE_UP = 3;

/** How long to stand at the bank for the last fight to let go. */
const COMBAT_LEAVE_MS = 8000;

export const PROVISION_BANK = new Tile(3093, 3243, 0);

function packIds(): Map<number, number> {
    const counts = new Map<number, number>();
    for (const item of Inventory.items()) counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    return counts;
}

function equipmentCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const item of Equipment.items()) {
        if (!item.name) continue;
        const key = item.name.toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + item.count);
    }
    return counts;
}

import { Skills } from '../../../skills/Skills.js';

/** `'nearest'` means "let the step work it out from where the bot is standing". */
function bankFor(module: QuestModule): Tile | undefined {
    return module.bank === 'nearest' ? undefined : (module.bank ?? PROVISION_BANK);
}

function fullBankToolsFor(module: QuestModule, snap: QuestSnapshot): readonly number[] | undefined {
    return typeof module.fullBankTools === 'function' ? module.fullBankTools(snap) : module.fullBankTools;
}

/** Main-modal roots the engine must not auto-close. Pack ids from content/pack/interface.pack (rev 274). */
const INTERACTIVE_QUEST_MAIN: ReadonlySet<number> = new Set([
    6675, // death_dice, Harold gambling (Death Plateau)
    8119 // messagescroll_handwriting, combination after reading the IOU
]);

function isInteractiveQuestMainModal(mainId: number): boolean {
    return INTERACTIVE_QUEST_MAIN.has(mainId);
}

function walksToBank(step: QuestStep): boolean {
    return step.kind === 'scanBank' || step.kind === 'withdraw' || step.kind === 'deposit' || step.kind === 'buy';
}

function advancesWorld(step: QuestStep): boolean {
    return step.kind !== 'wait' && step.kind !== 'done';
}

function describeStep(step: QuestStep): string {
    switch (step.kind) {
        case 'talk': return `talk to ${step.stop.npc}`;
        case 'grabGround': return `grab ${step.item}`;
        case 'pickLoc': return `${step.op} ${step.loc}`;
        case 'interactLoc': return `${step.op} ${step.loc}`;
        case 'useOn': return `use ${step.item} on ${step.target}`;
        case 'equip': return `equip ${step.item}`;
        case 'scanBank': return 'check the bank';
        case 'withdraw': return `withdraw ${step.items.map(i => `${i.name}×${i.qty}`).join(', ')}`;
        // Family Crest banks its coin float mid-quest, so this isn't always previous-quest spillover.
        case 'deposit': return `bank all but ${step.keep.length} kept item type(s)${step.reason ? ` (${step.reason})` : ''}`;
        case 'mineRock': return `mine ${step.item}`;
        case 'buy': return `buy ${step.qty}× ${step.item} from ${step.shop.npc}`;
        case 'fight': return `fight ${step.npc}`;
        case 'custom': return step.name;
        case 'wait': return step.reason;
        case 'done': return 'done';
    }
}

/** Everything a decision leaves behind when it is done, except the tile, which differs from one round to the next. */
function loopState(step: QuestStep, snap: QuestSnapshot): string {
    const bank = [...snap.bankIds ?? []].sort(([a], [b]) => a - b).map(([id, count]) => `${id}:${count}`).join(',');
    return `${decisionKey(step)}|${progressSignature({ ...snap, tile: undefined, combatXp: 0 })}|bank:${bank}`;
}

function stageKey(snap: QuestSnapshot): string {
    return `${snap.journal}|${snap.stage ?? ''}|${[...snap.progress?.flags ?? []].sort().join(',')}`;
}

function exceptionReason(reason: string, error: unknown): string {
    if (!(error instanceof Error)) return reason;
    const frames = error.stack?.split('\n').slice(1, 8) ?? [];
    for (const frame of frames) {
        const location = frame.match(/(?:wall-(?:builtins|shared|host)-[\w-]+\.js|src\/bot\/(?:[\w-]+\/)*[\w-]+\.[jt]s):\d+:\d+(?=[)\s]|$)/);
        if (location) return `${reason} at ${location[0]}`;
    }
    return reason;
}

export class QuestEngine implements Task {
    private readonly order = QUEST_DEFS.map(d => d.record.id);
    private readonly records: QuestRecord[] = QUEST_DEFS.map(d => d.record);

    private readonly watchdog = new ProgressWatchdog();
    private readonly failedWatchdog = new ProgressWatchdog();
    private pendingFailure?: { signature: string; stage?: number; step: string; evidence?: Record<string, unknown> };
    private interruptedHeal?: { id: string; stage?: number; hp: number };
    private noProgressCount = 0;
    private combatIdleSince: number | null = null;
    private combatXp = 0;
    private progressKey = '';
    private progressAt = 0;
    private readonly visitedTravelAreas = new Set<string>();
    private partnerProgress = '';
    private partnerProgressAt = 0;

    private readonly parked = new Set<string>();
    private readonly awaitingInvitation = new Map<string, { reportAt: number; evidence?: QuestIncident['evidence'] } | null>();
    private readonly parkCounts = new Map<string, number>();
    private readonly parkedReasons = new Map<string, string[]>();
    private readonly provisioned = new Set<string>();
    private readonly retreated = new Set<string>();
    private readonly retreatTries = new Map<string, number>();
    private readonly recoveryTries = new Map<string, number>();
    private readonly recoverySteps = new Map<string, number>();
    private readonly deposited = new Set<string>();
    private readonly freshened = new Set<string>();
    private readonly freshenTries = new Map<string, number>();
    private readonly foodDrawn = new Set<string>();
    private readonly potionsDrawn = new Set<string>();
    private readonly coinsDrawn = new Set<string>();
    private readonly foodRedrawn = new Set<string>();
    private readonly bankedDraws = new Map<string, Map<number, number>>();
    private readonly bankedDrawFailed = new Set<string>();
    private readonly roomNotes = new RoomNotes();
    private readonly escapeDraws = new Map<string, number>();
    private readonly nearDeaths = new NearDeathLedger();
    private readonly sources = new SourceLedger();
    /** Sources each quest has been through at its stage, so moving on to the next one counts as progress once. */
    private readonly usedUp = new Map<string, Set<string>>();
    private readonly asides = new SetAsideLedger();
    private readonly loops = new LoopWatch();
    /** Journal, stage and flags each quest has been seen at, so moving on is told from going back and forth. */
    private readonly reached = new Map<string, Set<string>>();
    /** What was worn at a death and is not back on yet, with the steps spent on it; `every` fills the other armour slots as well. */
    private readonly gearLost = new Map<string, { worn: readonly PileItem[]; every: boolean; steps: number }>();
    /** What the engine banked before a fight, by quest, until it is drawn again. */
    private readonly stashes = new Map<string, readonly StashedItem[]>();
    private readonly thrown = new Map<string, number>();
    private journalWait: { key: string; since: number } | null = null;
    private waitingUntil = 0;
    private sideSteps = 0;
    /** The fight step last run, so a death noticed after it returns still counts against that step. */
    private lastFight: { id: string; desc: string } | null = null;
    private readonly blocked = new Map<string, string[]>();
    /** Modules that have already emitted {@link QuestModule.warnReadiness}. */
    private readonly readinessWarned = new Set<string>();

    get bankStock(): ReadonlyMap<string, number> { return this.lastBankCounts; }
    bankedCount(id: number): number { return this.bankKnown ? this.lastBankIdCounts.get(id) ?? 0 : 0; }

    private lastBankCounts = new Map<string, number>();
    private lastBankIdCounts = new Map<number, number>();
    private bankKnown = false;

    private runningId: string | null = null;

    private waitKey = '';
    private waitCount = 0;

    private lastStepLogged = '';

    private readonly stepSubLog = new Set<string>();

    private readonly tracker = new StepTracker();
    private tick = 0;
    private failStreak = 0;
    private readonly prepared = new Set<string>();
    private readonly deathCounts = new Map<string, number>();
    private readonly restartCounts = new Map<string, number>();
    private recovery: {
        id: string; mode: 'refresh' | 'bank'; reset: QuestBankReset; tries: number; emptyReads?: number; combatSince?: number;
        skip?: boolean; manual?: boolean; abort?: string;
    } | null = null;
    private preparation: {
        id: string; request: QuestPreparationRequest; reset: QuestBankReset; progress?: QuestProgress;
        bankLoadout?: boolean;
        stageItems?: QuestPreparationRequest['items']; stageSkills?: QuestPreparationRequest['skills']; stageFood?: QuestPreparationRequest['food'];
        phase: 'bank' | 'work' | 'restore'; tries: number; combatSince?: number; error?: string; skip?: boolean; retry?: boolean;
    } | null = null;

    private readonly coordination = new Map<string, { stage?: number }>();

    private sessionStart = true;
    private readonly observations = new Map<string, Pick<QuestSnapshot, 'journal' | 'stage' | 'progress'>>();
    private readonly steps = new Map<string, string>();
    private readonly traces = new Map<string, { step: string; ok: boolean; ms: number; dialogueMismatch?: string; tradeTimeout?: string; detail?: string }[]>();
    private readonly incidents = new Map<string, {
        event: QuestIncident;
        baseline?: Pick<QuestSnapshot, 'journal' | 'stage' | 'progress'>;
    }>();

    private readonly strands = new StrandLedger();
    /** Quests a stranded tile parked, keyed to that tile; they lift once the account stands elsewhere. */
    private readonly strandParks = new Map<string, string>();
    private routableAt: { key: string; at: number } | null = null;

    constructor(private readonly host: QuestHost, private readonly previousQuest: string | null = null) {
        guardModules(QUEST_DEFS);
    }

    seekingPartner(id: string): boolean { return this.awaitingInvitation.has(id) && !this.blocked.has(id); }

    coordinationProgress(): ReadonlyMap<string, { stage?: number }> { return this.coordination; }

    validate(): boolean {
        return !ChatDialog.canContinue() && Game.tile() !== null;
    }

    async execute(): Promise<void> {
        const id = this.runningId;
        try {
            await this.tickQuest();
            if (id) this.thrown.delete(id);
        } catch (error) {
            if (!this.runningId || (error instanceof Error && error.name === 'ScriptAborted')) throw error;
            this.questThrew(this.runningId, error);
        }
    }

    /** Why: an error thrown to the runner ends the script, so one quest's bug used to cost every quest behind it. */
    private questThrew(id: string, error: unknown): void {
        const reason = exceptionReason('quest execution threw an exception', error);
        const count = (this.thrown.get(id) ?? 0) + 1;
        this.thrown.set(id, count);
        this.host.log(`${this.questName(id)}: ${reason}: ${error instanceof Error ? error.message : String(error)}`);
        this.report(id, reason, count >= THROW_GIVE_UP ? 'blocked' : 'open');
        if (count < THROW_GIVE_UP) return;
        this.thrown.delete(id);
        this.setAside(id, [reason], { report: false });
    }

    private async tickQuest(): Promise<void> {
        // Death participates in EventSignal, so consume it before checking that signal.
        if (await this.recoverDeathIfPending()) {
            return;
        }
        if (this.preparation) {
            await this.runPreparation();
            return;
        }
        if (this.recovery) {
            await this.runRecovery();
            return;
        }
        if (this.host.consumeRestart?.()) {
            if (this.runningId) {
                this.beginRecovery(this.runningId, 'restart requested', true);
                await this.runRecovery();
                return;
            }
            // Why: nothing runs while the account waits for a retry, so the button asks for that retry now.
            this.liftDueAsides(Infinity);
        }
        // Apply Skip before the random-event yield so a mid-walk interrupt lands on the next quest instead of spinning on EventSignal.pending().
        const skipEarly = this.host.skipPending();
        if (!skipEarly && EventSignal.pending()) {
            await Execution.delayTicks(1);
            return;
        }

        // Bank-aware steps leave the bank open so this task can snapshot it before the interface closes.
        if (!skipEarly && Bank.isOpen()) {
            await Bank.waitReady(3000);
            this.refreshBankCounts();
            await Modals.close();
            return;
        }

        // Why: quest-complete scrolls and similar leftovers sit on main and block the next decide() tick.
        // Why: interactive quest UIs also use main and must stay open (the Death Plateau dice and combination handwriting were being killed mid-step).
        const mainModal = reader.modals().main;
        if (
            !skipEarly
            && mainModal !== -1
            && !Bank.isOpen()
            && !ChatDialog.isMakeMenu()
            && !ChatDialog.isMainMakePanel()
            && !isInteractiveQuestMainModal(mainModal)
        ) {
            if (await Modals.close()) {
                this.host.log('closed a leftover main modal (quest-complete scroll)');
                return;
            }
        }

        const picked = this.host.pickedIds();

        this.refreshBankCounts();
        const player = this.readPlayerState();
        const itemSnap = this.readItemSnapshot();
        const elig = new Map<string, QuestEligibility>();
        for (const r of this.records) {
            elig.set(r.id, evaluate(r, player, itemSnap, Quests.status(r.name)));
        }

        const skip = this.host.consumeSkip();
        if (skip && this.runningId === null) {
            const waiting = this.order.find(id => picked.has(id) && this.seekingPartner(id));
            if (waiting) this.applyUserSkip(waiting, elig);
        }
        // Why: a skip pressed as a quest ends is spent on that one, not on a quest set aside that nobody waits for.
        const awaited = skip && this.runningId === null ? this.asides.soonest(picked) : null;
        if (awaited?.at === this.waitingUntil) this.applyUserSkip(awaited.id, elig);
        if (skip && this.runningId !== null) {
            if (this.host.automaticRecovery?.()) {
                this.recovery = { id: this.runningId, mode: 'bank', reset: new QuestBankReset(this.host.foodItem()), tries: 0, skip: true };
                await this.runRecovery();
                return;
            }
            this.applyUserSkip(this.runningId, elig);
        }

        if (await this.recoverArea(picked, elig)) return;
        this.liftStaleStrandParks();
        if (this.runningId === null) this.liftDueAsides();

        const tile = Game.tile();
        const stranded = tile ? this.strands.held(tile, Date.now()) : null;
        if (this.runningId === null) {
            // Why: every walk from a stranded tile fails alike, so only the quests whose legs go on from it may start.
            const inside = tile && stranded !== null ? pocketQuests(QUEST_DEFS, tile) : null;
            for (const [id, pending] of this.awaitingInvitation) {
                if (!picked.has(id) || elig.get(id)?.status === 'DONE') {
                    this.awaitingInvitation.delete(id);
                    this.parked.delete(id);
                    this.parkedReasons.delete(id);
                    continue;
                }
                if (!this.host.partnerInvited?.(id)) {
                    if (pending && Date.now() >= pending.reportAt) {
                        const reason = this.parkedReasons.get(id)?.[0] ?? 'waiting for a partner';
                        this.report(id, reason, 'open', this.steps.get(id), pending.evidence);
                        this.awaitingInvitation.set(id, null);
                    }
                    continue;
                }
                this.awaitingInvitation.delete(id);
                const incident = this.incidents.get(id);
                if (incident?.event.status === 'blocked') incident.event = { ...incident.event, status: 'open' };
                this.blocked.delete(id);
                this.parked.delete(id);
                this.parkedReasons.delete(id);
                this.parkCounts.delete(id);
            }
            const selectable = new Set([...picked].filter(id => !this.awaitingInvitation.has(id) && !this.blocked.has(id) && !this.nearDeaths.held(id, Date.now()) && (!inside || inside.has(id))));
            const owner = tile && QUEST_DEFS.find(module => module.resumeAt?.(tile) && Quests.status(module.record.name) === 'inProgress');
            if (owner && tile) {
                const id = owner.record.id;
                if (this.seekingPartner(id) && ![...selectable].some(q => elig.get(q)?.status === 'READY')) {
                    return this.waitForMatch(this.currentRows(), owner.record.name);
                }
                if (!selectable.has(id) || elig.get(id)?.status !== 'READY') {
                    const reasons = !picked.has(id) ? ['quest not selected'] : this.blocked.get(id) ?? elig.get(id)?.reasons ?? ['quest unavailable'];
                    const why = `${owner.record.name}: cannot switch quests from this area: ${reasons.join('; ')}`;
                    if (stranded === null && pocketAt(QUEST_DEFS, tile) !== null) {
                        this.host.log(`${why}; leaving by its declared way out`);
                        if (await this.walkOut(tile)) return;
                        this.strands.note(tile, why, Date.now());
                    }
                    const retry = this.retryToAwait(picked.has(id) ? [id] : []);
                    if (retry !== null) {
                        await this.waitForRetry(this.applyBlocked(queueRows(this.order, picked, elig, this.parked, null)), retry, true);
                        return;
                    }
                    if (picked.has(id) && !this.blocked.get(id)?.includes('skipped by user this session')) this.report(id, why, 'blocked', 'leave quest area');
                    this.host.finish(why);
                    return;
                }
                this.runningId = id;
            } else {
                if (this.sessionStart) {
                    const candidates = QUEST_DEFS.filter(module => selectable.has(module.record.id));
                    const statuses = new Map(candidates.map(({ record }) => [record.id, Quests.status(record.name)]));
                    const previous = this.previousQuest;
                    if (((previous && statuses.get(previous) === 'unknown')
                        || (statuses.size > 0 && [...statuses.values()].every(status => status === 'unknown'))) && this.journalLoading('quest list')) {
                        this.host.noteState(queueRows(this.order, picked, elig, this.parked, null), null, 'waiting for quest journal', 0, this.parked.size);
                        return;
                    }
                    const underway = this.order.filter(id => statuses.get(id) === 'inProgress' && elig.get(id)?.status === 'READY');
                    this.runningId = previous && underway.includes(previous) ? previous : underway[0] ?? null;
                }
                this.runningId ??= nextQuest(this.order, selectable, elig, this.parked, id => this.host.partnerInvited?.(id) ?? false);
                if (!this.runningId && this.host.prepare) {
                    this.runningId = nextToPrepare(this.order, id => defById(id)?.record, player, id => {
                        const record = defById(id)?.record;
                        return !!record && selectable.has(id) && elig.get(id)?.status !== 'DONE'
                            && Quests.status(record.name) !== 'unknown'
                            && player.questPoints >= (record.requirements.minQuestPoints ?? 0)
                            && (record.requirements.quests ?? []).every(q => player.completedQuests.has(q));
                    });
                }
            }
        }
        const rows = this.applyBlocked(queueRows(this.order, picked, elig, this.parked, this.runningId));

        if (this.runningId === null) {
            const waiting = rows.find(row => this.seekingPartner(row.id));
            if (waiting && stranded === null) return this.waitForMatch(rows, waiting.name);
            const retry = stranded === null ? this.retryToAwait(picked) : null;
            if (retry !== null) {
                await this.waitForRetry(rows, retry);
                return;
            }
            this.host.noteState(rows, null, 'queue drained', this.noProgressCount, this.parked.size);
            this.logRows(rows);
            this.host.finish(stranded !== null
                ? `stranded at ${formatTile(tile)} (${stranded}): no selected quest goes on from here`
                : 'quest queue drained — nothing left to run (per-quest status logged above)');
            return;
        }

        const id = this.runningId;
        const module = defById(id);
        if (!module) {
            this.host.log(`ERROR: no module for '${id}' — blocking`);
            this.block(id, ['internal: no module']);
            this.runningId = null;
            return;
        }
        if (this.sessionStart && this.host.inPreparationArena?.() && this.host.exitPreparation) {
            this.host.noteState(rows, id, 'leaving Brimhaven Agility Arena', this.noProgressCount, this.parked.size);
            await this.host.exitPreparation();
            return;
        }
        if (!this.readinessWarned.has(id)) {
            this.host.noteState(rows, id, 'checking quest requirements', this.noProgressCount, this.parked.size);
            this.readinessWarned.add(id);
            module.onStart?.();
            const note = module.warnReadiness?.();
            if (note) {
                this.host.log(`${module.record.name}: ${note}`);
            }
        }
        const progress = await module.readProgress?.();
        const stage = progress ? progress.stage : await module.readStage?.();
        this.coordination.set(id, { stage });
        const snap = this.buildSnapshot(module, stage, progress);
        if (snap.journal === 'unknown') {
            this.host.noteState(rows, id, 'waiting for quest journal', 0, this.parked.size);
            if (!this.journalLoading(id)) this.setAside(id, ['the quest list does not show this quest']);
            return;
        }
        this.journalWait = null;
        this.observeProgress(id, snap);
        this.noteAdvance(id, module, snap);
        QuestFood.extra = this.extraFood(id, module);
        const inQuestArea = !!snap.tile && module.resumeAt?.(snap.tile) === true;
        const checkBank = !inQuestArea && snap.journal === 'inProgress' && !this.freshened.has(id)
            && (this.sessionStart || this.freshenTries.has(id));
        const nearby = checkBank && snap.tile ? nearestBank(snap.tile)?.tile : undefined;
        const atBank = !!nearby && !!snap.tile && nearby.distanceTo(snap.tile) <= NEARBY_BANK_RADIUS;
        const resumeInField = this.sessionStart && checkBank && !atBank;
        const checkPack = !resumeInField && snap.journal === 'inProgress' && !this.prepared.has(id)
            && elig.get(id)?.status === 'READY' && !!module.resumeWithPack;
        const waitingForStage = checkPack && stage === undefined;
        const deferBanking = waitingForStage || (!!snap.tile && module.resumeAt?.(snap.tile) === true);
        if (resumeInField || (checkPack && module.resumeWithPack?.(snap))) {
            this.prepared.add(id);
            this.deposited.add(id);
            this.provisioned.add(id);
            this.host.log(`${module.record.name}: resuming from the journal with the current pack`);
        }
        if (!waitingForStage) this.sessionStart = false;
        const checkIkovBow = id === 'ikov' && snap.journal === 'inProgress' && !snap.bankKnown
            && stage !== undefined && stage < IKOV_STAGE.KILLED_WARRIOR;
        if (!deferBanking && this.host.prepare && !this.prepared.has(id) && snap.journal !== 'complete' && !checkIkovBow) {
            const { stock, stockIds } = this.ownedStock();
            const asked = questPreparationRequest(module, this.host.foodItem(), snap.journal, stock, stockIds, snap.progress);
            const request = asked && this.openRequest(asked);
            if (request && this.needsPreparation(request, stock)) {
                const completePack = reader.inventorySnapshotReady() && reader.inventorySize() === 28;
                const scanCrest = id === 'crest' && completePack && !fragileCargoReason(Inventory.items());
                if ((id === 'upass' || scanCrest) && snap.journal === 'notStarted' && !snap.bankKnown && !Game.inCombat()
                    && await executeStep({ kind: 'scanBank', bank: bankFor(module) }, module.hops ?? [], message => this.host.log(message))
                    && await Bank.waitReady()) {
                    this.refreshBankCounts();
                    await Modals.close();
                    return;
                }
                const keep = module.fullBankKeep;
                const checkStockFirst = !snap.bankKnown && keep && !Game.inCombat() && completePack
                    && Inventory.items().every(item => keep.includes(item.id));
                const resumeArena = id === 'arena' && snap.journal === 'inProgress' && checkStockFirst;
                const checkNearbyStock = id === 'horror' || id === 'regicide' || (id === 'blackarmgang' && stage === SOA_STAGE.KATRINE_TASK);
                if (resumeArena || (checkNearbyStock && atBank && !snap.bankKnown && !Game.inCombat())) {
                    const bank = resumeArena ? bankFor(module) : nearby;
                    if (await executeStep({ kind: 'scanBank', bank }, module.hops ?? [], message => this.host.log(message))) return;
                }
                if (checkStockFirst && await this.freshenPack(module, id, snap, rows)) return;
                this.preparation = { id, request, progress: snap.progress, reset: new QuestBankReset(this.host.foodItem()), phase: 'bank', tries: 0 };
                await this.runPreparation();
                return;
            }
            if (id !== 'ikov' || (snap.bankKnown && stage !== undefined)) this.prepared.add(id);
        }
        const combatActive = this.combatAdvancing(snap);

        const heal = this.interruptedHeal;
        if (heal && (heal.id !== id || heal.stage === undefined || stage !== undefined)) this.interruptedHeal = undefined;
        if (heal && heal.id === id && heal.stage === stage && heal.hp > 0 && Skills.effective('hitpoints') > heal.hp) {
            this.pendingFailure = undefined;
            this.failedWatchdog.reset();
            this.noProgressCount = 0;
            snap.noProgress = 0;
            this.progressAt = Date.now();
            Execution.noteProgress();
        }

        const pending = this.pendingFailure;
        if (pending && (pending.stage === undefined || stage !== undefined || combatActive)) {
            this.pendingFailure = undefined;
            if (!combatActive && progressSignature(snap) === pending.signature) {
                this.host.log(`no progress after ${this.noProgressCount} steps on ${module.record.name}`);
                this.steps.set(id, pending.step);
                if (this.beginRecovery(id, 'no progress after failed step', false, pending.evidence)) return;
                this.parkOrGiveUp(id, module.record.name);
                this.resetWatchdog();
                this.runningId = null;
                return;
            }
            this.failedWatchdog.reset();
            this.noProgressCount = 0;
            snap.noProgress = 0;
        }

        // Why: a fight shaped as a step returns here every pass, so this is the only place its prayer can be held.
        // Why: the server runs one op per tick, so a pass that prays yields instead of also swinging.
        if (await prayerUpkeep()) {
            return;
        }

        if (!deferBanking && await this.freshenPack(module, id, snap, rows)) {
            return;
        }

        if (atBank && !deferBanking && await this.prepareResume(module, id, snap, rows, nearby)) return;

        if (module.ownsInventory) {
            // Some quests have one-way, bankless areas, so their stage oracle runs before any generic spillover banking or provisioning on the mainland.
            this.deposited.add(id);
            this.provisioned.add(id);
        }

        if (snap.journal === 'complete') {
            // Why: quests end in lairs, the wilderness and dungeons, and a bot left standing there dies there.
            // Why: the job is done when the character is standing at a bank.
            if (!this.retreated.has(id) && !(await this.retreatToBank(module, id, rows))) {
                return;
            }
            this.host.log(`${module.record.name} COMPLETE — ${Quests.points()} QP`);
            this.parked.delete(id);
            this.parkedReasons.delete(id);
            this.parkCounts.delete(id);
            this.provisioned.delete(id);
            this.deposited.delete(id);
            this.freshened.delete(id);
            this.freshenTries.delete(id);
            this.foodDrawn.delete(id);
            this.potionsDrawn.delete(id);
            this.coinsDrawn.delete(id);
            this.clearEngineDraws(id);
            this.escapeDraws.delete(id);
            this.gearLost.delete(id);
            this.stashes.delete(id);
            this.blocked.delete(id);
            this.strandParks.delete(id);
            this.resetWatchdog();
            this.runningId = null;
            const done = this.applyBlocked(queueRows(this.order, picked, elig, this.parked, null));
            this.host.noteState(done, null, `${module.record.name} complete`, 0, this.parked.size);
            return;
        }

        let step: QuestStep;
        if (!deferBanking && !this.deposited.has(id)) {
            const foodName = this.host.foodItem()?.toLowerCase();
            const keep = [
                ...module.record.items.map(i => i.name.toLowerCase()),
                ...(module.tools ?? []).map(t => t.toLowerCase()),
                ...(foodName ? [foodName] : [])
            ];
            const spillover = spilloverStep(snap, keep);
            if (!spillover) {
                this.deposited.add(id);
            } else {
                this.steps.set(id, 'banking spillover');
                this.host.noteState(rows, id, 'banking spillover', this.noProgressCount, this.parked.size);
                const tools = fullBankToolsFor(module, snap);
                let short = 0;
                const banked = await executeStep({
                    ...spillover, bank: bankFor(module), leaveOpen: true, fullBankTools: tools?.length ? tools : undefined,
                    onBankShortfall: slots => { short = slots; }
                }, module.hops ?? [], m => this.host.log(`  ${m}`));
                await Bank.waitReady(3000);
                this.refreshBankCounts();
                if (banked) {
                    this.deposited.add(id);
                } else if (short) {
                    this.block(id, [`free ${short} more bank slot${short === 1 ? '' : 's'} for the spillover`]);
                    this.runningId = null;
                } else if (!(await this.bankWalkFailed(id, module, 'could not bank the spillover'))) {
                    const tries = (this.freshenTries.get(id) ?? 0) + 1;
                    this.freshenTries.set(id, tries);
                    if (tries >= FRESH_GIVE_UP) this.setAside(id, ['could not prepare inventory: bank unreachable or deposit refused']);
                }
                await Modals.closeIfOpen();
                return;
            }
        }
        let source: ItemSource | null = null;
        if (!deferBanking && !this.provisioned.has(id)) {
            const items = snap.journal === 'inProgress' && this.host.prepare ? [] : module.record.items;
            const plan = planProvisioning(items, snap.inv, this.lastBankCounts, equipmentCounts(), snap);
            // Why: restoring the float after every purchase made a 10gp gate emit withdraw Coins every tick while egg/milk/flour were outstanding.
            const coinPlan = coinFloatPlan(
                snap.inv.get('coins') ?? 0,
                this.lastBankCounts.get('coins') ?? 0,
                module.coinFloat ?? COIN_FLOAT,
                this.coinsDrawn.has(id)
            );
            let coinFloat: { name: string; qty: number } | null = null;
            if (coinPlan.drawn) {
                this.coinsDrawn.add(id);
            } else if (coinPlan.qty > 0) {
                coinFloat = { name: 'Coins', qty: coinPlan.qty };
            }
            const foodItem = this.host.foodItem();
            // Only withdraw food once the bank inventory is known; a guessed shortfall forces a failed booth trip and can scramble a full pack.
            const foodReady = module.foodReady?.(snap) ?? true;
            const foodHeld = foodItem ? snap.inv.get(foodItem.toLowerCase()) ?? 0 : 0;
            const toDraw = plan.withdraw.reduce((total, item) => total + item.qty, 0);
            const foodWanted = module.food ? foodTarget(module.food, foodHeld, snap.freeSlots ?? 0, toDraw) : 0;
            let foodFloat: { name: string; qty: number } | null = null;
            if (foodWanted && foodItem && this.bankKnown && foodReady) {
                const foodPlan = floatDrawPlan(
                    foodHeld,
                    this.lastBankCounts.get(foodItem.toLowerCase()) ?? 0,
                    foodWanted,
                    this.foodDrawn.has(id)
                );
                if (foodPlan.drawn) {
                    this.foodDrawn.add(id);
                } else if (foodPlan.qty > 0) {
                    foodFloat = { name: foodItem, qty: foodPlan.qty };
                }
            }
            const potions = module.pray?.potions ?? 0;
            const flasks = flasksHeld(snap.invIds);
            if (this.bankKnown && flasks >= potions) this.potionsDrawn.add(id);
            const potionFloat = this.bankKnown && !this.potionsDrawn.has(id) ? prayerFlaskDraw(this.lastBankIdCounts, potions - flasks) : [];
            const extras = [...[coinFloat, foodFloat].filter((w): w is { name: string; qty: number } => w !== null), ...potionFloat];
            const needsBankSnapshot = plan.missing.length > 0 || !coinPlan.drawn
                || (foodReady && foodItem && !this.foodDrawn.has(id) && foodHeld < foodWanted)
                || (!this.potionsDrawn.has(id) && flasks < potions);
            if (!this.bankKnown && needsBankSnapshot) {
                step = { kind: 'scanBank', bank: bankFor(module) };
            } else if (plan.withdraw.length > 0 || extras.length > 0) {
                step = { kind: 'withdraw', items: [...plan.withdraw, ...extras], bank: bankFor(module) };
            } else if (plan.satisfied) {
                // Why: with food held back the quest isn't provisioned yet, and closing the block here would retire it for the run.
                if (foodReady) {
                    this.provisioned.add(id);
                }
                step = module.decide(snap);
            } else {
                ({ step, source } = sourceRecordItems(module, snap, plan.missing, this.sourceContext()));
            }
        } else {
            step = module.decide(snap);
        }

        if (!deferBanking) {
            const own = this.dressStep(id, module, snap) ?? this.engineDraw(module, id, snap, step);
            if (own !== step || !source) ({ step, source } = sourceStep(module, snap, own, this.sourceContext()));
            step = this.stashStep(id, module, snap, step) ?? step;
        }

        if (!deferBanking && (step.kind === 'scanBank' || step.kind === 'withdraw')
            && await this.prepareResume(module, id, snap, rows, step.bank)) return;

        if (step.kind === 'wait' && (step.prepareFood || step.prepareItems?.length || step.prepareSkills?.length) && this.host.prepare) {
            this.preparation = {
                id, request: { food: step.prepareFood }, stageItems: step.prepareItems, stageSkills: step.prepareSkills,
                progress: snap.progress, reset: new QuestBankReset(this.host.foodItem()), phase: 'bank', tries: 0
            };
            await this.runPreparation();
            return;
        }

        const stepDesc = describeStep(step);
        this.steps.set(id, stepDesc);
        const handoff = step.kind === 'custom' && !!step.handoffAt;
        if (step.kind === 'wait' && step.blocked) {
            this.host.log(`${module.record.name}: ${step.reason}`);
            this.setAside(id, [step.reason]);
            return;
        }
        const partnerWaiting = (step.kind === 'wait' || step.kind === 'custom') && step.cooperative === true
            && this.host.waitingForPartner?.(id) === true;
        const journalWait = !partnerWaiting && step.kind === 'wait' && stage === undefined && !!(module.readProgress || module.readStage);
        if (!journalWait) this.pendingFailure = undefined;
        if (partnerWaiting) {
            if (this.partnerStalled(id, snap, handoff)) {
                if (this.parkAtHandoff(id, module, step, snap)) return;
                if (!handoff && this.parkForPartner(id, 'ten minutes without partnership progress')) return;
                if (this.beginRecovery(id, 'ten minutes without partnership progress')) return;
            }
            this.watchdog.reset();
            this.failedWatchdog.reset();
            this.noProgressCount = 0;
        } else if (!handoff) {
            this.partnerProgress = '';
        }
        const rest = takeRest();
        if (this.host.automaticRecovery?.()) {
            this.progressAt += rest;
            const key = `${id}|${progressSignature({ ...snap, tile: undefined })}`;
            if (key !== this.progressKey) this.visitedTravelAreas.clear();
            const area = snap.tile && module.travelArea?.(snap.tile);
            const newArea = !!area && area !== 'unknown' && !this.visitedTravelAreas.has(area);
            if (newArea) this.visitedTravelAreas.add(area);
            if (key !== this.progressKey || combatActive || partnerWaiting || newArea) {
                this.progressKey = key;
                this.progressAt = Date.now();
            } else {
                const elapsed = Date.now() - this.progressAt;
                const waitMs = step.kind === 'custom' ? step.waitMs : undefined;
                if (elapsed >= (waitMs ?? QUEST_STALL_MS)) {
                    if (this.parkAtHandoff(id, module, step, snap)) return;
                    if (step.kind === 'custom' && step.cooperative && !handoff
                        && this.parkForPartner(id, `partner unavailable for ${step.name}`)) return;
                    const reason = step.kind === 'custom' && step.waitMs !== undefined
                        ? step.timeoutReason ?? 'quest step wait timed out'
                        : 'five minutes without quest, inventory or combat progress';
                    this.beginRecovery(id, reason);
                    return;
                }
                if (step.kind === 'custom' && step.waitMs !== undefined) step.waitMs -= elapsed;
            }
        }

        const loop = advancesWorld(step) && !partnerWaiting
            ? this.loops.note(`${id}|${stageKey(snap)}`, loopState(step, snap), snap.totalXp ?? 0, Date.now()) : null;
        if (loop) {
            this.loops.reset();
            if (this.beginRecovery(id, loop)) return;
            this.parkOrGiveUp(id, module.record.name, [loop]);
            this.resetWatchdog();
            this.runningId = null;
            return;
        }

        this.host.noteState(rows, id, stepDesc, this.noProgressCount, this.parked.size);

        const verbose = this.host.verbose();
        const now = Date.now();
        const attempt = this.tracker.open(`${id}|${stepDesc}`, now);
        const stepLine = `${module.record.name}: ${stepDesc}`;
        const fresh = stepLine !== this.lastStepLogged;
        // Why: re-deciding the same step is how this engine loops, so repeats are silent by default.
        // Why: the heartbeat stops a long mine, smelt and hammer chain, all called `smith 8 nails`, from looking like a hang.
        const announce = verbose || fresh || this.tracker.beat(now);
        if (announce) {
            const context = `stage ${snap.stage ?? '?'} · ${formatTile(snap.tile)} · ${snap.freeSlots} free`;
            const repeat = attempt > 1
                ? ` — attempt ${attempt}, ${formatDuration(this.tracker.elapsed(now))} on this step`
                : '';
            this.host.log(`${verbose ? `[t${++this.tick}] ` : ''}${stepLine}${repeat} · ${context}`);
            this.lastStepLogged = stepLine;
            this.stepSubLog.clear();
            if (module.observe) {
                for (const line of module.observe(snap, step)) {
                    this.host.log(`  ${line}`);
                }
            }
        }

        if (step.kind === 'wait' && !partnerWaiting) {
            const key = `${id}|${step.reason}`;
            this.waitCount = key === this.waitKey ? this.waitCount + 1 : 1;
            this.waitKey = key;
            if (this.waitCount >= WAIT_PARK) {
                if (step.cooperative && this.parkForPartner(id, `waiting: ${step.reason}`, true)) return;
                const canDefer = step.cooperative && rows.some(row => row.status === 'READY');
                if (!canDefer && this.beginRecovery(id, `waiting: ${step.reason}`)) return;
                this.host.log(`${module.record.name} waiting on '${step.reason}' with no way to resolve it — parking`);
                this.parkOrGiveUp(id, module.record.name, [`waiting: ${step.reason}`]);
                this.resetWatchdog();
                this.runningId = null;
                this.waitKey = '';
                this.waitCount = 0;
                return;
            }
        } else {
            this.waitKey = '';
            this.waitCount = 0;
        }

        const roomRepeat = step.kind === 'deposit' ? this.roomNotes.repeat(step, packIds()) : null;
        if (roomRepeat) {
            this.host.log(`${module.record.name}: ${roomRepeat} — parking`);
            this.parkOrGiveUp(id, module.record.name, [roomRepeat]);
            this.resetWatchdog();
            this.runningId = null;
            return;
        }

        let runStep = step;
        const draw = (this.escapeDraws.get(id) ?? 0) < ESCAPE_DRAWS ? escapeDraw(snap, step, bankFor(module)) : null;
        if (draw?.kind === 'withdraw') {
            this.escapeDraws.set(id, (this.escapeDraws.get(id) ?? 0) + 1);
            this.host.log(`  drawing a ${draw.items[0].name} as the fight's way out`);
            runStep = draw;
        }
        this.lastFight = runStep.kind === 'fight' ? { id, desc: stepDesc } : null;
        const bankAwareStep: QuestStep = runStep.kind === 'withdraw' || runStep.kind === 'deposit'
            ? { ...runStep, leaveOpen: true }
            : runStep;
        let bankShort = 0;
        if (bankAwareStep.kind === 'deposit') bankAwareStep.onBankShortfall ??= slots => { bankShort = slots; };
        const startedAt = Date.now();
        let dialogueMismatch: string | undefined;
        let tradeTimeout: string | undefined;
        let detail: string | undefined;
        const ok = await prepareQuestRetaliation(module, snap) && await executeStep(bankAwareStep, module.hops ?? [], m => {
            if (id === 'itwatchtower' && /Dragonfire shield|Dusty key|dragon-bone hunt/i.test(m)) detail ??= m.slice(0, 240);
            if (m.startsWith('Trade timed out: ')) tradeTimeout = m.slice(0, 240);
            if (this.host.reportQuest && /^\s*(?:WARN: |driveDialogue: )?(?:mid-fight dialogue had )?no preferred option in \[/i.test(m)) {
                dialogueMismatch = m.trim().slice(0, 600);
            }
            // Verbose keeps the repeats: a sub-log that fires once per rock is the record of a mining leg.
            if (verbose) {
                this.host.log(`  ${m}`);
                return;
            }
            if (!this.stepSubLog.has(m)) {
                this.host.log(`  ${m}`);
                this.stepSubLog.add(m);
            }
        });
        const took = Date.now() - startedAt;
        const progressAt = runStep.kind === 'custom' ? runStep.progressAt : undefined;
        const progressed = progressAt !== undefined && progressAt >= startedAt;
        if (progressed) this.progressAt = progressAt;
        const interruptedAfterProgress = !ok && progressed && EventSignal.pending();
        if (!ok && runStep.kind === 'custom' && runStep.interruptedHealHp !== undefined) {
            this.interruptedHeal = { id, stage, hp: runStep.interruptedHealHp };
        }
        if (this.host.reportQuest) {
            const trace = this.traces.get(id) ?? [];
            trace.push({ step: describeStep(runStep).slice(0, 180), ok, ms: took, dialogueMismatch, tradeTimeout, ...(!ok && detail && { detail }) });
            if (trace.length > 12) trace.shift();
            this.traces.set(id, trace);
        }
        this.noteEngineDraw(id, step, ok, snap);
        await this.noteSource(id, source, step, ok);

        // Why: the supervisor checks the same ten-minute deadline before the next quest tick.
        if (!ok && handoff && this.partnerProgress) {
            const remaining = this.partnerProgressAt + PARTNER_STALL_MS - Date.now();
            if (remaining > 0 && remaining <= 1_000) await Execution.delay(remaining);
        }

        // Why: a cooperative step may have returned because death interrupted it.
        if (await this.recoverDeathIfPending()) {
            return;
        }
        const lost = runStep.kind === 'fight' ? takeLostFight() : null;
        if (lost) {
            this.nearDeath(id, module, stepDesc, `lost a fight: ${lost}`);
            return;
        }

        if (announce || !ok) {
            const after = this.buildSnapshot(module, stage, progress);
            this.host.log(`  → ${ok ? 'ok' : 'FAILED'} in ${formatDuration(took)} · ${invDelta(snap.inv, after.inv)}`);
            if (!ok && module.observe) {
                for (const line of module.observe(after, step)) {
                    this.host.log(`  ${line}`);
                }
            }
            if (!ok && handoff) {
                const absent = !partnerWaiting && this.host.automaticRecovery?.()
                    && !this.host.waitingForPartner?.(id);
                const absentTimeout = absent && Date.now() - this.progressAt >= QUEST_STALL_MS
                    && progressSignature(snap) === progressSignature(after);
                const stalled = this.partnerStalled(id, after, handoff) || absentTimeout;
                if ((stalled || (absent && tradeTimeout?.includes('was never in trade range')))
                    && this.parkAtHandoff(id, module, step, after, !stalled)) return;
            }
        }

        if (!ok && walksToBank(step)) {
            if (EventSignal.pending({ includeHandling: true })) return;
            if (bankShort) {
                this.refreshBankCounts();
                await Modals.closeIfOpen();
                this.block(id, [`free ${bankShort} more bank slot${bankShort === 1 ? '' : 's'} for the deposit`]);
                this.runningId = null;
                return;
            }
            if (await this.bankWalkFailed(id, module, `could not ${stepDesc}`)) {
                await Modals.closeIfOpen();
                return;
            }
        }

        if (ok) {
            this.failStreak = 0;
            if (!journalWait) this.failedWatchdog.reset();
        } else if (++this.failStreak % FAIL_WARN === 0) {
            this.host.log(`WARN: '${stepDesc}' has failed ${this.failStreak}x in a row `
                + `over ${formatDuration(this.tracker.elapsed(Date.now()))}`);
        }

        if (Bank.isOpen()) {
            await Bank.waitReady(3000);
            this.refreshBankCounts();
            await Modals.close();
        }

        if (advancesWorld(step) && !partnerWaiting) {
            const after = this.buildSnapshot(module, stage, progress);
            const signature = progressSignature(after);
            const advancing = this.combatAdvancing(after) || interruptedAfterProgress;
            if (advancing) {
                this.watchdog.reset();
                this.failedWatchdog.reset();
            }
            const count = advancing ? 0 : ok
                ? this.watchdog.note(signature)
                : this.failedWatchdog.noteFailure(progressSignature(snap), signature);
            this.noProgressCount = count;
            if (count === NO_PROGRESS_WARN) {
                this.host.log(`WARN: ${count} steps with no progress on ${module.record.name} — check the decide()/prefer lists`);
            } else if (count >= NO_PROGRESS_PARK && !ok && (module.readProgress || module.readStage)) {
                // Why: journal oracles can open/close modals; confirm on the next normal read, not with an extra post-step action.
                this.pendingFailure = {
                    signature, stage, step: stepDesc,
                    evidence: this.host.reportQuest && !this.incidents.has(id) ? this.evidence(id) : undefined
                };
            } else if (count >= NO_PROGRESS_PARK) {
                this.host.log(`no progress after ${count} steps on ${module.record.name}`);
                if (this.beginRecovery(id, `no progress on ${stepDesc}`)) return;
                this.parkOrGiveUp(id, module.record.name);
                this.resetWatchdog();
                this.runningId = null;
            }
        }

        this.refreshBankCounts();
    }

    private needsPreparation(request: QuestPreparationRequest, stock: ReadonlyMap<string, number>): boolean {
        return (request.skills ?? []).some(req => Skills.level(req.skill) < req.level)
            || (request.items ?? []).some(req => (stock.get(req.item.toLowerCase()) ?? 0) < req.count)
            || !!request.food && (stock.get(request.food.item.toLowerCase()) ?? 0) < request.food.count;
    }

    private currentRows(): QueueRow[] {
        const player = this.readPlayerState();
        const items = this.readItemSnapshot();
        const elig = new Map(this.records.map(record => [record.id, evaluate(record, player, items, Quests.status(record.name))]));
        return this.applyBlocked(queueRows(this.order, this.host.pickedIds(), elig, this.parked, this.runningId));
    }

    private preparationNote(id: string, message: string): void {
        this.steps.set(id, message);
        this.host.noteState(this.currentRows(), id, message, this.noProgressCount, this.parked.size);
    }

    private waitForCombat(task: { id: string; combatSince?: number }, message: string): boolean {
        if (!Game.inCombat()) {
            task.combatSince = undefined;
            return false;
        }
        task.combatSince ??= Date.now();
        if (Date.now() - task.combatSince >= COMBAT_STALL_MS) return false;
        this.preparationNote(task.id, message);
        return true;
    }

    private async runPreparation(): Promise<void> {
        const task = this.preparation;
        if (!task) return;
        const module = defById(task.id)!;
        const makeRoom = (task.progress?.stage === 0 && (task.id === 'legends' || task.id === 'death'))
            || (task.id === 'viking' && isPeerBankStage(task.progress))
            ? this.host.makeBankRoom?.bind(this.host, task.id) : undefined;
        const log = (message: string): void => this.host.log(`${module.record.name}: ${message}`);
        if (this.host.consumeSkip()) {
            this.host.stopPreparation?.();
            task.skip = true;
            if (task.phase !== 'bank') task.phase = 'restore';
        } else if (this.host.consumeRestart?.()) {
            this.host.stopPreparation?.();
            task.retry = true;
            if (task.phase !== 'bank') task.phase = 'restore';
        }
        if (EventSignal.pending()) return;
        try {
            if (task.phase === 'bank') {
                if (this.waitForCombat(task, 'waiting for combat to end before quest preparation')) return;
                this.preparationNote(task.id, 'banking before quest preparation');
                await this.leaveCombat(module);
                const snap = this.buildSnapshot(module);
                const resumeBatch = task.id === 'tbwt' && task.progress?.stage === 0 && snap.journal === 'notStarted'
                    && !task.skip && !task.retry && !task.bankLoadout && !task.progress.flags.has('agility')
                    && Skills.level('herblore') >= 34 && task.request.skills?.every(req => Skills.level(req.skill) >= req.level);
                const ready = await task.reset.prepare(module, snap, log, makeRoom, resumeBatch
                    ? pack => canResumeAgilityBatch(pack, new Map(Bank.items().map(item => [item.id, item.count]))) : undefined);
                if (!ready) {
                    if (++task.tries >= FRESH_GIVE_UP) {
                        if (Bank.snapshotReady()) this.refreshBankCounts();
                        const why = `cannot safely prepare ${module.record.name}: ${task.reset.reason || 'could not reach the bank'}`;
                        if (await this.leaveStrand(`cannot prepare ${module.record.name}`) === 'out') task.tries = 0;
                        else this.dropPreparation(task, why);
                    } else if (task.id === 'viking' && !task.progress && Bank.snapshotReady() && await Bank.close()) {
                        task.progress = await module.readProgress?.();
                        if (task.progress) this.observeProgress(task.id, this.buildSnapshot(module, task.progress.stage, task.progress));
                    }
                    return;
                }
                task.tries = 0;
                this.refreshBankCounts(true);
                const asked = questPreparationRequest(module, this.host.foodItem(), Quests.status(module.record.name), this.lastBankCounts, this.lastBankIdCounts, task.progress) ?? task.request;
                const skills = [...asked.skills ?? [], ...task.stageSkills ?? []];
                const open = this.openRequest({ food: asked.food ?? task.request.food, items: [...asked.items ?? [], ...task.stageItems ?? []] });
                task.request = { ...open, ...(skills.length > 0 ? { skills } : {}), items: [...open.items ?? [], ...task.reset.supplies] };
                task.phase = task.skip || task.retry ? 'restore' : 'work';
            }
            if (task.phase === 'work') {
                const result = await this.host.prepare!(task.request);
                if (await this.recoverDeathIfPending()) return;
                this.preparationNote(task.id, this.host.preparationStatus?.() ?? 'preparing quest requirements');
                if (result === 'working') return;
                this.host.stopPreparation?.();
                task.phase = 'restore';
            }
            this.preparationNote(task.id, 'leaving quest preparation activity');
            await this.host.exitPreparation?.();
            if (task.reset.pending && this.waitForCombat(task, 'waiting for combat to end before restoring the quest loadout')) return;
            this.preparationNote(task.id, 'restoring quest inventory and equipment');
            this.forgetBankCounts();
            if (task.reset.pending && !(await task.reset.restore(log, () => this.refreshBankCounts(true), makeRoom))) {
                if (++task.tries >= FRESH_GIVE_UP) this.dropPreparation(task, `cannot restore ${module.record.name}: ${task.reset.reason}`);
                return;
            }
            this.preparation = null;
            this.resetWatchdog();
            this.provisioned.delete(task.id);
            this.foodDrawn.delete(task.id);
            this.potionsDrawn.delete(task.id);
            this.coinsDrawn.delete(task.id);
            this.deposited.add(task.id);
            this.freshened.add(task.id);
            module.onStart?.();
            if (task.skip) this.applyUserSkip(task.id, new Map());
            else if (task.error) this.preparationFailed(task.id, task.error, task.request);
            else {
                if (task.retry) this.prepared.delete(task.id);
                else {
                    this.prepared.add(task.id);
                    // Why: a host that reports ready with something still short would be asked for the same thing for ever.
                    this.noteUnprepared([...this.shortOf(task.request), ...this.untrained(task.request)]);
                }
                log('requirements ready; resuming quest');
            }
        } catch (error) {
            if (error instanceof Error && error.name === 'ScriptAborted') throw error;
            if (await this.recoverDeathIfPending()) return;
            const activity = task.phase === 'work' ? this.host.preparationActivity?.() : undefined;
            const evidence = error instanceof PreparationError && this.host.reportQuest
                ? { ...this.evidence(task.id), preparationFailure: error.category } : undefined;
            this.report(task.id, exceptionReason('quest preparation failed', error), 'open', activity, evidence);
            this.host.stopPreparation?.();
            task.error = error instanceof Error ? error.message : String(error);
            if (task.reset.pending) task.phase = 'restore';
            if (++task.tries >= FRESH_GIVE_UP) this.failQuest(task.id, `cannot safely finish preparation for ${module.record.name}: ${task.error}`, 'quest preparation repeatedly failed');
        }
    }

    /** Leaves a preparation the bank would not start or finish: a skip stops the run there, anything else sets the quest aside. */
    private dropPreparation(task: { id: string; skip?: boolean }, why: string): void {
        if (task.skip) {
            this.failQuest(task.id, why);
            return;
        }
        this.host.stopPreparation?.();
        this.preparation = null;
        this.setAside(task.id, [why]);
    }

    /**
     * Why: a failed preparation used to block the quest for the session, though a shop or a spawn may have what the host could not make.
     * Why: only what the error names is held against the host, so the rest of the request still gets its turn.
     */
    private preparationFailed(id: string, error: string, request: QuestPreparationRequest): void {
        const deadly = (this.deathCounts.get(id) ?? 0) >= DEATH_GIVE_UP;
        const short = this.shortOf(request);
        const named = short.filter(name => error.toLowerCase().includes(name.toLowerCase()));
        const untrained = this.untrained(request);
        if (!deadly && (named.length > 0 || (short.length > 0 && untrained.length === 0))) {
            this.noteUnprepared(named.length > 0 ? named : short);
            this.host.log(`${this.questName(id)}: ${error}; looking for another source`);
            return;
        }
        this.noteUnprepared(untrained);
        this.report(id, 'quest preparation failed', 'blocked');
        this.setAside(id, [error], { report: false, deadly });
    }

    private noteUnprepared(names: readonly string[]): void {
        for (const name of names) this.sources.fail(prepareSource(name), Date.now());
    }

    private untrained(request: QuestPreparationRequest): string[] {
        return (request.skills ?? []).filter(({ skill, level }) => Skills.level(skill) < level).map(({ skill }) => skill);
    }

    /** The items and food of a request the account does not own in full. */
    private shortOf(request: QuestPreparationRequest): string[] {
        const { stock } = this.ownedStock();
        return [...request.items ?? [], ...(request.food ? [request.food] : [])]
            .filter(({ item, count }) => (stock.get(item.toLowerCase()) ?? 0) < count).map(({ item }) => item);
    }

    /** A request without what the host has failed at, so one missing item does not hold up the others. */
    private openRequest(request: QuestPreparationRequest): QuestPreparationRequest {
        const open = (name: string): boolean => !this.sources.spent(prepareSource(name), Date.now());
        return { ...request, items: request.items?.filter(({ item }) => open(item)), food: request.food && open(request.food.item) ? request.food : undefined };
    }

    /** What the account owns by name and by id: the bank, the pack without its notes, and what it wears. */
    private ownedStock(): { stock: Map<string, number>; stockIds: Map<number, number> } {
        const stock = new Map(this.lastBankCounts);
        const stockIds = new Map(this.lastBankIdCounts);
        for (const item of [...Inventory.items(), ...Equipment.items()]) {
            if ('noted' in item && item.noted) continue;
            if (item.name) stock.set(item.name.toLowerCase(), (stock.get(item.name.toLowerCase()) ?? 0) + item.count);
            stockIds.set(item.id, (stockIds.get(item.id) ?? 0) + item.count);
        }
        return { stock, stockIds };
    }

    /** Why: the loadout reset refuses to strip in a fight, and three refusals in three ticks used to end the run; the walk to the bank ends the fight. */
    private async leaveCombat(module: QuestModule): Promise<void> {
        const tile = Game.tile();
        if (!Game.inCombat() || !tile || module.resumeAt?.(tile)) return;
        await executeStep({ kind: 'scanBank', bank: bankFor(module) }, module.hops ?? [], message => this.host.log(`  ${message}`));
        await Execution.delayUntil(() => !Game.inCombat(), COMBAT_LEAVE_MS);
    }

    private beginRecovery(id: string, reason: string, forceBank = false, evidence?: Record<string, unknown>): boolean {
        if (!forceBank) this.report(id, reason, 'open', this.steps.get(id), evidence);
        if (!this.host.automaticRecovery?.()) return false;
        const count = (this.restartCounts.get(id) ?? 0) + 1;
        this.restartCounts.set(id, count);
        this.resetWatchdog();
        this.waitKey = '';
        this.waitCount = 0;
        if (count > 2) {
            this.recovery = { id, mode: 'bank', manual: forceBank, reset: new QuestBankReset(this.host.foodItem()), tries: 0,
                abort: `${reason}; neither a refresh nor a bank restart helped` };
        } else {
            this.recovery = { id, mode: forceBank || count === 2 ? 'bank' : 'refresh', manual: forceBank, reset: new QuestBankReset(this.host.foodItem()), tries: 0 };
            this.host.log(`${defById(id)?.record.name}: ${reason}; ${this.recovery.mode} recovery (${count}/2)`);
        }
        return true;
    }

    private async runRecovery(): Promise<void> {
        const task = this.recovery;
        if (!task) return;
        const module = defById(task.id)!;
        if (this.host.consumeSkip()) { task.skip = true; task.mode = 'bank'; }
        if (this.host.consumeRestart?.()) { task.manual = true; task.mode = 'bank'; }
        if (EventSignal.pending()) return;
        try {
            if (task.mode === 'bank' && this.waitForCombat(task, 'waiting for combat to end before restarting the quest')) return;
            this.preparationNote(task.id, task.mode === 'refresh' ? 'refreshing quest state' : 'restarting from a clean bank loadout');
            if (task.mode === 'refresh') {
                await Modals.closeIfOpen();
                if (!task.emptyReads) module.onStart?.();
                if (!Game.inCombat()) {
                    const journal = await Quests.journal(module.record.name);
                    await Modals.closeIfOpen();
                    if (journal.length) Execution.noteProgress();
                    else if (module.readProgress) {
                        task.emptyReads = (task.emptyReads ?? 0) + 1;
                        if (task.emptyReads < FRESH_GIVE_UP) return;
                    }
                    // Why: a step refused from one tile, behind a loc or another player, is refused there every time.
                    await WalkOut.sideStep(this.sideSteps++);
                }
            } else {
                await this.leaveCombat(module);
                const snap = this.buildSnapshot(module);
                this.forgetBankCounts();
                if (!(await task.reset.tick(module, snap, message => this.host.log(message), () => this.refreshBankCounts(true)))) {
                    if (++task.tries >= FRESH_GIVE_UP) {
                        if (await this.leaveStrand(`cannot restart ${module.record.name}`) === 'out') task.tries = 0;
                        else this.dropRecovery(task, `cannot safely restart ${module.record.name}: ${task.reset.reason}`);
                    }
                    return;
                }
                Execution.noteProgress();
                this.prepared.delete(task.id);
                this.provisioned.delete(task.id);
                this.deposited.add(task.id);
                this.freshened.add(task.id);
                this.foodDrawn.delete(task.id);
                this.potionsDrawn.delete(task.id);
                this.coinsDrawn.delete(task.id);
                module.onStart?.();
            }
            this.recovery = null;
            this.resetWatchdog();
            this.lastStepLogged = '';
            if (task.skip) this.applyUserSkip(task.id, new Map());
            else if (task.abort) this.setAside(task.id, [task.abort], { report: !task.manual });
        } catch (error) {
            if (error instanceof Error && error.name === 'ScriptAborted') throw error;
            if (++task.tries >= FRESH_GIVE_UP) {
                this.dropRecovery(task, `cannot safely restart ${module.record.name}: ${error instanceof Error ? error.message : String(error)}`, exceptionReason('quest recovery repeatedly failed', error));
            }
        }
    }

    /** Why: what a half-done reset took off the account lies in the bank, where the quest's own planning finds it on the next try. */
    private dropRecovery(task: { id: string; skip?: boolean }, why: string, reportReason = why): void {
        if (task.skip) {
            this.failQuest(task.id, why, reportReason);
            return;
        }
        this.recovery = null;
        this.report(task.id, reportReason, 'blocked');
        this.setAside(task.id, [why], { report: false });
    }

    private async recoverDeathIfPending(): Promise<boolean> {
        const death = this.host.consumeDeath();
        if (!death) {
            return false;
        }
        if (this.runningId === null) {
            this.host.log('died before a quest step was active — restarting quest selection');
            this.resetWatchdog();
            this.stepSubLog.clear();
            this.lastStepLogged = '';
            this.waitKey = '';
            this.waitCount = 0;
            return true;
        }

        const deadId = this.runningId;
        if (typeof death === 'object') this.report(deadId, 'died during quest preparation', 'open', death.preparationStep);
        else this.report(deadId, 'died during quest');
        const deadModule = defById(deadId);
        const deaths = (this.deathCounts.get(deadId) ?? 0) + 1;
        this.deathCounts.set(deadId, deaths);
        const pile = this.host.deathPile?.() ?? null;
        const every = deaths >= HARDEN_AFTER;
        if (pile || every) this.gearLost.set(deadId, { worn: pile?.worn ?? [], every, steps: 0 });
        if (this.host.automaticRecovery?.()) {
            this.host.stopPreparation?.();
            if (this.recovery?.reset.pending) this.host.log(`died while restoring ${this.questName(deadId)}: going on from what is in the bank`);
            this.recovery = null;
            if (this.preparation) {
                this.preparation.phase = 'restore';
                this.preparation.retry = true;
                if (deaths >= DEATH_GIVE_UP) this.preparation.error = `${deaths} deaths during quest preparation`;
            } else if (deaths >= DEATH_GIVE_UP) {
                this.forgetProvisioning(deadId);
                this.setAside(deadId, [`${deaths} deaths during this quest`], { deadly: true });
                return true;
            }
            this.prepared.delete(deadId);
            deadModule?.onStart?.();
        }
        if (pile && deadModule && !this.preparation) await this.fetchPile(deadId, deadModule, pile, deaths);
        this.host.log(`died during ${deadModule?.record.name ?? deadId} — re-provisioning and resuming`);
        const chat = GameMessages.recent(10);
        if (chat.length > 0) {
            this.host.log(`  chat: ${chat.map(m => m.text).join(' | ')}`);
        }
        if (deadModule?.observe) {
            const progress = await deadModule.readProgress?.();
            const stage = progress ? progress.stage : await deadModule.readStage?.();
            const deathSnap = this.buildSnapshot(deadModule, stage, progress);
            for (const line of deadModule.observe(deathSnap, { kind: 'wait', reason: 'death' })) {
                this.host.log(`  ${line}`);
            }
        }
        this.forgetProvisioning(deadId);
        this.resetWatchdog();
        this.stepSubLog.clear();
        this.lastStepLogged = '';
        this.waitKey = '';
        this.waitCount = 0;
        const fight = this.lastFight;
        if (fight?.id === deadId && !this.preparation && deadModule) {
            this.nearDeath(deadId, deadModule, fight.desc, 'died in the fight');
        }
        return true;
    }

    /** Goes back for what the account dropped when it died, unless the way there or the place itself makes that a second death. */
    private async fetchPile(id: string, module: QuestModule, pile: DeathPile, deaths: number): Promise<void> {
        const log = (message: string): void => this.host.log(`${module.record.name}: ${message}`);
        await Execution.delayUntil(() => Skills.effective('hitpoints') > 0, 3000);
        const wanted = pileWanted(pile, packIds(), module.toolIds);
        const here = Game.tile();
        if (!here || wanted.length === 0) return;
        const enclosed = pocketAt(QUEST_DEFS, pile.tile) !== null || QUEST_DEFS.some(other => other.resumeAt?.(pile.tile));
        const run = { deaths, enclosed, pathTiles: enclosed || deaths > 1 ? null : await pathTiles(here, pile.tile) };
        const refusal = pileRefusal(pile, Date.now(), run);
        if (refusal) {
            log(`leaving what was dropped at ${formatTile(pile.tile)}: ${refusal}`);
            return;
        }
        this.preparationNote(id, 'going back for what was dropped');
        log(`going back to ${formatTile(pile.tile)} for ${wanted.map(item => item.name ?? `obj ${item.id}`).join(', ')}`);
        await fetchDeathPile(pile, wanted, log);
    }

    /** Puts gear lost in a death back on before the quest goes on, or null once it is on or cannot be had. */
    private dressStep(id: string, module: QuestModule, snap: QuestSnapshot): QuestStep | null {
        const lost = this.gearLost.get(id);
        if (!lost) return null;
        const step = ++lost.steps > DRESS_STEPS ? null : dressAgain(snap, lost.worn, lost.every, bankFor(module));
        if (step) return step;
        this.gearLost.delete(id);
        return null;
    }

    /** Banks what a fight does not need when a bank is close by, and draws it again once no fight is ahead. */
    private stashStep(id: string, module: QuestModule, snap: QuestSnapshot, step: QuestStep): QuestStep | null {
        const stashed = this.stashes.get(id);
        if (stashed) {
            if (fightAhead(step) || snap.freeSlots === 0) return null;
            const back = stashBack(snap, stashed, bankFor(module));
            if (!back) this.stashes.delete(id);
            return back;
        }
        const bank = snap.tile && nearestBank(snap.tile)?.tile;
        if (!snap.tile || !bank || bank.distanceTo(snap.tile) > STASH_BANK_TILES) return null;
        const stash = fightStash(module, snap, step);
        if (!stash) return null;
        this.stashes.set(id, stash.items);
        return customStep(`bank ${stash.items.map(item => item.name).join(', ')} before the fight`, async log =>
            await executeStep({ kind: 'deposit', keep: [], keepIds: stash.keepIds, bank, leaveOpen: true }, [], log)
            && (stash.purse === 0 || await executeStep({ kind: 'withdraw', items: [{ name: 'Coins', qty: stash.purse }], bank, leaveOpen: true }, [], log)));
    }

    private sourceContext(): SourceContext {
        return { ledger: this.sources, now: Date.now(), canPrepare: this.host.prepare !== undefined, food: this.host.foodItem(), carried: Inventory.items() };
    }

    /** Why: a step cut short by a death, a skip or a random event says nothing about the place it was sent to. */
    private async noteSource(id: string, source: ItemSource | null, step: QuestStep, ok: boolean): Promise<void> {
        if (!source || EventSignal.pending()) return;
        if (ok) this.sources.succeed(source);
        else if (this.sources.fail(source, Date.now())) this.leaveSource(id, source);
        else if (step.kind === 'grabGround') await awaitSpawn(step);
    }

    /** Why: going from one empty shop to the next takes minutes and gains nothing, which the watchdogs would take for standing still. */
    private leaveSource(id: string, source: ItemSource): void {
        this.host.log(`  no ${source.item} from ${source.label}: another source is next`);
        const used = this.usedUp.get(id) ?? new Set<string>();
        const key = `${source.item}|${source.key}`;
        if (!used.has(key)) this.resetWatchdog();
        this.usedUp.set(id, used.add(key));
    }

    /** Puts the engine's own draws ahead of the decided step: the food float once more, or the quest's banked items. */
    private engineDraw(module: QuestModule, id: string, snap: QuestSnapshot, step: QuestStep): QuestStep {
        const foodItem = this.host.foodItem();
        if (module.food && module.foodAgain && foodItem && this.bankKnown) {
            const key = foodItem.toLowerCase();
            const plan = foodRedrawPlan(snap.inv.get(key) ?? 0, this.lastBankCounts.get(key) ?? 0, module.food, {
                drawn: this.foodDrawn.has(id), redrawn: this.foodRedrawn.has(id), wanted: module.foodAgain(snap)
            });
            if (plan.qty > 0) {
                return { kind: 'withdraw', kit: FOOD_REDRAW_KIT, items: [{ name: foodItem, qty: plan.qty }], bank: bankFor(module) };
            }
        }
        if (!module.toolIds || this.bankedDrawFailed.has(id)) return step;
        const drawn = this.bankedDraws.get(id);
        const draw = drawBankedQuestItems(module, snap, step, {
            skip: item => (drawn?.get(item) ?? 0) >= BANKED_DRAW_CAP,
            foods: foodItem ? [foodItem] : []
        });
        return draw ? { ...draw, bank: bankFor(module) } : step;
    }

    private noteEngineDraw(id: string, step: QuestStep, ok: boolean, before: QuestSnapshot): void {
        if (step.kind === 'deposit' && step.room !== undefined) {
            const names = new Map<string, number>();
            for (const item of Inventory.items()) {
                const name = item.name ?? `obj ${item.id}`;
                names.set(name, (names.get(name) ?? 0) + item.count);
            }
            const why = this.roomNotes.note(step, Inventory.free(), packIds(), names);
            if (why) this.host.log(`  ${why}`);
            return;
        }
        if (step.kind !== 'withdraw') return;
        if (step.kit === STASH_KIT) {
            // Why: the coins drawn mix with the purse, so only the draw itself tells that a stash is settled.
            if (ok) this.stashes.delete(id);
        } else if (step.kit === BANKED_DRAW_KIT) {
            if (!ok) {
                this.bankedDrawFailed.add(id);
                return;
            }
            const drawn = this.bankedDraws.get(id) ?? new Map<number, number>();
            for (const item of step.items) {
                if (item.id !== undefined) drawn.set(item.id, (drawn.get(item.id) ?? 0) + 1);
            }
            this.bankedDraws.set(id, drawn);
        } else if (step.kit === FOOD_REDRAW_KIT) {
            const food = step.items[0]?.name ?? '';
            // Why: a bank walk cut short leaves the chance unspent, but food that landed spends it.
            if (ok || Inventory.count(food) > (before.inv.get(food.toLowerCase()) ?? 0)) this.foodRedrawn.add(id);
        }
    }

    private clearEngineDraws(id: string): void {
        this.foodRedrawn.delete(id);
        this.bankedDraws.delete(id);
        this.bankedDrawFailed.delete(id);
        this.roomNotes.clear();
    }

    /** Why: a lost fight leaves the pack short of food, so the next run provisions again as it does after a death. */
    private forgetProvisioning(id: string): void {
        this.provisioned.delete(id);
        this.deposited.delete(id);
        this.foodDrawn.delete(id);
        this.potionsDrawn.delete(id);
        this.coinsDrawn.delete(id);
        this.escapeDraws.delete(id);
        this.foodRedrawn.delete(id);
        this.bankedDrawFailed.delete(id);
    }

    /** Why: a quest that keeps losing one fight would be retried until the account dies, so each near-death parks it and the cap holds it out. */
    private nearDeath(id: string, module: QuestModule, desc: string, why: string): void {
        const now = Date.now();
        const note = this.nearDeaths.note(id, desc, now, module.maxNearDeaths);
        this.host.log(`${module.record.name}: near-death ${note.count}/${note.cap} on '${desc}' inside a day: ${why}`);
        const reason = note.until === null
            ? `near-death on '${desc}': ${why}`
            : `${note.count} near-deaths on '${desc}' inside a day: held out for ${formatDuration(note.until - now)}`;
        this.report(id, reason, note.until === null ? 'open' : 'blocked', desc);
        if (note.until !== null) this.host.log(`${module.record.name} held out of the queue for ${formatDuration(note.until - now)}`);
        this.forgetProvisioning(id);
        this.parked.add(id);
        this.parkedReasons.set(id, [reason]);
        this.lastFight = null;
        this.resetWatchdog();
        this.runningId = null;
    }

    /** Bank the pack to nothing before a quest opens; true when the loop should yield after the trip. */
    private async freshenPack(module: QuestModule, id: string, snap: QuestSnapshot, rows: QueueRow[]): Promise<boolean> {
        const carried = Inventory.used();
        if (snap.journal === 'notStarted' && carried === 0) {
            this.freshened.add(id);
        }
        if (!shouldFreshenPack(snap.journal, carried, this.freshened.has(id))) {
            return false;
        }
        const tries = (this.freshenTries.get(id) ?? 0) + 1;
        this.freshenTries.set(id, tries);
        this.steps.set(id, 'banking the pack to nothing');
        this.host.noteState(rows, id, 'banking the pack to nothing', this.noProgressCount, this.parked.size);
        this.host.log(`${module.record.name} not started, banking ${carried} carried slot(s) so it provisions from empty (${tries}/${FRESH_GIVE_UP})`);
        const emptied = await executeStep(
            {
                kind: 'deposit', keep: [], keepIds: [...UNBANKABLE_IDS], bank: bankFor(module), leaveOpen: true,
                fullBankTools: fullBankToolsFor(module, snap),
                fullBankKeep: module.fullBankKeep, fullBankFallback: module.fullBankFallback
            },
            module.hops ?? [],
            m => this.host.log(`  ${m}`)
        );
        if (emptied) {
            this.freshened.add(id);
            if (module.fullBankKeep) this.deposited.add(id);
        } else if (await this.bankWalkFailed(id, module, 'could not bank the pack')) this.freshenTries.set(id, tries - 1);
        else if (tries >= FRESH_GIVE_UP) this.setAside(id, ['could not prepare inventory: bank unreachable or deposit refused']);
        await Bank.waitReady(3000);
        this.refreshBankCounts();
        await Modals.closeIfOpen();
        return true;
    }

    private async prepareResume(module: QuestModule, id: string, snap: QuestSnapshot, rows: QueueRow[], bank?: Tile): Promise<boolean> {
        if (this.freshened.has(id) || snap.journal !== 'inProgress') return false;
        if (Inventory.countById(431) > 0) return false;
        const inventory = Inventory.items();
        const plan = resumePreparation(module, snap, inventory, this.host.foodItem());
        if (!plan) {
            this.freshened.add(id);
            return false;
        }
        // Why: Ikov's spillover checks the whole deposit against the bank slots freed by the boots kit.
        if (id === 'ikov' && !this.deposited.has(id) && fullBankToolsFor(module, snap)?.length
            && !plan.caps.length && !inventory.some(item => item.noted)) return false;
        if (!snap.tile || Game.inCombat()) return false;
        const tries = (this.freshenTries.get(id) ?? 0) + 1;
        this.freshenTries.set(id, tries);
        this.steps.set(id, 'preparing inventory for resumed quest');
        this.host.noteState(rows, id, 'preparing inventory for resumed quest', this.noProgressCount, this.parked.size);
        const log = (message: string): void => this.host.log(`  ${message}`);
        let prepared = await executeStep({ kind: 'deposit', keep: [], keepIds: plan.keepIds, bank, leaveOpen: true }, module.hops ?? [], log);
        if (prepared) {
            for (const cap of plan.caps) {
                while (Inventory.countById(cap.id) > cap.qty) {
                    if (!(await Bank.backpackReady())) {
                        prepared = false;
                        break;
                    }
                    const item = Inventory.items().find(item => item.id === cap.id);
                    const op = item?.actions().find(op => /^deposit[\s-]+1$/i.test(op));
                    const before = Inventory.countById(cap.id);
                    if (!item || !op || !(await item.interact(op))
                        || !(await Execution.delayUntil(() => Inventory.countById(cap.id) < before, 3000))) {
                        prepared = false;
                        break;
                    }
                }
                if (!prepared) break;
            }
        }
        this.refreshBankCounts(true);
        await Modals.closeIfOpen();
        if (prepared) this.freshened.add(id);
        else if (await this.bankWalkFailed(id, module, 'could not bank for the resumed quest')) this.freshenTries.set(id, tries - 1);
        else if (tries >= FRESH_GIVE_UP) this.setAside(id, ['could not prepare inventory: bank unreachable or deposit refused']);
        return true;
    }

    // Why: `exit` comes first for the quests whose last step leaves them somewhere the navigator has no route out of.
    // Why: the bank walk itself is a `scanBank`, so it picks the nearest reachable bank like every other bank leg.

    /** Drive a finished quest's character back to a bank before the queue moves on. */
    private async retreatToBank(module: QuestModule, id: string, rows: QueueRow[]): Promise<boolean> {
        const tries = (this.retreatTries.get(id) ?? 0) + 1;
        this.retreatTries.set(id, tries);
        if (tries > RETREAT_GIVE_UP) {
            this.failQuest(id, `could not leave ${module.record.name} after ${RETREAT_GIVE_UP} attempts`);
            return false;
        }
        this.steps.set(id, 'walking back to a bank');
        this.host.noteState(rows, id, 'walking back to a bank', this.noProgressCount, this.parked.size);
        this.host.log(`${module.record.name} finished — walking back to a bank (${tries}/${RETREAT_GIVE_UP})`);
        const log = (m: string): void => this.host.log(`  ${m}`);
        if ((module.exit && !(await module.exit(log))) || !(await executeStep({ kind: 'scanBank', bank: bankFor(module) }, module.hops ?? [], log))) {
            if (await this.leaveStrand(`could not walk back from ${module.record.name}`) === 'out') this.retreatTries.delete(id);
            return false;
        }
        this.retreated.add(id);
        return true;
    }

    private async recoverArea(picked: Set<string>, elig: Map<string, QuestEligibility>): Promise<boolean> {
        const tile = Game.tile();
        if (!tile) return false;
        for (const module of QUEST_DEFS) {
            const id = module.record.id;
            if (this.strands.leaveHeld(`recover:${id}`, tile, Date.now())) continue;
            const step = module.recover?.(tile);
            if (!step) continue;
            const rows = this.applyBlocked(queueRows(this.order, picked, elig, this.parked, this.runningId));
            const description = describeStep(step);
            this.steps.set(id, description);
            this.host.noteState(rows, id, description, this.noProgressCount, this.parked.size);
            this.host.log(`${module.record.name}: recovering: ${description}`);
            const steps = (this.recoverySteps.get(id) ?? 0) + 1;
            this.recoverySteps.set(id, steps);
            // Why: a way out whose steps all work and lead back to the same place used to go on for ever.
            if (await executeStep(step, module.hops ?? [], message => this.host.log(`  ${message}`)) && steps <= RECOVERY_STEPS) {
                this.recoveryTries.delete(id);
                this.resetWatchdog();
            } else {
                const tries = (this.recoveryTries.get(id) ?? 0) + 1;
                this.recoveryTries.set(id, tries);
                if (tries >= RETREAT_GIVE_UP) {
                    // Why: the run stopped here before; now the other ways out and a teleport get a turn first.
                    // Why: failing those, the recovery is held only while a selected quest goes on from inside, and the run stops as before otherwise.
                    const why = `could not recover from ${module.record.name}: ${description} after ${tries} attempts`;
                    this.report(id, why, 'open', description);
                    this.recoveryTries.delete(id);
                    if (!(await this.walkOut(tile))) {
                        const here = Game.tile() ?? tile;
                        const inside = pocketQuests(QUEST_DEFS, here);
                        if (![...picked].some(q => inside.has(q) && !this.blocked.has(q))) {
                            this.failQuest(id, why);
                            return true;
                        }
                        this.host.log(`${why}; holding it and running only the quests that go on from here`);
                        this.strands.noteLeaveFailed(`recover:${id}`, here, Date.now());
                        this.strands.note(here, why, Date.now());
                    }
                }
            }
            return true;
        }
        this.recoveryTries.clear();
        this.recoverySteps.clear();
        return false;
    }

    // Why: a bank walk the planner cannot route from here fails alike for every quest started from this tile.
    // Why: so the account leaves by the declared ways out, then a teleport, and only a tile nothing moved it from is held.

    /** After a failed bank walk: `out` once the account moved, `stranded` when nothing moved it, `routable` when the tile was not the cause. */
    private async leaveStrand(why: string): Promise<'out' | 'stranded' | 'routable'> {
        const tile = Game.tile();
        if (!tile) return 'routable';
        if (this.strands.held(tile, Date.now()) !== null) return 'stranded';
        const key = tileKey(tile);
        if (this.routableAt?.key === key && Date.now() - this.routableAt.at < ROUTABLE_RECHECK_MS) return 'routable';
        if (await WalkOut.bankRoute(tile) !== 'stranded') {
            this.routableAt = { key, at: Date.now() };
            return 'routable';
        }
        if (this.runningId) this.report(this.runningId, why);
        this.host.log(`no walk from ${formatTile(tile)} reaches a bank (${why}): leaving by the ways out`);
        if (await this.walkOut(tile)) return 'out';
        this.strands.note(Game.tile() ?? tile, why, Date.now());
        return 'stranded';
    }

    /** The declared pockets left in turn, then a teleport the pack pays for; true once the account stands off `from`. */
    private async walkOut(from: WorldTile): Promise<boolean> {
        const log = (m: string): void => this.host.log(`  ${m}`);
        const here = await WalkOut.leavePockets(QUEST_DEFS, this.strands, from, log);
        const pocket = pocketAt(QUEST_DEFS, here);
        if (tileKey(here) !== tileKey(from) && pocket === null) return true;
        if (await WalkOut.teleportOut(here, pocket, log)) return true;
        return tileKey(Game.tile() ?? here) !== tileKey(from);
    }

    /** A bank walk failed; true when the tile was the cause and it is handled: the account moved, or the quest parked. */
    private async bankWalkFailed(id: string, module: QuestModule, why: string): Promise<boolean> {
        const outcome = await this.leaveStrand(why);
        if (outcome === 'routable') return false;
        this.resetWatchdog();
        if (outcome === 'stranded') {
            const tile = Game.tile();
            const reason = `stranded at ${formatTile(tile)}: ${why}, and no way out or teleport left it`;
            this.host.log(`${module.record.name} ${reason} — parking`);
            this.parkOrGiveUp(id, module.record.name, [reason]);
            if (tile) this.strandParks.set(id, tileKey(tile));
            this.runningId = null;
        }
        return true;
    }

    /** Lifts the parks a stranded tile caused once the account stands elsewhere: the tile, not the quest, stopped them. */
    private liftStaleStrandParks(): void {
        const tile = Game.tile();
        if (!tile || this.strandParks.size === 0) return;
        const here = tileKey(tile);
        for (const [id, key] of this.strandParks) {
            if (key === here) continue;
            this.strandParks.delete(id);
            if (!this.parked.delete(id)) continue;
            this.parkedReasons.delete(id);
            this.parkCounts.set(id, Math.max(0, (this.parkCounts.get(id) ?? 1) - 1));
            this.host.log(`${defById(id)?.record.name ?? id}: lifted its park, the account has left the tile it was stranded on`);
        }
    }

    private resetWatchdog(): void {
        this.watchdog.reset();
        this.failedWatchdog.reset();
        this.pendingFailure = undefined;
        this.interruptedHeal = undefined;
        this.noProgressCount = 0;
        this.tracker.reset();
        this.failStreak = 0;
        this.combatIdleSince = null;
        this.progressKey = '';
        this.visitedTravelAreas.clear();
        this.progressAt = 0;
        this.partnerProgress = '';
        this.partnerProgressAt = 0;
    }

    private combatAdvancing(snap: QuestSnapshot): boolean {
        if (!Game.inCombat()) {
            this.combatIdleSince = null;
            return false;
        }
        const xp = snap.combatXp ?? 0;
        if (this.combatIdleSince === null || xp !== this.combatXp) this.combatIdleSince = Date.now();
        this.combatXp = xp;
        return Date.now() - this.combatIdleSince < COMBAT_STALL_MS;
    }

    /**
     * User "Skip quest": stop the current quest for this script session and move on.
     * Parks are temporary (retry later); a skip is a hard session block (#432).
     */
    private applyUserSkip(id: string, elig: Map<string, QuestEligibility>): void {
        const name = this.nameOf(id, elig);
        this.host.log(`skip requested — blocking ${name} for this session`);
        this.block(id, ['skipped by user this session'], false);
        this.asides.forget(id);
        this.gearLost.delete(id);
        this.stashes.delete(id);
        this.parked.delete(id);
        this.parkedReasons.delete(id);
        this.parkCounts.delete(id);
        this.provisioned.delete(id);
        this.deposited.delete(id);
        this.freshened.delete(id);
        this.freshenTries.delete(id);
        this.foodDrawn.delete(id);
        this.potionsDrawn.delete(id);
        this.coinsDrawn.delete(id);
        this.clearEngineDraws(id);
        this.retreated.delete(id);
        this.retreatTries.delete(id);
        this.strandParks.delete(id);
        this.waitKey = '';
        this.waitCount = 0;
        this.stepSubLog.clear();
        this.lastStepLogged = '';
        this.runningId = null;
    }

    private observeProgress(id: string, snap: QuestSnapshot): void {
        if (!this.host.reportQuest) return;
        const current = { journal: snap.journal, stage: snap.stage, progress: snap.progress };
        this.observations.set(id, current);
        const incident = this.incidents.get(id);
        if (!incident) return;
        const base = incident.baseline;
        const advanced = base && base.journal !== 'unknown' && snap.journal === 'complete' && base.journal !== 'complete'
            || base?.journal === 'notStarted' && snap.journal === 'inProgress'
            || base?.stage !== undefined && snap.stage !== undefined && snap.stage > base.stage
            || base?.progress && snap.progress && snap.stage === base.stage
                && [...snap.progress.flags].some(flag => !base.progress!.flags.has(flag));
        if (advanced) {
            if (incident.event.status === 'open') this.report(id, `quest journal advanced to ${snap.journal}, stage ${snap.stage ?? 'unknown'}`, 'recovered');
            this.incidents.delete(id);
        } else if (!base || base.journal === 'unknown' || base.stage === undefined && snap.stage !== undefined) {
            incident.baseline = current;
        }
    }

    /** Why: restarts, deaths and parks at an earlier stage say nothing about the one the quest has moved on to. */
    private noteAdvance(id: string, module: QuestModule, snap: QuestSnapshot): void {
        if (snap.stage === undefined && snap.journal === 'inProgress' && (module.readProgress || module.readStage)) return;
        const seen = this.reached.get(id) ?? new Set<string>();
        const key = stageKey(snap);
        if (seen.has(key)) return;
        if (seen.size > 0) {
            this.restartCounts.delete(id);
            this.deathCounts.delete(id);
            this.parkCounts.delete(id);
            this.parked.delete(id);
            this.parkedReasons.delete(id);
            this.asides.forget(id);
            this.usedUp.delete(id);
        }
        this.reached.set(id, seen.add(key));
    }

    /** Why: a second death at one stage says the food was too little, and the float is what the engine can raise. */
    private extraFood(id: string, module: QuestModule): number {
        if ((this.deathCounts.get(id) ?? 0) < HARDEN_AFTER) return 0;
        return Math.min(MAX_EXTRA_FOOD, Math.ceil((module.food ?? FOOD_FLOAT) / 2));
    }

    /** True while the quest list may still load; one that never shows a quest must not hold the queue for ever. */
    private journalLoading(key: string): boolean {
        const now = Date.now();
        if (this.journalWait?.key !== key) this.journalWait = { key, since: now };
        const loading = now - this.journalWait.since < JOURNAL_WAIT_MS;
        if (!loading) this.journalWait = null;
        return loading;
    }

    private report(id: string, reason: string, status: QuestIncident['status'] = 'open', step = this.steps.get(id), evidence?: Record<string, unknown>): void {
        if (!this.host.reportQuest || this.host.skipPending() || this.host.restartPending?.()
            || this.preparation?.skip || this.preparation?.retry || this.recovery?.skip || this.recovery?.manual) return;
        const previous = this.incidents.get(id);
        if (previous && (previous.event.status === status || previous.event.status === 'blocked')) return;
        try {
            if (previous) {
                previous.event = { ...previous.event, status, evidence: { ...previous.event.evidence, outcome: reason.slice(0, 240) } };
                this.host.reportQuest(previous.event);
                return;
            }
            const observation = this.observations.get(id) ?? { journal: Quests.status(defById(id)?.record.name ?? id) };
            const progress = observation.progress;
            const baseline = { ...observation, progress: progress && { stage: progress.stage, flags: new Set(progress.flags) } };
            const event: QuestIncident = {
                quest: id, stage: observation?.stage ?? null, step: (step || reason).slice(0, 180),
                reason: reason.slice(0, 240), status,
                occurrence: Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''),
                evidence: evidence ?? this.evidence(id)
            };
            this.incidents.set(id, { event, baseline });
            this.host.reportQuest(event);
        } catch {
            this.host.log('quest failure report unavailable');
        }
    }

    private evidence(id: string): Record<string, unknown> {
        try {
            const observation = this.observations.get(id);
            const tile = Game.tile();
            const partner = this.host.partnerEvidence?.(id);
            return {
                ...(partner && { partner }),
                ...(id === 'itwatchtower' && { dragonSlayer: Quests.status('Dragon Slayer'), questPoints: Quests.points() }),
                hitpoints: Skills.effective('hitpoints'),
                levels: Object.fromEntries([
                    'hitpoints', 'magic', 'prayer', 'herblore', 'fishing', 'cooking', 'mining', 'smithing', 'crafting',
                    'attack', 'strength', 'defence', 'ranged', 'agility', 'thieving'
                ].map(skill => [skill, Skills.level(skill)])),
                tile: tile && { x: tile.x, z: tile.z, level: tile.level }, journal: observation?.journal,
                flags: [...observation?.progress?.flags ?? []].slice(0, 32).map(flag => flag.slice(0, 80)),
                inventory: [...packIds()].slice(0, 28), bankKnown: this.bankKnown,
                bank: [...this.lastBankIdCounts].slice(0, 512), bankItemTypes: this.lastBankIdCounts.size,
                equipment: Equipment.items().slice(0, 14).map(item => [item.id, item.count]),
                dialogue: ChatDialog.texts().slice(0, 8).map(line => line.slice(0, 180)),
                options: ChatDialog.options().slice(0, 8).map(line => line.slice(0, 180)),
                noProgress: this.noProgressCount, attempts: this.tracker.attempts(), stepElapsedMs: this.tracker.attempts() ? this.tracker.elapsed(Date.now()) : 0,
                restarts: this.restartCounts.get(id) ?? 0, parks: this.parkCounts.get(id) ?? 0,
                trace: [...this.traces.get(id) ?? []]
            };
        } catch {
            return { unavailable: true, trace: [...this.traces.get(id) ?? []] };
        }
    }

    private failQuest(id: string, reason: string, reportReason = reason): void {
        this.report(id, reportReason, 'blocked');
        this.host.finish(reason);
    }

    private block(id: string, reasons: string[], report = true): void {
        if (report) this.report(id, reasons.join('; '), 'blocked');
        this.awaitingInvitation.delete(id);
        this.blocked.set(id, reasons);
        this.resetWatchdog();
    }

    /** Blocks a quest until its next try, or for the session once it has none left, and lets the queue move on. */
    private setAside(id: string, reasons: string[], { report = true, deadly = false }: { report?: boolean; deadly?: boolean } = {}): void {
        const now = Date.now();
        this.block(id, reasons, report);
        const until = this.asides.note(id, now, deadly);
        const next = until === null ? 'not tried again this session' : `next try in ${formatDuration(until - now)}`;
        this.host.log(`${this.questName(id)} set aside: ${reasons.join('; ')} (${next})`);
        if (this.runningId === id) this.runningId = null;
    }

    /** Puts the quests whose wait is over back in the queue with a clean record. */
    private liftDueAsides(now = Date.now()): void {
        for (const id of this.asides.due(now)) {
            if (!this.blocked.delete(id)) continue;
            this.parked.delete(id);
            this.parkedReasons.delete(id);
            this.parkCounts.delete(id);
            this.restartCounts.delete(id);
            this.freshened.delete(id);
            this.freshenTries.delete(id);
            this.prepared.delete(id);
            this.readinessWarned.delete(id);
            this.usedUp.delete(id);
            this.forgetProvisioning(id);
            // Why: a quest that killed the account gets one more death, not three.
            this.deathCounts.set(id, Math.min(this.deathCounts.get(id) ?? 0, DEATH_GIVE_UP - 1));
            this.host.log(`${this.questName(id)}: trying it again`);
        }
    }

    private logRows(rows: readonly QueueRow[]): void {
        for (const r of rows) this.host.log(`  ${r.name}: ${r.status}${r.reasons.length ? ' — ' + r.reasons.join('; ') : ''}`);
    }

    /** The first of these quests to be tried again, if this run is to stand and wait for it. */
    private retryToAwait(ids: Iterable<string>): Retry | null {
        return this.host.delegated ? null : this.asides.soonest(ids);
    }

    /** Nothing else can run, so the account waits for the next quest worth another try, at a bank unless it cannot leave where it is. */
    private async waitForRetry(rows: QueueRow[], { id, at }: Retry, stay = false): Promise<void> {
        // Why: the runtime restarts a script that stands still for ten minutes, and a new engine would not know what this one has tried.
        Execution.noteProgress();
        const left = Math.max(0, at - Date.now());
        this.host.noteState(rows, null, `next try in ${Math.max(1, Math.ceil(left / 60_000))} min: ${this.questName(id)}`, 0, this.parked.size);
        if (this.waitingUntil === at) return;
        this.waitingUntil = at;
        this.logRows(rows);
        this.host.log(`nothing else to run: trying ${this.questName(id)} again in ${formatDuration(left)}`);
        const tile = Game.tile();
        const bank = tile && nearestBank(tile)?.tile;
        if (stay || !tile || (bank && bank.distanceTo(tile) <= NEARBY_BANK_RADIUS)) return;
        await executeStep({ kind: 'scanBank' }, [], message => this.host.log(`  ${message}`));
    }

    private parkAtHandoff(id: string, module: QuestModule, step: QuestStep, snap: QuestSnapshot, seekOnly = false): boolean {
        if (step.kind !== 'custom' || !step.handoffAt || !snap.tile || step.handoffAt.distanceTo(snap.tile) > 2) return false;
        const reason = `partner handoff stalled at the meeting point: ${step.name}`;
        if (this.parkForPartner(id, reason)) return true;
        if (seekOnly) return false;
        this.parkOrGiveUp(id, module.record.name, [reason]);
        if (this.blocked.has(id) && !this.host.waitingForPartner?.(id) && !this.host.partnerInvited?.(id)) this.awaitingInvitation.set(id, null);
        Execution.noteProgress();
        this.runningId = null;
        this.resetWatchdog();
        return true;
    }

    private parkOrGiveUp(id: string, name: string, reasons: string[] = []): void {
        if (!reasons.length && this.lastStepLogged) reasons = [`no progress on ${this.lastStepLogged}`];
        this.report(id, reasons.join('; ') || 'quest parked without progress');
        if (reasons.length) this.parkedReasons.set(id, reasons);
        else this.parkedReasons.delete(id);
        const count = (this.parkCounts.get(id) ?? 0) + 1;
        this.parkCounts.set(id, count);
        if (count >= PARK_GIVE_UP) {
            this.setAside(id, [...reasons, `parked ${PARK_GIVE_UP}x with no progress`]);
            return;
        }
        this.host.log(`parking ${name} (park ${count}/${PARK_GIVE_UP})`);
        this.parked.add(id);
    }

    private applyBlocked(rows: QueueRow[]): QueueRow[] {
        return rows.map(r => {
            const blocked = this.blocked.get(r.id);
            if (blocked) {
                const retry = this.asides.retryAt(r.id);
                const next = retry === null ? [] : [`next try in ${formatDuration(Math.max(0, retry - Date.now()))}`];
                return { ...r, status: 'BLOCKED' as const, reasons: [...blocked, ...next] };
            }
            const prov = this.parkedReasons.get(r.id);
            if (prov && r.status === 'PARKED') {
                return { ...r, reasons: prov };
            }
            return r;
        });
    }

    private nameOf(id: string, elig: Map<string, QuestEligibility>): string {
        return elig.get(id)?.name ?? id;
    }

    private questName(id: string): string {
        return defById(id)?.record.name ?? id;
    }

    private buildSnapshot(module: QuestModule, stage?: number, progress?: QuestProgress): QuestSnapshot {
        const inv = new Map<string, number>();
        const invIds = new Map<number, number>();
        for (const it of Inventory.items()) {
            // Why: a noted item is used, worn or handed over by nobody, so it counts as missing until a bank turns it back.
            if (it.noted) continue;
            if (it.name) {
                const key = it.name.toLowerCase();
                inv.set(key, (inv.get(key) ?? 0) + it.count);
            }
            invIds.set(it.id, (invIds.get(it.id) ?? 0) + it.count);
        }
        const worn = new Set<string>();
        const wornIds = new Set<number>();
        for (const it of Equipment.items()) {
            if (it.name) {
                worn.add(it.name.toLowerCase());
            }
            wornIds.add(it.id);
        }
        return {
            journal: Quests.status(module.record.name),
            inv,
            invIds,
            worn,
            wornIds,
            noProgress: this.noProgressCount,
            bankCoins: this.lastBankCounts.get('coins') ?? 0,
            stage,
            progress,
            bank: new Map(this.lastBankCounts),
            bankIds: new Map(this.lastBankIdCounts),
            bankKnown: this.bankKnown,
            tile: Game.tile(),
            prayer: Skills.effective('prayer'),
            attack: Skills.level('attack'),
            ranged: Skills.level('ranged'),
            magic: Skills.effective('magic'),
            mining: Skills.effective('mining'),
            defence: Skills.level('defence'),
            hitpoints: Skills.level('hitpoints'),
            prayerLevel: Skills.level('prayer'),
            combatLevel: reader.combatLevel(),
            freeSlots: Inventory.free(),
            combatXp: Skills.xp('attack') + Skills.xp('strength') + Skills.xp('defence') + Skills.xp('ranged') + Skills.xp('magic') + Skills.xp('hitpoints'),
            totalXp: Array.from({ length: reader.skillCount() }, (_, skill) => reader.stat(skill).xp).reduce((sum, xp) => sum + xp, 0)
        };
    }

    private readPlayerState(): PlayerState {
        const skillNames = new Set<string>();
        for (const r of this.records) {
            for (const s of r.requirements.skills ?? []) {
                skillNames.add(s.skill);
            }
        }
        const skillLevels = new Map<string, number>();
        for (const name of skillNames) {
            skillLevels.set(name, Skills.level(name));
        }
        // Why: completion is read from every known quest, so a prerequisite without a module yet (Biohazard for Underground Pass, Heroes' Quest for Legends) can still be satisfied.
        const completedQuests = new Set<string>();
        for (const r of QUESTS) {
            if (Quests.status(r.name) === 'complete') {
                completedQuests.add(r.id);
            }
        }
        return { questPoints: Quests.points(), skillLevels, completedQuests };
    }

    private readItemSnapshot(): BankInventorySnapshot {
        const worn = equipmentCounts();
        const wanted = new Set<string>();
        for (const r of this.records) {
            for (const it of r.items) {
                wanted.add(it.name);
            }
        }
        const counts = new Map<string, number>();
        for (const name of wanted) {
            const key = name.toLowerCase();
            counts.set(key, Inventory.count(name) + (this.lastBankCounts.get(key) ?? 0) + (worn.get(key) ?? 0));
        }
        return { counts, bankKnown: this.bankKnown };
    }

    private forgetBankCounts(): void {
        this.bankKnown = false;
        this.lastBankCounts = new Map();
        this.lastBankIdCounts.clear();
    }

    private refreshBankCounts(acceptSettledEmpty = false): void {
        if (!Bank.isOpen() || (!Bank.ready() && !acceptSettledEmpty)) {
            return;
        }
        const next = new Map<string, number>();
        const nextIds = new Map<number, number>();
        for (const item of Bank.items()) {
            if (item.name) {
                const key = item.name.toLowerCase();
                next.set(key, (next.get(key) ?? 0) + item.count);
            }
            nextIds.set(item.id, (nextIds.get(item.id) ?? 0) + item.count);
        }
        this.lastBankCounts = next;
        this.lastBankIdCounts = nextIds;
        this.bankKnown = true;
    }
    private async waitForMatch(rows: QueueRow[], name: string): Promise<void> {
        this.host.noteState(rows, null, `waiting for a ${name} partner`, 0, this.parked.size);
        Execution.noteProgress();
        await Execution.delayTicks(3);
    }
    private partnerStalled(id: string, snap: QuestSnapshot, handoff: boolean): boolean {
        if (this.host.waitingForPartner?.(id)) {
            const progress = `${id}|${progressSignature({ ...snap, tile: undefined })}|${this.host.partnerProgressKey?.(id) ?? ''}`;
            if (progress !== this.partnerProgress) {
                if (handoff) Execution.noteProgress();
                this.partnerProgress = progress;
                this.partnerProgressAt = Date.now();
            }
        }
        return !!this.partnerProgress && Date.now() - this.partnerProgressAt >= PARTNER_STALL_MS;
    }
    private parkForPartner(id: string, reason: string, standby = false): boolean {
        const stalled = !!this.partnerProgress && Date.now() - this.partnerProgressAt >= PARTNER_STALL_MS;
        if (!stalled && (this.host.waitingForPartner?.(id) || this.host.partnerInvited?.(id))) return false;
        const defer = standby && !stalled;
        const evidence = this.host.reportQuest && !this.incidents.has(id) ? this.evidence(id) : undefined;
        if (!this.host.seekPartner?.(id, stalled)) return false;
        if (!defer) this.report(id, reason, 'open', this.steps.get(id), evidence);
        this.awaitingInvitation.set(id, defer ? { reportAt: Date.now() + PARTNER_STALL_MS, evidence } : null);
        this.parked.add(id);
        this.parkedReasons.set(id, [reason, 'Searching for an available partner']);
        this.runningId = null;
        this.waitKey = '';
        this.waitCount = 0;
        this.resetWatchdog();
        Execution.noteProgress();
        return true;
    }
}
