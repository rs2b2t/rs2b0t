import { CLUE_DB, CASKET_IDS } from '../../api/ai/clues/data/cluedb.js';
import { SPADE_NAME } from '../../api/ai/clues/data/toolAcquire.js';
import { GUARDIAN_WEAPON_IDS, MIN_SHARKS, SHARK_ID, SUPERANTI, hardClueKit } from '../../api/ai/clues/hardClueKit.js';
import { hardKitSnapshot } from '../../api/ai/clues/hardCluePreparation.js';
import { AXE_NAMES, KHARAZI_CLUES, MACHETE } from '../../api/ai/clues/kharaziTravel.js';
import { foodForms } from '../../api/combat/food.js';
import { TRAIL_FOOD_CAP } from '../../api/ai/clues/packPlan.js';
import { heldClueLikeId } from '../../api/ai/clues/SolveClue.js';
import { openClueBank } from '../../api/ai/clues/bankAccess.js';
import { Bank } from '../../api/bank/Bank.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { liveCatalog, tradeable } from '../../api/market/catalog.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { dragonArmourTrip as trip } from '../../runtime/WorldSwitch.js';
import { buyMarketItem, marketItemId } from '../AccountLeveler/market.js';
import { shoppingReserve } from '../AccountLeveler/offers.js';

const coins = 995;
const retryMs = 5 * 60_000;
type Need = { choices: readonly number[]; target: number; batch?: number; buy?: readonly number[] };

function requirements(id: number, food: string, foodCount: number): Need[] {
    const row = CLUE_DB[id];
    const needs: Need[] = [];
    const add = (names: readonly string[], target = 1) => {
        const choices = names.map(item => marketItemId({ item }, {}, 0)).filter(n => n !== undefined);
        if (choices.length && target > 0) needs.push({ choices, target });
    };
    if (row.obj.includes('_hard_')) {
        const kit = hardClueKit(hardKitSnapshot(true));
        if (kit === 'attack' || kit === 'lost-city') return [];
        needs.push({ choices: GUARDIAN_WEAPON_IDS, target: 1 },
            { choices: SUPERANTI.map(i => i.id), target: 1, batch: 50, buy: SUPERANTI.filter(i => i.doses >= 3).map(i => i.id) },
            { choices: [SHARK_ID], target: MIN_SHARKS });
    } else if (food) add(foodForms(food), Math.min(TRAIL_FOOD_CAP, foodCount));
    if (row.type === 'dig') add([SPADE_NAME]);
    for (const name of row.items ?? []) add([name]);
    if (KHARAZI_CLUES.has(id)) {
        add([MACHETE]);
        add([...AXE_NAMES].reverse());
    }
    return needs;
}

function owned(need: Need): number {
    return [...Bank.items(), ...Inventory.items(), ...Equipment.items()].reduce((count, i) =>
        count + (need.choices.includes(i.id) && !i.noted ? i.count : 0), 0);
}

async function room(slots: number): Promise<void> {
    if (Inventory.free() >= slots) return;
    const clue = CLUE_DB[heldClueLikeId() ?? -1];
    for (const item of Inventory.items()) {
        if (item.id === clue?.puzzle?.id || item.id === clue?.keyFrom?.keyId) continue;
        if (Inventory.free() >= slots) return;
        if (tradeable(item.id) && !CLUE_DB[item.id] && !CASKET_IDS[item.id]) await Bank.depositXById(item.id, item.count);
    }
    if (Inventory.free() < slots) throw new Error('Insufficient backpack space for the Seers trade');
}

async function shortage(need: Need): Promise<number> {
    if (owned(need) < need.target) {
        for (const id of need.choices) {
            const note = liveCatalog().notedOf.get(id);
            if (note === undefined) continue;
            const banked = Bank.countById(note);
            if (banked > 0) {
                await room(1);
                if (!await Bank.withdrawXById(note, banked)) throw new Error('Could not withdraw banked supply notes');
            }
            const held = Inventory.countById(note);
            if (!held) continue;
            const before = Bank.countById(id);
            if (!await Bank.depositXById(note, held) || !await Execution.delayUntil(() => Bank.countById(id) >= before + held, 4000)) {
                throw new Error('Could not verify the unnoted supplies in the bank');
            }
            if (owned(need) >= need.target) break;
        }
    }
    return Math.max(0, need.target - owned(need));
}

