// docs/reference/quest-same-area.md
import { bankCostForNavigator, bankDistance, nearestBank } from '../../../bank/BankLocations.js';
import { FOOD_OPTIONS } from '../../../combat/food.js';
import { Navigator } from '../../../../event/webwalk/Navigator.js';
import type Tile from '../../../../geometry/Tile.js';
import { AREA_GROUPS, AREA_QUESTS, type AreaGroup } from '../data/areaGroups.js';
import { defById } from '../defs/index.js';
import { isUnderground } from '../exec/primitives.js';
import type { QuestItem } from '../types.js';
import { questFoodRequest } from './preparationPolicy.js';
import { COIN_FLOAT, floatWithdraw, planProvisioning } from './provisioning.js';
import type { QuestModule, QuestStep } from './types.js';

/** The kit label of the first bank visit of a group. */
export const AREA_KIT = 'same-area quests';

const FOODS = new Set(FOOD_OPTIONS.map(name => name.toLowerCase()));
const PACK_SLOTS = 28;
const COIN_SLOT = 1;
/** A step this many tiles away is done before the walks are compared. */
const HERE_TILES = 16;
/** Tiles another quest has to save before it takes the turn. */
const WORTH_TILES = 10;
// Why: two quests whose steps both walk off and come to nothing would hand the turn to each other for ever; a group takes about 20 turns.
const MAX_TURNS = 60;

const walkCost = bankCostForNavigator(Navigator, { maxExpansions: 500_000, timeoutMs: 5_000 });

/** Where a step is done; null when it does not say, and such a step is neither left nor chosen. */
export function stepPlace(step: QuestStep, here: Tile): Tile | null {
    switch (step.kind) {
        case 'talk': return step.stop.anchor;
        case 'buy': return step.shop.anchor;
        case 'equip': return here;
        case 'useOn': return step.targetKind === 'item' ? here : step.anchor;
        case 'scanBank':
        case 'withdraw':
        case 'deposit': return step.bank ?? nearestBank(here)?.tile ?? null;
        case 'custom': return step.at ?? null;
        case 'wait':
        case 'done': return null;
        default: return step.anchor;
    }
}

function goesToBank(step: QuestStep): step is Extract<QuestStep, { kind: 'scanBank' | 'withdraw' | 'deposit' }> {
    return step.kind === 'scanBank' || step.kind === 'withdraw' || step.kind === 'deposit';
}

/** A bank step at whichever bank is nearest, so one bank visit serves every quest of the area. */
export function atNearestBank(step: QuestStep): QuestStep {
    return goesToBank(step) ? { ...step, bank: undefined } : step;
}

const eats = (module: QuestModule): boolean => questFoodRequest(module, null) !== undefined;

/** The items a quest names in its record, and those its module leaves out. */
function questItems(module: QuestModule): string[] {
    return [...module.record.items.map(item => item.name), ...AREA_QUESTS[module.record.id]?.items ?? []];
}

/** Whether a quest lists this item among its own or its tools. */
export function namesItem(module: QuestModule, name: string): boolean {
    // Why: the tools are fragments, and the cook's 'pot' is no claim on a prayer potion, so here a fragment has to be whole words.
    const item = ` ${name.toLowerCase()} `;
    return questItems(module).some(needed => needed.toLowerCase() === name.toLowerCase())
        || (module.tools ?? []).some(tool => item.includes(` ${tool.toLowerCase()} `));
}

/** The module with the names of other quests' items added, for the clean-ups that bank whatever a quest does not name. */
export function withItemsOf(module: QuestModule, others: readonly QuestModule[]): QuestModule {
    if (others.length === 0) return module;
    return { ...module, tools: [...module.tools ?? [], ...others.flatMap(other => [...questItems(other), ...other.tools ?? []])] };
}

// Why: a leg out of a cellar climbs the nearest ladder on its own quest's list, and another quest's list names another cellar.
function leavesFrom(here: Tile, from: QuestModule, to: QuestModule): boolean {
    return !isUnderground(here) || to.hops === undefined || to.hops === from.hops;
}

