import { TamayuMarket } from '../../api/ai/quests/defs/tbwt/index.js';
import { TamayuSpearMarket } from './TamayuSpearMarket.js';
import { DEATH_ITEM } from '../../api/ai/quests/defs/deathplateau/areas.js';
import { reserveTrollReturnFood } from '../../api/ai/quests/defs/trollstronghold/index.js';
import { resolveNodeId } from '../../../client/config/worlds.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Trade } from '../../api/trade/Trade.js';
import { SOA_STAGE } from '../../api/ai/quests/defs/shieldofarrav/journal.js';
import { SOA_ID, SOA_NAME } from '../../api/ai/quests/defs/shieldofarrav/areas.js';
import { HERO_ID } from '../../api/ai/quests/defs/heroquest/areas.js';
import { ArravConfig, resolveGang, type ArravGang } from '../../api/ai/quests/defs/shieldofarrav/config.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import { Inventory, type InvItem } from '../../api/inventory/Inventory.js';
import { Paint, type PaintLine } from '../../paint/Paint.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { Skills } from '../../api/skills/Skills.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { QuestEngine } from '../../api/ai/quests/engine/QuestEngine.js';
import { QUEST_DEFS, defById } from '../../api/ai/quests/defs/index.js';
import { DragonSupplies } from '../../api/ai/quests/defs/dragonslayer/supplies.js';
import { QuestFood } from '../../api/ai/quests/food.js';
import { prayerUpkeep, setQuestPrayer } from '../../api/ai/quests/prayer.js';
import { QuestLoadout } from '../../api/ai/quests/gear.js';
import { FOOD_OPTIONS, foodCount } from '../../api/combat/food.js';
import { LOADOUT_SETTING, selectedLoadout } from '../../api/loadout/loadoutSetting.js';
import type { QuestIncident } from '../../api/ai/quests/engine/types.js';
import type { QueueRow } from '../../api/ai/quests/engine/queue.js';
import { desktopStorage } from '../../runtime/desktopStorage.js';
import { captureFailure } from '../../runtime/captureFailure.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { LEGENDS_REWARD_OPTIONS } from '../../api/ai/quests/defs/legends/config.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { selectedOptions } from '../../runtime/optionSelection.js';
import {
    ARRAV_GANG_OPTIONS,
    applyArravSettings,
    applyHeroSettings,
    applyLegendsSettings,
    resolveSustainPolicy,
    selectSustainConsumable,
    type ResolvedSustainPolicy,
    type SustainSelection
} from './AIOQuesterLogic.js';
import { QUEUE_COLOUR, blockedLines, focusRow, queueEntry, queueSummary, questClockRestarts, defenceBarredRows } from './AIOQuesterPaint.js';
import { exitPreparationActivity, makeLegendsBankRoom, QuestPreparation } from './preparationRuntime.js';
import { inQuestArena } from './agilitySupplyActivities.js';
import { gameSupplyPort, makeBankRoom } from '../AccountLeveler/supplies.js';
import { DefenceLock } from '../../api/combat/defenceLock.js';
import { oneDefenceExclusions, oneDefenceNote, oneDefenceReadiness } from './oneDefence.js';
import { defenceStyleNeedsFix, keepDefenceFreeStyle } from './defenceFreeStyle.js';
import { QuestPartnerships, establishedQuestGang } from './QuestPartnerships.js';
import { PARTNER_QUESTS, type PartnershipSnapshot } from './partnerships.js';
import { planQuestSelection } from './questSelection.js';
import { questFoodRequest } from '../../api/ai/quests/engine/preparationPolicy.js';
import type { QuestPreparationRequest, QuestPreparationResult } from '../../api/ai/quests/engine/preparationTypes.js';

const DEATH_RE = /oh dear.*you are dead/i;

export const QUEST_OPTION_LABELS: Record<string, string> = Object.fromEntries(
    QUEST_DEFS.map(def => [def.record.id, def.record.name])
);

