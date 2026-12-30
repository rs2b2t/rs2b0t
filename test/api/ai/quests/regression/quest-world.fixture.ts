import Tile from '#/bot/geometry/Tile.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { ITEMS_BY_ID } from '#/bot/data/itemIndex.js';
import { itemIds, itemName } from '#/bot/data/itemName.js';
import { SHOP_DB } from '#/bot/data/shopdb.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { UNTRADEABLE_IDS } from '#/bot/data/untradeable.js';
import { BANKED_DRAW_CAP, decisionKey, drawBankedQuestItems } from '#/bot/api/ai/quests/engine/bankedDraw.js';
import type { QuestPreparationRequest } from '#/bot/api/ai/quests/engine/preparationTypes.js';
import { planProvisioning, shouldFreshenPack } from '#/bot/api/ai/quests/engine/provisioning.js';
import { SourceLedger } from '#/bot/api/ai/quests/engine/sourceLedger.js';
import { deadEnd, prepareSource, sourceRecordItems, sourceStep, type SourceContext, type SourcedStep } from '#/bot/api/ai/quests/engine/sourcing.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';
import { emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { START_STAGE, type StageCase } from './quest-stages.fixture.js';

/** Where a dead account wakes up. */
export const RESPAWN = new Tile(3221, 3218, 0);
export const COINS = 995;
const PACK_SLOTS = 28;
/** The food the script is set to. */
const FOOD = 'Lobster';
/** More decisions than any quest needs to gather its supplies one at a time. */
const MAX_DECISIONS = 120;

const STACKS: ReadonlySet<string> = new Set(['coins', 'nails', ...Object.values(SHOP_DB).flatMap(shop => shop.items.filter(item => item.stackable).map(item => item.name.toLowerCase()))]);
const nameOf = (id: number): string => itemName(id);

/** The object a name stands for: gear and food first, as an unstrung bow is also called 'Shortbow', then the tradeable one. */
export function idOf(name: string): number {
    const ids = itemIds(name);
    const id = ids.find(match => ITEMS_BY_ID.has(match)) ?? ids.find(match => !UNTRADEABLE_IDS.includes(match)) ?? ids[0];
    if (id === undefined) throw new Error(`no item named '${name}' in this revision`);
    return id;
}

// Why: some decisions read levels and other quests live, so the world under test stands behind those two reads.
let acting: QuestWorld | null = null;

function actAs(world: QuestWorld): void {
    acting = world;
}

/** Points the live level and quest reads at the running world; the returned function restores them. */
export function installWorld(): () => void {
    const level = (skill: string): number => acting?.level(skill) ?? 0;
    const restores = [
        stubProps(Skills, { level, effective: level, xp: () => 0 }),
        stubProps(Quests, { status: name => acting?.statusOf(name) ?? 'unknown' }),
        stubProps(QuestFood, { name: FOOD, extra: 0 })
    ];
    return () => {
        for (const restore of restores) restore();
        acting = null;
    };
}

/** How a run ended: the first step out in the world, or what stopped the quest before it got there. */
export interface Outcome {
    step: QuestStep | null;
    problem: string | null;
    trail: string[];
}

/** An account standing at the respawn point that carries out every gathering step perfectly, to see where the decisions lead. */
export class QuestWorld {
    readonly pack = new Map<number, number>();
    readonly bank = new Map<number, number>();
    readonly worn = new Set<number>();
    /** Everything the quest asked the host's preparation for that the host has no way to get. */
    readonly refused = new Map<string, string>();
    bankKnown = true;
    canPrepare = true;
    /** The account's level in every skill the quest asks nothing of. */
    baseLevel = 70;
    private readonly trained = new Map<string, number>();
    private readonly ledger = new SourceLedger();
    private readonly drawn = new Map<number, number>();
    private freshened = false;
    private readonly stage: StageCase | undefined;

    constructor(private readonly module: QuestModule, private readonly journal: 'notStarted' | 'inProgress', stage?: StageCase) {
        const readsStage = module.readProgress !== undefined || module.readStage !== undefined;
        this.stage = journal === 'notStarted' && readsStage ? START_STAGE[module.record.id] ?? 0 : stage;
    }

    level(skill: string): number {
        const name = skill.toLowerCase();
        const asked = this.module.record.requirements.skills?.find(req => req.skill === name)?.level ?? 0;
        return Math.max(name === 'hitpoints' ? 10 : 1, this.baseLevel, asked, this.trained.get(name) ?? 0);
    }

    /** Every other quest is done, as the queue only runs a quest whose prerequisites are. */
    statusOf(quest: string): QuestSnapshot['journal'] {
        return quest === this.module.record.name ? this.journal : 'complete';
    }

    give(where: Map<number, number>, item: number | string, count = 1): this {
        const id = typeof item === 'number' ? item : idOf(item);
        where.set(id, (where.get(id) ?? 0) + count);
        return this;
    }

    snapshot(): QuestSnapshot {
        const [stage, ...flags] = typeof this.stage === 'object' ? this.stage : [this.stage];
        const level = (skill: string): number => this.level(skill);
        return {
            journal: this.journal, inv: byName(this.pack), invIds: new Map(this.pack),
            worn: new Set([...this.worn].map(id => nameOf(id).toLowerCase())), wornIds: new Set(this.worn), noProgress: 0,
            bankCoins: this.bankKnown ? this.bank.get(COINS) ?? 0 : 0, stage, progress: stage === undefined ? undefined : { stage, flags: new Set(flags) },
            bank: this.bankKnown ? byName(this.bank) : new Map(), bankIds: this.bankKnown ? new Map(this.bank) : new Map(), bankKnown: this.bankKnown,
            tile: RESPAWN, prayer: level('prayer'), attack: level('attack'), ranged: level('ranged'), magic: level('magic'), mining: level('mining'),
            defence: level('defence'), hitpoints: level('hitpoints'), prayerLevel: level('prayer'), combatLevel: 80, combatXp: 0,
            freeSlots: PACK_SLOTS - this.usedSlots()
        };
    }

    private usedSlots(): number {
        return [...this.pack].reduce((slots, [id, count]) => slots + (STACKS.has(nameOf(id).toLowerCase()) ? 1 : count), 0);
    }

    /** The engine's order: the record's items before a quest starts, then the decision, the banked draw and the source of what the step lacks. */
    private next(snap: QuestSnapshot): SourcedStep | string {
        const ctx: SourceContext = {
            ledger: this.ledger, now: 0, canPrepare: this.canPrepare, food: FOOD,
            carried: [...this.pack].flatMap(([id, count]) => STACKS.has(nameOf(id).toLowerCase())
                ? [{ id, name: nameOf(id), count }] : Array.from({ length: count }, () => ({ id, name: nameOf(id), count: 1 })))
        };
        if (shouldFreshenPack(this.journal, this.usedSlots(), this.freshened)) return { step: { kind: 'deposit', keep: [] }, source: null };
        this.freshened = true;
        if (this.journal === 'notStarted' && !this.module.ownsInventory) {
            const plan = planProvisioning(this.module.record.items, snap.inv, new Map(snap.bank));
            if (plan.withdraw.length > 0) return { step: { kind: 'withdraw', items: plan.withdraw }, source: null };
            if (plan.missing.length > 0) return sourceRecordItems(this.module, snap, plan.missing, ctx);
        }
        const decided = this.module.decide(snap);
        if (!decided) return `decide() returned ${String(decided)}`;
        const draw = drawBankedQuestItems(this.module, snap, decided, { skip: id => (this.drawn.get(id) ?? 0) >= BANKED_DRAW_CAP, foods: [FOOD] });
        const next = sourceStep(this.module, snap, draw ?? decided, ctx);
        if (draw && next.step === draw) {
            for (const { id } of draw.items) if (id !== undefined) this.drawn.set(id, (this.drawn.get(id) ?? 0) + 1);
        }
        return next;
    }

    /** Decides and carries out until the quest is out in the world, waits for something it names, or goes round in a circle. */
    run(): Outcome {
        actAs(this);
        this.module.onStart?.();
        const trail: string[] = [];
        const seen = new Set<string>();
        const stop = (problem: string | null, step: QuestStep | null = null): Outcome => ({ step, problem, trail });
        for (let i = 0; i < MAX_DECISIONS; i++) {
            const snap = this.snapshot();
            let next: SourcedStep | string;
            try {
                next = this.next(snap);
            } catch (error) {
                return stop(`threw: ${error instanceof Error ? error.message : String(error)}`);
            }
            if (typeof next === 'string') return stop(next);
            const { step, source } = next;
            const key = decisionKey(step);
            trail.push(key);
            const state = `${key}#${[...this.pack]}#${[...this.bank]}#${[...this.worn]}#${this.bankKnown}`;
            if (seen.has(state)) return stop(`repeats '${key}' though it was carried out`, step);
            seen.add(state);
            if (step.kind === 'done') return stop('says the quest is done while it is underway', step);
            const dead = deadEnd(step);
            if (dead !== null) return stop(step.kind === 'wait' && step.blocked ? null : `waits for nothing: ${dead}`, step);
            const gathers = source?.kind === 'earn' || ['scanBank', 'withdraw', 'deposit', 'buy', 'grabGround', 'pickLoc', 'mineRock', 'equip', 'wait'].includes(step.kind);
            if (!gathers || (step.kind === 'wait' && step.cooperative)) return stop(this.lacksItem(step), step);
            const problem = this.carryOut(step);
            if (problem) return stop(problem, step);
        }
        return stop(`still gathering after ${MAX_DECISIONS} decisions`);
    }

    private lacksItem(step: QuestStep): string | null {
        const used = step.kind === 'useOn' ? step.item : null;
        return used && !holds(this.pack, used) ? `uses a ${used} it does not have` : null;
    }

    /** An item the step sets out to get though enough of it lies in the bank. */
    private alreadyOwned(step: QuestStep): string | null {
        if (step.kind !== 'buy' && step.kind !== 'grabGround' && step.kind !== 'pickLoc' && step.kind !== 'mineRock') return null;
        const stock = this.bankKnown ? byName(this.bank).get(step.item.toLowerCase()) ?? 0 : 0;
        return stock >= (step.kind === 'buy' || step.kind === 'mineRock' ? step.qty : 1) ? `sets out for ${step.item}, which the bank has ${stock} of` : null;
    }

    private carryOut(step: QuestStep): string | null {
        const owned = this.alreadyOwned(step);
        if (owned) return owned;
        switch (step.kind) {
            case 'scanBank': this.bankKnown = true; return null;
            case 'withdraw': return this.withdraw(step.items);
            case 'deposit': return this.deposit(step);
            case 'buy': return this.buy(step);
            case 'grabGround': case 'pickLoc': this.give(this.pack, step.item); return null;
            case 'mineRock': this.give(this.pack, step.item, step.qty); return null;
            case 'equip': return this.equip(step.item);
            case 'custom': this.pack.set(COINS, Number(/earn (\d+) gp/.exec(step.name)?.[1])); return null;
            case 'wait': return this.prepare(step);
            default: return `cannot carry out ${step.kind}`;
        }
    }

    private withdraw(items: Extract<QuestStep, { kind: 'withdraw' }>['items']): string | null {
        this.bankKnown = true;
        for (const { name, id, qty } of items) {
            const from = [...this.bank].filter(([banked]) => id === undefined ? nameOf(banked).toLowerCase() === name.toLowerCase() : banked === id);
            if (from.length === 0) return `withdraws ${qty} ${name}, which the bank does not have`;
            let left = qty;
            for (const [banked, count] of from) {
                const take = Math.min(left, count);
                if (take <= 0) continue;
                this.move(this.bank, this.pack, banked, take);
                left -= take;
            }
        }
        return this.usedSlots() > PACK_SLOTS ? `withdraws into a pack of ${this.usedSlots()} slots` : null;
    }

    private deposit(step: Extract<QuestStep, { kind: 'deposit' }>): string | null {
        this.bankKnown = true;
        for (const [id, count] of [...this.pack]) {
            const name = nameOf(id).toLowerCase();
            const kept = step.keepIds?.includes(id) || step.keep.some(keep => step.exactKeep ? keep.toLowerCase() === name : name.includes(keep.toLowerCase()));
            const cap = step.caps?.find(line => line.id === id)?.qty;
            const spare = kept ? cap === undefined ? 0 : count - cap : count;
            if (spare > 0) this.move(this.pack, this.bank, id, spare);
        }
        return null;
    }

    private buy({ item, qty, estGp }: Extract<QuestStep, { kind: 'buy' }>): string | null {
        const held = this.pack.get(COINS) ?? 0;
        const banked = this.bank.get(COINS) ?? 0;
        if (held + banked < estGp) return `buys ${qty} ${item} for ${estGp} gp with ${held + banked}`;
        this.pack.set(COINS, Math.max(0, held - estGp));
        this.bank.set(COINS, banked - Math.max(0, estGp - held));
        this.dropEmpty();
        this.give(this.pack, item, qty);
        return null;
    }

    private equip(item: string): string | null {
        const id = [...this.pack.keys()].find(held => nameOf(held).toLowerCase() === item.toLowerCase());
        if (id === undefined) return `equips a ${item} it does not have`;
        this.worn.add(id);
        this.pack.set(id, this.pack.get(id)! - 1);
        this.dropEmpty();
        return null;
    }

    /** What the script's own planner makes of a request, so a quest never leans on something the host cannot get. */
    private refusal(request: QuestPreparationRequest): string | null {
        const stock: Record<string, number> = {};
        for (const [id, count] of [...this.pack, ...this.bank]) {
            for (const key of [nameOf(id).toLowerCase(), `#${id}`]) stock[key] = (stock[key] ?? 0) + count;
        }
        const plan = planPreparation({
            levels: Object.fromEntries(enabledSkills.map(skill => [skill, this.level(skill)])), stock, bankReady: true,
            quests: Object.fromEntries(QUEST_DEFS.map(({ record }) => [record.name, this.statusOf(record.name) === 'complete'])),
            target: 99, wilderness: false, seersWorld: true, now: 0
        }, request, emptyMemory(), () => 0);
        return plan.kind === 'blocked' ? plan.reason : null;
    }

    private prepare(step: Extract<QuestStep, { kind: 'wait' }>): string | null {
        if (!this.canPrepare) return `asks a host that cannot prepare: ${step.reason}`;
        this.bankKnown = true;
        for (const need of [...step.prepareItems ?? [], ...step.prepareFood ? [step.prepareFood] : []]) {
            const { item, count } = need;
            const owned = (byName(this.pack).get(item.toLowerCase()) ?? 0) + (byName(this.bank).get(item.toLowerCase()) ?? 0);
            if (owned >= count) continue;
            const refusal = this.refusal({ items: [need] });
            if (refusal) {
                this.refused.set(item, refusal);
                this.ledger.fail(prepareSource(item), 0);
            } else this.give(this.bank, item, count - owned);
        }
        for (const need of step.prepareSkills ?? []) {
            const refusal = this.refusal({ skills: [need] });
            if (refusal) return `asks for a level the host cannot train: ${refusal}`;
            this.trained.set(need.skill.toLowerCase(), need.level);
        }
        return null;
    }

    private move(from: Map<number, number>, to: Map<number, number>, id: number, count: number): void {
        from.set(id, (from.get(id) ?? 0) - count);
        this.give(to, id, count);
        this.dropEmpty();
    }

    private dropEmpty(): void {
        for (const items of [this.pack, this.bank]) for (const [id, count] of items) if (count <= 0) items.delete(id);
    }
}

function byName(items: ReadonlyMap<number, number>): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [id, count] of items) counts.set(nameOf(id).toLowerCase(), (counts.get(nameOf(id).toLowerCase()) ?? 0) + count);
    return counts;
}

function holds(items: ReadonlyMap<number, number>, name: string): boolean {
    return byName(items).has(name.toLowerCase());
}
