import { SUPERANTI } from '../../api/ai/clues/hardClueKit.js';
import { Bank } from '../../api/bank/Bank.js';
import type { PotionPlan } from '../../api/combat/boostPotions.js';
import { ITEMS_BY_NAME } from '../../data/itemIndex.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { liveCatalog } from '../../api/market/catalog.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { dragonArmourTrip } from '../../runtime/WorldSwitch.js';
import { buyMarketItem } from '../AccountLeveler/market.js';
import { marketLotSize } from '../AccountLeveler/marketLots.js';
import { shoppingReserve } from '../AccountLeveler/offers.js';

interface Piece { id: number; name: string; plain?: boolean }
type StockResult = { status: 'ready' } | { status: 'failed'; reason: string; unavailable?: boolean };
class MarketUnavailable extends Error {}
type Log = (message: string) => void;
const COINS = 995;

async function openBank(log?: Log, afterOrder = false): Promise<void> {
    if (dragonArmourTrip.world() !== 1) throw new Error('Seers shopping requires World 1');
    if (!(await Bank.openNearest('Bank booth', 'Use-quickly', log)) || !(await Bank.waitReady()) || !(await Bank.backpackReady())) {
        const reason = 'Could not read the bank and backpack at Seers';
        throw afterOrder ? new Error(reason) : new MarketUnavailable(reason);
    }
}

async function makeRoom(): Promise<void> {
    if (Inventory.free() > 0) return;
    for (const item of Inventory.items()) {
        if (!Bank.isOpen()) break;
        if (await Bank.depositXById(item.id, item.count) && Inventory.free() > 0) return;
    }
    throw new Error('Could not make room in the backpack');
}

async function redeemNotes({ id, name }: Piece, note: number, all: boolean): Promise<void> {
    if (!Inventory.countById(note)) {
        await makeRoom();
        const before = Inventory.countById(id);
        const withdrew = await Bank.withdrawXById(note, all ? Bank.countById(note) : 1);
        if (!Inventory.countById(note) && Inventory.countById(id) > before) return;
        if (!withdrew || !Inventory.countById(note)) throw new Error(`Could not withdraw the banked ${name} note`);
    }
    const count = all || Inventory.free() === 0 ? Inventory.countById(note) : 1;
    if (!(await Bank.depositXById(note, count)) || !(await Execution.delayUntil(() => Bank.countById(id) > 0, 4000))) {
        throw new Error(`Could not verify an unnoted ${name} in the bank`);
    }
}

export async function pickOwnedArmour<T extends Piece>(group: readonly T[]): Promise<T | undefined> {
    const worn = new Set(Equipment.items().map(item => item.id));
    const pack = new Set(Inventory.items().map(item => item.id));
    const bank = new Set(Bank.items().filter(item => item.count > 0).map(item => item.id));
    const catalog = liveCatalog();
    for (const piece of group) {
        if (worn.has(piece.id) || pack.has(piece.id) || bank.has(piece.id)) return piece;
        const note = catalog.notedOf.get(piece.id);
        if (note === undefined || (!pack.has(note) && !bank.has(note))) continue;
        await redeemNotes(piece, note, false);
        return piece;
    }
}

async function hasStockedFlask(flasks: readonly Piece[]): Promise<boolean> {
    const stock = new Set([...Bank.items(), ...Inventory.items()].filter(item => item.count > 0).map(item => item.id));
    if (flasks.some(flask => stock.has(flask.id))) return true;
    const catalog = liveCatalog();
    for (const flask of flasks) {
        const note = catalog.notedOf.get(flask.id);
        if (note === undefined || !stock.has(note)) continue;
        await redeemNotes(flask, note, true);
        return true;
    }
    return false;
}

export const hasBankedSuperantipoison = () => hasStockedFlask(SUPERANTI);

const SHARK = { id: 385, name: 'Shark' };
const DAGGER = { id: 1231, name: 'Dragon dagger(p)' };

export interface HuntSupply {
    name: string;
    choices: Piece[];
    quantity: number;
    useFullBalance?: boolean;
    stocked(): Promise<boolean>;
}

async function sharksReady(minimum: number): Promise<boolean> {
    const count = () => Bank.countById(SHARK.id) + Inventory.countById(SHARK.id);
    if (count() >= minimum) return true;
    const note = liveCatalog().notedOf.get(SHARK.id);
    if (note === undefined) return false;
    if (Inventory.countById(note)) await redeemNotes(SHARK, note, true);
    if (count() < minimum && Bank.countById(note)) await redeemNotes(SHARK, note, true);
    return count() >= minimum;
}