const QUEST_OPTION_IDS = QUEST_DEFS
    .map(def => def.record.id)
    .sort((a, b) => QUEST_OPTION_LABELS[a].localeCompare(QUEST_OPTION_LABELS[b]));

const FALLBACK_FOOD = 'Lobster';

/** Panel pixels the button row needs, held back from any list that fills the panel. */
const FOOTER_H = 26;

/** A 61-quest queue fits far more of itself laid two across a panel this wide. */
const QUEUE_COLUMNS = 2;

const DIM = '#8a919a';

export const AIO_SETTINGS: SettingsSchema = {
    quests: {
        type: 'string[]',
        default: [],
        options: QUEST_OPTION_IDS,
        optionLabels: QUEST_OPTION_LABELS,
        selectionMode: 'includeExclude',
        optionStatuses: () => {
            if (!Game.ingame()) return {};
            const statuses = new Map(Quests.all().map(quest => [quest.name.toLowerCase(), quest.status]));
            return Object.fromEntries(QUEST_DEFS.map(def => {
                const status = statuses.get(def.record.name.toLowerCase()) ?? 'unknown';
                return [def.record.id, status === 'complete' ? 'complete' : status === 'unknown' ? 'unknown' : 'incomplete'];
            }));
        },
        label: 'Quest queue',
        help: '+ Do queues a quest; - Skip leaves it out. The queue adds prerequisites and quests for missing quest points, respects explicit skips, and trains missing requirements.'
    },
    oneDefence: {
        type: 'boolean',
        default: false,
        label: '1 Defence account',
        help: "Never gain Defence xp: quests that pay Defence (Dragon Slayer, Holy Grail, Hero's Quest, Fremennik Trials, Nature Spirit, Observatory) and quests that need them are left out, preparation never trains Defence, and combat never uses Defensive, Controlled or Longrange."
    },
    gatherWildernessPlanks: { type: 'boolean', default: true, label: 'Gather Wilderness planks', help: 'Dragon Slayer gathers missing planks in the Wilderness; disable to require banked planks' },
    loadout: LOADOUT_SETTING,
    food: {
        type: 'string',
        default: FALLBACK_FOOD,
        options: FOOD_OPTIONS,
        label: 'Food',
        help: 'Quests choose the strongest stocked food that fills the trip. This setting supplies the fallback when the bank has no suitable food.'
    },
    arravGang: {
        type: 'string',
        default: 'random',
        options: [...ARRAV_GANG_OPTIONS],
        label: 'Shield of Arrav gang',
        group: 'Shield of Arrav',
        help: 'which gang to join; random picks one from a hash of the character name, so the same character always picks the same gang'
    },
    arravPartner: {
        type: 'string',
        default: '',
        label: 'Shield of Arrav partner',
        group: 'Shield of Arrav',
        help: 'Leave blank to pair automatically with a running opposite-gang bot in this world, or enter a character name. A name counts as blank once a running bot reports that it has completed the quest.'
    },
    arravCerts: {
        type: 'number',
        default: 2,
        min: 1,
        max: 50,
        label: 'Shield of Arrav certificates',
        group: 'Shield of Arrav',
        help: 'how many certificates to mint before redeeming one; each pair costs both bots a fresh shield half, and the surplus banks for other bots'
    },
    heroPartner: {
        type: 'string',
        default: '',
        label: "Hero's Quest partner",
        group: "Hero's Quest",
        help: 'Leave blank to pair automatically with a running opposite-gang bot in this world, or enter a character name. Uses the gang established in Shield of Arrav.'
    },
    legendsReward: {
        type: 'string',
        default: 'Prayer',
        options: [...LEGENDS_REWARD_OPTIONS],
        label: 'Legends Quest reward',
        group: 'Legends Quest',
        help: "which skill Radimus' four training sessions go into; Prayer by default, as the quest's own three demon fights are survived on Protect from Melee"
    },
    verbose: {
        type: 'boolean',
        default: true,
        label: 'Verbose step log',
        help: 'log every engine tick with the step, attempt count, elapsed time and inventory delta, and stop de-duplicating sub-steps; off still heartbeats a repeating step'
    }
};

