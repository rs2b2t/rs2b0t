// docs/reference/quest-death-guard.md#before-a-fight
import { itemName } from '../../../../data/itemName.js';
import { UNTRADEABLE_IDS } from '../../../../data/untradeable.js';
import type Tile from '../../../../geometry/Tile.js';
import { decisionKey } from './bankedDraw.js';
import { COIN_FLOAT } from './provisioning.js';
import { UNBANKABLE_IDS } from './room.js';
import { cachedBankId, heldId } from './snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from './types.js';

const COINS_ID = 995;

/** Coins a fight leaves in the purse, for a gate or a boat on the way there. */
export const FIGHT_PURSE = 200;

/** Tiles by air to a bank that is worth stopping at before a fight. */
export const STASH_BANK_TILES = 64;

/** The kit label of the draw that gives a stash back. */
export const STASH_KIT = 'back from before the fight';

const UNTRADEABLE: ReadonlySet<number> = new Set(UNTRADEABLE_IDS);

/** Steps that ready an account for the fight still ahead of it. */
const READYING: ReadonlySet<QuestStep['kind']> = new Set(['scanBank', 'withdraw', 'deposit', 'equip', 'buy', 'wait']);

export interface StashedItem { name: string; id: number; qty: number }

interface FightStash {
    /** Pack ids that stay with the account. */
    keepIds: readonly number[];
    /** Coins to take back out after the deposit. */
    purse: number;
    /** What lies in the bank until the fight is over. */
    items: readonly StashedItem[];
}

function isFight(step: QuestStep): boolean {
    return step.kind === 'fight' || (step.kind === 'custom' && step.fight === true);
}

/** The snapshot as it would be with some ids banked, by id and by name. */
function withBanked(snap: QuestSnapshot, ids: ReadonlySet<number>): QuestSnapshot {
    const [inv, invIds] = [new Map(snap.inv), new Map(snap.invIds)];
    const [bank, bankIds] = [new Map(snap.bank), new Map(snap.bankIds)];
    let coins = 0;
    for (const id of ids) {
        const count = invIds.get(id) ?? 0;
        const name = itemName(id).toLowerCase();
        invIds.delete(id);
        bankIds.set(id, (bankIds.get(id) ?? 0) + count);
        const left = (inv.get(name) ?? 0) - count;
        if (left > 0) inv.set(name, left);
        else inv.delete(name);
        bank.set(name, (bank.get(name) ?? 0) + count);
        if (id === COINS_ID) coins = count;
    }
    return { ...snap, inv, invIds, bank, bankIds, bankCoins: snap.bankCoins + coins };
}

/**
 * What to bank before a fight: coins above the float and one-of-a-kind items the quest would fight without all the same.
 * Why: a death keeps three items and drops the rest for two minutes, and a coin stack never counts as one of the three.
 */
export function fightStash(module: QuestModule, snap: QuestSnapshot, step: QuestStep): FightStash | null {
    if (!isFight(step) || !snap.bankKnown || !snap.invIds) return null;
    const needed = step.kind === 'custom' ? step.needIds : undefined;
    const decided = decisionKey(step);
    const oneOff = (id: number): boolean => (UNTRADEABLE.has(id) || module.toolIds?.includes(id) === true) && !UNBANKABLE_IDS.has(id);
    const rich = heldId(snap, COINS_ID) > COIN_FLOAT;
    const idle = new Set<number>();
    for (const id of snap.invIds.keys()) {
        if (needed?.includes(id) || !(id === COINS_ID ? rich : oneOff(id))) continue;
        idle.add(id);
        if (decisionKey(module.decide(withBanked(snap, idle))) !== decided) idle.delete(id);
    }
    if (idle.size === 0) return null;
    const purse = idle.has(COINS_ID) ? FIGHT_PURSE : 0;
    return {
        keepIds: [...snap.invIds.keys()].filter(id => !idle.has(id)),
        purse,
        items: [...idle].map(id => ({ name: itemName(id) || `obj ${id}`, id, qty: heldId(snap, id) - (id === COINS_ID ? purse : 0) }))
    };
}

/** Whether a fight is still to come, so what was banked for it stays where it is. */
export function fightAhead(step: QuestStep): boolean {
    return isFight(step) || READYING.has(step.kind);
}

/** The draw of what a stash still owes the pack, as far as there is room; null when it owes nothing. */
export function stashBack(snap: QuestSnapshot, stash: readonly StashedItem[], bank?: Tile): QuestStep | null {
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const items = stash.filter(({ id }) => id === COINS_ID || heldId(snap, id) === 0)
        .map(item => ({ ...item, qty: Math.min(item.qty, cachedBankId(snap, item.id)) }))
        .filter(item => item.qty > 0)
        .slice(0, snap.freeSlots);
    return items.length > 0 ? { kind: 'withdraw', kit: STASH_KIT, items, bank } : null;
}
