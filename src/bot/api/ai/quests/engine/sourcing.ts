// docs/reference/quest-sourcing.md
import { itemIds } from '../../../../data/itemName.js';
import { UNTRADEABLE_IDS } from '../../../../data/untradeable.js';
import type Tile from '../../../../geometry/Tile.js';
import { FOOD_OPTIONS } from '../../../combat/food.js';
import { ITEM_SPAWNS, SHOP_STANDS, shelfPrice, type ShopStand } from '../data/sources.js';
import { earnQuestCoinsStep } from '../exec/fundCoins.js';
import { blockedStep } from './questSteps.js';
import { resumePreparation } from './resumePreparation.js';
import { heldId, heldName, wornName } from './snapshotItems.js';
import type { ItemSource, SourceLedger } from './sourceLedger.js';
import type { QuestModule, QuestSnapshot, QuestStep } from './types.js';

type StepOf<K extends QuestStep['kind']> = Extract<QuestStep, { kind: K }>;

/** What the engine knows about sources when it looks for one. */
export interface SourceContext {
    ledger: SourceLedger;
    now: number;
    /** The host can gather, craft, train and earn for a quest. */
    canPrepare: boolean;
    food: string | null;
    carried: readonly { id: number; name: string | null; count: number; noted?: boolean }[];
    /** How many missing ingredients deep the search is. */
    depth?: number;
}

/** A step and the source it draws on, so its outcome is noted against that source. */
export interface SourcedStep {
    step: QuestStep;
    source: ItemSource | null;
}

interface Want { name: string; qty: number; id?: number }

/** Coins short of this are pickpocketed at once; more is left to the host's preparation first. */
const EARN_BY_HAND = 500;
/** Coins no quest step pickpockets for, as it would take hours. */
const EARN_LIMIT = 2500;
/** Coins earned at the least, so a broke account is not sent back for the next 2 gp tool. */
const EARN_FLOOR = 60;

/** How far from a module's own anchor a listed stand is still the same shop. */
const SAME_SHOP_TILES = 15;
/** Ingredients of ingredients searched for before a step is taken as it stands. */
const MAX_DEPTH = 3;

const COINS = 'Coins';
const FOODS: ReadonlySet<string> = new Set(FOOD_OPTIONS.map(food => food.toLowerCase()));

function bankOf(module: QuestModule): Tile | undefined {
    return module.bank === 'nearest' ? undefined : module.bank;
}

function banked(snap: QuestSnapshot, want: Want): number {
    if (want.id !== undefined && snap.bankIds) return snap.bankIds.get(want.id) ?? 0;
    return snap.bank?.get(want.name.toLowerCase()) ?? 0;
}

const QUEST_ONLY: ReadonlySet<number> = new Set(UNTRADEABLE_IDS);

/** Whether an item can be come by outside a quest, so the host's preparation may be asked for it. */
function ordinary(name: string): boolean {
    return itemIds(name).some(id => !QUEST_ONLY.has(id));
}

/** Why a step gets nowhere: what a wait says that asks for nothing and has no partner coming; null for any other step. */
export function deadEnd(step: QuestStep): string | null {
    if (step.kind !== 'wait' || step.cooperative || step.prepareFood || step.prepareItems?.length || step.prepareSkills?.length) return null;
    return step.reason;
}

function standOf(npc: string, anchor: Tile): ShopStand | undefined {
    return SHOP_STANDS.find(stand => stand.keeper === npc && stand.at.level === anchor.level && stand.at.distanceTo(anchor) <= SAME_SHOP_TILES);
}

function shopSource(item: string, npc: string, anchor: Tile): ItemSource {
    const at = standOf(npc, anchor)?.at ?? anchor;
    return { item, kind: 'shop', key: `shop:${npc}@${at.x},${at.z}`, label: `${npc}'s shop at (${at.x},${at.z})` };
}

function spawnSource(item: string, anchor: Tile): ItemSource {
    return { item, kind: 'spawn', key: `spawn:${anchor.x},${anchor.z}`, label: `the spawn at (${anchor.x},${anchor.z})` };
}

