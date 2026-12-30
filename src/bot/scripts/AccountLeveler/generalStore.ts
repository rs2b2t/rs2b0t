import { bankShortfall } from '../../api/ai/quests/engine/recovery.js';
import { Bank } from '../../api/bank/Bank.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { liveCatalog } from '../../api/market/catalog.js';
import { Shop } from '../../api/shop/Shop.js';
import { AMULETS } from '../../data/amulets.js';
import Tile from '../../geometry/Tile.js';
import { stringPlanFor } from '../BankFletcher/BankFletcherLogic.js';
import { dumpables } from '../JiveMarketDumper/logic.js';
import { withdrawPile } from '../JiveMarketDumper/withdrawal.js';
import type { SupplyPort } from './supplies.js';
import type { Requirement } from './types.js';

export const GENERAL_STORE = 'general-store';

const stores = [
    { tile: new Tile(3209, 3247) }, { tile: new Tile(3218, 3415) }, { tile: new Tile(3316, 3184) },
    { tile: new Tile(2957, 3386) }, { tile: new Tile(3080, 3511) },
    { tile: new Tile(2613, 3294), keeper: 'Aemad', assistant: 'Kortan' }
];

const junk = new Set([
    1635, 1654, AMULETS[0].unstrung, AMULETS[0].strung,
    ...['Logs', 'Oak logs', 'Willow logs', 'Maple logs'].flatMap(material =>
        ['String short bow', 'String long bow'].map(product => stringPlanFor(product, material)!.unstrungId))
]);

export function isJunkNote(id: number): boolean {
    const base = liveCatalog().unnotedOf.get(id);
    return base !== undefined && junk.has(base);
}

export function junkPile(keep: Requirement[]) {
    const rows = Bank.items().filter(row => junk.has(row.id) && row.count > 0);
    if (!rows.length) return [];
    return dumpables(rows, liveCatalog()).filter(row => row.notedId !== null && !keep.some(need =>
        need.id !== undefined ? need.id === row.id : need.item.toLowerCase() === row.name.toLowerCase()));
}

export async function sellBankJunk(port: SupplyPort, here: Tile, keep: Requirement[]): Promise<boolean> {
    if (!(await Bank.backpackReady())) return false;
    const pack = Inventory.items();
    if (pack.length) {
        const ids = Bank.items().map(row => row.id);
        if (bankShortfall(ids, pack)) {
            const catalog = liveCatalog();
            await Bank.depositAllMatching((_, id) => ids.includes(catalog.unnotedOf.get(id) ?? id), port.log, 5, { stopOnStall: true });
        } else {
            await port.deposit({ retryClosedBank: true });
        }
    }
    const slots = Inventory.free() - Number(!Inventory.count('Coins'));
    const pile = junkPile(keep).slice(0, Math.max(0, slots));
    if (!pile.length || !await withdrawPile(pile)) return false;
    const store = stores.reduce((a, b) => here.distanceTo(a.tile) <= here.distanceTo(b.tile) ? a : b);
    if (!await port.closeBank(store.tile, keep) || !await port.walk(store.tile)) return false;
    if (!await port.shop(store.keeper ?? 'Shop keeper') && !await port.shop(store.assistant ?? 'Shop assistant')) return false;
    try {
        const before = Inventory.count('Coins');
        let total = 0;
        for (const row of pile) {
            let remaining = row.count;
            while (remaining > 0 && !EventSignal.pending()) {
                const sold = await Shop.sell(row.name, Math.min(500, remaining), item => item.id === row.notedId);
                if (!sold) break;
                total += sold;
                remaining -= sold;
                Execution.noteProgress();
            }
        }
        port.log(`Sold ${total} items to the general store for ${Inventory.count('Coins') - before} GP`);
        return total === pile.reduce((sum, row) => sum + row.count, 0);
    } finally {
        await port.closeShop();
    }
}
