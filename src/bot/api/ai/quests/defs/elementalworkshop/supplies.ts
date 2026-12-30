import { QUEST_RATIONS } from '../../food.js';
import { questPickaxe } from '../../pickaxe.js';
import { planItemFromBank } from '../../engine/provisioning.js';
import { prepareItem, waitStep } from '../../engine/questSteps.js';
import { UNBANKABLE_IDS } from '../../engine/room.js';
import {
    cachedBankId as banked,
    heldId as held,
    heldName,
    inventoryAndBankCount as owned
} from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { itemName } from '../../../../../data/itemName.js';
import { meleeKit } from '../../kit.js';
import { STRIKE_RUNES } from '../../strike.js';
import { EW_ITEM, COAL_ROCKS, PICKAXES, PICKAXE_SPAWN, SEERS_BANK, type EwItem } from './areas.js';
import { rockSupplies } from './rockElemental.js';
import { MELEE_WEAPONS, bestBanked, packWeapon } from '../../weapons.js';

export { banked, held, heldName, owned };

export const COAL_NEED = 4;
const THREAD_NEED = 1;

export function hasPickaxe(snap: QuestSnapshot): boolean {
    return !!bestHeldPickaxe(snap);
}

export function isSlashWeaponName(name: string | null): boolean {
    return /(?:scimitar|sword|dagger(?:\(p\))?|battleaxe)$/i.test(name ?? '');
}

export function isSlashName(name: string | null): boolean {
    return name?.toLowerCase() === 'knife' || isSlashWeaponName(name);
}

// Why: the book spine accepts a knife or any slash weapon, as the server checks slashattack_anim.
// Why: `useOn` needs a pack item, so worn blades come off first (see slashBookForKey) or a knife is withdrawn.

/** True when the pack holds something that can slash the book open. */
export function hasHeldSlashTool(snap: QuestSnapshot): boolean {
    if (held(snap, EW_ITEM.KNIFE.id) > 0) {
        return true;
    }
    if (packWeapon(snap) !== null) {
        return true;
    }
    for (const name of snap.inv.keys()) {
        if (isSlashName(name)) {
            return true;
        }
    }
    return false;
}

export function bestHeldPickaxe(snap: QuestSnapshot): EwItem | null {
    return questPickaxe(snap, { carriedOnly: true });
}

export function bestBankPickaxe(snap: QuestSnapshot): EwItem | null {
    const pick = questPickaxe(snap);
    return pick?.carried ? null : pick;
}

export function bestBankWeapon(snap: QuestSnapshot): EwItem | null {
    return bestBanked(snap);
}

export function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: SEERS_BANK };
}

export function withdraw(items: { name: string; qty: number; id?: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: SEERS_BANK };
}

export function fromBank(snap: QuestSnapshot, item: EwItem, qty = 1): QuestStep | null {
    const plan = planItemFromBank(snap, item, qty);
    if (plan === 'scanBank') return scanBank();
    return plan ? withdraw([plan]) : null;
}

function keepNamesForEntry(snap: QuestSnapshot): string[] {
    return [
        'battered book', 'battered key', 'knife', 'hammer', 'needle', 'thread', 'leather',
        'coal', 'bronze pickaxe', 'iron pickaxe', 'steel pickaxe', 'mithril pickaxe',
        'adamant pickaxe', 'rune pickaxe', 'elemental ore', 'elemental metal', 'elemental shield',
        'a stone bowl', 'coins', ...QUEST_RATIONS.map(name => name.toLowerCase()), ...STRIKE_RUNES,
        ...[...MELEE_WEAPONS, ...meleeKit(snap)].map(({ name }) => name.toLowerCase()),
        ...Array.from(UNBANKABLE_IDS, id => itemName(id).toLowerCase())
    ];
}

function gatherCoal(snap: QuestSnapshot): QuestStep | null {
    const short = COAL_NEED - held(snap, EW_ITEM.COAL.id);
    const inBank = banked(snap, EW_ITEM.COAL.id);
    if (short <= inBank) return null;

    const mining = snap.mining ?? 1;
    const best = questPickaxe(snap, { mining });

    if ((snap.freeSlots ?? 28) < short + (best?.carried ? 0 : 1)) {
        const keep = [EW_ITEM.BATTERED_BOOK, EW_ITEM.BATTERED_KEY, EW_ITEM.ELEMENTAL_ORE,
            EW_ITEM.ELEMENTAL_METAL, EW_ITEM.ELEMENTAL_SHIELD, EW_ITEM.COAL, ...(best?.carried ? [best] : [])];
        const keepIds = [...UNBANKABLE_IDS, ...keep.map(item => item.id)];
        return { kind: 'deposit', keep: keep.map(item => item.name), keepIds, bank: SEERS_BANK, exactKeep: true };
    }
    if (inBank > 0) return withdraw([{ ...EW_ITEM.COAL, qty: Math.min(short, inBank) }]);
    if (mining < 30) return waitStep(`need Mining 30 to mine Coal, or ${short} Coal in the bank`);
    if (!best?.carried) {
        return best
            ? withdraw([{ name: best.name, id: best.id, qty: 1 }])
            : { kind: 'grabGround', item: 'Bronze pickaxe', anchor: PICKAXE_SPAWN, waitIfMissing: true };
    }
    return { kind: 'mineRock', rock: 'Coal', item: EW_ITEM.COAL.name, qty: short, anchor: COAL_ROCKS };
}