export class ClueMarket {
    private retryAt = 0;

    constructor(private readonly food: string, private readonly foodCount: number, private readonly report: (message: string) => void) {}

    validate(): boolean {
        return Date.now() < this.retryAt || trip.status() !== 'home';
    }

    private wait(reason: string): void {
        this.report(`${reason}. Retrying clue supplies in 5 minutes`);
        this.retryAt = Date.now() + retryMs;
    }

    async execute(): Promise<void> {
        if (Date.now() < this.retryAt) return;
        const phase = trip.status();
        if (phase === 'failed') {
            const reason = trip.failureReason();
            trip.clearFailure();
            this.wait(reason ?? 'Could not complete the Seers trip');
        } else if (phase === 'return-pending') {
            if (!trip.returnHome(false)) this.wait('Could not return to the original world');
        } else if (phase === 'shopping') {
            let reason: string | undefined;
            try {
                await this.open();
                const id = heldClueLikeId();
                if (id === null || !CLUE_DB[id]) throw new Error('The clue scroll is missing from the pack');
                await this.restock(id);
            } catch (error) {
                if (error instanceof ScriptAborted) throw error;
                reason = String(error);
            }
            if (Bank.isOpen()) await Bank.close();
            if (!trip.returnHome(!reason, reason)) this.wait(reason ?? 'Could not return to the original world');
        }
    }

    async prepare(id: number): Promise<boolean> {
        if (!trip.world()) return true;
        try {
            if (!await Bank.waitReady(4000, this.report) || !await Bank.backpackReady(undefined, this.report)) return false;
            if (!Inventory.countById(id)) {
                this.report('Waiting for the held scroll in the bank backpack');
                return false;
            }
            return await this.restock(id);
        } catch (error) {
            if (error instanceof ScriptAborted) throw error;
            this.wait(String(error));
            return false;
        }
    }

    private async open(): Promise<void> {
        if (!await openClueBank(this.report) || !await Bank.waitReady() || !await Bank.backpackReady()) {
            throw new Error('Could not read the bank after the world switch or trade');
        }
    }

    private async restock(id: number): Promise<boolean> {
        const reserve = shoppingReserve(Bank.countById(coins) + Inventory.countById(coins));
        for (const need of requirements(id, this.food, this.foodCount)) {
            const missing = await shortage(need);
            if (!missing) continue;
            const choices = need.buy ?? need.choices;
            const quantity = need.batch ?? missing;
            const names = choices.map(i => liveCatalog().byId.get(i)?.name ?? '#' + i).join(' / ');
            this.report(`Seeking ${quantity} ${names} at W1 Seers Market`);
            if (trip.world() !== 1) {
                if (!await Bank.close() || !trip.visit()) throw new Error('Could not switch to World 1 for clue supplies');
                return false;
            }
            for (const choice of choices) {
                if (!liveCatalog().byId.has(choice)) continue;
                const heldCoins = Inventory.countById(coins);
                if (heldCoins && !await Bank.depositXById(coins, heldCoins)) throw new Error('Could not bank carried coins before shopping');
                const maxUnitPrice = Math.floor((Bank.countById(coins) - reserve) / quantity);
                if (maxUnitPrice < 1) throw new Error(`Insufficient GP for ${names} after the shopping reserve`);
                await room(2);
                if (!await Bank.close()) throw new Error('Could not close the bank to shop');
                const result = await buyMarketItem({ world: 1, id: choice, quantity, exactQuantity: true, reserve, maxUnitPrice, log: this.report });
                await this.open();
                if (!await shortage(need)) break;
                if (result !== 'unavailable') throw new Error(`Could not verify the purchase of ${names}`);
            }
            if (owned(need) < need.target) throw new Error(`No affordable Seers stock for ${names}`);
        }
        return true;
    }
}