export function redHuntSupplies(plans: PotionPlan[], sharks: number, meleeWeapon: string): HuntSupply[] {
    const supplies: HuntSupply[] = [];
    if (meleeWeapon.toLowerCase() === DAGGER.name.toLowerCase()) {
        supplies.push({ name: DAGGER.name, choices: [DAGGER], quantity: 1, stocked: async () => !!await pickOwnedArmour([DAGGER]) });
    }
    if (sharks > 0) supplies.push({ name: SHARK.name, choices: [SHARK], quantity: 1000, stocked: () => sharksReady(sharks) });
    for (const plan of plans) {
        if (plan.want <= 0) continue;
        const flasks = plan.potion.doses.flatMap(name => ITEMS_BY_NAME.get(name.toLowerCase()) ?? []);
        const choices = flasks.filter(flask => /\([34]\)$/.test(flask.name));
        choices.sort((a, b) => Number(b.name === plan.flask) - Number(a.name === plan.flask));
        supplies.push({ name: plan.flask, choices, quantity: 50, stocked: () => hasStockedFlask(flasks) });
    }
    return supplies;
}

export function shopHuntSupply(supply: HuntSupply, log?: Log): Promise<StockResult> {
    return shopAtSeers(reserve => buyMissing(supply.choices, supply.stocked, supply.quantity, supply.useFullBalance ? 'none' : reserve, log), log);
}

const funds = () => Inventory.countById(COINS) + Bank.countById(COINS);

async function buyMissing(choices: readonly Piece[], owned: () => Promise<boolean>, quantity: number, reserve: number | 'none', log?: Log): Promise<void> {
    if (await owned()) return;
    for (const { id, name } of choices) {
        const row = liveCatalog().items.find(item => item.id === id);
        if (!row || (quantity === 1 && marketLotSize(row.name, 1) !== 1)) continue;
        const maxUnitPrice = reserve === 'none' ? undefined : Math.floor((funds() - reserve) / quantity);
        if (maxUnitPrice !== undefined && maxUnitPrice <= 0) throw new Error(`No coins available for ${name} after the shopping reserve`);
        const coins = Inventory.countById(COINS);
        if (coins && !(await Bank.depositXById(COINS, coins))) throw new Error('Could not bank carried coins before shopping');
        await makeRoom();
        if (!(await Bank.close())) throw new Error('Could not close the bank before shopping');
        if (dragonArmourTrip.world() !== 1) throw new Error('Left World 1 before the Seers trade');
        const result = await buyMarketItem({ world: 1, id, quantity, exactQuantity: true, reserve: reserve === 'none' ? 0 : reserve, maxUnitPrice, log });
        await openBank(log, result !== 'unavailable');
        if (await owned()) return;
        if (result !== 'unavailable') throw new Error(`Could not verify the Seers Market trade for ${name}`);
    }
    const items = choices.map(piece => piece.name).join(' / ') || 'this slot';
    throw new MarketUnavailable(reserve === 'none' ? `Seers Market could not supply ${items}` : `Seers Market has no affordable stock for ${items}`);
}

export function shopRedArmour(groups: readonly (readonly Piece[])[], log?: Log): Promise<StockResult> {
    return shopAtSeers(async reserve => {
        for (const group of groups) {
            const choices = group.filter(piece => piece.plain !== false);
            await buyMissing(choices, async () => !!(await pickOwnedArmour(group)), 1, reserve, log);
        }
    }, log);
}

export function shopKbdAntipoison(log?: Log): Promise<StockResult> {
    return shopAtSeers(reserve => buyMissing(SUPERANTI.filter(flask => flask.doses >= 3), hasBankedSuperantipoison, 100, reserve, log), log);
}

async function shopAtSeers(buy: (reserve: number) => Promise<void>, log?: Log): Promise<StockResult> {
    try {
        let closed = true;
        try {
            await openBank(log);
            await buy(shoppingReserve(funds()));
        } finally {
            if (dragonArmourTrip.world() === 1 && Bank.isOpen()) closed = await Bank.close();
        }
        return closed ? { status: 'ready' } : { status: 'failed', reason: 'Could not close Seers bank' };
    } catch (error) {
        if (error instanceof ScriptAborted) throw error;
        if (error instanceof MarketUnavailable) return { status: 'failed', reason: error.message, unavailable: true };
        return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
    }
}