export default class AIOQuester extends TaskBot {
    override loopDelay = 600;

    private status = 'starting';
    private picked = new Set<string>();
    private rows: QueueRow[] = [];
    private runningId: string | null = null;
    private stepDesc = ', ';
    private noProgress = 0;
    private parkedCount = 0;

    private readonly blockedReports = new Set<string>();
    private skipRequested = false;
    private restartRequested = false;
    private preparation: QuestPreparation | null = null;
    private engine: QuestEngine | null = null;
    private foodChoice?: { quest: string; configured: string; bank?: ReadonlyMap<string, number>; item: string };
    private partnerships: QuestPartnerships | null = null;
    private establishedGang: ArravGang | null = null;
    private oneDefence = false;
    private defenceBarred: ReadonlyMap<string, string> = new Map();

    private died: boolean | { preparationStep: string } = false;
    private deaths = 0;
    private readonly health: { tick: number; hp: number; tile: ReturnType<typeof Game.tile>; combat: boolean; food: number }[] = [];

    private startedAt = Date.now();
    private qpAtStart: number | null = null;
    private completed = 0;
    private stepSince = Date.now();
    // Why: the queue runs one quest after another in a single session, so a runtime clock answers "how long has the bot been up" and nothing answers "how long has this quest taken", which is the number that says whether a quest is slow or stuck.
    private questSince = Date.now();

    override async onStart(): Promise<void> {
        await waitForPlayerTile();
        this.startedAt = Date.now();
        this.stepSince = this.startedAt;
        this.questSince = this.startedAt;

        const all = QUEST_DEFS.map(d => d.record.id);
        const choices = this.settings.list('quests', []);
        const excluded = new Set(choices.filter(value => value.trim().startsWith('-')).map(value => value.trim().slice(1).toLowerCase()));
        const records = QUEST_DEFS.map(module => module.record);
        const completed = new Set(QUEST_DEFS.filter(module => Quests.status(module.record.name) === 'complete').map(module => module.record.id));
        this.oneDefence = this.settings.bool('oneDefence', false);
        DefenceLock.on = this.oneDefence;
        this.defenceBarred = this.oneDefence ? oneDefenceExclusions(records, completed) : new Map();
        this.picked = planQuestSelection(new Set(selectedOptions(choices, all)), excluded, records, completed, Quests.points(), new Set(this.defenceBarred.keys()));
        for (const [id, reason] of this.defenceBarred) this.log(`1 Defence: leaving out ${QUEST_OPTION_LABELS[id] ?? id}: ${reason}`);
        if (this.oneDefence) {
            const items = Inventory.items();
            const warning = oneDefenceReadiness(Skills.level('hitpoints'), FOOD_OPTIONS.reduce((n, food) => n + foodCount(items, food), 0));
            if (warning) this.log(`1 Defence: ${warning}`);
        }

        this.on('tick', ({ tick }) => this.observeHealth(tick));
        this.on('chat.message', e => {
            if (DEATH_RE.test(e.text)) {
                this.died = this.preparation ? { preparationStep: this.preparation.status } : true;
                this.deaths++;
                this.preparation?.interrupt('player died');
                this.partnerships?.refresh();
            }
        });

        QuestLoadout.current = selectedLoadout(this.settings);
        QuestFood.name = this.foodItem();
        DragonSupplies.wildernessPlanks = this.settings.bool('gatherWildernessPlanks', true);
        applyArravSettings({
            gang: this.settings.str('arravGang', 'random'),
            partner: this.settings.str('arravPartner', ''),
            certs: this.settings.num('arravCerts', 2)
        });
        applyHeroSettings({ partner: this.settings.str('heroPartner', '') });
        const legendsReward = this.settings.str('legendsReward', 'Prayer');
        applyLegendsSettings({ reward: legendsReward, oneDefence: this.oneDefence });
        if (this.oneDefence && legendsReward === 'Defence') this.log('1 Defence: Legends Quest reward Defence replaced with Prayer');
        // Why: the server runs one op per tick and drops the rest, so a pass spends its tick on food or on prayer, never both, and food wins, as the fight it is losing is measured in hitpoints.
        this.restoreQuestHooks();

        const queueNames = QUEST_DEFS.filter(d => this.picked.has(d.record.id)).map(d => d.record.name);
        this.log(`AIOQuester, queue: ${queueNames.join(', ') || '(none)'}`);
        this.engine = new QuestEngine(this, this.questBookmark());
        this.partnerships = new QuestPartnerships({
            arravPartner: this.settings.str('arravPartner', ''),
            heroPartner: this.settings.str('heroPartner', ''),
            read: () => this.partnershipSnapshot(),
            log: message => this.log(message)
        });
        this.partnerships.start();
        const market = new TamayuSpearMarket(message => this.log(message));
        TamayuMarket.offer = () => market.offer();
        this.add(new DefenceFreeStyle(this), market, new ContinueDialog(), new EatFood(this), this.engine);
    }

