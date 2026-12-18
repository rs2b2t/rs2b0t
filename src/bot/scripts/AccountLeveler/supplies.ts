import { selectRuneLegs } from '../../data/runeLegs.js';
import { reader, type WorldTile } from '../../adapter/ClientAdapter.js';
import { BankTeleport } from '../../api/bank/BankTeleport.js';
import { Bank } from '../../api/bank/Bank.js';
import { Banking } from '../../api/bank/Banking.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Shop } from '../../api/shop/Shop.js';
import { unitPrice } from '../../api/shop/StockModel.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { Reach } from '../../api/walking/Reach.js';
import { driveUntil } from '../../api/ai/quests/exec/prompts.js';
import { Skills } from '../../api/skills/Skills.js';
import Tile from '../../geometry/Tile.js';
import { isFletchableLogName, THREE_TICK_WOODCUT } from '../GatheringBot/TickManipLogic.js';
import { levelerTravelZones } from './travel.js';
import { isRuneGearShop, purchaseBudget, shopStockKey, supplyOffer, supplyOffers, type SupplyOffer } from './offers.js';
import { SHOPPING_RESERVE, shoppingStops } from './shopping.js';
import { requirementKey, type ActivityPlan, type Requirement } from './types.js';
import { fillSupplyVials, VIAL_FOUNTAIN } from './vials.js';
import { cutTravelDiamond, enterDragonShop, gameZanarisPort, inDragonMarket, inZanaris, leaveZanaris, openZanarisBank } from './zanaris.js';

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
    constructor(message: string, items: readonly string[]) {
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

export interface SupplyPort {
    bank(): Promise<boolean>;
    deposit(options?: { retryClosedBank?: boolean }): Promise<void>;
    stock(): Record<string, number>;
    held(name: string): number;
    worn(name: string): number;
    equipment(): string[];
    unequip(name: string): Promise<boolean>;
    withdraw(name: string, count: number): Promise<boolean>;
    closeBank(destination?: WorldTile, keep?: readonly Requirement[], wilderness?: boolean): Promise<boolean>;
    atDestination?(tile: WorldTile): boolean;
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

export function gameSupplyPort(log: (message: string) => void): SupplyPort {
    const travelRadius = 3;
    return {
        bank: async () => {
            if (inDragonMarket(reader.worldTile()) && !(await leaveZanaris(gameZanarisPort(log)))) return false;
            if (inZanaris(reader.worldTile())) {
                if (!(await openZanarisBank(log))) return false;
                await Bank.setNoteMode(false);
                return true;
            }
            if (!(await Banking.open({ log, avoidZones: levelerTravelZones() })) || !(await Bank.waitReady())) return false;
            await Bank.setNoteMode(false);
            return true;
        },
        async deposit({ retryClosedBank = false } = {}) {
            await Bank.depositInventory();
            if (await Execution.delayUntil(() => Inventory.used() === 0, 4000)) return;
            if (retryClosedBank && !Bank.isOpen() && !EventSignal.pending() && await this.bank() && await Bank.backpackReady()) {
                return this.deposit();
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
        withdraw: (name, count) => name.startsWith('#') ? Bank.withdrawXById(Number(name.slice(1)), count) : Bank.withdrawX(name, count),
        closeBank: (to, keep = [], wilderness = false) => to ? BankTeleport.depart(to, keep, levelerTravelZones(to, wilderness), log) : Bank.close(),
        atDestination: tile => {
            const here = reader.worldTile();
            return here !== null && Tile.from(here).distanceTo(tile) <= travelRadius;
        },
        walk: async tile => (inZanaris(tile) || await leaveZanaris(gameZanarisPort(log)))
            && await Traversal.walkResilient(new Tile(tile.x, tile.z, tile.level), { radius: travelRadius, timeoutMs: 120000, avoidZones: levelerTravelZones(), log }),
        shop: async keeper => {
            if (isRuneGearShop(keeper) && Quests.status('Dragon Slayer') !== 'complete') return false;
            if (keeper !== 'Oziach') return Shop.open(keeper);
            const opened = await Reach.entityOp({
                find: () => Npcs.query().name(keeper).action('Trade').nearest(),
                op: 'Trade', what: keeper, openWhenUnreachable: true, log,
                expect: () => Shop.isOpen() || ChatDialog.isOpen()
            });
            return opened === 'done' && driveUntil(Shop.isOpen, ['Can I buy a rune plate mail body now please?'], log, 15_000);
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
    const markSoldOut = (offer: SupplyOffer) => {
        const key = shopStockKey(offer);
        const now = Date.now();
        if (cooldowns[key] > now) return;
        const delay = Math.round((20 + 10 * Math.random()) * 60_000);
        cooldowns[key] = now + delay;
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
    report('bank:start', 'Depositing inventory before checking supplies');
    await port.deposit({ retryClosedBank: true });
    if (!(await port.closeBank())) throw new Error('Could not close bank to remove equipment');
    for (const name of port.equipment()) {
        report('bank:start', `Removing ${name} before banking equipment`);
        const removed = () => !port.worn(name) && port.held(name) > 0;
        if (await port.unequip(name) || removed()) continue;
        report('bank:start', `Retrying removal of ${name}`);
        if (!(await port.unequip(name)) && !removed()) throw new Error(`Could not remove ${name}`);
    }
    report('bank:start', 'Banking equipment and checking the shopping list');
    await bank(port);
    await port.deposit({ retryClosedBank: true });
    report('bank:start', 'Bank inventory checked', undefined, 'done');
    if (plan.id === 'pick-and-spin-flax' && plan.travel && port.atDestination?.(plan.travel)) {
        plan = { ...plan, needs: plan.needs.filter(need => need.item !== 'Coins') };
    }
    for (const need of plan.needs) {
        const key = requirementKey(need);
        const available = port.stock()[key.toLowerCase()] ?? 0;
        if (available < (need.minimum ?? need.count) && !supplyOffer(need.item)) {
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
    for (const stop of shoppingStops(plan.needs, port.stock())) {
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
                await port.deposit();
            }
        }
        const shortages = stop.needs.filter(need => missing(need) > 0);
        if (shortages.length) report(id, `Deferred: ${shortages.map(need => `${missing(need)} ${need.item}`).join(', ')}`);
        report(id, `${stop.keeper} supplies banked: ${stop.needs.map(need => `${need.count - missing(need)}/${need.count} ${need.item}`).join(', ')}`, undefined, 'done');
    }
    if (options.bestEffort) {
        if (!(await port.closeBank())) throw new Error('Bank did not close after shopping');
        return;
    }
    const shortages = plan.needs.filter(need => supplyOffer(need.item) && (port.stock()[requirementKey(need).toLowerCase()] ?? 0) < (need.minimum ?? need.count));
    if (shortages.length) throw new SupplyStockError(`Insufficient shop stock: ${shortages.map(need => need.item).join(', ')}`, shortages.map(need => need.item));
    rebaseConsumables(plan, port.stock());
    report('loadout', `Packing supplies for ${plan.label}`);
    for (const need of plan.needs) {
        const count = need.carry ?? 0;
        const key = requirementKey(need);
        if (count > 0) report('loadout', `Withdrawing ${count} ${need.item} for ${plan.label}`);
        if (count > 0 && (!(await port.withdraw(key, count)) || port.held(key) < count)) {
            if (deferCarrier(need, 'loadout')) continue;
            throw new Error(`Could not withdraw ${count} usable ${need.item}`);
        }
    }
    if (!(await port.closeBank(plan.travel, plan.needs, plan.wilderness))) throw new Error('Bank did not close after provisioning');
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
    report('equip', 'Equipment ready', undefined, 'done');
}