/** The host's preparation run as a source of an item it was asked for. */
export function prepareSource(item: string): ItemSource {
    return { item, kind: 'prepare', key: 'prepare', label: 'the preparation run' };
}

const EARN_SOURCE: ItemSource = { item: COINS, kind: 'earn', key: 'earn', label: 'pickpocketing Men' };

/** Tells a step's own source from its shape; null when it names no item. */
function sourced(step: QuestStep): SourcedStep {
    if (step.kind === 'buy') return { step, source: shopSource(step.item, step.shop.npc, step.shop.anchor) };
    if (step.kind === 'grabGround') return { step, source: spawnSource(step.item, step.anchor) };
    return { step, source: null };
}

function missing(want: Want, ctx: SourceContext): SourcedStep {
    const tried = ctx.ledger.tried(want.name, ctx.now);
    const untried = want.name === COINS ? 'too many to pickpocket' : ordinary(want.name) ? 'no shop, spawn or recipe is known for it' : 'only its quest gives it';
    return { step: blockedStep(`cannot get ${want.qty} ${want.name}: ${tried.length > 0 ? `tried ${tried.join(', ')}` : untried}`), source: null };
}

function prepareFor(snap: QuestSnapshot, want: Want): SourcedStep {
    const count = heldName(snap, want.name) + banked(snap, want) + want.qty;
    const step: QuestStep = FOODS.has(want.name.toLowerCase())
        ? { kind: 'wait', reason: `restock ${want.name} for the quest`, prepareFood: { item: want.name, count } }
        : { kind: 'wait', reason: `gather ${want.name} for the quest`, prepareItems: [{ item: want.name, count }] };
    return { step, source: prepareSource(want.name) };
}

/** The step that brings the pack's coins to `total`: the bank first, then what the account can earn. */
function sourceCoins(snap: QuestSnapshot, total: number, ctx: SourceContext, bank?: Tile): SourcedStep {
    const held = heldName(snap, COINS);
    if (!snap.bankKnown) return sourced({ kind: 'scanBank', bank });
    const short = total - held - snap.bankCoins;
    if (short <= 0) return sourced({ kind: 'withdraw', items: [{ name: COINS, qty: total - held }], bank });
    const prepare = prepareSource(COINS);
    const byHand = short <= EARN_LIMIT && !ctx.ledger.spent(EARN_SOURCE, ctx.now);
    const byHost = ctx.canPrepare && !ctx.ledger.spent(prepare, ctx.now);
    if (byHand && (short <= EARN_BY_HAND || !byHost)) {
        return { step: earnQuestCoinsStep(Math.max(total - snap.bankCoins, EARN_FLOOR)), source: EARN_SOURCE };
    }
    if (byHost) {
        return { step: { kind: 'wait', reason: `earn ${total} gp for the quest`, prepareItems: [{ item: COINS, count: total }] }, source: prepare };
    }
    return missing({ name: COINS, qty: short }, ctx);
}

/** The purchase as it stands, at the shelf's own price when the account cannot cover the module's estimate, or the way to its coins. */
function payFor(snap: QuestSnapshot, step: StepOf<'buy'>, ctx: SourceContext): SourcedStep {
    const held = heldName(snap, COINS);
    if (held >= step.estGp) return sourced(step);
    if (!snap.bankKnown) return sourced({ kind: 'scanBank', bank: step.bank });
    const funds = held + snap.bankCoins;
    if (funds >= step.estGp) return sourced(step);
    const stand = standOf(step.shop.npc, step.shop.anchor);
    const price = Math.min(step.estGp, (stand && shelfPrice(stand, step.item, step.qty)) ?? step.estGp);
    return funds >= price ? sourced({ ...step, estGp: price }) : sourceCoins(snap, price, ctx, step.bank);
}

interface Candidate {
    /** What failing here is noted against: the shop itself, though its coins may have to be earned first. */
    source: ItemSource;
    next: () => SourcedStep;
    away: number;
    /** The account cannot pay for it yet. */
    short: boolean;
}