    /** Under 1 Defence, move the combat tab off a Defence-paying mode; true when it acted. */
    async keepDefenceFree(): Promise<boolean> {
        const result = await keepDefenceFreeStyle();
        if (result === 'switched') this.log('1 Defence: combat style moved off a Defence-paying mode');
        if (result === 'none') this.finish('1 Defence: the wielded weapon offers no combat style without Defence xp');
        return result !== 'ok';
    }

    defenceStyleNeedsFix(): boolean {
        return defenceStyleNeedsFix();
    }

    private restoreQuestHooks(): void {
        Sustain.set(async () => {
            if (this.shouldEat()) {
                await this.eatOnce();
                return;
            }
            if (await this.keepDefenceFree()) return;
            await prayerUpkeep();
        });
        // A death must release the active quest operation before the engine can recover it.
        EventSignal.setInterrupt(() => this.skipRequested || this.restartRequested || !!this.died);
    }

    override async onStop(): Promise<void> {
        TamayuMarket.offer = undefined;
        this.partnerships?.stop();
        this.partnerships = null;
        this.engine = null;
        this.foodChoice = undefined;
        this.stopPreparation();
        DragonSupplies.wildernessPlanks = true;
        DefenceLock.on = false;
        EventSignal.setInterrupt(null);
        Sustain.set(null);
        setQuestPrayer(null, null);
    }

    foodItem(): string | null {
        const configured = this.settings.str('food', FALLBACK_FOOD);
        const module = this.runningId ? defById(this.runningId) : undefined;
        if (!module) return configured;
        const bank = this.engine?.bankStock;
        const previous = this.foodChoice;
        if (previous?.quest === module.record.id && previous.configured === configured && previous.bank === bank) return previous.item;
        const stock = new Map(bank);
        for (const item of Inventory.items()) {
            if (!item.name || item.noted) continue;
            const name = item.name.toLowerCase();
            stock.set(name, (stock.get(name) ?? 0) + item.count);
        }
        const item = questFoodRequest(module, configured, stock)?.item ?? configured;
        this.foodChoice = { quest: module.record.id, configured, bank, item };
        return item;
    }

    verbose(): boolean {
        return this.settings.bool('verbose', true);
    }

    private foodHeld(): number {
        const food = this.foodItem();
        return food ? Inventory.count(food, 'unnoted') : 0;
    }

    sustainPolicy(): ResolvedSustainPolicy {
        const quest = this.runningId ? defById(this.runningId) : undefined;
        const policy = resolveSustainPolicy(this.foodItem(), quest?.sustain);
        if (this.runningId !== 'death') return policy;
        return { foods: policy.foods.filter(name => {
            if (name === 'bread') return Inventory.countById(DEATH_ITEM.BREAD.id) > 10;
            if (name === 'trout') return Inventory.countById(DEATH_ITEM.TROUT.id) > 10;
            return true;
        }) };
    }

    shouldEat(): boolean {
        return !this.preparation && this.selectFood() !== null;
    }

