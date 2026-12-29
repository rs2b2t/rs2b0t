import { eligibleHerbs, IDENTIFY_OP } from '../HerbCleaner/HerbCleanerLogic.js';
import { selectRuneLegs } from '../../data/runeLegs.js';
import { FISH_RECIPES } from '../../data/fishingMethods.js';
import { reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { BankTeleport, closeForDeparture } from '../../api/bank/BankTeleport.js';
import { Bank } from '../../api/bank/Bank.js';
import { bankTile } from '../../api/bank/BankLocations.js';
import { Banking, seersCountersBlocked } from '../../api/bank/Banking.js';
import { BOOST_POTIONS, EMPTY_VIAL } from '../../api/combat/boostPotions.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Locs } from '../../api/locs/Locs.js';
import { resolveDestination } from '../../api/map/WalkDestinations.js';
import { liveCatalog } from '../../api/market/catalog.js';
import { Shop } from '../../api/shop/Shop.js';
import { unitPrice } from '../../api/shop/StockModel.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { Reach } from '../../api/walking/Reach.js';
import { GameMessages } from '../../api/chatbox/gameMessages.js';
import { bankShortfall } from '../../api/ai/quests/engine/recovery.js';
import { FOOD_FLOAT } from '../../api/ai/quests/food.js';
import { BANK_SLOTS, UNBANKABLE_IDS } from '../../api/ai/quests/engine/room.js';
import { driveUntil } from '../../api/ai/quests/exec/prompts.js';
import { Skills } from '../../api/skills/Skills.js';
import { WalkExecutor } from '../../event/webwalk/WalkExecutor.js';
import Tile from '../../geometry/Tile.js';
import { DESERT_CAMP_ITEMS, isDesertCampLocation } from '../GatheringBot/DesertMiningCampRoute.js';
import { isFletchableLogName, THREE_TICK_WOODCUT } from '../GatheringBot/TickManipLogic.js';
import { levelerTravelZones } from './travel.js';
import { inRuneTemple } from './crowding.js';
import { isRuneGearShop, purchaseBudget, shopStockKey, supplyOffer, supplyOffers, type SupplyOffer } from './offers.js';
import { SHOPPING_RESERVE, shoppingStops } from './shopping.js';
import { requirementKey, type ActivityPlan, type Requirement } from './types.js';
import { fillSupplyVials, VIAL_FOUNTAIN } from './vials.js';
import { cutTravelDiamond, enterDragonShop, gameZanarisPort, inDragonMarket, inZanaris, leaveZanaris, openZanarisBank } from './zanaris.js';

export class BankTravelInterrupted extends Error {}

export class ProvisionCloseError extends Error {
    constructor(message: string, readonly context = 'after provisioning') { super(message); }
}

export class BankDepositError extends Error {
    constructor(message: string, readonly retry = false) { super(message); }
}

export class BankShortageError extends Error {
    constructor(readonly need: Requirement, readonly available: number, label: string) {
        super(`Need ${need.minimum ?? need.count} ${need.item} in bank before ${label}`);
    }
}

export class SupplyUnavailableError extends Error {
    readonly items: string[];

    constructor(message: string, items: readonly string[]) {
        super(message);
        this.name = 'SupplyUnavailableError';
        this.items = [...new Set(items.map(item => item.toLowerCase()))];
    }
}

export class SupplyStockError extends SupplyUnavailableError {
    constructor(message: string, items: readonly string[], readonly reason: 'shop' | 'bank' = 'shop') {
        super(message, items);
        this.name = 'SupplyStockError';
    }
}

export interface CountedItem { name: string | null; id: number; count: number; noted?: boolean }

export function stockCounts(items: readonly CountedItem[]): Record<string, number> {
    const result: Record<string, number> = {};
    for (const item of items) {
        if (item.noted) continue;
        for (const key of [`#${item.id}`, ...(item.name ? [item.name.toLowerCase()] : [])]) result[key] = (result[key] ?? 0) + item.count;
    }
    return result;
}

interface MarketPurchase { id: number; keep: readonly Requirement[]; foodCount?: number }

export interface SupplyPort {
    bank(): Promise<boolean>;
    loadoutShortfall?(): Promise<number>;
    canBankNewStack?(allowHerbCleaning: boolean): boolean;
    deposit(options?: { retryClosedBank?: boolean; allowHerbCleaning?: boolean; allowRoguesPurse?: boolean; marketPurchase?: MarketPurchase }): Promise<void>;
    stock(): Record<string, number>;
    held(name: string): number;
    worn(name: string): number;
    equipment(): string[];
    unequip(name: string): Promise<boolean>;
    withdraw(name: string, count: number): Promise<boolean>;
    closeBank(destination?: WorldTile, keep?: readonly Requirement[], wilderness?: boolean): Promise<boolean>;
    atDestination?(tile: WorldTile, radius?: number): boolean;
    walk(tile: WorldTile): Promise<boolean>;
    shop(keeper: string): Promise<boolean>;
    shopStock(name: string): number | Promise<number>;
    buy(name: string, count: number): Promise<number>;
    closeShop(): Promise<void>;
    fillVials?(count: number): Promise<boolean>;
    equip(name: string): Promise<boolean>;
    log(message: string): void;
    dragonShop?: {
        ready(): boolean;
        enter(): Promise<boolean>;
        leave(): Promise<boolean>;
        cutDiamond?(): Promise<boolean>;
    };
}

async function leaveRuneTemple(log: (message: string) => void): Promise<boolean> {
    log('Leaving the rune temple before banking');
    const portals = () => Locs.query().name('Portal').action('Use');
    const outside = () => {
        const tile = reader.worldTile();
        return tile !== null && !inRuneTemple(tile);
    };
    const portal = portals().nearest();
    if (!portal || !(await portal.interact('Use'))) return false;
    if (await Execution.delayUntil(outside, 5000)) return true;
    if (inRuneTemple(reader.worldTile()) && !EventSignal.pending({ includeHandling: true }) && !reader.countDialogOpen()) {
        await portals().within(1).nearest()?.interact('Use');
    }
    return Execution.delayUntil(outside, 10_000);
}

function bankItemId(item: CountedItem) {
    return item.noted ? liveCatalog().unnotedOf.get(item.id) : item.id;
}

function mergeableHerbs(bank: Map<number, number>, pack: readonly CountedItem[]) {
    const carried = new Set(pack.map(bankItemId));
    return eligibleHerbs(Skills.effective('herblore'), [])
        .filter(h => bank.has(h.id) && bank.has(h.unidId) && !carried.has(h.unidId))
        .map(h => ({ ...h, count: bank.get(h.unidId)! }))
        .sort((a, b) => a.count - b.count);
}

const SPARE_FISH = new Map([[315, 317], [333, 335], [329, 331]]);

function spareFish(bank: Map<number, number>, pack: readonly CountedItem[]) {
    if (![361, 379, 373, 385].some(id => (bank.get(id) ?? 0) >= FOOD_FLOAT)) return;
    for (const [cooked, raw] of SPARE_FISH) {
        if (bank.get(cooked) === 1 && bank.has(raw) && !pack.some(item => item.id === cooked)) return cooked;
    }
}

async function eatSpareFish(port: SupplyPort, fish: number): Promise<boolean> {
    const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
    if (interrupted() || !await port.closeBank()) return false;
    if (!await Execution.delayUntil(() => reader.inventorySnapshotReady() && Inventory.count(fish, 'unnoted') === 1, 4000)) return false;
    const food = Inventory.first(fish, 'unnoted');
    if (!food || interrupted()) return false;
    port.log(`Making bank space by eating one spare ${food.name}`);
    if (!await food.interact('Eat')
        || !await Execution.delayUntil(() => reader.inventorySnapshotReady() && !Inventory.contains(fish), 4000)) return false;
    return !interrupted() && await port.bank() && await Bank.backpackReady();
}

interface BankRoomOptions {
    allowRoguesPurse?: boolean;
    maxBatches?: number;
    allowSpareFish?: boolean;
    potionReserves?: readonly Requirement[];
}

export async function makeBankRoom(port: SupplyPort, options: BankRoomOptions = {}): Promise<boolean> {
    const { allowRoguesPurse, maxBatches = 1, allowSpareFish, potionReserves } = options;
    if (!Bank.snapshotReady() || !reader.bankSideSnapshotReady()) return false;
    const bank = new Map(Bank.items().map(item => [item.id, item.count]));
    const pack = Inventory.items();
    const short = bankShortfall([...bank.keys()], pack, Equipment.items());
    if (!short) return false;
    const candidates = mergeableHerbs(bank, pack);
    const herbs = candidates.filter(h => h.unidId < 300).slice(0, short);
    if (!herbs.length && short === 1 && allowRoguesPurse && Quests.status('Jungle Potion') === 'complete') {
        const purse = candidates.find(h => h.key === 'rogues purse');
        if (purse) herbs.push(purse);
    }
    const fish = allowSpareFish && short > 1 && herbs.length === short - 1 ? spareFish(bank, pack) : undefined;
    const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
    const free = Inventory.free();
    const mergeable = pack.filter(item => {
        const id = bankItemId(item);
        return id !== undefined && bank.has(id) && !UNBANKABLE_IDS.has(id);
    });
    const missing = fish ? 0 : short - herbs.length;
    const pairs = missing && potionReserves && bankShortfall([...bank.keys()], pack)
        ? potionPairs(missing, potionReserves, free + mergeable.length) : [];
    if (pairs.reduce((n, pair) => n + pair.freed, 0) < missing) return false;
    const herbSlots = Math.ceil(herbs.reduce((n, h) => n + h.count, 0) / maxBatches);
    const slots = Math.max(herbSlots, ...pairs.map(pair => 2 * pair.count));
    if (slots > free) {
        if (slots > free + mergeable.length || interrupted()) return false;
        const ids = new Set(mergeable.map(item => item.id));
        const generation = Bank.snapshotGeneration();
        await Bank.depositAllMatching((_, id) => ids.has(id), port.log, 1, { stopOnStall: true });
        if (!await Bank.waitSnapshotAfter(generation) || !reader.bankSideSnapshotReady()) return false;
    }
    const capacity = Inventory.free();
    if (capacity < slots || capacity <= 0) return false;
    if (fish) {
        if (interrupted() || !await port.withdraw('#' + fish, 1) || !await eatSpareFish(port, fish)) return false;
        return makeBankRoom(port, { maxBatches });
    }
    const depositBatch = async (ids: number[]) => {
        if (interrupted() || !await Bank.backpackReady()) return false;
        const generation = Bank.snapshotGeneration();
        await Bank.depositAllMatching((_, id) => ids.includes(id), port.log, 1, { stopOnStall: true });
        return await Bank.waitSnapshotAfter(generation) && reader.bankSideSnapshotReady()
            && Inventory.free() >= capacity && !Inventory.items().some(item => ids.includes(item.id));
    };
    for (const pair of pairs) {
        await combinePotions(port, [pair]);
        if (!await depositBatch([pair.output, pair.vial])) return false;
    }
    while (herbs.length) {
        const batch: typeof herbs = [];
        let room = capacity;
        while (room && herbs.length) {
            const herb = herbs[0];
            const count = Math.min(room, herb.count);
            batch.push({ ...herb, count });
            room -= count;
            herb.count -= count;
            if (!herb.count) herbs.shift();
        }
        await identifyBankHerbs(port, batch);
        if (!herbs.length) break;
        if (!await depositBatch(batch.map(h => h.id))) return false;
    }
    await port.deposit({ retryClosedBank: true });
    return true;
}

async function identifyBankHerbs(port: SupplyPort, herbs: ReturnType<typeof mergeableHerbs>): Promise<void> {
    const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
    for (const herb of herbs) {
        port.log(`Making bank space by identifying ${herb.count} ${herb.name}`);
        if (interrupted() || !await port.withdraw('#' + herb.unidId, herb.count) || Inventory.countById(herb.unidId) !== herb.count) {
            throw new Error(`Could not withdraw ${herb.name} for bank space`);
        }
    }
    if (interrupted() || !await port.closeBank() || !await Execution.delayUntil(() => reader.inventorySnapshotReady()
        && herbs.every(h => Inventory.countById(h.unidId) === h.count), 4000)) {
        throw new Error('Could not confirm the herbs after closing the bank');
    }
    for (const herb of herbs) {
        const before = Inventory.countById(herb.id);
        for (const item of Inventory.items().filter(i => i.id === herb.unidId)) {
            if (interrupted() || !await item.interact(IDENTIFY_OP)) break;
        }
        if (!await Execution.delayUntil(() => Inventory.countById(herb.id) === before + herb.count, 6000)) {
            throw new BankDepositError(`Could not identify ${herb.name} to free bank space`);
        }
    }
    if (interrupted() || !await port.bank()) throw new Error('Could not reopen the bank after identifying herbs');
}

interface PotionPair {
    first: number;
    second: number;
    three: string;
    output: number;
    vial: number;
    count: number;
    freed: number;
}

function potionPairs(needed: number, keep: readonly Requirement[], capacity: number, purchaseId?: number): PotionPair[] {
    const bank = Bank.items();
    const vial = bank.find(item => item.name === EMPTY_VIAL);
    if (!vial) return [];
    const reserved = new Set(keep.map(need => requirementKey(need).toLowerCase()));
    const carried = new Set(Inventory.items().map(bankItemId));
    const pairs: PotionPair[] = [];
    for (const { doses: [, three, two, one] } of BOOST_POTIONS) {
        if (needed <= 0) break;
        if (reserved.has(one.toLowerCase()) || reserved.has(two.toLowerCase())) continue;
        const first = bank.find(item => item.name === one);
        const second = bank.find(item => item.name === two);
        const output = bank.find(item => item.name === three);
        if (!first || !second || !output) continue;
        if ([first, second].some(item => item.id === purchaseId || reserved.has('#' + item.id) || carried.has(item.id))) continue;
        const count = Math.min(first.count, second.count);
        if (count * 2 > capacity || (purchaseId !== undefined && count > 1)) continue;
        const freed = first.count === second.count ? 2 : 1;
        pairs.push({ first: first.id, second: second.id, three, output: output.id, vial: vial.id, count, freed });
        needed -= freed;
        if (purchaseId !== undefined) capacity -= 2;
    }
    return pairs;
}

async function combinePotions(port: SupplyPort, pairs: PotionPair[]): Promise<void> {
    const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
    const inputs = pairs.flatMap(pair => [pair.first, pair.second].map(id => ({ id, count: pair.count })));
    for (const { id, count } of inputs) {
        if (interrupted() || !await port.withdraw('#' + id, count)) throw new BankDepositError('Could not withdraw partial potions for bank space');
    }
    if (interrupted() || !await port.closeBank() || !await Execution.delayUntil(() =>
        reader.inventorySnapshotReady() && inputs.every(({ id, count }) => Inventory.count(id, 'unnoted') === count), 4000)) {
        throw new BankDepositError('Could not confirm partial potions after closing the bank');
    }
    for (const { first, second, three, output, vial, count } of pairs) {
        port.log(`Making bank space by combining doses into ${count} ${three}`);
        for (let i = 0; i < count; i++) {
            const one = Inventory.first(first, 'unnoted');
            const two = Inventory.first(second, 'unnoted');
            const before = Inventory.count(output);
            const vials = Inventory.count(vial);
            if (interrupted() || !one || !two || !await one.useOn(two) || !await Execution.delayUntil(() =>
                Inventory.count(output) === before + 1 && Inventory.count(vial) === vials + 1, 4000)) {
                throw new BankDepositError(`Could not confirm ${three} and empty vial`);
            }
        }
    }
    if (interrupted() || !await port.bank()) throw new Error('Could not reopen the bank after combining potions');
}

async function makeMarketRoom(port: SupplyPort, { id, keep, foodCount }: MarketPurchase): Promise<boolean> {
    if (!Bank.snapshotReady() || !reader.bankSideSnapshotReady()) return false;
    const bank = Bank.items().map(item => item.id);
    const pack = Inventory.items();
    const needed = bankShortfall(bank, [...pack, { id, count: 1, name: null }]);
    const pairs = potionPairs(needed, keep, Inventory.free(), id);
    if (pairs.length) {
        await combinePotions(port, pairs);
    } else {
        if (!foodCount || !SPARE_FISH.has(id) || Inventory.count(id, 'unnoted') !== 1
            || needed !== 1 || bankShortfall(bank, pack.filter(item => item.id !== id))
            || !FISH_RECIPES.some(fish => Bank.count(fish.food) >= foodCount)) return false;
        if (!await eatSpareFish(port, id)) return false;
    }
    await port.deposit({ retryClosedBank: true });
    return true;
}

export function gameSupplyPort(log: (message: string) => void, onWalkInterrupted?: () => void): SupplyPort {
    const travelRadius = 3;
    let stalledPack = '';
    let stalls = 0;
    const depositStall = (detail = 'Waiting for bank close acknowledgement') =>
        new BankDepositError(`Inventory did not empty at the bank. ${detail}`, ++stalls < 3);
    return {
        bank: async () => {
            if (stalledPack && Bank.closePending() && !await Bank.close()) throw depositStall();
            if (inRuneTemple(reader.worldTile()) && !(await leaveRuneTemple(log))) return false;
            if (inDragonMarket(reader.worldTile()) && !(await leaveZanaris(gameZanarisPort(log)))) return false;
            if (inZanaris(reader.worldTile())) {
                if (!(await openZanarisBank(log))) return false;
                await Bank.setNoteMode(false);
                return true;
            }
            const options = { log, avoidZones: levelerTravelZones(), onWalkInterrupted };
            const alreadyOpen = Bank.isOpen();
            const interrupted = () => EventSignal.pending({ includeHandling: true }) || reader.countDialogOpen() || Bank.closePending();
            let unreachable = '';
            if (!await Banking.open({ ...options, onUnreachableBank: bank => { unreachable = bank.name; } })) {
                const here = reader.worldTile();
                if (!here || interrupted()) return false;
                let fallback: string;
                if (bankTile('Shantay Pass').distanceTo(here) <= travelRadius) {
                    log('Shantay chest did not open. Trying the Al Kharid bank');
                    fallback = 'Al Kharid';
                } else if (WalkExecutor.lastOutcome === 'failed' && seersCountersBlocked(here)) {
                    log('Cannot reach any Seers counter. Trying the Catherby bank');
                    fallback = 'Catherby';
                } else if (unreachable === 'Al Kharid' && resolveDestination('Lumbridge')!.tile.distanceTo(here) <= 32) {
                    log('Cannot reach Al Kharid from Lumbridge. Trying the Draynor bank');
                    fallback = 'Draynor';
                } else return false;
                if (!await Banking.open({ ...options, stand: bankTile(fallback), preferNearby: false })) return false;
            }
            if (!await Bank.waitReady()) {
                if (!alreadyOpen || Bank.isOpen() || !reader.worldTile() || interrupted()) return false;
                if (!await Banking.open(options) || !await Bank.waitReady()) return false;
            }
            await Bank.setNoteMode(false);
            return true;
        },
        async loadoutShortfall() {
            if (!Bank.snapshotReady() || !await Bank.backpackReady()) return 0;
            return bankShortfall(Bank.items().map(item => item.id), Inventory.items(), Equipment.items());
        },
        canBankNewStack(allowHerbCleaning) {
            const items = Bank.items();
            if (items.length < BANK_SLOTS) return true;
            if (!allowHerbCleaning) return false;
            const bank = new Map(items.map(item => [item.id, item.count]));
            const freeAfterPurchase = Inventory.free() - 1;
            return mergeableHerbs(bank, Inventory.items()).some(h => h.unidId < 300 && h.count <= freeAfterPurchase);
        },
        async deposit({ retryClosedBank = false, allowHerbCleaning = false, allowRoguesPurse = false, marketPurchase } = {}) {
            if (!reader.bankSideSnapshotReady() && !await Bank.backpackReady() && Bank.isOpen()) {
                throw new Error('Bank backpack did not load before deposit');
            }
            const pack = Inventory.items();
            const signatureOf = (items: CountedItem[]) => JSON.stringify(items.map(item => [item.id, item.count]));
            let signature = signatureOf(pack);
            if (signature !== stalledPack) stalls = 0;
            stalledPack = '';
            const bankableSlots = () => Inventory.items().filter(item => !UNBANKABLE_IDS.has(item.id)).length;
            const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
            let deposited = false;
            let retriedClosure = false;
            let retriedStall = false;
            while (true) {
                if (Bank.snapshotReady() && reader.bankSideSnapshotReady()) {
                    const short = bankShortfall(Bank.items().map(item => item.id), Inventory.items());
                    if (short && allowHerbCleaning && await makeBankRoom(this, { allowRoguesPurse })) return;
                    if (short === 1 && allowHerbCleaning && marketPurchase && await makeMarketRoom(this, marketPurchase)) return;
                    if (short) throw new BankDepositError(`Free ${short} more bank slot${short === 1 ? '' : 's'} to deposit the inventory`);
                }
                const generation = bankableSlots() ? Bank.snapshotGeneration() : -1;
                const mark = GameMessages.mark();
                await Bank.depositAllMatching((_, id) => !UNBANKABLE_IDS.has(id), log, 1, { stopOnStall: true });
                const refusal = GameMessages.firstSince(mark, /enough space in your bank account|store any more items in the bank|full stack of that item in the bank|prevents you from banking this item/i);
                if (refusal && bankableSlots()) throw new BankDepositError(refusal.text);
                const pending = bankableSlots();
                await Execution.delayUntil(() => {
                    const slots = bankableSlots();
                    return slots === 0 || slots < pending || interrupted();
                }, 4000);
                const remaining = bankableSlots();
                deposited = remaining === 0;
                if (deposited && (generation < 0 || await Bank.waitSnapshotAfter(generation))) return;
                if (interrupted()) break;
                if (!deposited && remaining < pending && reader.bankSideSnapshotReady()) continue;
                if (!retryClosedBank) break;
                if (Bank.isOpen()) {
                    if (deposited || retriedStall) break;
                    if (!await closeForDeparture(log)) {
                        if (interrupted() || !Bank.closePending()) break;
                        stalledPack = signature;
                        throw depositStall();
                    }
                    retriedStall = true;
                } else {
                    if (retriedClosure) break;
                    retriedClosure = true;
                }
                if (interrupted() || !await this.bank() || !await Bank.backpackReady() || interrupted()) break;
                const reopened = signatureOf(Inventory.items());
                if (reopened !== signature) stalls = 0;
                signature = reopened;
            }
            if (deposited) throw new Error('Bank inventory did not refresh after deposit');
            const packReady = Bank.isOpen() ? reader.bankSideSnapshotReady() : retriedClosure && reader.inventorySnapshotReady();
            if (!interrupted() && packReady) {
                const remaining = Inventory.items();
                if (signature === signatureOf(remaining)) {
                    const left = remaining.filter(item => !UNBANKABLE_IDS.has(item.id));
                    stalledPack = signature;
                    throw depositStall(`Still holding ${left.map(item => item.name ?? item.id).join(', ')}`);
                }
            }
            throw new Error('Inventory did not empty at the bank');
        },
        stock: () => stockCounts(Bank.items()),
        held: name => stockCounts(Inventory.items())[name.toLowerCase()] ?? 0,
        worn: name => stockCounts(Equipment.items())[name.toLowerCase()] ?? 0,
        equipment: () => Equipment.items().flatMap(i => i.name ? [i.name] : []),
        unequip: async name => {
            if (await Equipment.unequip(name)) return true;
            return Execution.delayUntilTicks(() => !Equipment.contains(name) && Inventory.count(name) > 0, 2);
        },
        async withdraw(name, count) {
            const interrupted = () => EventSignal.pending() || reader.countDialogOpen();
            const reopen = async () => await this.bank() && await Bank.backpackReady(undefined, log) && !interrupted();
            const id = name.startsWith('#') ? Number(name.slice(1)) : undefined;
            const take = () => id === undefined ? Bank.withdrawX(name, count) : Bank.withdrawXById(id, count);
            const stock = () => id === undefined ? Bank.count(name) : Bank.countById(id);
            if (!Bank.isOpen()) {
                if (interrupted() || !await reopen() || stock() < count) return false;
                return take();
            }
            const available = stock();
            const before = this.held(name);
            for (let attempt = 0; attempt < 2; attempt++) {
                if (attempt) log(`Retrying withdrawal of ${count} ${name} after reopening the bank`);
                if (await take()) return true;
                if (attempt && (count <= 10 || !FISH_RECIPES.some(fish => fish.food === name))) return false;
                log(`Withdrawal unconfirmed for ${count} ${name}, bank=${available}, held=${before}->${this.held(name)}, open=${Bank.isOpen()}, backpack=${reader.bankSideSnapshotReady()}, dialog=${reader.countDialogOpen()}`);
                if (available < count || interrupted()) return false;
                if (!await closeForDeparture(log) || interrupted() || !await reopen()) return false;
                const gained = this.held(name) - before;
                if (gained === count) return true;
                const remaining = stock();
                if (gained !== 0 || remaining !== available) {
                    log(`Skipping retry for ${name}, bank=${remaining}, gained=${gained}`);
                    return false;
                }
            }
            const ready = () => !interrupted() && Bank.snapshotReady() && reader.bankSideSnapshotReady();
            if (!ready() || Inventory.free() < count) return false;
            log(`Withdrawing ${count} ${name} using fixed quantities`);
            for (let taken = 0; taken < count;) {
                const left = count - taken;
                const amount = left >= 10 ? 10 : left >= 5 ? 5 : 1;
                if (!await Bank.withdraw(name, `Withdraw-${amount}`)) return false;
                taken += amount;
                const confirmed = () => this.held(name) === before + taken && stock() === available - taken;
                await Execution.delayUntil(() => !ready() || confirmed(), 4000);
                if (!ready() || !confirmed()) return false;
            }
            return true;
        },
        closeBank: (to, keep = [], wilderness = false) => to ? BankTeleport.depart(to, keep, levelerTravelZones(to, wilderness), log, onWalkInterrupted) : closeForDeparture(log),
        atDestination: (tile, radius = travelRadius) => {
            const here = reader.worldTile();
            return here !== null && Tile.from(here).distanceTo(tile) <= radius;
        },
        walk: async tile => (inZanaris(tile) || await leaveZanaris(gameZanarisPort(log)))
            && await Traversal.walkResilient(new Tile(tile.x, tile.z, tile.level), { radius: travelRadius, timeoutMs: 120000, avoidZones: levelerTravelZones(), log }),
        shop: async keeper => {
            if (isRuneGearShop(keeper) && Quests.status('Dragon Slayer') !== 'complete') return false;
            const dialogue = keeper === 'Oziach';
            if (!dialogue && await Shop.open(keeper)) return true;
            if (EventSignal.pending({ includeHandling: true })) return false;
            const opened = await Reach.entityOp({
                find: () => Npcs.query().name(keeper).action('Trade').nearest(),
                op: 'Trade', what: keeper, openWhenUnreachable: true, log,
                expect: () => Shop.isOpen() || (dialogue && ChatDialog.isOpen())
            });
            if (opened !== 'done') return false;
            return !dialogue || driveUntil(Shop.isOpen, ['Can I buy a rune plate mail body now please?'], log, 15_000);
        },
        shopStock: async name => {
            if (Shop.isOpen() && !reader.shopStockReady()) {
                await Execution.delayUntil(() => reader.shopStockReady() || !Shop.isOpen(), 3000);
            }
            if (!reader.shopStockReady()) throw new SupplyStockError('Shop stock did not load', [name]);
            return name.startsWith('#')
                ? reader.shopInv(3900).find(i => i.id === Number(name.slice(1)))?.count ?? 0
                : Shop.stock().find(i => i.name.toLowerCase() === name.toLowerCase())?.count ?? 0;
        },
        buy: (name, count) => name.startsWith('#') ? Shop.buyById(Number(name.slice(1)), count) : Shop.buy(name, count),
        closeShop: () => Shop.close(),
        fillVials: count => fillSupplyVials(count, log),
        equip: async name => {
            if (!name.startsWith('#')) return Equipment.equip(name);
            const id = Number(name.slice(1));
            if (Equipment.items().some(item => item.id === id)) return true;
            const item = Inventory.items().find(item => item.id === id && !item.noted);
            const op = item?.actions().find(op => /wield|wear|equip/i.test(op));
            if (!item || !op || !(await item.interact(op))) return false;
            return Execution.delayUntil(() => Equipment.items().some(item => item.id === id), 3000);
        },
        log,
        dragonShop: {
            ready: () => Skills.level('attack') >= 60 && Quests.status('Lost City') === 'complete',
            enter: () => enterDragonShop(gameZanarisPort(log)),
            leave: () => leaveZanaris(gameZanarisPort(log)),
            cutDiamond: cutTravelDiamond
        }
    };
}

export interface ProvisionProgress {
    id: string;
    message: string;
    destination?: WorldTile;
    state: 'running' | 'done';
}

async function bank(port: SupplyPort): Promise<void> {
    if (!(await port.bank())) throw new Error('Could not open a loaded bank');
}

export async function desertOutfitToKeep(port: SupplyPort): Promise<readonly string[]> {
    const short = await port.loadoutShortfall?.();
    if (!short) return [];
    const stock = port.stock();
    const outfit: readonly string[] = DESERT_CAMP_ITEMS.desert;
    const canDress = port.equipment().every(name => outfit.includes(name) || name.endsWith(' pickaxe'));
    const keep = outfit.filter(name => !stock[name.toLowerCase()] && port.held(name) + port.worn(name) === 1
        && (port.worn(name) || canDress));
    return keep.length >= short ? keep : [];
}

export async function prepareDesertOutfit(plan: ActivityPlan, port: SupplyPort, log = port.log): Promise<readonly string[]> {
    if (!['Miner', 'SmithingBot', 'SmelterBot', 'GnomeCourse', 'BrimhavenAgility'].includes(plan.script) || plan.wilderness || isDesertCampLocation(String(plan.settings.location))
        || plan.needs.some(need => need.equip)) return [];
    const keep = await desertOutfitToKeep(port);
    const toWear = keep.filter(name => !port.worn(name));
    if (toWear.length) {
        if (!await port.closeBank()) throw new Error('Could not close bank to wear desert clothes');
        for (const name of toWear) {
            log(`Wearing ${name} to save bank space`);
            if (!await port.equip(name) || !port.worn(name)) throw new Error(`Could not wear ${name}`);
        }
        await bank(port);
    }
    return keep;
}

function rebaseConsumables(plan: ActivityPlan, stock: Record<string, number>): void {
    const consumables = plan.needs.filter(need => (need.minimum ?? 0) > 0);
    const units = (need: Requirement) => Math.floor(Math.min(need.count, stock[requirementKey(need).toLowerCase()] ?? 0) / need.minimum!);
    const missing = consumables.filter(need => units(need) === 0);
    if (missing.length) throw new SupplyStockError(`No usable stock of ${missing.map(need => need.item).join(', ')}`, missing.map(need => need.item));
    const mage = plan.script === 'AutoFighter' && plan.settings.combatStyle === 'mage';
    const batch = mage ? Math.min(...consumables.map(units)) : Infinity;
    const carried = mage ? Math.min(batch, ...consumables.map(need => Math.floor((need.carry ?? need.count) / need.minimum!))) : Infinity;
    for (const need of consumables) {
        need.count = Math.min(units(need), batch) * need.minimum!;
        if (need.carry !== undefined) need.carry = Math.min(need.count, Math.floor(need.carry / need.minimum!) * need.minimum!, carried * need.minimum!);
        if (plan.script === 'AutoFighter' && need.item === 'Bronze arrow') plan.settings.ammoWithdraw = need.carry ?? need.count;
        if (plan.script === 'LeatherCrafter' && need.item === 'Thread') plan.settings.threadPerTrip = need.carry ?? need.count;
        if (plan.script === 'Fisher' && need.item === 'Feather') plan.settings.baitQty = need.carry ?? need.count;
    }
    if (mage && consumables.length) plan.settings.runesWithdraw = carried;
}

export interface ProvisionOptions {
    bestEffort?: boolean;
    allowHerbCleaning?: boolean;
    shopCooldowns?: Record<string, number>;
}

export async function provision(plan: ActivityPlan, port: SupplyPort, onProgress?: (progress: ProvisionProgress) => void, options: ProvisionOptions = {}): Promise<void> {
    const report = (id: string, message: string, destination?: WorldTile, state: ProvisionProgress['state'] = 'running') => {
        if (onProgress) onProgress({ id, message, destination, state });
        else port.log(message);
    };
    const deferCarrier = (need: Requirement, step: 'bank:start' | 'loadout') => {
        if (plan.script !== 'Woodcutter' || plan.settings.tickManip !== THREE_TICK_WOODCUT
            || need.count !== 1 || need.carry !== 1 || !isFletchableLogName(need.item)) return false;
        plan.needs = plan.needs.filter(other => other !== need);
        report(step, 'Woodcutter will get a carrier log at camp', undefined, step === 'bank:start' ? 'done' : 'running');
        return true;
    };
    const cooldowns = options.shopCooldowns ?? {};
    let newShopCooldownUntil = 0;
    const markSoldOut = (offer: SupplyOffer) => {
        const key = shopStockKey(offer);
        const now = Date.now();
        if (cooldowns[key] > now) return;
        const delay = Math.round((20 + 10 * Math.random()) * 60_000);
        cooldowns[key] = now + delay;
        newShopCooldownUntil = Math.max(newShopCooldownUntil, cooldowns[key]);
        report(`shop:${offer.keeper}`, `${offer.keeper} is out of ${offer.item.name}; retry in ${Math.ceil(delay / 60_000)} minutes`, offer.tile);
    };
    report('bank:start', 'Opening bank to prepare supplies');
    await bank(port);
    for (const need of plan.needs) {
        if (!need.equip || need.count !== 1) continue;
        const piece = selectRuneLegs(need.item, ({ name }) => {
            if (port.worn(name)) return 3;
            if (port.held(name)) return 2;
            return port.stock()[name.toLowerCase()] > 0 ? 1 : 0;
        });
        if (piece) {
            need.item = piece.name;
            if (need.id !== undefined) need.id = piece.id;
        }
    }
    const keepWorn = await prepareDesertOutfit(plan, port, message => report('bank:start', message));
    report('bank:start', 'Depositing inventory before checking supplies');
    const beforeDeposit = port.stock();
    const incoming = plan.needs.filter(need => {
        const key = requirementKey(need);
        const missing = (need.minimum ?? need.count) - (beforeDeposit[key.toLowerCase()] ?? 0);
        return missing > 0 && port.held(key) >= missing;
    });
    await port.deposit({ retryClosedBank: true });
    const received = () => {
        const stock = port.stock();
        return incoming.every(need => (stock[requirementKey(need).toLowerCase()] ?? 0) >= (need.minimum ?? need.count));
    };
    if (incoming.length && !received()) await Execution.delayUntil(received, 4000);
    const worn = port.equipment();
    const pickaxe = plan.script === 'Miner' && worn.length === 1 && worn[0].endsWith(' pickaxe')
        ? plan.needs.find(need => need.item === worn[0] && need.count === 1 && need.carry === 1)
        : undefined;
    const bankNeeds = () => pickaxe && port.worn(pickaxe.item) ? plan.needs.filter(need => need !== pickaxe) : plan.needs;
    const equipment = worn.filter(name => name !== pickaxe?.item && !keepWorn.includes(name));
    if (equipment.length) {
        if (!(await port.closeBank())) throw new Error('Could not close bank to remove equipment');
        for (const name of equipment) {
            report('bank:start', `Removing ${name} before banking equipment`);
            const removed = () => !port.worn(name) && port.held(name) > 0;
            if (await port.unequip(name) || removed()) continue;
            report('bank:start', `Retrying removal of ${name}`);
            if (!(await port.unequip(name)) && !removed()) throw new Error(`Could not remove ${name}`);
        }
        report('bank:start', 'Banking equipment and checking the shopping list');
        await bank(port);
        await port.deposit({ retryClosedBank: true, allowHerbCleaning: options.allowHerbCleaning });
    }
    report('bank:start', 'Bank inventory checked', undefined, 'done');
    const monkeyBars = plan.id === 'edgeville-monkey-bars';
    const travelCoinsOnly = monkeyBars || plan.id === 'pick-and-spin-flax' || plan.id === 'craft-air-runes'
        || (plan.id === 'mine-coal' && plan.settings.location === 'Mining Guild');
    const skipFare = (need: Requirement) => travelCoinsOnly && need.item === 'Coins' && plan.travel
        && port.atDestination?.(plan.travel, monkeyBars ? 5 : undefined);
    for (const need of bankNeeds()) {
        if (skipFare(need)) continue;
        const key = requirementKey(need);
        const available = port.stock()[key.toLowerCase()] ?? 0;
        if (available < (need.minimum ?? need.count) && !supplyOffer(need.item)) {
            if (plan.optionalTravelFood && need.item === plan.food) {
                plan.needs = plan.needs.filter(other => other !== need);
                delete plan.food;
                delete plan.optionalTravelFood;
                report('bank:start', `Skipping optional travel food with ${available}/${need.count} ${need.item} banked`, undefined, 'done');
                continue;
            }
            if (deferCarrier(need, 'bank:start')) continue;
            if (!options.bestEffort) throw new BankShortageError(need, available, plan.label);
            report('bank:start', `Skipping ${need.item}: no shop available`, undefined, 'done');
        }
    }
    const hasAlternatives = (need: Requirement) => supplyOffers(need.item).length > 1;
    const water = plan.needs.find(need => need.item.toLowerCase() === 'vial of water');
    const keepEmpty = plan.needs.filter(need => need.item.toLowerCase() === 'vial').reduce((max, need) => Math.max(max, need.count), 0);
    if (water && port.fillVials) {
        for (let attempt = 0; attempt < 12; attempt++) {
            const travelFood = plan.food && (port.stock()[plan.food.toLowerCase()] ?? 0) >= 3 ? plan.food : null;
            const count = Math.min(travelFood ? 24 : 27, water.count - (port.stock()[requirementKey(water).toLowerCase()] ?? 0), (port.stock().vial ?? 0) - keepEmpty);
            if (count <= 0) break;
            report('vials:fill', `Filling ${count} banked vials at Falador fountain`, VIAL_FOUNTAIN);
            const coins = Math.min(SHOPPING_RESERVE, port.stock().coins ?? 0);
            if (coins > 0 && !(await port.withdraw('Coins', coins))) throw new Error('Could not withdraw travel coins for filling vials');
            if (travelFood && !(await port.withdraw(travelFood, 3))) throw new Error('Could not withdraw food for filling vials');
            if (!(await port.withdraw('Vial', count))) throw new Error('Could not withdraw empty vials');
            if (!(await port.closeBank())) throw new Error('Bank did not close before filling vials');
            const before = port.held('Vial of water');
            await port.fillVials(count);
            const filled = port.held('Vial of water') - before;
            await bank(port);
            await port.deposit();
            if (filled < count) {
                report('vials:fill', `Only ${filled}/${count} vials filled; trying shops`);
                break;
            }
        }
    }
    for (const stop of shoppingStops(bankNeeds(), port.stock())) {
        const id = `shop:${stop.keeper}`;
        const dragonShop = stop.keeper === 'Jakut' ? port.dragonShop : undefined;
        const missing = (need: Requirement) => Math.max(0, need.count - (port.stock()[requirementKey(need).toLowerCase()] ?? 0));
        const allowance = new Map<string, number>();
        const remaining = (need: Requirement) => Math.min(missing(need), allowance.get(requirementKey(need)) ?? Infinity);
        let attempts = 0;
        while (stop.needs.some(need => remaining(need) > 0)) {
            if (++attempts > 12) {
                if (options.bestEffort) break;
                throw new Error(`Supply batch exceeded at ${stop.keeper}`);
            }
            const travelFood = plan.food && (port.stock()[plan.food.toLowerCase()] ?? 0) >= 3 ? plan.food : null;
            let slots = travelFood ? 24 : 27;
            const batch = stop.needs.flatMap(need => {
                const offer = supplyOffers(need.item).find(offer => offer.keeper === stop.keeper)!;
                if (cooldowns[shopStockKey(offer)] > Date.now()) return [];
                if (offer.fillVials && !port.fillVials) { allowance.set(requirementKey(need), 0); return []; }
                const count = Math.min(remaining(need), slots > 0 ? offer.item.stackable ? 1000 : slots : 0);
                if (!count) return [];
                slots -= offer.item.stackable ? 1 : count;
                return [{ need, offer, count, banked: need.count - missing(need) }];
            });
            if (!batch.length) break;
            const ammo = batch.find(({ need, offer, banked }) => need.equip && offer.item.stackable && !banked);
            if (ammo && port.canBankNewStack?.(!!options.allowHerbCleaning) === false) {
                throw new SupplyStockError(`No bank slot for ${ammo.need.item}`, [ammo.need.item], 'bank');
            }
            if (stop.keeper === 'Jakut' && !dragonShop?.ready()) throw new SupplyUnavailableError('Dragon weapons require Attack 60 and completed Lost City', batch.map(entry => entry.need.item));
            let toFill = 0;
            const budget = batch.reduce((sum, entry) => sum + purchaseBudget(entry.offer, entry.count), 0);
            const coins = budget + SHOPPING_RESERVE;
            if ((port.stock().coins ?? 0) < coins) {
                const usable = stop.needs.every(need => missing(need) === 0 || need.minimum && need.count - missing(need) >= need.minimum);
                if (!options.bestEffort && !usable) throw new Error(`Not enough Coins for ${stop.keeper} (budget ${budget}, travel reserve ${SHOPPING_RESERVE})`);
                report(id, `Skipping ${stop.keeper}: insufficient Coins for budget ${budget} plus travel reserve`);
                break;
            }
            report(id, `Withdrawing ${coins} Coins for ${stop.keeper}: ${batch.map(entry => `${entry.count} ${entry.need.item}`).join(', ')}`);
            const cutDiamond = dragonShop && !(port.stock().diamond > 0);
            if (dragonShop) {
                for (const item of ['Dramen staff', ...(cutDiamond ? ['Uncut diamond', 'Chisel'] : ['Diamond'])]) {
                    if (!(await port.withdraw(item, 1))) throw new SupplyUnavailableError(`Need ${item} to reach Jakut`, stop.needs.map(need => need.item));
                }
            }
            if (travelFood && !(await port.withdraw(travelFood, 3))) throw new Error('Could not withdraw food for shopping');
            if (!(await port.withdraw('Coins', coins)) || port.held('Coins') < coins) throw new Error('Coin withdrawal did not land');
            if (!(await port.closeBank(dragonShop ? undefined : stop.tile, plan.needs))) throw new Error('Bank did not close before shopping');
            report(id, `Travelling to ${stop.keeper} for ${batch.map(entry => `${entry.count} ${entry.need.item}`).join(', ')}`, stop.tile);
            let returned = true;
            try {
                if (dragonShop && (!(await port.equip('Dramen staff')) || cutDiamond && !(await dragonShop.cutDiamond?.()))) {
                    throw new SupplyUnavailableError('Could not prepare Dramen staff and Diamond for Jakut', stop.needs.map(need => need.item));
                }
                if (!(await (dragonShop ? dragonShop.enter() : port.walk(stop.tile)))) throw new SupplyUnavailableError(`Cannot reach ${stop.keeper}`, stop.needs.map(need => need.item));
                const reserve = Math.max(0, SHOPPING_RESERVE - Math.max(0, coins - port.held('Coins')));
                let availableBudget = Math.min(budget, port.held('Coins') - reserve);
                report(id, `Opening ${stop.keeper}'s shop`, stop.tile);
                if (!(await port.shop(stop.keeper))) throw new SupplyUnavailableError(`Cannot trade ${stop.keeper}`, stop.needs.map(need => need.item));
                try {
                    for (const { need, offer, count, banked } of batch) {
                        const key = requirementKey(need);
                        const purchaseKey = offer.fillVials ? offer.item.name : key;
                        if (cooldowns[shopStockKey(offer)] > Date.now()) continue;
                        const available = await port.shopStock(purchaseKey);
                        const limited = options.bestEffort || need.minimum || hasAlternatives(need);
                        if (limited && !allowance.has(key)) allowance.set(key, available);
                        if (available <= 0) {
                            markSoldOut(offer);
                            allowance.set(key, 0);
                            report(id, `Skipping ${need.item}: ${stop.keeper} has no stock`, stop.tile);
                            continue;
                        }
                        const amount = Math.min(count, available);
                        let cost = 0;
                        for (let i = 0; i < amount; i++) cost += unitPrice(offer.item, offer.shop, available - i);
                        if (cost > availableBudget || cost > port.held('Coins') - reserve) {
                            if (!options.bestEffort) throw new Error(`Cannot afford ${amount} ${need.item} at current shop stock`);
                            allowance.set(key, 0);
                            report(id, `Skipping ${need.item}: current shop price exceeds the purchase budget`, stop.tile);
                            continue;
                        }
                        report(id, `Buying ${amount} ${offer.item.name} from ${stop.keeper} (${banked}/${need.count} banked)`, stop.tile);
                        const before = port.held(purchaseKey);
                        const beforeCoins = port.held('Coins');
                        await port.buy(purchaseKey, amount);
                        const bought = Math.max(0, port.held(purchaseKey) - before);
                        const soldOut = bought >= available || await port.shopStock(purchaseKey) === 0;
                        if (soldOut) markSoldOut(offer);
                        if (offer.fillVials) toFill += bought;
                        if (!limited && bought === 0 && !soldOut) throw new SupplyStockError(`Purchase of ${need.item} did not arrive`, [need.item]);
                        if (limited) {
                            allowance.set(key, bought < amount ? 0 : Math.max(0, allowance.get(key)! - bought));
                            if (bought < amount) report(id, `Skipping the remaining ${need.item}: only ${bought}/${amount} purchased`, stop.tile);
                        }
                        availableBudget -= Math.max(0, beforeCoins - port.held('Coins'));
                    }
                } finally {
                    await port.closeShop();
                }
            } catch (error) {
                if (error instanceof BankTravelInterrupted && options.shopCooldowns && newShopCooldownUntil > Date.now()) Execution.noteProgress();
                const fallback = error instanceof SupplyUnavailableError && error.items.every(item => plan.needs.some(need => need.item.toLowerCase() === item && hasAlternatives(need)));
                if (!options.bestEffort && !fallback && error instanceof SupplyStockError) {
                    if (!dragonShop) {
                        await bank(port);
                        await port.deposit();
                    }
                    throw error;
                }
                if ((!options.bestEffort && !fallback) || !(error instanceof SupplyUnavailableError)) throw error;
                report(id, `${error.message}; trying remaining suppliers`);
                for (const need of stop.needs) allowance.set(requirementKey(need), 0);
            } finally {
                if (dragonShop) {
                    returned = await dragonShop.leave();
                    if (returned) {
                        await bank(port);
                        await port.deposit();
                    }
                }
            }
            if (!returned) throw new SupplyUnavailableError('Could not return from Zanaris after shopping', stop.needs.map(need => need.item));
            if (toFill > 0 && port.fillVials) {
                report(id, `Filling ${toFill} vials at Falador fountain`, VIAL_FOUNTAIN);
                const before = port.held('Vial of water');
                await port.fillVials(toFill);
                const filled = port.held('Vial of water') - before;
                if (filled < toFill) {
                    for (const need of stop.needs) if (need.item.toLowerCase() === 'vial of water') allowance.set(requirementKey(need), 0);
                    report(id, `Only ${filled}/${toFill} vials filled; trying remaining suppliers`);
                }
            }
            report(id, `Banking purchases from ${stop.keeper}`);
            if (!dragonShop) {
                await bank(port);
                await port.deposit({ retryClosedBank: true, allowHerbCleaning: options.allowHerbCleaning });
            }
            const stock = port.stock();
            if (batch.some(({ need, banked }) => (stock[requirementKey(need).toLowerCase()] ?? 0) > banked)) Execution.noteProgress();
        }
        const shortages = stop.needs.filter(need => missing(need) > 0);
        if (shortages.length) report(id, `Deferred: ${shortages.map(need => `${missing(need)} ${need.item}`).join(', ')}`);
        report(id, `${stop.keeper} supplies banked: ${stop.needs.map(need => `${need.count - missing(need)}/${need.count} ${need.item}`).join(', ')}`, undefined, 'done');
    }
    if (options.bestEffort) {
        if (!(await port.closeBank())) throw new Error('Bank did not close after shopping');
        return;
    }
    const shortages = bankNeeds().filter(need => supplyOffer(need.item) && (port.stock()[requirementKey(need).toLowerCase()] ?? 0) < (need.minimum ?? need.count));
    if (shortages.length) throw new SupplyStockError(`Insufficient shop stock: ${shortages.map(need => need.item).join(', ')}`, shortages.map(need => need.item));
    rebaseConsumables(plan, port.stock());
    report('loadout', `Packing supplies for ${plan.label}`);
    let packed = false;
    for (const need of bankNeeds()) {
        if (skipFare(need)) continue;
        const count = need.carry ?? 0;
        if (count <= 0) continue;
        const key = requirementKey(need);
        const before = port.held(key);
        report('loadout', `Withdrawing ${count} ${need.item} for ${plan.label}`);
        if (!(await port.withdraw(key, count)) || port.held(key) < count) {
            const message = `Could not withdraw ${count} usable ${need.item}`;
            if (Bank.closePending()) throw new ProvisionCloseError(message, `while withdrawing ${count} ${need.item}`);
            if (deferCarrier(need, 'loadout')) continue;
            throw new Error(message);
        }
        packed ||= before < count;
    }
    if (!(await port.closeBank(plan.travel, plan.needs, plan.wilderness))) throw new ProvisionCloseError('Bank did not close after provisioning');
    report('loadout', `Supplies packed for ${plan.label}`, undefined, 'done');
    report('equip', `Preparing equipment for ${plan.label}`);
    for (const need of plan.needs.filter(n => n.equip)) {
        const key = requirementKey(need);
        const count = need.carry ?? 1;
        report('equip', `Equipping ${need.item}`);
        const equipped = await port.equip(key);
        if (port.worn(key) >= count) continue;
        if (!equipped && port.held(key) >= count && !EventSignal.pending()) {
            report('equip', `Retrying equip of ${need.item}`);
            await port.equip(key);
            if (port.worn(key) >= count) continue;
        }
        throw new Error(`Failed to equip ${need.item}`);
    }
    if (packed) Execution.noteProgress();
    report('equip', 'Equipment ready', undefined, 'done');
}