function shopCandidates(snap: QuestSnapshot, want: Want, ctx: SourceContext): Candidate[] {
    const funds = heldName(snap, COINS) + snap.bankCoins;
    return SHOP_STANDS.flatMap(({ shop, keeper, at }) => {
        const price = shelfPrice({ shop, keeper, at }, want.name, want.qty);
        if (price === null) return [];
        const step: StepOf<'buy'> = { kind: 'buy', item: want.name, qty: want.qty, shop: { npc: keeper, anchor: at }, estGp: price };
        return [{ source: shopSource(want.name, keeper, at), next: () => payFor(snap, step, ctx), away: away(snap, at), short: funds < price }];
    });
}

function spawnCandidates(snap: QuestSnapshot, want: Want): Candidate[] {
    return (ITEM_SPAWNS[want.name.toLowerCase()] ?? []).map(anchor => ({
        source: spawnSource(want.name, anchor), away: away(snap, anchor), short: false,
        next: () => sourced({ kind: 'grabGround', item: want.name, anchor, waitIfMissing: true })
    }));
}

function away(snap: QuestSnapshot, tile: Tile): number {
    return snap.tile ? tile.distanceTo(snap.tile) : 0;
}

/** The module's own way to an item, unless that is a wait, which says it has none. */
function gatherCandidate(module: QuestModule, snap: QuestSnapshot, want: Want, ctx: SourceContext): Candidate[] {
    const step = module.gather?.[want.name.toLowerCase()]?.(snap, want.qty);
    if (!step || step.kind === 'wait' || step.kind === 'done') return [];
    const source = sourced(step).source ?? { item: want.name, kind: 'gather', key: 'gather', label: "the quest's own way" };
    const next = (): SourcedStep => {
        if (step.kind === 'buy') return payFor(snap, step, ctx);
        const depth = (ctx.depth ?? 0) + 1;
        const ready = depth > MAX_DEPTH ? sourced(step) : resolve(module, snap, step, { ...ctx, depth });
        return ready.step === step ? { step, source } : ready;
    };
    return [{ source, next, away: 0, short: false }];
}

/**
 * The next way to get an item that has not failed, or a wait that names the item and what was tried.
 * Why: a free spawn goes before a shop the account cannot pay yet, as earning the price takes longer than the walk.
 */
export function sourceItem(module: QuestModule, snap: QuestSnapshot, want: Want, ctx: SourceContext): SourcedStep {
    const bank = bankOf(module);
    if (!snap.bankKnown) return sourced({ kind: 'scanBank', bank });
    const stock = banked(snap, want);
    if (stock > 0) return sourced({ kind: 'withdraw', items: [{ ...want, qty: Math.min(want.qty, stock) }], bank });
    const usable = ctx.carried.filter(item => !item.noted).map(item => item.id);
    if (ctx.carried.some(item => item.noted && item.name?.toLowerCase() === want.name.toLowerCase())) {
        return sourced({ kind: 'deposit', keep: [], keepIds: usable, bank, reason: `turn noted ${want.name} back` });
    }
    if (want.name === COINS) return sourceCoins(snap, heldName(snap, COINS) + want.qty, ctx, bank);

    const near = [...shopCandidates(snap, want, ctx), ...spawnCandidates(snap, want)].sort((a, b) => a.away - b.away);
    const ways = [...gatherCandidate(module, snap, want, ctx), ...near.filter(way => !way.short), ...near.filter(way => way.short)];
    for (const way of ways) {
        if (ctx.ledger.spent(way.source, ctx.now)) continue;
        const next = way.next();
        if (deadEnd(next.step) === null) return next;
    }
    if (ctx.canPrepare && ordinary(want.name) && !ctx.ledger.spent(prepareSource(want.name), ctx.now)) return prepareFor(snap, want);
    return missing(want, ctx);
}

