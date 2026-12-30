import { reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { RUBY_GP } from '../../api/ai/quests/defs/familycrest/supplies.js';
import { inCaves, leavePothole } from '../../api/ai/quests/defs/junglepotion.js';
import { OBS_ID } from '../../api/ai/quests/defs/observatory/areas.js';
import { TOADFLAX, SWAMP_TOAD, TOAD_LEGS, VIAL, WATER_VIAL } from '../../api/ai/quests/defs/tbwt/loadout.js';
import { bankShortfall } from '../../api/ai/quests/engine/recovery.js';
import { BANK_SLOTS } from '../../api/ai/quests/engine/room.js';
import { QUEST_FOOD_ITEMS, rationLoadout } from '../../api/ai/quests/food.js';
import { buyMarketItem } from '../AccountLeveler/market.js';
import { gateKnownOpen } from '../../api/ai/quests/barcrawl/RunBarcrawl.js';
import { AgilityCourseBot } from '../../api/bot/AgilityCourseBot.js';
import { restCourse } from '../AccountLeveler/agility.js';
import { Traversal } from '../../api/walking/Traversal.js';
import Tile from '../../geometry/Tile.js';
import { levelerTravelZones } from '../AccountLeveler/travel.js';
import { gameZanarisPort, inZanaris, leaveZanaris } from '../AccountLeveler/zanaris.js';
import { PreparationError, type PreparationFailure, type QuestPreparationRequest, type QuestPreparationResult } from '../../api/ai/quests/engine/preparationTypes.js';
import { Bank } from '../../api/bank/Bank.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Locs } from '../../api/locs/Locs.js';
import { Skills } from '../../api/skills/Skills.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import { HOME_ARRIVE_RADIUS } from '../../api/tasks/Anchor.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { MINING_LOCATIONS } from '../../data/miningLocations.js';
import { BotHost } from '../../runtime/BotHost.js';
import { ScriptActivity } from '../../runtime/ScriptActivity.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { Scheduler } from '../../runtime/Scheduler.js';
import { ScriptRegistry, type ScriptMeta } from '../../runtime/ScriptRegistry.js';
import { dragonArmourTrip } from '../../runtime/WorldSwitch.js';
import { pickOwnedArmour, shopHuntSupply } from '../JiveDragons/redArmourShop.js';
import { enabledSkills, emptyMemory } from '../AccountLeveler/planner.js';
import { LevelerStock } from '../AccountLeveler/stock.js';
import { VIAL_FOUNTAIN } from '../AccountLeveler/vials.js';
import { BankDepositError, gameSupplyPort, makeBankRoom, provision, type SupplyPort, SupplyStockError } from '../AccountLeveler/supplies.js';
import { requirementKey, stockOf, type ActivityPlan, type LevelerSnapshot, type SessionMemory } from '../AccountLeveler/types.js';
import { planPreparation } from './preparation.js';
import { cakeSupplyActivity } from './cakeSupplyActivity.js';
import { decantPrayerActivity } from './decantPrayerActivity.js';
import { glassSupplyActivity } from './glassSupplyActivity.js';
import { groundSupplyActivity } from './groundSupplyActivity.js';
import { exitQuestArena, inQuestArena, ticketSupplyActivity, toadflaxSupplyActivity } from './agilitySupplyActivities.js';

export { PreparationError };

class RetryPreparation extends Error {
    constructor(message: string, readonly category: PreparationFailure) { super(message); }
}

export interface PreparationEnvironment {
    snapshot(): LevelerSnapshot;
    bank(allowHerbCleaning?: boolean): Promise<void>;
    prepare(plan: ActivityPlan): Promise<void>;
    invalidate(): void;
    progress(plan: ActivityPlan): string;
    canStop(): boolean;
    eat(food?: string): Promise<void>;
    now(): number;
    dispose(): void;
    meta(name: string): ScriptMeta | undefined;
}

interface PreparationOptions {
    wilderness?: boolean;
    memory?: SessionMemory;
    restoreHooks?: () => void;
    environment?: PreparationEnvironment;
}

export class QuestPreparation {
    status = '';
    queue: string[] = [];
    private readonly activity: ScriptActivity;
    private readonly environment: PreparationEnvironment;
    private readonly memory: SessionMemory;
    private plan: ActivityPlan | null = null;
    private request = '';
    private readonly unavailableItems = new Set<string>();
    private preferOwnedMelee = false;
    private signature = '';
    private progressAt = 0;
    private pendingMine?: Tile;
    private retryDepositAt = 0;
    private failures = 0;
    private interruption: string | null = null;
    private stopped = false;
    private generation = 0;

    constructor(private readonly log: (message: string) => void, private readonly options: PreparationOptions = {}) {
        this.activity = new ScriptActivity(log);
        this.environment = options.environment ?? gameEnvironment(log, options.wilderness ?? false);
        this.memory = options.memory ?? emptyMemory();
    }

    get child() { return this.activity.child; }

    async tick(request: QuestPreparationRequest): Promise<QuestPreparationResult> {
        if (this.stopped) throw new PreparationError('Quest preparation stopped');
        const key = JSON.stringify(request);
        if (key !== this.request) {
            this.reset();
            this.request = key;
            this.unavailableItems.clear();
            this.preferOwnedMelee = false;
            this.failures = 0;
        }
        const generation = this.generation;
        try {
            if (this.interruption) {
                const reason = this.interruption;
                this.interruption = null;
                return this.fail(reason, 'interrupted');
            }
            if (this.environment.now() < this.retryDepositAt) return 'working';
            if (this.plan) {
                const plan = this.plan;
                const s = this.environment.snapshot();
                const progress = this.environment.progress(plan);
                if (progress !== this.signature) {
                    this.signature = progress;
                    this.progressAt = this.environment.now();
                    this.failures = 0;
                }
                const combatReady = plan.combatTarget !== undefined && (s.combatLevel ?? 0) >= plan.combatTarget;
                const snape = plan.id === 'quest-snape-grass';
                const reached = plan.output ? stockOf(s, plan.output.item) >= plan.output.count
                    : combatReady || !!plan.prerequisiteLevels && Object.entries(plan.prerequisiteLevels).every(([skill, level]) => s.levels[skill] >= level);
                const course = this.activity.child instanceof AgilityCourseBot ? this.activity.child : null;
                if (reached && this.environment.canStop() && (!course || course.betweenLaps())) {
                    this.memory.recent = [...this.memory.recent, plan.id].slice(-6);
                    this.reset();
                    if ((snape || plan.id === 'quest-sand') && plan.food) Sustain.set(() => this.environment.eat(plan.food));
                    this.setStatus(`Completed ${plan.label}; checking remaining quest requirements`);
                    return 'working';
                }
                if (this.activity.outcome) return this.fail(this.activity.outcome.reason, 'activity ended');
                const here = this.pendingMine && Game.tile();
                if (this.pendingMine && here && this.pendingMine.distanceTo(here) <= HOME_ARRIVE_RADIUS) {
                    this.pendingMine = undefined;
                    this.progressAt = this.environment.now();
                }
                if (this.environment.now() - this.progressAt > 180000) return this.fail(`No progress for three minutes: ${plan.label}`, 'no progress');
                await this.environment.eat(plan.food);
                const travellingToPothole = plan.script === 'RoguesPurse' && !inCaves(Game.tile());
                await this.activity.loop();
                if (travellingToPothole && inCaves(Game.tile())) this.progressAt = this.environment.now();
                if (this.interruption) {
                    const reason = this.interruption;
                    this.interruption = null;
                    return this.fail(reason, 'interrupted');
                }
                if (!this.activity.child) this.options.restoreHooks?.();
                return 'working';
            }
            this.queue = [];
            this.setStatus('Checking bank for quest preparation');
            await this.environment.bank(request.allowHerbCleaning);
            if (generation !== this.generation) return 'working';
            const snapshot = this.environment.snapshot();
            const unavailableItems = [...snapshot.unavailableItems ?? [], ...this.unavailableItems];
            const preferOwnedMelee = snapshot.preferOwnedMelee || this.preferOwnedMelee;
            const decision = planPreparation({ ...snapshot, unavailableItems, preferOwnedMelee }, request, this.memory);
            if (decision.kind === 'blocked') throw new PreparationError(decision.reason);
            if (decision.kind === 'refresh') return this.fail('Bank contents did not load', 'bank unavailable');
            if (decision.kind === 'complete') {
                this.queue = [];
                this.setStatus('Quest requirements ready');
                Sustain.set(null);
                this.options.restoreHooks?.();
                return 'ready';
            }
            this.queue = decision.queue.map(plan => plan.output ? `${plan.label}: ${plan.output.count} ${plan.output.item}`
                : plan.prerequisiteLevels ? `${plan.label}: ${Object.entries(plan.prerequisiteLevels).map(([skill, level]) => `${skill} ${level}`).join(', ')}` : plan.label);
            this.plan = decision.plan;
            this.setStatus(`Preparing ${this.queue[0]}`);
            Sustain.set(() => this.environment.eat(decision.plan.food));
            await this.environment.prepare(decision.plan);
            if (generation !== this.generation) return 'working';
            if (!decision.plan.script) {
                await this.environment.bank();
                if (generation !== this.generation) return 'working';
                const supplied = this.environment.snapshot();
                const { needs, output } = decision.plan;
                const missing = (output ? [...needs, output] : needs).filter(need => stockOf(supplied, requirementKey(need)) < need.count);
                if (missing.length) return this.fail(`Supplies still missing: ${missing.map(need => `${need.count} ${need.item}`).join(', ')}`, 'supplies missing');
                this.reset();
                return 'working';
            }
            const meta = this.environment.meta(decision.plan.script);
            if (!meta || decision.plan.script === 'AIOQuester') throw new PreparationError(`Unsupported preparation activity ${decision.plan.script}`);
            this.signature = this.environment.progress(decision.plan);
            this.pendingMine = decision.plan.id === 'quest-gold-ore'
                ? MINING_LOCATIONS.find(mine => mine.name === decision.plan.settings.location)?.spot : undefined;
            this.progressAt = this.environment.now();
            this.setStatus(this.queue[0]);
            await this.activity.start(meta, decision.plan.settings);
            // Why: a start can take longer than the three minutes a plan may go without progress, as the barcrawl does.
            this.progressAt = this.environment.now();
            if (!this.activity.child) this.options.restoreHooks?.();
            return 'working';
        } catch (error) {
            if (error instanceof ScriptAborted) {
                if (this.interruption && !Scheduler.active?.aborted) {
                    const reason = this.interruption;
                    this.interruption = null;
                    return this.fail(reason, 'interrupted');
                }
                this.reset();
                throw error;
            }
            if (error instanceof BankDepositError && error.retry && Bank.closePending()) {
                const result = this.fail(error.message, 'provisioning failed');
                this.retryDepositAt = this.environment.now() + 6000;
                return result;
            }
            if (error instanceof SupplyStockError && this.plan?.settings.combatStyle === 'melee') {
                for (const need of this.plan.needs) {
                    const item = need.item.toLowerCase();
                    if (!need.equip || !error.items.includes(item)) continue;
                    this.unavailableItems.add(item);
                    this.preferOwnedMelee = true;
                }
            }
            if (error instanceof SupplyStockError && error.items.includes('vial of water') && !this.unavailableItems.has('vial of water')) {
                this.unavailableItems.add('vial of water');
                this.reset();
                this.setStatus('Vial suppliers are out of stock; gathering empty vials to fill');
                return 'working';
            }
            if (error instanceof PreparationError) { this.reset(); this.setStatus(error.message); throw error; }
            const category = error instanceof SupplyStockError ? 'supplier out of stock'
                : error instanceof RetryPreparation ? error.category : 'provisioning failed';
            return this.fail(error instanceof Error ? error.message : String(error), category);
        }
    }

    pause(): void { this.child?.onPause?.(); }
    resume(): void { this.progressAt = this.environment.now(); this.child?.onResume?.(); }

    interrupt(reason: string): void {
        this.generation++;
        this.interruption = reason;
        this.activity.interrupt(reason);
        Scheduler.active?.abortWaiters();
    }

    // Why: the third death ends the quest, so a course that killed the character is not run again.
    died(): void {
        if (this.plan) restCourse(this.plan, this.memory, this.environment.now(), true);
        this.interrupt('player died');
    }

    stop(): void {
        this.stopped = true;
        this.reset();
        this.environment.dispose();
    }

    private reset(): void {
        this.generation++;
        this.activity.stop();
        this.plan = null;
        this.retryDepositAt = 0;
        this.environment.invalidate();
        Sustain.set(null);
        this.options.restoreHooks?.();
    }

    private fail(reason: string, category: PreparationFailure): QuestPreparationResult {
        const plan = this.plan;
        const exhausted = ++this.failures >= 3;
        if (!exhausted && !this.plan && category === 'bank unavailable') this.environment.invalidate();
        else this.reset();
        this.setStatus(`Quest preparation attempt ${this.failures}/3: ${reason}`);
        if (exhausted) {
            if (!plan || !restCourse(plan, this.memory, this.environment.now())) throw new PreparationError(this.status, category);
            this.failures = 0;
            this.setStatus(`Trying another course than the ${plan.label}: ${reason}`);
        }
        return 'working';
    }

    private setStatus(message: string): void {
        if (message !== this.status) this.log(message);
        this.status = message;
    }
}

export async function exitPreparationActivity(log: (message: string) => void): Promise<void> {
    await exitQuestArena(log);
    if (!(await leavePothole(log))) throw new Error('Could not climb out of the Pothole Dungeon');
}

const BUCKET = 1925, WATER_BUCKET = 1929, SKIN_THREE = 1825, SKIN_FULL = 1823, SNAPE_GRASS = 231;
const PARTIAL_SKINS = [1829, 1827, SKIN_THREE];

function needsBankSlot(id: number, count = 1): boolean {
    return Bank.isOpen() && Bank.snapshotReady() && reader.bankSideSnapshotReady() && count > 0 && Inventory.used() === count
        && Inventory.count(id, 'unnoted') === count && !Equipment.items().length
        && Bank.items().length === BANK_SLOTS && !Bank.countById(id);
}

const interrupted = () => EventSignal.pending() || reader.countDialogOpen();

type SupplyStack = { id: number; count: number };

async function withdrawWithPack(port: SupplyPort, carried: SupplyStack, ...stacks: SupplyStack[]): Promise<void> {
    for (const { id, count } of stacks) {
        if (interrupted() || !await port.withdraw('#' + id, count)) throw new Error(`Could not withdraw #${id} for quest preparation`);
    }
    await closeWithPack(port, [carried, ...stacks]);
}

async function closeWithPack(port: SupplyPort, stacks: SupplyStack[]): Promise<void> {
    if (interrupted() || !await port.closeBank() || !await Execution.delayUntil(() => reader.inventorySnapshotReady()
        && stacks.every(s => Inventory.count(s.id, 'unnoted') === s.count), 4000)) {
        throw new Error('Could not confirm quest supplies after closing the bank');
    }
}

async function prepareAgilityBatch(port: SupplyPort, plan: ActivityPlan): Promise<boolean> {
    const gather = plan.id === 'quest-toad-legs';
    const count = gather ? plan.output?.count : plan.needs.find(need => need.item === 'Toadflax')?.count;
    if (!count || count > 2 || !await Bank.backpackReady() || !Bank.snapshotReady()
        || Equipment.items().length || Bank.countById(TOAD_LEGS) || Bank.countById(TOADFLAX)) return false;
    const held = (id: number) => Inventory.count(id, 'unnoted');
    if (held(TOADFLAX) !== count) return false;
    const herb = { id: TOADFLAX, count };
    const legs = held(TOAD_LEGS);
    if (gather) {
        const toads = held(SWAMP_TOAD);
        if (Bank.countById(VIAL) < count || Inventory.used() !== count + toads + legs || toads + legs > count) return false;
        if (needsBankSlot(TOADFLAX, count)) {
            const banked = Bank.countById(SWAMP_TOAD);
            if (!banked || banked > count) return false;
            await withdrawWithPack(port, herb, { id: SWAMP_TOAD, count: banked });
        } else if (Bank.items().length === BANK_SLOTS - 1 && toads + legs > 0) {
            await closeWithPack(port, [herb, { id: SWAMP_TOAD, count: toads }, { id: TOAD_LEGS, count: legs }]);
        } else return false;
        return true;
    }
    const water = held(WATER_VIAL);
    const empty = held(VIAL);
    const missing = count - water - empty;
    if (Bank.items().length !== BANK_SLOTS - 1 || legs !== count || Inventory.used() !== count + legs + water + empty
        || missing < 0 || Bank.countById(VIAL) < missing || !port.fillVials) return false;
    if (missing && (interrupted() || !await port.withdraw('#' + VIAL, missing))) throw new Error('Could not withdraw agility vials');
    await closeWithPack(port, [herb, { id: TOAD_LEGS, count }, { id: VIAL, count: count - water }, { id: WATER_VIAL, count: water }]);
    if (water < count && (interrupted() || !await port.fillVials(count - water) || held(WATER_VIAL) !== count)) {
        throw new Error('Could not fill agility vials');
    }
    return true;
}

async function topUpSkin(id: number, freshBucket = false): Promise<void> {
    const fullerIds = [...PARTIAL_SKINS, SKIN_FULL].slice(PARTIAL_SKINS.indexOf(id) + 1);
    const fuller = () => fullerIds.reduce((sum, next) => sum + Inventory.count(next, 'unnoted'), 0);
    const before = fuller();
    const partial = Inventory.count(id, 'unnoted');
    const filled = () => Inventory.contains(BUCKET) && fuller() === before + 1
        && !Inventory.contains(WATER_BUCKET) && Inventory.count(id, 'unnoted') === partial - 1;
    for (let attempt = 0; attempt < (freshBucket ? 2 : 1); attempt++) {
        if (interrupted() || Bank.isOpen() || !reader.inventorySnapshotReady()) break;
        if (filled()) return;
        const water = Inventory.first(WATER_BUCKET, 'unnoted');
        const skin = Inventory.first(id, 'unnoted');
        if (!water || !skin || Inventory.contains(BUCKET) || fuller() !== before || Inventory.count(id, 'unnoted') !== partial) break;
        if (await skin.useOn(water) && await Execution.delayUntil(filled, 4000)) return;
    }
    throw new Error('Could not confirm the filled waterskin and empty bucket');
}

async function makePrayerRoom(port: SupplyPort, grass: number): Promise<boolean> {
    if (!Bank.isOpen() || !Bank.snapshotReady() || !reader.bankSideSnapshotReady() || Equipment.items().length
        || !Bank.countById(SKIN_FULL) || !Bank.countById(BUCKET) || Bank.countById(SNAPE_GRASS)) return false;
    const resume = Inventory.count(WATER_BUCKET, 'unnoted') === 1;
    const skins = PARTIAL_SKINS.map(id => ({ id, count: resume ? Inventory.count(id, 'unnoted') : Bank.countById(id) }));
    const full = resume ? Inventory.count(SKIN_FULL, 'unnoted') : 0;
    const total = skins.reduce((sum, skin) => sum + skin.count, full);
    if (skins.filter(s => !s.count).length > full) return false;
    const carried = { id: SNAPE_GRASS, count: grass };
    if (resume) {
        const next = skins.findLast(s => s.count > 0);
        if (!next || Inventory.used() !== grass + total + 1 || Bank.items().length !== BANK_SLOTS - skins.length
            || skins.some(s => Bank.countById(s.id))) return false;
        await closeWithPack(port, [carried, ...skins, { id: SKIN_FULL, count: full }, { id: WATER_BUCKET, count: 1 }]);
        await topUpSkin(next.id);
    } else {
        if (!needsBankSlot(SNAPE_GRASS, grass) || total + 1 > Inventory.free()) return false;
        port.log('Topping up waterskins at Falador for snape grass, vials and decanting');
        await withdrawWithPack(port, carried, ...skins, { id: BUCKET, count: 1 });
    }
    if (interrupted() || !await port.walk(VIAL_FOUNTAIN)) throw new Error('Cannot reach Falador fountain');
    for (const id of PARTIAL_SKINS) {
        const count = Inventory.count(id, 'unnoted');
        for (let i = 0; i < count; i++) {
            const fountain = Locs.query().name('Fountain').within(6).nearest();
            const bucket = Inventory.first(BUCKET, 'unnoted');
            if (interrupted() || !bucket || !fountain || !await bucket.useOn(fountain)
                || !await Execution.delayUntil(() => Inventory.contains(WATER_BUCKET, 'unnoted') && !Inventory.contains(BUCKET), 4000)) {
                throw new Error('Could not fill the bucket at Falador fountain');
            }
            await topUpSkin(id, true);
        }
    }
    if (Inventory.count(SKIN_FULL, 'unnoted') !== total) throw new Error('Could not confirm all waterskins are full');
    return true;
}

export async function makeLegendsBankRoom(port: SupplyPort): Promise<void> {
    if ((Inventory.contains(OBS_ID.BUCKET_OF_SAND, 'unnoted') || Inventory.contains(SNAPE_GRASS, 'unnoted')) && !interrupted()
        && bankShortfall(Bank.items().map(item => item.id), Inventory.items())) {
        await Bank.depositAllMatching((_, id) => QUEST_FOOD_ITEMS.some(item => item.id === id), port.log, 1, { stopOnStall: true });
    }
    await makeBankRoom(port, { allowRoguesPurse: true });
    const grass = Inventory.count(SNAPE_GRASS, 'unnoted');
    if (grass) {
        if (!await makePrayerRoom(port, grass)) return;
    } else if (needsBankSlot(OBS_ID.BUCKET_OF_SAND) && Bank.countById(WATER_BUCKET) === 1
        && Bank.countById(BUCKET) && Bank.countById(SKIN_THREE) && Bank.countById(SKIN_FULL)) {
        port.log('Making room for sand by topping up a waterskin');
        await withdrawWithPack(port, { id: OBS_ID.BUCKET_OF_SAND, count: 1 }, { id: WATER_BUCKET, count: 1 }, { id: SKIN_THREE, count: 1 });
        await topUpSkin(SKIN_THREE);
    } else return;
    if (interrupted() || !await port.bank()) throw new Error('Could not reopen the bank after filling the waterskin');
    await port.deposit({ retryClosedBank: true });
}

function gameEnvironment(log: (message: string) => void, wilderness: boolean): PreparationEnvironment {
    const stock = new LevelerStock();
    const needsFood = () => Skills.hpFraction() <= 0.65;
    const supplies = {
        ...gameSupplyPort(log),
        walk: async (tile: WorldTile) => (inZanaris(tile) || await leaveZanaris(gameZanarisPort(log)))
            && await Traversal.walkResilient(Tile.from(tile), { radius: 3, attempts: 4, timeoutMs: 120000, avoidZones: levelerTravelZones(tile, wilderness), log })
    };
    let unsubscribe: (() => void) | undefined;
    const observe = () => stock.observe(Bank.items(), Bank.ready());
    const snapshot = (): LevelerSnapshot => {
        observe();
        return { levels: Object.fromEntries(enabledSkills.map(skill => [skill, Skills.level(skill)])), combatLevel: reader.combatLevel(),
            stock: stock.total([...Inventory.items(), ...Equipment.items()]), bankReady: stock.ready,
            quests: Object.fromEntries(Quests.all().map(quest => [quest.name, quest.status === 'complete'])), barcrawlDone: gateKnownOpen(),
            target: 99, wilderness, seersWorld: dragonArmourTrip.world() === 1, now: Date.now() };
    };
    return {
        snapshot,
        bank: async allowHerbCleaning => {
            unsubscribe ??= BotHost.addFrameListener(observe);
            await exitPreparationActivity(log);
            if (!(await supplies.bank())) throw new RetryPreparation('Cannot open bank for quest preparation', 'bank unavailable');
            if (allowHerbCleaning && await Bank.backpackReady()) await makeLegendsBankRoom(supplies);
            observe();
        },
        prepare: async plan => {
            if ((plan.id === 'quest-toad-legs' || plan.id === 'quest-agility-potions') && await prepareAgilityBatch(supplies, plan)) return;
            if (plan.id === 'quest-glass-molten glass' && needsBankSlot(OBS_ID.SODA_ASH)
                && Bank.countById(OBS_ID.BUCKET_OF_SAND) === 1 && Bank.countById(BUCKET)) {
                return withdrawWithPack(supplies, { id: OBS_ID.SODA_ASH, count: 1 }, { id: OBS_ID.BUCKET_OF_SAND, count: 1 });
            }
            if (plan.id === 'quest-sand') {
                const [ration] = rationLoadout(6, item => stock.banked[`#${item.id}`] ?? 0);
                if (ration) {
                    plan.food = ration.item.name;
                    plan.needs.push({ item: plan.food, id: ration.item.id, count: ration.qty, carry: ration.qty });
                } else if (needsFood()) throw new PreparationError('Need food before travelling to collect sand at low health');
            }
            await provision(plan, supplies, event => log(event.message));
            if (plan.travel && !(await supplies.walk(plan.travel))) throw new Error(`Cannot reach ${plan.label}`);
            if (plan.id === 'quest-rubies' && plan.output?.id !== undefined) {
                if (!(await supplies.bank())) throw new Error('Cannot check rubies at Seers bank');
                await supplies.deposit({ retryClosedBank: true });
                const id = plan.output.id;
                const quantity = plan.output.count - Bank.countById(id);
                if (quantity <= 0) return;
                if (!(await Bank.close()) || dragonArmourTrip.world() !== 1) throw new PreparationError('Seers shopping requires World 1 and a closed bank');
                const result = await buyMarketItem({ world: 1, id, quantity, exactQuantity: true, reserve: Number(plan.settings.reserve), maxUnitPrice: RUBY_GP, log });
                if (result !== 'bought') throw new Error(`Seers Market Ruby order: ${result}`);
                if (!(await supplies.bank())) throw new Error('Cannot bank rubies at Seers');
                await supplies.deposit({ retryClosedBank: true });
            }
            if (plan.id === 'quest-rune-axe' && plan.output?.id !== undefined) {
                const axe = { id: plan.output.id, name: plan.output.item };
                const result = await shopHuntSupply({ name: axe.name, choices: [axe], quantity: 1, useFullBalance: true,
                    stocked: async () => !!await pickOwnedArmour([axe]) }, log);
                if (result.status === 'failed') {
                    if (!result.unavailable) throw new PreparationError(result.reason, 'market verification');
                    await Execution.delayTicks(10);
                    throw new RetryPreparation(result.reason, 'market unavailable');
                }
            }
        },
        invalidate: () => stock.invalidate(),
        progress: plan => JSON.stringify([Object.fromEntries(Object.keys(plan.prerequisiteLevels ?? { [plan.objective]: 0 }).map(skill => [skill, Skills.xp(skill)])),
            plan.combat && plan.output ? Skills.xp('hitpoints') : null, plan.output ? stockOf(snapshot(), plan.output.item) : null]),
        canStop: () => !Game.inCombat() && !inQuestArena(),
        eat: async food => {
            if (!food || !needsFood() || Bank.isOpen()) return;
            const item = Inventory.items().find(item => !item.noted && item.name?.toLowerCase() === food.toLowerCase() && item.actions().includes('Eat'));
            if (item) { await item.interact('Eat'); await Execution.delayTicks(1); }
        },
        now: Date.now,
        dispose: () => { unsubscribe?.(); unsubscribe = undefined; },
        meta: name => {
            if (name === 'QuestDecantPrayer') return decantPrayerActivity;
            if (name === 'QuestGlassSupply') return glassSupplyActivity;
            if (name === 'QuestGroundSupply') return groundSupplyActivity;
            if (name === 'QuestToadflax') return toadflaxSupplyActivity;
            if (name === 'QuestArenaTickets') return ticketSupplyActivity(() => stockOf(snapshot(), 'Agility arena ticket'));
            if (name !== 'QuestCakeSupply') return ScriptRegistry.get(name);
            return cakeSupplyActivity(() => stockOf(snapshot(), 'Cake'), async () => {
                if (!(await supplies.bank())) throw new Error('Cannot bank stolen cakes');
                await supplies.deposit();
                observe();
                if (!(await supplies.closeBank())) throw new Error('Cannot close bank after storing cakes');
            });
        }
    };
}