    async eatOnce(): Promise<void> {
        // Re-evaluate at execution time so a packet received after validation
        // cannot leave us interacting with a stale inventory slot or HP decision.
        const selected = this.selectFood();
        if (!selected) { return; }
        const { item: food, action } = selected;
        this.status = `consuming ${food.name} (${Math.round(Skills.hpFraction() * 100)}% hp)`;
        const before = Skills.effective('hitpoints');
        const count = Inventory.countById(food.id);
        if (!(await food.interact(action))) { return; }
        const waitTicks = Game.inCombat() ? 1 : 2;
        await Execution.delayUntilTicks(() => Inventory.countById(food.id) < count || Skills.effective('hitpoints') > before, waitTicks);
    }

    private selectFood(): SustainSelection<InvItem> | null {
        if (this.runningId === 'troll' && reserveTrollReturnFood(this.engine?.coordinationProgress().get('troll')?.stage)) return null;
        return selectSustainConsumable(
            Inventory.items(),
            this.sustainPolicy().foods,
            Skills.effective('hitpoints'),
            Skills.level('hitpoints')
        );
    }

    override grindTargets(): string[] {
        if (this.preparation?.child) return this.preparation.child.grindTargets();
        return this.runningId ? defById(this.runningId)?.grind ?? [] : [];
    }

    partnershipSnapshot(): PartnershipSnapshot {
        const name = Game.myName() ?? '';
        const progress = this.engine?.coordinationProgress();
        const count = (id: number) => Inventory.countById(id) + (this.engine?.bankedCount(id) ?? 0);
        const tile = this.runningId === 'hero' || this.runningId === 'blackarmgang' ? Game.tile() : null;
        const observed = establishedQuestGang('hero', progress?.get('hero')?.stage)
            ?? establishedQuestGang('blackarmgang', progress?.get('blackarmgang')?.stage);
        if (observed) {
            this.establishedGang = observed;
            ArravConfig.gang = observed;
        }
        return {
            name,
            world: typeof location !== 'undefined' && location.host ? String(resolveNodeId(location.host, new URLSearchParams(location.search))) : '',
            gang: this.establishedGang ?? (name ? resolveGang(ArravConfig.gang, name) : null),
            activeQuest: this.runningId,
            tile: tile ?? undefined,
            available: !!name && Game.ingame() && Skills.effective('hitpoints') > 0 && !this.died && !this.skipRequested && !this.restartRequested,
            tradeActive: Trade.active(),
            quests: Object.fromEntries(PARTNER_QUESTS.map(id => [id, {
                stage: id === 'blackarmgang' && Quests.status(SOA_NAME) === 'complete' ? SOA_STAGE.COMPLETE : progress?.get(id)?.stage,
                complete: Quests.status(defById(id)?.record.name ?? '') === 'complete',
                hasKey: count(id === 'blackarmgang' ? SOA_ID.STORE_KEY : HERO_ID.MISC_KEY) > 0,
                seeking: this.picked.has(id) && !!this.engine?.seekingPartner(id),
                ...(id === 'blackarmgang'
                    ? { certificates: count(SOA_ID.CERTIFICATE), certTarget: ArravConfig.certTarget }
                    : { candlesticks: count(HERO_ID.CANDLESTICK), hasKeyring: count(HERO_ID.GRIP_KEYS) > 0 }),
                eligible: progress?.get(id)?.stage !== undefined && this.picked.has(id) && this.runningId === id
                    && (!this.preparation || !!this.partnerships?.partner(id))
            }]))
        };
    }

    waitingForPartner(id: string): boolean { return this.partnerships?.waitingForPartner(id) ?? false; }
    recoverQuestPairs(): string {
        if (Trade.active()) return 'Trade in progress. Kept the current partner.';
        const id = PARTNER_QUESTS.find(quest => this.runningId === quest || this.engine?.seekingPartner(quest));
        if (!id || !this.picked.has(id)) return 'No active or waiting partner quest.';
        if (this.waitingForPartner(id)) return `Keeping the live pair with ${this.partnerships?.partner(id)}.`;
        if (!this.seekPartner(id)) return 'No available partner search for this step.';
        this.partnerships?.refresh();
        return `Searching for a ${defById(id)?.record.name} partner in this world.`;
    }