/** The first of several wants with a source left, or one wait naming them all. */
function sourceFirst(wants: readonly Want[], resolve: (want: Want) => SourcedStep): SourcedStep {
    const reasons: string[] = [];
    for (const want of wants) {
        const next = resolve(want);
        const reason = deadEnd(next.step);
        if (reason === null) return next;
        reasons.push(reason);
    }
    return { step: blockedStep(reasons.join('; ')), source: null };
}

function sourceWithdraw(module: QuestModule, snap: QuestSnapshot, step: StepOf<'withdraw'>, ctx: SourceContext): SourcedStep {
    if (!snap.bankKnown) return sourced(step);
    const present = step.items.filter(item => banked(snap, item) > 0);
    if (present.length === step.items.length) return sourced(step);
    if (present.length > 0) return sourced({ ...step, items: present });
    return sourceFirst(step.items, want => sourceItem(module, snap, want, ctx));
}

function sourceBuy(module: QuestModule, snap: QuestSnapshot, step: StepOf<'buy'>, ctx: SourceContext): SourcedStep {
    const names = step.alternative ? [step.item, step.alternative] : [step.item];
    const owned = snap.bankKnown ? names.find(name => banked(snap, { name, qty: step.qty }) > 0) : undefined;
    if (owned || ctx.ledger.spent(shopSource(step.item, step.shop.npc, step.shop.anchor), ctx.now)) {
        return sourceItem(module, snap, { name: owned ?? step.item, qty: step.qty }, ctx);
    }
    return payFor(snap, step, ctx);
}

/** Why: what the wait asks for may already lie in the bank, and preparing again for stock the account owns never ends. */
function sourcePrepared(module: QuestModule, snap: QuestSnapshot, step: StepOf<'wait'>, ctx: SourceContext): SourcedStep {
    const items = step.prepareItems ?? [];
    const wants: Want[] = [];
    const owned: Want[] = [];
    for (const { item: name, id, count } of items) {
        const held = id === undefined ? heldName(snap, name) : heldId(snap, id);
        const stock = banked(snap, { name, id, qty: count });
        if (held + stock < count) wants.push({ name, id, qty: count - held - stock });
        else if (held < count) owned.push({ name, id, qty: count - held });
    }
    const coins = items.find(({ item }) => item === COINS);
    if (coins && wants.some(want => want.name === COINS)) return sourceCoins(snap, coins.count, ctx, bankOf(module));
    if (wants.length === 0 && owned.length > 0) return sourced({ kind: 'withdraw', items: owned, bank: bankOf(module) });
    // Why: a host asked for what the pack already holds is ready at once, and the same wait comes back for ever.
    if (wants.length === 0) return sourceRequest(module, snap, { ...step, prepareItems: undefined }, ctx);
    if (ctx.canPrepare && !wants.every(want => ctx.ledger.spent(prepareSource(want.name), ctx.now))) return sourced(step);
    return sourceFirst(wants, want => sourceItem(module, snap, want, ctx));
}

function preparable(name: string, ctx: SourceContext): boolean {
    return ctx.canPrepare && !ctx.ledger.spent(prepareSource(name), ctx.now);
}

/** Food or levels asked of the host: the wait as it stands, or once the host has failed at it another source, or a dead end with the quest's own reason. */
function sourceRequest(module: QuestModule, snap: QuestSnapshot, step: StepOf<'wait'>, ctx: SourceContext): SourcedStep {
    if (step.prepareSkills?.some(({ skill }) => !preparable(skill, ctx))) return { step: blockedStep(step.reason), source: null };
    const food = step.prepareFood;
    if (!food || preparable(food.item, ctx)) return sourced(step);
    const next = sourceItem(module, snap, { name: food.item, qty: food.count }, ctx);
    const dead = deadEnd(next.step);
    return dead === null ? next : { step: blockedStep(`${dead} (${step.reason})`), source: null };
}

/** The pack items a step uses, by the names its executor looks for. */
function usedItems(step: QuestStep): string[] {
    if (step.kind === 'equip') return [step.item];
    if (step.kind !== 'useOn') return [];
    return step.targetKind === 'item' ? [step.item, step.target] : [step.item];
}