/** Tools and materials needed before committing to the spiral stairs, and last what the Earth elemental takes. Bank first: scan, deposit junk, withdraw the missing kit. */
export function surfaceLoadout(snap: QuestSnapshot, needBellowsFix: boolean, needSmelt: boolean): QuestStep | null {
    if (!snap.bankKnown) {
        return scanBank();
    }
    if (needSmelt) {
        const coal = gatherCoal(snap);
        if (coal) return coal;
    }

    // Drop junk before packing so a full pack of misc loot cannot block withdraws.
    // Entry kit can need ~12 free slots (tools and coal).
    const keep = keepNamesForEntry(snap);
    const hasJunk = [...snap.inv.keys()].some(n => !keep.includes(n.toLowerCase()));
    const free = snap.freeSlots ?? 28;
    if (hasJunk && free < 12) {
        return {
            kind: 'deposit',
            keep,
            keepIds: workshopKeepIds(snap),
            bank: SEERS_BANK,
            exactKeep: true
        };
    }

    const needed: { name: string; qty: number; id?: number }[] = [];

    const pushMissing = (item: EwItem, qty: number): void => {
        const short = qty - held(snap, item.id);
        if (short <= 0) {
            return;
        }
        const inBank = banked(snap, item.id);
        if (inBank > 0) {
            needed.push({ name: item.name, id: item.id, qty: Math.min(short, inBank) });
        }
    };

    // Quest keys/book if re-entering mid-run.
    pushMissing(EW_ITEM.BATTERED_BOOK, 1);
    pushMissing(EW_ITEM.BATTERED_KEY, 1);

    if (needSmelt) {
        const pick = bestBankPickaxe(snap);
        if (pick) {
            needed.push({ name: pick.name, id: pick.id, qty: 1 });
        }
    }

    if (held(snap, EW_ITEM.HAMMER.id) === 0) {
        pushMissing(EW_ITEM.HAMMER, 1);
    }

    if (needSmelt && held(snap, EW_ITEM.COAL.id) < COAL_NEED) {
        const short = COAL_NEED - held(snap, EW_ITEM.COAL.id);
        const inBank = banked(snap, EW_ITEM.COAL.id);
        if (inBank > 0) {
            needed.push({ name: EW_ITEM.COAL.name, id: EW_ITEM.COAL.id, qty: Math.min(short, inBank) });
        }
    }

    if (needBellowsFix) {
        if (held(snap, EW_ITEM.THREAD.id) < THREAD_NEED) {
            pushMissing(EW_ITEM.THREAD, THREAD_NEED);
        }
        // Leather/needle: bank preferred; crates inside workshop are the fallback in decide().
        pushMissing(EW_ITEM.LEATHER, 1);
        pushMissing(EW_ITEM.NEEDLE, 1);
    }

    if (needed.length > 0) {
        // If the batch cannot fit, deposit junk first even when freeSlots looked "ok".
        if (hasJunk && free < needed.length) {
            return {
                kind: 'deposit',
                keep,
                keepIds: workshopKeepIds(snap),
                bank: SEERS_BANK,
                exactKeep: true
            };
        }
        return withdraw(needed);
    }

    if (needSmelt && !hasPickaxe(snap) && !bestBankPickaxe(snap)) {
        return { kind: 'grabGround', item: 'Bronze pickaxe', anchor: PICKAXE_SPAWN, waitIfMissing: true };
    }
    if (held(snap, EW_ITEM.HAMMER.id) === 0 && banked(snap, EW_ITEM.HAMMER.id) === 0) {
        return prepareItem(EW_ITEM.HAMMER.name);
    }
    if (needBellowsFix && held(snap, EW_ITEM.THREAD.id) < THREAD_NEED && banked(snap, EW_ITEM.THREAD.id) === 0) {
        return prepareItem(EW_ITEM.THREAD.name, THREAD_NEED);
    }
    return needSmelt && held(snap, EW_ITEM.ELEMENTAL_ORE.id) === 0 ? rockSupplies(snap, keep) : null;
}

function workshopKeepIds(snap: QuestSnapshot): number[] {
    const ids = [
        ...UNBANKABLE_IDS,
        EW_ITEM.BATTERED_BOOK.id,
        EW_ITEM.BATTERED_KEY.id,
        EW_ITEM.STONE_BOWL.id,
        EW_ITEM.STONE_BOWL_FULL.id,
        EW_ITEM.ELEMENTAL_ORE.id,
        EW_ITEM.ELEMENTAL_METAL.id,
        EW_ITEM.ELEMENTAL_SHIELD.id,
        EW_ITEM.KNIFE.id,
        EW_ITEM.NEEDLE.id,
        EW_ITEM.THREAD.id,
        EW_ITEM.LEATHER.id,
        EW_ITEM.COAL.id,
        EW_ITEM.HAMMER.id,
        EW_ITEM.COINS.id,
        ...PICKAXES.map(p => p.id),
        ...MELEE_WEAPONS.map(w => w.id)
    ];
    void snap;
    return ids;
}
