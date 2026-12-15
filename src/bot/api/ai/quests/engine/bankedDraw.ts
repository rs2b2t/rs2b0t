// docs/reference/quest-kits-and-room.md#banked-draws
import { ITEMS_BY_ID } from '../../../../data/itemIndex.js';
import type { QuestModule, QuestSnapshot, QuestStep } from './types.js';

/** How many times one run draws the same item back before it leaves it banked. */
export const BANKED_DRAW_CAP = 2;

/** The kit label of the engine's own draw, so the engine can count what it drew. */
export const BANKED_DRAW_KIT = 'banked quest items';

const COINS_ID = 995;
const RUNE_IDS = { first: 554, last: 566 };

function nameOf(id: number): string {
    return ITEMS_BY_ID.get(id)?.name ?? '';
}

function same(a: string | undefined, b: string): boolean {
    return a !== undefined && b !== '' && a.toLowerCase() === b.toLowerCase();
}

/** What a step names as needed in the pack: the item it uses or equips, and a custom step's `needIds`. */
function stepNeeds(step: QuestStep, toolIds: readonly number[], names: (id: number) => string): number[] {
    if (step.kind === 'custom') return [...step.needIds ?? []];
    if (step.kind === 'useOn' || step.kind === 'equip') return toolIds.filter(id => same(step.item, names(id)));
    return [];
}

/** Why: a decision that changes only to bank or drop the item again gains nothing from drawing it. */
function banksIt(step: QuestStep, id: number, name: string): boolean {
    if (step.kind !== 'deposit') return false;
    return !(step.keepIds ?? []).includes(id) && !step.keep.some(keep => name !== '' && (step.exactKeep
        ? same(keep, name) : name.toLowerCase().includes(keep.toLowerCase())));
}

function tileKey(tile: { x: number; z: number; level: number } | undefined): string {
    return tile ? `${tile.x},${tile.z},${tile.level}` : '';
}

/**
 * What tells two decisions apart: the kind and what the step acts on.
 * Why: a custom step's name may print the pack, so only a wait's reason counts, as it is all there is to the decision.
 */
export function decisionKey(step: QuestStep): string {
    switch (step.kind) {
        case 'talk': return `talk|${step.stop.npc}|${tileKey(step.stop.anchor)}`;
        case 'grabGround': return `grab|${step.item}|${tileKey(step.anchor)}`;
        case 'pickLoc': return `pick|${step.loc}|${step.op}|${step.item}|${tileKey(step.anchor)}`;
        case 'interactLoc': return `loc|${step.loc}|${step.op}|${tileKey(step.anchor)}`;
        case 'useOn': return `use|${step.item}|${step.targetKind}|${step.target}|${tileKey(step.anchor)}`;
        case 'fight': return `fight|${step.npcId ?? step.npc}|${tileKey(step.anchor)}`;
        case 'equip': return `equip|${step.item}`;
        case 'scanBank': return 'scanBank';
        case 'withdraw': return `withdraw|${step.items.map(item => `${item.id ?? item.name}x${item.qty}`).join(',')}`;
        case 'deposit': return `deposit|${step.keep.join(',')}|${(step.keepIds ?? []).join(',')}`;
        case 'mineRock': return `mine|${step.rock}|${step.item}|${step.qty}`;
        case 'buy': return `buy|${step.item}|${step.qty}|${step.shop.npc}`;
        case 'custom': return `custom|${step.name}`;
        case 'wait': return `wait|${step.reason}`;
        case 'done': return 'done';
    }
}

/** The snapshot with one copy of `id` moved from the bank to the pack, by id and by name; free slots are left as they were. */
export function withOneDrawn(snap: QuestSnapshot, id: number, name: string): QuestSnapshot {
    const invIds = new Map(snap.invIds ?? []);
    invIds.set(id, (invIds.get(id) ?? 0) + 1);
    const bankIds = new Map(snap.bankIds ?? []);
    const left = (bankIds.get(id) ?? 0) - 1;
    if (left > 0) bankIds.set(id, left);
    else bankIds.delete(id);
    const inv = new Map(snap.inv);
    const bank = new Map(snap.bank ?? []);
    const key = name.toLowerCase();
    if (key !== '') {
        inv.set(key, (inv.get(key) ?? 0) + 1);
        const banked = (bank.get(key) ?? 0) - 1;
        if (banked > 0) bank.set(key, banked);
        else bank.delete(key);
    }
    return { ...snap, inv, invIds, bank, bankIds };
}

export interface BankedDrawOptions {
    /** True for an id this run has already drawn `BANKED_DRAW_CAP` times. */
    skip?: (id: number) => boolean;
    /** Extra food names the host eats, left in the bank like the module's own foods. */
    foods?: readonly string[];
    names?: (id: number) => string;
}

/**
 * Draws one copy of each of the quest's own banked items the decided step needs, or that changes the decision when held.
 * Why: a new quest banks the pack to nothing, so the next quest underway finds its key or seal in the bank and fetches it again or parks.
 */
export function drawBankedQuestItems(
    module: QuestModule,
    snap: QuestSnapshot,
    decided: QuestStep,
    options: BankedDrawOptions = {}
): Extract<QuestStep, { kind: 'withdraw' }> | null {
    const toolIds = module.toolIds ?? [];
    if (toolIds.length === 0 || !snap.bankKnown) return null;
    if (decided.kind === 'done' || decided.kind === 'deposit' || decided.kind === 'withdraw' || decided.kind === 'scanBank') return null;
    const names = options.names ?? nameOf;
    const foods = new Set([...module.sustain?.foods ?? [], ...options.foods ?? []].map(food => food.toLowerCase()));
    const spent = new Set(module.spent?.(snap) ?? []);
    // Why: coins, runes and food are stock a kit counts out, not quest state.
    const stock = (id: number): boolean => id === COINS_ID || (id >= RUNE_IDS.first && id <= RUNE_IDS.last) || foods.has(names(id).toLowerCase());
    const banked = (id: number): boolean => id > 0 && !stock(id) && !spent.has(id) && (snap.invIds?.get(id) ?? 0) === 0
        && !snap.wornIds?.has(id) && (snap.bankIds?.get(id) ?? 0) > 0 && !options.skip?.(id);

    const want = new Set(stepNeeds(decided, toolIds, names).filter(banked));
    // Why: each candidate is tried with the ones already wanted drawn, so of two banked alternate pickaxes only the first is taken.
    let current = snap;
    let base = decisionKey(decided);
    for (const id of toolIds) {
        if (want.has(id) || !banked(id)) continue;
        const trial = withOneDrawn(current, id, names(id));
        const alt = module.decide(trial);
        if (decisionKey(alt) === base || banksIt(alt, id, names(id))) continue;
        want.add(id);
        current = trial;
        base = decisionKey(alt);
    }
    if (want.size === 0) return null;
    const items = [...want].sort((a, b) => a - b).map(id => ({ name: names(id) || `obj ${id}`, id, qty: 1 }));
    return { kind: 'withdraw', kit: BANKED_DRAW_KIT, items };
}