/** Tiles to a step, by way of its quest's own ladder when one of the two ends lies below; null when no walk reaches it. */
async function walkTo(here: Tile, place: Tile, module: QuestModule): Promise<number | null> {
    const below = isUnderground(here);
    if (below === isUnderground(place)) return walkCost(here, place);
    const [ladder] = (module.hops ?? []).filter(hop => isUnderground(hop.stand) === below)
        .sort((a, b) => bankDistance(here, a.stand) - bankDistance(here, b.stand));
    if (!ladder) return walkCost(here, place);
    // Why: the walk below ground may lead through a door only the quest can open, so there the straight line has to do.
    const [near, far] = below
        ? [bankDistance(here, ladder.stand), await walkCost(ladder.arrive, place)]
        : [await walkCost(here, ladder.stand), bankDistance(ladder.arrive, place)];
    return near === null || far === null ? null : near + far;
}

/** The coins a quest wants in the pack: its float, or the coins its record names when those are more. */
function purseOf(module: QuestModule): number {
    return Math.max(module.coinFloat ?? COIN_FLOAT, module.record.items.find(item => item.name === 'Coins')?.qty ?? 0);
}

/** What one bank visit draws for several quests together: their items, the largest purse and the food of the hungriest. */
export function areaKit(
    quests: readonly QuestModule[],
    started: (module: QuestModule) => boolean,
    inv: Map<string, number>,
    bank: Map<string, number>,
    worn: ReadonlyMap<string, number>,
    food: string | null,
    ids: Parameters<typeof planProvisioning>[4] = {}
): { name: string; qty: number }[] {
    const wanted = new Map<string, QuestItem>();
    for (const module of quests.filter(quest => !started(quest))) {
        const along = (AREA_QUESTS[module.record.id]?.kit ?? []).map(name => ({ name, qty: 1, kind: 'acquirable' as const }));
        for (const item of [...module.record.items, ...along]) {
            const key = item.name.toLowerCase();
            if (key === 'coins') continue;
            wanted.set(key, { ...item, qty: item.qty + (wanted.get(key)?.qty ?? 0) });
        }
    }
    const stock = new Map(bank);
    for (const [name, count] of inv) stock.set(name, (stock.get(name) ?? 0) + count);
    const [meal] = quests.map(module => questFoodRequest(module, food, stock)).filter(request => request !== undefined)
        .sort((a, b) => b.count - a.count);
    return [
        ...planProvisioning([...wanted.values()], inv, bank, worn, ids).withdraw,
        floatWithdraw(inv, bank, 'Coins', Math.max(...quests.map(purseOf))),
        meal ? floatWithdraw(inv, bank, meal.item, meal.count) : null
    ].filter(item => item !== null);
}

/** The food to fetch when a quest that has to eat takes the turn with less than half its ration left; null when the bank has none. */
export function refill(module: QuestModule, inv: ReadonlyMap<string, number>, bank: ReadonlyMap<string, number>, food: string | null, freeSlots: number): { name: string; qty: number } | null {
    const meal = questFoodRequest(module, food, bank);
    const left = [...inv].reduce((sum, [name, count]) => sum + (FOODS.has(name) ? count : 0), 0);
    if (!meal || left >= meal.count / 2) return null;
    const qty = Math.min(meal.count - left, freeSlots, bank.get(meal.item.toLowerCase()) ?? 0);
    return qty > 0 ? { name: meal.item, qty } : null;
}

export interface AreaTurn {
    module: QuestModule;
    step: QuestStep;
    here: Tile;
    freeSlots: number;
    /** What a quest would do next from here, or null when it cannot take a turn. */
    stepOf(module: QuestModule): Promise<QuestStep | null>;
}