    seekPartner(id: string, stalled = false): boolean { return this.partnerships?.seek(id, stalled) ?? false; }
    partnerInvited(id: string): boolean { return this.partnerships?.invited(id) ?? false; }
    partnerEvidence(id: string): Record<string, unknown> | undefined { return this.partnerships?.evidence(id); }
    partnerProgressKey(id: string): string {
        const peer = this.partnerships?.peer(id);
        if (!peer || (id !== 'blackarmgang' && id !== 'hero')) return '';
        const progress = peer.quests[id];
        return [peer.session, progress?.stage, progress?.hasKey, progress?.certificates, progress?.candlesticks, progress?.hasKeyring].join(':');
    }

    private questBookmark(quest?: string): string | null {
        const name = Game.myName()?.trim().toLowerCase();
        if (!name) return null;
        try {
            const store = desktopStorage ?? globalThis.localStorage;
            const key = `rs2b0t:aioquester:${name}:quest`;
            if (quest) store?.setItem(key, quest);
            return quest ?? store?.getItem(key) ?? null;
        } catch {
            return null;
        }
    }

    pickedIds(): Set<string> {
        return this.picked;
    }

    private observeHealth(tick: number): void {
        if (!this.runningId || this.died) return;
        const hp = Skills.effective('hitpoints');
        if (this.health.at(-1)?.hp === hp) return;
        const foods = this.sustainPolicy().foods;
        const food = Inventory.items().filter(item => item.name && foods.includes(item.name.toLowerCase())).length;
        this.health.push({ tick, hp, tile: Game.tile(), combat: Game.inCombat(), food });
        if (this.health.length > 12) this.health.shift();
    }

    override failureEvidence(): Record<string, unknown> {
        return {
            health: this.health.slice(),
            quest: this.runningId, stage: this.runningId ? this.engine?.coordinationProgress().get(this.runningId)?.stage ?? null : null,
            step: this.stepDesc, stepElapsedMs: Date.now() - this.stepSince, noProgress: this.noProgress
        };
    }

    noteState(rows: QueueRow[], runningId: string | null, stepDesc: string, noProgress: number, parked: number): void {
        if (stepDesc !== this.stepDesc) {
            this.stepSince = Date.now();
        }
        if (questClockRestarts(this.runningId, runningId)) {
            this.questSince = Date.now();
        }
        if (runningId !== this.runningId) {
            this.health.length = 0;
            if (runningId) this.questBookmark(runningId);
            const quest = runningId ? defById(runningId) : undefined;
            setQuestPrayer(quest?.pray, m => this.log(`${quest?.record.name ?? 'quest'}: ${m}`));
        }
        // Why: the engine reports no completion event, so the paint counts DONE rows appearing under it.
        const done = rows.filter(r => r.status === 'DONE').length;
        const wasDone = this.rows.filter(r => r.status === 'DONE').length;
        if (this.rows.length > 0 && done > wasDone) {
            this.completed += done - wasDone;
        }
        if (rows.some(row => row.id === 'blackarmgang' && row.status === 'DONE')) this.partnerships?.completeArrav();
        this.rows = rows;
        this.runningId = runningId;
        QuestFood.name = this.foodItem();
        this.stepDesc = stepDesc;
        this.noProgress = noProgress;
        this.parkedCount = parked;
        const running = rows.find(r => r.id === runningId);
        this.status = running ? `running ${running.name}` : stepDesc;
        this.partnerships?.refresh();
    }

    requestSkip(): void {
        if (this.skipRequested) {
            return;
        }
        this.skipRequested = true;
        this.preparation?.interrupt('skip requested');
        const name = this.rows.find(r => r.id === this.runningId)?.name ?? this.runningId ?? 'current quest';
        this.log(`Skip quest, abandoning ${name} after the current step yields`);
    }

