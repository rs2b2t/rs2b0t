import { questPickaxes } from '../../pickaxe.js';
// docs/reference/quest-provisioning.md
import { planItemFromBank } from '../../engine/provisioning.js';
import { blockedStep, customStep, needCoins } from '../../engine/questSteps.js';
import { driveDialog, gotoNpc, talkStrict, type NpcStop } from '../../exec/primitives.js';
import type Tile from '../../../../../geometry/Tile.js';
import { Inventory, type InvItem } from '../../../../inventory/Inventory.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests, type QuestStatus } from '../../../../ui/questlog/Quests.js';
import { cachedBankId as banked, heldId as held, inventoryAndBankCount as owned } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { PA_ITEM, type PrinceItem } from './areas.js';

export { banked, held, owned };

/** Below this the purse is topped up; above it, no purchase forces a bank trip. */
export const PURSE_FLOOR = 150;
export const PURSE_TOP = 1000;

export function heldItem(id: number): InvItem | null {
    return Inventory.items().find(item => item.id === id) ?? null;
}

export function scanBank(): QuestStep {
    return { kind: 'scanBank' };
}

/** No `bank`, so openBankLeg uses the nearest branch to wherever the route has reached. */
export function withdrawFrom(items: { name: string; id: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items };
}

/** Pack, then bank, then nothing, for anything the caller makes itself. */
export function fromBank(snap: QuestSnapshot, item: PrinceItem, qty = 1): QuestStep | null {
    const plan = planItemFromBank(snap, item, qty);
    if (plan === 'scanBank') return scanBank();
    return plan ? withdrawFrom([plan]) : null;
}

export function buyItem(
    snap: QuestSnapshot,
    item: PrinceItem,
    qty: number,
    shop: { npc: string; anchor: Tile },
    unitGp: number
): QuestStep | null {
    const short = qty - held(snap, item.id);
    if (short <= 0) {
        return null;
    }
    return fromBank(snap, item, qty) ?? { kind: 'buy', item: item.name, qty: short, shop, estGp: short * unitGp };
}

export function grabItem(snap: QuestSnapshot, item: PrinceItem, anchor: Tile): QuestStep | null {
    if (held(snap, item.id) > 0) {
        return null;
    }
    return fromBank(snap, item, 1) ?? { kind: 'grabGround', item: item.name, anchor, waitIfMissing: true };
}

/** The gate into Al Kharid, which the first steps of the quest are behind. */
const TOLL_GP = 10;

export function sourceCoins(snap: QuestSnapshot, floor: number, top: number): QuestStep | null {
    const purse = held(snap, PA_ITEM.COINS.id);
    if (purse >= floor) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const available = banked(snap, PA_ITEM.COINS.id);
    if (available <= 0) {
        if (purse >= TOLL_GP) {
            return null;
        }
        return needCoins(floor, 'no coins in the bank for shops, dialogue purchases and the toll gate');
    }
    return withdrawFrom([{ name: PA_ITEM.COINS.name, id: PA_ITEM.COINS.id, qty: Math.min(top - purse, available) }]);
}

// Why: ned.rs2 sends anyone Dragon Slayer has hired him for, before its ship sails, to ned_dragon_slayer_hired: "Hello there lad." and the voyage menu, with no rope and no wool talk.
// Why: neither %dragon_ned_hired nor the Dragon Slayer stage is client-readable, so his menu is the evidence.

/** How long Ned is left alone once he answers with the voyage menu. */
export const NED_VOYAGE_WAIT_MS = 45 * 60_000;

const VOYAGE_OPTION = 'so are you going to take me to crandor';
const VOYAGE_EXIT = 'So are you still up to sailing this ship?';

/** When Ned last answered with the voyage menu. */
let nedVoyageSeenAt: number | null = null;

/** True for the menu Ned shows while hired for Dragon Slayer's voyage. */
export function isNedVoyageMenu(options: readonly string[]): boolean {
    return options.some(option => option.toLowerCase().includes(VOYAGE_OPTION));
}

/** True while Ned is left alone: he showed the voyage menu within the wait and Dragon Slayer is not finished. */
export function nedOnVoyage(seenAt: number | null, now: number, dragonSlayer: QuestStatus): boolean {
    return seenAt !== null && dragonSlayer !== 'complete' && now - seenAt < NED_VOYAGE_WAIT_MS;
}

async function askNed(stop: NpcStop, log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(stop, [], log))) {
        return false;
    }
    if (await talkStrict(stop.npc, stop.prefer, log)) {
        // Picks up a page that comes back after a lull, as the plain talk step did.
        return driveDialog(stop.prefer, log, stop.gapMs);
    }
    if (!isNedVoyageMenu(ChatDialog.options())) {
        return false;
    }
    nedVoyageSeenAt = Date.now();
    log('Ned answered with the Dragon Slayer voyage menu: he makes no rope or wig until that ship sails');
    await driveDialog([VOYAGE_EXIT], log);
    return false;
}

/** Ned's rope or wig talk, held back while Dragon Slayer has him hired for its voyage. */
export function nedStep(stop: NpcStop, what: string): QuestStep {
    if (nedOnVoyage(nedVoyageSeenAt, Date.now(), Quests.status('Dragon Slayer'))) {
        return blockedStep(`Ned is hired for the Dragon Slayer voyage to Crandor and makes no ${what} until that ship sails; sail to Crandor in Dragon Slayer first, or bank a ${what}`);
    }
    return customStep(`ask Ned for a ${what}`, log => askNed(stop, log));
}

export function hasAnyPickaxe(snap: QuestSnapshot): boolean {
    return questPickaxes.some(p => held(snap, p.id) > 0 || !!snap.wornIds?.has(p.id));
}
