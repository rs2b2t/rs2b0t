import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import { STAFF_RUNES } from '../../../../../data/spelldb.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { readyStrikes } from '../../strikeCombat.js';

export const RUNE = { FIRE: 554, AIR: 556, MIND: 558, LAW: 563 } as const;

const NAMES: Record<number, string> = {
    [RUNE.FIRE]: 'Fire rune', [RUNE.AIR]: 'Air rune', [RUNE.MIND]: 'Mind rune', [RUNE.LAW]: 'Law rune'
};
const BETTY = { npc: 'Betty', anchor: new Tile(3012, 3259, 0) };
/** What a rune is reckoned at on her shelf, whose price rises as it empties. */
const RUNE_GP = 8;

export type Runes = readonly { id: number; qty: number }[];

/** What of `runes` the worn things, named in lower case, leave to pay. */
export function unpaid(runes: Runes, worn: ReadonlySet<string>): Runes {
    const paid = new Set(Object.entries(STAFF_RUNES).filter(([staff]) => worn.has(staff.toLowerCase())).flatMap(([, names]) => names));
    return runes.filter(r => !paid.has(NAMES[r.id]));
}

export const holdsRunes = (snap: QuestSnapshot, runes: Runes): boolean =>
    unpaid(runes, snap.worn).every(r => heldId(snap, r.id) >= r.qty);

/** Brings the runes to the pack, from the bank first and then from Betty in Port Sarim; null when they are held or cannot be had with `purse` coins left over. */
export function fetchRunes(snap: QuestSnapshot, runes: Runes, purse: number): QuestStep | null {
    const short = unpaid(runes, snap.worn).map(r => ({ id: r.id, qty: r.qty - heldId(snap, r.id) })).filter(r => r.qty > 0);
    if (short.length === 0 || short.filter(r => heldId(snap, r.id) === 0).length > (snap.freeSlots ?? 28)) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    const toBuy = short.map(r => ({ id: r.id, qty: r.qty - bankedId(snap, r.id) })).filter(r => r.qty > 0);
    const cost = toBuy.reduce((sum, r) => sum + r.qty * RUNE_GP, 0);
    // Betty sells no law runes.
    if (toBuy.some(r => r.id === RUNE.LAW) || (cost > 0 && (snap.inv.get('coins') ?? 0) + snap.bankCoins < purse + cost)) {
        return null;
    }
    const banked = short.map(r => ({ name: NAMES[r.id], qty: Math.min(r.qty, bankedId(snap, r.id)), id: r.id })).filter(r => r.qty > 0);
    if (banked.length > 0) {
        return { kind: 'withdraw', items: banked };
    }
    const next = toBuy[0];
    return { kind: 'buy', item: NAMES[next.id], qty: next.qty, shop: BETTY, estGp: next.qty * RUNE_GP };
}

/** Takes off what spoils a spell's aim, runs `cast`, and puts the same things back on. */
export async function unarmoured(cast: () => Promise<boolean>, log: (m: string) => void): Promise<boolean> {
    const worn = Equipment.items().flatMap(item => (item.name ? [item.name] : []));
    const retaliates = Game.autoRetaliateOn();
    try {
        return await readyStrikes(log) && await cast();
    } finally {
        if (retaliates) {
            Game.setAutoRetaliate(true);
        }
        for (const name of worn) {
            if (!Equipment.contains(name)) {
                await Equipment.equip(name);
            }
        }
    }
}