    /** True while the player has pressed Skip and the engine has not yet applied it. */
    skipPending(): boolean {
        return this.skipRequested;
    }

    consumeSkip(): boolean {
        const s = this.skipRequested;
        this.skipRequested = false;
        return s;
    }

    consumeDeath(): boolean | { preparationStep: string } {
        const d = this.died;
        this.died = false;
        return d;
    }

    reportQuest(event: QuestIncident): void {
        if (ScriptRunner.state === 'stopping' || ScriptRunner.state === 'stopped') return;
        if (event.status === 'blocked') this.blockedReports.add(event.occurrence);
        if (event.status === 'recovered') this.blockedReports.delete(event.occurrence);
        captureFailure({ ...event, evidence: { ...event.evidence, health: this.health.slice() } }, import.meta.url);
    }

    automaticRecovery(): boolean { return true; }
    restartPending(): boolean { return this.restartRequested; }
    consumeRestart(): boolean {
        const restart = this.restartRequested;
        this.restartRequested = false;
        return restart;
    }

    requestRestart(): void {
        if (this.restartRequested) return;
        this.restartRequested = true;
        this.preparation?.interrupt('restart requested');
        this.log('Restart requested; retreating and rebuilding the current quest loadout');
    }

    async makeBankRoom(id: 'legends' | 'death' | 'viking', log: (message: string) => void): Promise<void> {
        const port = gameSupplyPort(log);
        if (id === 'legends') return makeLegendsBankRoom(port);
        await makeBankRoom(port, { maxBatches: id === 'viking' ? 4 : 1, allowSpareFish: id === 'viking' });
    }

    async prepare(request: QuestPreparationRequest): Promise<QuestPreparationResult> {
        this.preparation ??= new QuestPreparation(message => this.log(message), { restoreHooks: () => this.restoreQuestHooks() });
        return this.preparation.tick(this.oneDefence ? { ...request, oneDefence: true } : request);
    }

    /** The quests 1 Defence mode left out, and why. */
    defenceBarredIds(): ReadonlyMap<string, string> {
        return this.defenceBarred;
    }

    preparationActivity(): string | undefined { return this.preparation?.queue[0]; }
    preparationStatus(): string { return this.preparation?.status ?? 'preparing quest requirements'; }
    inPreparationArena = inQuestArena;
    async exitPreparation(): Promise<void> { await exitPreparationActivity(message => this.log(message)); }
    stopPreparation(): void {
        this.preparation?.stop();
        this.preparation = null;
        this.restoreQuestHooks();
    }
    override onPause(): void { this.engine?.pause(); this.preparation?.pause(); this.partnerships?.pause(); }
    override onResume(): void { this.engine?.resume(); this.preparation?.resume(); this.partnerships?.resume(); }