/** Works the open quests of one proven combination side by side: after each step the turn goes to the shortest walk. */
export class SameArea {
    private readonly groups: readonly AreaGroup[];
    private group: AreaGroup | undefined;
    /** The running quest, and the quests of its group that can go on, as of this pass. */
    private open: readonly string[] = [];
    /** Quests whose items may be in the pack. */
    private readonly underWay = new Set<string>();
    /** Quests the group's bank visit has drawn for. */
    private readonly stocked = new Set<string>();
    private tookTurn = false;
    private turns = 0;

    constructor(picked: readonly string[]) {
        this.groups = AREA_GROUPS.filter(group => picked.includes(group.id));
    }

    /** Reads what is open around the running quest; false when it has no company, and then it runs as it would alone. */
    enter(id: string, isOpen: (id: string) => boolean): boolean {
        const openIn = (group: AreaGroup): string[] => group.quests.filter(quest => quest === id || isOpen(quest));
        const rows = this.groups.filter(group => group.quests.includes(id)).map(group => ({ group, open: openIn(group) }))
            .filter(row => row.open.length > 1);
        // Why: two chosen combinations may share this quest, and one that is under way is finished before the other begins.
        const row = rows.find(({ group }) => group === this.group) ?? rows.sort((a, b) => b.open.length - a.open.length)[0];
        if (row?.group !== this.group) this.turns = 0;
        this.group = row?.group;
        this.open = row?.open ?? [];
        if (row) this.underWay.add(id);
        return row !== undefined;
    }

    /** Takes over quests an earlier session left half done: the pack holds what they need, or their own steps fetch it again. */
    carryOn(id: string, started: (id: string) => boolean): readonly string[] {
        const begun = this.groups.filter(group => group.quests.includes(id)).flatMap(group => group.quests).filter(started);
        for (const quest of begun) this.underWay.add(quest);
        // Why: a quest that has eaten its food is not open until the bank is read, so it is drawn for then; its things are in the pack all the same.
        const ready = begun.filter(quest => this.open.includes(quest));
        for (const quest of ready) this.stocked.add(quest);
        return ready;
    }

    /** The other open quests whose items may be in the pack. */
    others(id: string): QuestModule[] {
        return this.open.filter(quest => quest !== id && this.underWay.has(quest)).map(quest => defById(quest)!);
    }

    /** Whether an item came with another quest of the group and not with this one; the purse belongs to all of them. */
    isOthers(module: QuestModule, name: string): boolean {
        if (!this.group || AREA_QUESTS[module.record.id]?.bare || name.toLowerCase() === 'coins' || namesItem(module, name)) return false;
        // Why: Goblin Diplomacy lists every food among its tools, and a quest that eats would fetch a ration of its own on top of the shared one.
        if (FOODS.has(name.toLowerCase()) && eats(module)) return false;
        // Why: a finished quest leaves a spade or a pair of shears behind, and Vampire Slayer walks to the bank with whatever it does not know.
        return this.group.quests.some(quest => quest !== module.record.id && this.underWay.has(quest) && namesItem(defById(quest)!, name));
    }

    /** Whether a deposit of this quest leaves the item in the pack: what an open quest still needs, the purse, and the food of a quest that has to eat. */
    keeps(module: QuestModule, name: string): boolean {
        const others = this.others(module.record.id);
        const item = name.toLowerCase();
        return others.length > 0 && (item === 'coins' || (FOODS.has(item) && !eats(module) && others.some(eats))
            || (!namesItem(module, name) && others.some(other => namesItem(other, name))));
    }

    /** The food in the pack, for a quest that shares it; a module knows food by name, and the host names the food of the quest that ran last. */
    ration(id: string, inv: ReadonlyMap<string, number>): string | undefined {
        return this.stocked.has(id) || this.open.includes(id) ? FOOD_OPTIONS.find(name => inv.has(name.toLowerCase())) : undefined;
    }

    /** Whether a quest that takes the turn finds room for its things, a purse and a ration, should none of them be in the pack. */
    hasRoom(id: string, freeSlots: number): boolean {
        return AREA_QUESTS[id]!.slots + COIN_SLOT + (questFoodRequest(defById(id)!, null)?.count ?? 0) <= freeSlots;
    }