/** Whether a step ends with something new in the pack. */
function takesSlot(step: QuestStep): boolean {
    return step.kind === 'grabGround' || step.kind === 'pickLoc' || step.kind === 'mineRock' || step.kind === 'buy' || step.kind === 'withdraw';
}

/**
 * Banks what the quest does not use when the pack is full and the step needs a slot; null when it is all in use.
 * Why: a full pack fails every take and withdrawal alike, and only a bank visit at a quest's start emptied it.
 */
function roomFirst(module: QuestModule, snap: QuestSnapshot, step: QuestStep, ctx: SourceContext): StepOf<'deposit'> | null {
    if (snap.freeSlots !== 0 || !takesSlot(step) || (step.kind === 'withdraw' && step.room)) return null;
    const trim = resumePreparation(module, { ...snap, journal: 'inProgress' }, [...ctx.carried], ctx.food);
    return trim && { kind: 'deposit', keep: [], keepIds: trim.keepIds, caps: trim.caps, bank: bankOf(module), reason: 'room in a full pack' };
}

function resolve(module: QuestModule, snap: QuestSnapshot, step: QuestStep, ctx: SourceContext): SourcedStep {
    switch (step.kind) {
        case 'buy': return sourceBuy(module, snap, step, ctx);
        case 'withdraw': return sourceWithdraw(module, snap, step, ctx);
        case 'grabGround': {
            const want = { name: step.item, qty: 1 };
            const stored = snap.bankKnown && ordinary(step.item) && banked(snap, want) > 0;
            return stored || ctx.ledger.spent(spawnSource(step.item, step.anchor), ctx.now) ? sourceItem(module, snap, want, ctx) : sourced(step);
        }
        case 'useOn':
        case 'equip': {
            const lacking = usedItems(step).find(name => heldName(snap, name) === 0 && !(step.kind === 'equip' && wornName(snap, name)));
            return lacking === undefined ? sourced(step) : sourceItem(module, snap, { name: lacking, qty: 1 }, ctx);
        }
        case 'wait': return step.prepareItems?.length ? sourcePrepared(module, snap, step, ctx) : sourceRequest(module, snap, step, ctx);
        default: return sourced(step);
    }
}

/**
 * The decided step, or in its place the step that gets the item, coins, shop or pack slot it is missing.
 * Why: a module names one source per item, so an empty shop or a tool lost in a death left it asking for the same step until the quest was parked.
 */
export function sourceStep(module: QuestModule, snap: QuestSnapshot, step: QuestStep, ctx: SourceContext): SourcedStep {
    return withRoom(module, snap, resolve(module, snap, step, ctx), ctx);
}

function withRoom(module: QuestModule, snap: QuestSnapshot, next: SourcedStep, ctx: SourceContext): SourcedStep {
    const room = roomFirst(module, snap, next.step, ctx);
    return room ? { step: room, source: null } : next;
}

/**
 * What to do about the record items a quest is short of, or a dead end that names each one nothing is left for.
 * Why: a quest starts only with all of them, so one that cannot be had is told before hours go into the others.
 */
export function sourceRecordItems(module: QuestModule, snap: QuestSnapshot, wants: readonly { name: string; need: number }[], ctx: SourceContext): SourcedStep {
    const found = wants.map(({ name, need }): SourcedStep => {
        const own = module.gather?.[name.toLowerCase()]?.(snap, need);
        if (own?.kind === 'wait' && deadEnd(own) === null) return resolve(module, snap, own, ctx);
        const next = sourceItem(module, snap, { name, qty: need }, ctx);
        return deadEnd(next.step) !== null && own?.kind === 'wait' ? sourced(own) : next;
    });
    const dead = found.flatMap(({ step }) => deadEnd(step) ?? []);
    return dead.length > 0 ? { step: blockedStep(dead.join('; ')), source: null } : withRoom(module, snap, found[0]!, ctx);
}