    finish(reason: string): void {
        if (ScriptRunner.bot === this && ScriptRunner.ctx?.state === 'running' && this.blockedReports.size) {
            ScriptRunner.ctx.restartOnRepair = this.blockedReports;
        }
        this.requestFinish(reason);
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const rows = this.rows;
        const running = rows.find(r => r.id === this.runningId);
        const qp = Quests.points();
        if (this.qpAtStart === null && qp > 0) {
            this.qpAtStart = qp;
        }

        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#c8a2ff' });
        p.title(`AIOQuester, ${this.status}`);

        const tab = p.tabs('aio', ['Queue', 'Current', 'Blocked', 'Session']);
        if (tab === 'Queue') {
            const sum = queueSummary(rows);
            const lines: PaintLine[] = rows.map(r => {
                const e = queueEntry(r);
                return { text: `${e.icon} ${e.name}`, color: e.colour };
            });
            p.grid('aioqueue', lines, QUEUE_COLUMNS, {
                reserve: FOOTER_H,
                focus: focusRow(rows, this.runningId),
                footer: `QP ${qp} · done ${sum.done}/${sum.total} · stuck ${sum.stuck}`
            });
        } else if (tab === 'Current') {
            const stepMins = (Date.now() - this.stepSince) / 60_000;
            const questMins = (Date.now() - this.questSince) / 60_000;
            p.cells([
                { text: `Quest: ${running?.name ?? ', '}`, weight: 2, color: running ? QUEUE_COLOUR.RUNNING : DIM },
                { text: `On quest: ${fmtDuration(questMins)}`, weight: 1 }
            ]);
            p.cells([
                { text: `On step: ${fmtDuration(stepMins)}`, weight: 1 },
                { text: `Session: ${fmtDuration((Date.now() - this.startedAt) / 60_000)}`, weight: 1 }
            ]);
            p.text('Step', DIM);
            p.wrap(this.stepDesc);
            const defenceNote = this.oneDefence && running ? oneDefenceNote(running.id) : undefined;
            if (defenceNote) p.wrap(`1 Defence: ${defenceNote.note}`);
            for (const task of this.preparation?.queue.slice(1, 4) ?? []) p.wrap(`Next: ${task}`);
            p.gap(2);
            p.cells([
                { text: `No-progress: ${this.noProgress}`, weight: 1 },
                { text: `Parked: ${this.parkedCount}`, weight: 1 },
                { text: `Food: ${this.foodItem() ?? 'none'} x${this.foodHeld()}`, weight: 1.6 }
            ]);
        } else if (tab === 'Blocked') {
            const lines: PaintLine[] = blockedLines([...rows, ...defenceBarredRows(this.defenceBarred, QUEST_OPTION_LABELS)], p.cols()).map(l => ({
                text: l.text,
                color: l.dim ? DIM : QUEUE_COLOUR.BLOCKED
            }));
            if (lines.length === 0) {
                p.text('nothing blocked', DIM);
            } else {
                p.fill('aioblocked', lines, { reserve: FOOTER_H });
            }
        } else {
            const mins = (Date.now() - this.startedAt) / 60_000;
            p.cells([
                { text: `Runtime: ${fmtDuration(mins)}`, weight: 1.4 },
                { text: `Completed: ${this.completed}`, weight: 1.2 },
                { text: `Deaths: ${this.deaths}`, weight: 1 }
            ]);
            p.cells([
                { text: `QP: ${qp}`, weight: 1.4 },
                { text: `QP gained: ${this.qpAtStart === null ? 0 : qp - this.qpAtStart}`, weight: 1.2 },
                { text: `Parked: ${this.parkedCount}`, weight: 1 }
            ]);
            p.cells([
                { text: `State: ${ScriptRunner.state}${this.skipRequested ? ' (skip pending)' : ''}`, weight: 1.4 },
                { text: `Loadout: ${QuestLoadout.current?.name ?? 'none'}`, weight: 1.6 }
            ]);
        }

        p.gap();
        const clicked = p.buttons([
            { id: 'pause', label: ScriptRunner.state === 'paused' ? 'Resume' : 'Pause' },
            { id: 'restart', label: 'Restart quest' },
            { id: 'skip', label: 'Skip quest' },
            { id: 'stop', label: 'Stop' }
        ]);
        if (clicked === 'pause') {
            if (ScriptRunner.state === 'paused') {
                ScriptRunner.resume();
            } else {
                ScriptRunner.pause();
            }
        } else if (clicked === 'skip') {
            this.requestSkip();
        } else if (clicked === 'restart') {
            this.requestRestart();
        } else if (clicked === 'stop') {
            ScriptRunner.stop('Stop button (quest overlay)');
        }
        p.end();
    }
}

class DefenceFreeStyle implements Task {
    constructor(private bot: AIOQuester) {}
    validate(): boolean { return this.bot.defenceStyleNeedsFix(); }
    async execute(): Promise<void> { await this.bot.keepDefenceFree(); }
}

class EatFood implements Task {
    constructor(private bot: AIOQuester) {}
    validate(): boolean { return this.bot.shouldEat(); }
    async execute(): Promise<void> { await this.bot.eatOnce(); }
}