    isStocked(id: string): boolean {
        return this.stocked.has(id);
    }

    /** The quests one bank visit draws for: this one, and in the group's order every other that still fits the pack. */
    toStock(id: string, freeSlots: number): QuestModule[] {
        const drawn = [id];
        for (const quest of this.open) {
            if (drawn.includes(quest) || this.stocked.has(quest)) continue;
            if (this.fits([...drawn, quest], freeSlots)) drawn.push(quest);
        }
        return drawn.map(quest => defById(quest)!);
    }

    noteStocked(quests: readonly QuestModule[]): void {
        for (const module of quests) {
            this.stocked.add(module.record.id);
            this.underWay.add(module.record.id);
        }
    }

    /** The quest whose next step saves a walk over the running one's, or null to go on. */
    async nearer({ module, step, here, freeSlots, stepOf }: AreaTurn): Promise<string | null> {
        const id = module.record.id;
        // Why: a quest that took the turn does a step before the next comparison, so the turn cannot pass round with nothing done.
        if (this.tookTurn) {
            this.tookTurn = false;
            return null;
        }
        if (this.turns >= MAX_TURNS) return null;
        const place = stepPlace(step, here);
        if (!place && step.kind !== 'wait') return null;
        const own = place ? await walkTo(here, place, module) : Infinity;
        if (own === null || own <= HERE_TILES) return null;

        const rows: { to: QuestModule; at: Tile; least: number }[] = [];
        for (const quest of this.open) {
            const to = defById(quest)!;
            if (quest === id || !leavesFrom(here, module, to) || !(this.underWay.has(quest) || this.fits([quest], freeSlots))) continue;
            const next = await stepOf(to);
            const at = next && stepPlace(next, here);
            if (at) rows.push({ to, at, least: isUnderground(here) === isUnderground(at) ? bankDistance(here, at) : 0 });
        }
        let best: string | null = null;
        let limit = own - WORTH_TILES;
        for (const { to, at, least } of rows.sort((a, b) => a.least - b.least)) {
            // Why: no walk is shorter than its straight line, so the paths that cannot win are never asked for.
            if (least >= limit) continue;
            const walk = await walkTo(here, at, to);
            if (walk !== null && walk < limit) {
                best = to.record.id;
                limit = walk;
            }
        }
        if (best) {
            this.tookTurn = true;
            this.turns++;
        }
        return best;
    }

    /** The quest to go on with once the running one is finished or parked: the one that has a step from here, then one under way. */
    resume(isOpen: (id: string) => boolean, onward: string | null = null): string | null {
        const ids = this.group?.quests.filter(isOpen) ?? [];
        return ids.find(id => id === onward) ?? ids.find(id => this.underWay.has(id)) ?? ids[0] ?? null;
    }

    /** The quests under way that have a way out of where this one finished, so the walk back to a bank can be saved. */
    onward(done: QuestModule, here: Tile): QuestModule[] {
        return done.exit && isUnderground(here) ? [] : this.others(done.record.id).filter(module => leavesFrom(here, done, module));
    }

    /** A death took the pack, so every quest under way is drawn for again; returns them. */
    packLost(): string[] {
        const lost = [...this.underWay];
        this.underWay.clear();
        this.stocked.clear();
        this.tookTurn = false;
        return lost;
    }

    private fits(joining: readonly string[], freeSlots: number): boolean {
        const held = this.open.filter(quest => this.underWay.has(quest) && !joining.includes(quest));
        const slots = (ids: readonly string[]): number => ids.reduce((sum, quest) => sum + AREA_QUESTS[quest]!.slots, 0);
        const food = Math.max(...[...held, ...joining].map(quest => questFoodRequest(defById(quest)!, null)?.count ?? 0));
        return slots(joining) <= freeSlots && slots(held) + slots(joining) + COIN_SLOT + food <= PACK_SLOTS;
    }
}
