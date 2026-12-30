import { itemName } from '#/bot/data/itemName.js';
import { reader } from '../../../../adapter/ClientAdapter.js';
import type { WorldTile } from '../../../../adapter/ClientAdapter.js';
import { Input } from '../../../../input/Input.js';
import { Bank } from '../../../bank/Bank.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { liveCatalog } from '../../../market/catalog.js';
import { executeStep, openBankLeg } from '../exec/steps.js';
import { IKOV_OBJ } from '../defs/ikov/areas.js';
import { QUEST_FOOD_ITEMS } from '../food.js';
import { resumePreparation } from './resumePreparation.js';
import { BANK_SLOTS, UNBANKABLE_IDS } from './room.js';
import { leftTile, tileKey } from './stranded.js';
import type { QuestModule, QuestSnapshot, QuestStep } from './types.js';

type Log = (message: string) => void;
type KeepPack = (pack: readonly RecoveryItem[]) => boolean;
export interface RecoveryItem { id: number; name: string | null; count: number; noted?: boolean }
/** What turned a try away when it is something that clears by itself. */
export type TemporaryRefusal = 'combat' | 'snapshot' | 'tile';
/** What a retreat came to: still going, at the bank, short of it on a way out or a bank walk that failed, or kept where it stands for good. */
export type Retreat = 'underway' | 'bank' | 'exitFailed' | 'walkFailed' | 'blocked';
interface Stuck { reason: string; retreat: Exclude<Retreat, 'bank'>; refusal?: TemporaryRefusal }
export interface QuestBankResetPort {
    inventory(): RecoveryItem[] | null;
    equipment(): RecoveryItem[];
    tile(): WorldTile | null;
    inCombat(): boolean;
    openBank(module: QuestModule, log: Log): Promise<boolean>;
    closePending?(): boolean;
    closeBank(): Promise<boolean>;
    bankInventory(): Promise<RecoveryItem[] | null>;
    bankIds?(): number[] | null;
    confirmEquipmentDeposit?(equipment: RecoveryItem[]): Promise<boolean>;
    depositAll(): Promise<void>;
    unequip(id: number): Promise<boolean>;
    withdraw(id: number, qty: number): Promise<boolean>;
    equip(id: number, qty: number, wornId: number): Promise<boolean>;
    runStep(step: QuestStep, module: QuestModule, log: Log): Promise<boolean>;
}

function backpackId(wornId: number): number {
    return wornId === IKOV_OBJ.BOOTS_WORN ? IKOV_OBJ.BOOTS : wornId;
}

const livePort: QuestBankResetPort = {
    inventory: () => Bank.isOpen()
        ? reader.bankSideSnapshotReady() ? Inventory.items() : null
        : reader.inventorySnapshotReady() && reader.inventorySize() === 28 ? Inventory.items() : null,
    equipment: () => Equipment.items(),
    tile: () => Game.tile(),
    inCombat: () => Game.inCombat(),
    openBank: async (module, log) => Bank.isOpen() ? Bank.waitReady(4000, log)
        : openBankLeg('recovery: no reachable bank', module.bank === 'nearest' ? undefined : module.bank, log),
    closePending: () => Bank.closePending(),
    closeBank: () => Bank.close(10_000),
    bankInventory: async () => await Bank.backpackReady() ? Inventory.items() : null,
    bankIds: () => Bank.snapshotReady() ? Bank.items().map(item => item.id) : null,
    confirmEquipmentDeposit: async equipment => {
        const deposited = () => {
            const bank = Bank.items();
            return equipment.every(item => count(bank, backpackId(item.id)) >= item.count);
        };
        if (deposited()) return true;
        await Execution.delayUntil(() => !Bank.isOpen() || deposited(), 4000);
        return Bank.isOpen() && deposited();
    },
    depositAll: () => Bank.depositAllMatching((_, id) => !UNBANKABLE_IDS.has(id)),
    unequip: async id => {
        const worn = reader.equipment().find(item => item.id === id);
        if (!worn) return true;
        const op = worn.ops.findIndex(op => op?.toLowerCase() === 'remove');
        if (op < 0 || !(await Input.invButton(id, worn.slot, worn.comId, op + 1))) return false;
        return Execution.delayUntil(() => !reader.equipment().some(item => item.id === id), 3000);
    },
    withdraw: async (id, qty) => {
        await Bank.setNoteMode(false);
        return Bank.withdrawXById(id, qty);
    },
    equip: async (id, qty, wornId) => {
        const worn = () => count(Equipment.items(), wornId) >= qty;
        const wearable = () => {
            if (!reader.inventorySnapshotReady() || Bank.isOpen()) return undefined;
            return Inventory.items().find(item => item.id === id && item.actions().some(op => /^(wield|wear|equip)$/i.test(op)));
        };
        await Execution.delayUntil(() => worn() || !!wearable(), 10_000);
        if (worn()) return true;
        const item = wearable();
        const op = item?.actions().find(op => /^(wield|wear|equip)$/i.test(op));
        return !!item && !!op && await item.interact(op) && Execution.delayUntil(worn, 10_000);
    },
    runStep: (step, module, log) => executeStep(step, module.hops ?? [], log)
};

function totals(items: RecoveryItem[]): RecoveryItem[] {
    const counts = new Map<number, RecoveryItem>();
    for (const item of items) {
        if (item.count <= 0) continue;
        const found = counts.get(item.id);
        if (found) found.count += item.count;
        else counts.set(item.id, { id: item.id, name: item.name, count: item.count, noted: item.noted });
    }
    return [...counts.values()];
}

const count = (items: RecoveryItem[], id: number): number => items.reduce((sum, item) => sum + (item.id === id ? item.count : 0), 0);
const bankable = (item: RecoveryItem): boolean => item.count > 0 && !UNBANKABLE_IDS.has(item.id);

export function bankShortfall(bank: number[], pack: RecoveryItem[], worn: RecoveryItem[] = []): number {
    const ids = new Set(bank);
    for (const item of pack) {
        if (!bankable(item)) continue;
        const id = item.noted ? liveCatalog().unnotedOf.get(item.id) : item.id;
        if (id === undefined) return 0;
        ids.add(id);
    }
    for (const item of worn) if (item.count > 0) ids.add(backpackId(item.id));
    return Math.max(0, ids.size - BANK_SLOTS);
}

export function fragileCargoReason(inventory: readonly RecoveryItem[]): string | undefined {
    if (inventory.some(item => item.id === 431 && item.count > 0)) return 'deliver the Karamja rum before a bank reset';
    if (inventory.some(item => [723, 724, 725, 726].includes(item.id) && item.count > 0)) return 'finish the filled Legends bowl step before a bank reset';
}

/** Why this pack must not be taken to a bank, or null when it may. */
function fragilePack(inventory: RecoveryItem[]): string | null {
    if (inventory.some(item => item.id === 431 && item.count > 0)) return 'deliver the Karamja rum before a bank reset';
    if (inventory.some(item => [723, 724, 725, 726].includes(item.id) && item.count > 0)) return 'finish the filled Legends bowl step before a bank reset';
    return null;
}

export class QuestBankReset {
    private saved: { module: QuestModule; inventory: RecoveryItem[]; equipment: RecoveryItem[]; checkRationsOnArrival: boolean } | null = null;
    private prepared = false;
    private restoring = false;
    private taken = false;
    private retreatedTo: WorldTile | null = null;
    reason = '';
    /** Set when the last try was turned away by something that clears by itself; null when the refusal stands. */
    refusal: TemporaryRefusal | null = null;

    constructor(private readonly food: string | null = null, private readonly port: QuestBankResetPort = livePort) {}

    get pending(): boolean { return this.saved !== null; }
    get banked(): boolean { return this.prepared; }
    /** Whether the loadout has started to come off the account; false again once it is restored. */
    get unpacked(): boolean { return this.taken; }
    get supplies(): { item: string; id: number; count: number }[] {
        return this.saved ? totals([...this.saved.inventory, ...this.saved.equipment.map(item => ({ ...item, id: backpackId(item.id) }))])
            .map(item => ({ item: item.name ?? `#${item.id}`, id: item.id, count: item.count })) : [];
    }

    async tick(module: QuestModule, snap: QuestSnapshot, log: Log, readBank?: () => void): Promise<boolean> {
        return await this.prepare(module, snap, log) && this.restore(log, readBank);
    }

    async prepare(module: QuestModule, snap: QuestSnapshot, log: Log, makeRoom?: (log: Log) => Promise<void>, canKeepPack?: KeepPack): Promise<boolean> {
        if (this.saved && this.saved.module.record.id !== module.record.id) return this.fail('restore the previous quest loadout before switching quests', log);
        if (this.prepared) return true;
        if (this.port.inCombat()) return this.fail('leave combat before resetting the loadout', log, 'combat');
        if (!this.saved) {
            const stuck = await this.leaveArea(module, log);
            if (stuck) return this.fail(stuck.reason, log, stuck.refusal);
            const inventory = this.port.inventory();
            if (!inventory) return this.fail('waiting for a complete inventory snapshot after retreating', log, 'snapshot');
            const plan = resumePreparation(module, { ...snap, journal: 'inProgress', freeSlots: 0 }, inventory, this.food);
            const keep = plan ? new Set(plan.keepIds) : null;
            const caps = new Map(plan?.caps.map(item => [item.id, item.qty]));
            this.saved = {
                module,
                checkRationsOnArrival: module.record.id === 'mortton',
                inventory: totals(inventory).filter(item => bankable(item) && item.id !== 995 && (!keep || keep.has(item.id)))
                    .map(item => ({ ...item, count: Math.min(item.count, caps.get(item.id) ?? item.count) })).filter(item => item.count > 0),
                equipment: totals(this.port.equipment())
            };
        }
        if (!(await this.clearLoadout(module, log, makeRoom, canKeepPack))) return false;
        const gear = this.saved.equipment;
        if (gear.length && this.port.confirmEquipmentDeposit && !(await this.port.confirmEquipmentDeposit(gear))) {
            return this.fail('waiting for removed equipment to appear in the bank', log);
        }
        this.prepared = true;
        this.settled();
        return true;
    }

    // Why: a reset held up by combat has nothing left to do where it stands, and only getting away from the attacker ends the wait.

    /** Heads for the bank by the way `prepare` takes, without touching the loadout; once there it stays put. `blocked` leaves its cause in `reason`. */
    async retreat(module: QuestModule, log: Log): Promise<Retreat> {
        const here = this.port.tile();
        if (!here || !this.retreatedTo || leftTile(this.retreatedTo, here)) {
            const stuck = this.saved ? null : await this.leaveArea(module, log);
            if (stuck?.retreat === 'blocked') this.fail(stuck.reason, log);
            if (stuck) return stuck.retreat;
            if (!(await this.port.openBank(module, log))) return 'walkFailed';
            this.retreatedTo = this.port.tile();
        }
        // Why: nothing can be eaten with the bank open, and an attacker outwalked on the way may catch up after the arrival.
        if (this.port.inCombat()) await this.port.closeBank();
        return 'bank';
    }

    /** Out of the quest's own area by its recovery step and declared exit; null once a bank walk may start, or what stopped it. */
    private async leaveArea(module: QuestModule, log: Log): Promise<Stuck | null> {
        const inventory = this.port.inventory();
        if (!inventory) return { reason: 'waiting for a complete inventory snapshot', retreat: 'underway', refusal: 'snapshot' };
        const fragile = fragilePack(inventory);
        if (fragile) return { reason: fragile, retreat: 'blocked' };
        const tile = this.port.tile();
        if (!tile) return { reason: 'waiting for a known tile before retreating', retreat: 'underway', refusal: 'tile' };
        const from = tileKey(tile);
        const step = module.recover?.(tile);
        if (step && !(await this.port.runStep(step, module, log))) return { reason: 'quest recovery has not reached a safe bank route', retreat: 'exitFailed' };
        const recovered = this.port.tile();
        const needsExit = recovered && (module.resumeAt?.(recovered) ?? (recovered.z >= 6400 || recovered.level > 0));
        if (needsExit && module.exit && !(await module.exit(log))) return { reason: 'quest exit has not reached a safe bank route', retreat: 'exitFailed' };
        const current = this.port.tile();
        if (!current) return { reason: 'waiting for a known tile after retreating', retreat: 'underway', refusal: 'tile' };
        if (module.resumeAt?.(current)) {
            // Why: a recovery step can land in the next of several areas, each left by its own step, so only an account that has not moved has no way out.
            return { reason: 'this quest area needs an explicit safe exit before banking; finish or leave the area first', retreat: tileKey(current) === from ? 'blocked' : 'underway' };
        }
        return null;
    }

    async restore(log: Log, readBank?: () => void, makeRoom?: (log: Log) => Promise<void>): Promise<boolean> {
        const saved = this.saved;
        if (!saved) return true;
        if (this.port.inCombat()) return this.fail('leave combat before restoring the quest loadout', log, 'combat');
        if (this.port.closePending?.() && !(await this.port.closeBank())) return this.fail('waiting for bank close acknowledgement', log);
        if (!this.restoring) {
            if (!(await this.clearLoadout(saved.module, log, makeRoom))) return false;
            this.restoring = true;
        }
        const toEquip = saved.equipment.filter(item => count(this.port.equipment(), item.id) < item.count);
        if (toEquip.length) {
            const pack = this.port.inventory();
            const toDraw = toEquip.filter(item => !pack || count(pack, backpackId(item.id)) + count(this.port.equipment(), item.id) < item.count);
            if (toDraw.length && !(await this.port.openBank(saved.module, log))) return this.fail('cannot reopen the bank to restore equipment', log);
            for (const item of toDraw) {
                const inventory = await this.port.bankInventory();
                if (!inventory) return this.fail('waiting for the bank backpack before restoring equipment', log);
                const draw = item.count - count(this.port.equipment(), item.id) - count(inventory, backpackId(item.id));
                if (draw > 0 && !(await this.port.withdraw(backpackId(item.id), draw))) return this.fail(`cannot restore equipped ${itemName(item.id, item.name)}; keep this quest selected and check the bank`, log);
            }
            if (!(await this.port.closeBank())) return this.fail('could not close the bank to equip the loadout', log);
            for (const item of toEquip) {
                if (!(await this.port.equip(backpackId(item.id), item.count, item.id)) || count(this.port.equipment(), item.id) < item.count) {
                    return this.fail(`could not re-equip ${itemName(item.id, item.name)}`, log);
                }
            }
        }
        if (!(await this.port.openBank(saved.module, log))) return this.fail('cannot reopen the bank to restore quest items', log);
        for (const item of saved.inventory) {
            const inventory = await this.port.bankInventory();
            if (!inventory) return this.fail('waiting for the bank backpack before restoring quest items', log);
            const missing = item.count - count(inventory, item.id);
            if (missing > 0 && !(await this.port.withdraw(item.id, missing))) return this.fail(`cannot restore quest item ${itemName(item.id, item.name)}; keep this quest selected and check the bank`, log);
        }
        const inventory = await this.port.bankInventory();
        if (!inventory || saved.inventory.some(item => count(inventory, item.id) < item.count)) return this.fail('quest inventory restoration is incomplete', log);
        if (saved.equipment.some(item => count(this.port.equipment(), item.id) < item.count)) return this.fail('quest equipment restoration is incomplete', log);
        readBank?.();
        if (!(await this.port.closeBank())) return this.fail('could not close the bank after restoring the loadout', log);
        this.saved = null;
        this.prepared = false;
        this.restoring = false;
        this.taken = false;
        this.settled();
        return true;
    }

    private async clearLoadout(module: QuestModule, log: Log, makeRoom?: (log: Log) => Promise<void>, canKeepPack?: KeepPack): Promise<boolean> {
        if (!(await this.port.openBank(module, log))) return this.fail('cannot reach a bank for the loadout reset', log);
        const pack = await this.port.bankInventory();
        if (!pack) return this.fail('waiting for the bank backpack before depositing', log);
        const bank = this.port.bankIds?.();
        const worn = this.port.equipment();
        const short = bank ? bankShortfall(bank, pack, worn) : 0;
        if (short && canKeepPack && !worn.length && !this.supplies.length && canKeepPack(pack)) return true;
        if (short && makeRoom) {
            await makeRoom(log);
            return this.clearLoadout(module, log);
        }
        if (short) return this.fail(`free ${short} more bank slot${short === 1 ? '' : 's'} for the loadout`, log);
        if (this.saved?.checkRationsOnArrival) {
            for (const item of this.saved.inventory) {
                if (QUEST_FOOD_ITEMS.some(food => food.id === item.id)) item.count = Math.min(item.count, count(pack, item.id));
            }
            this.saved.inventory = this.saved.inventory.filter(item => item.count > 0);
            this.saved.checkRationsOnArrival = false;
        }
        await this.port.depositAll();
        let inventory = await this.port.bankInventory();
        if (!inventory || inventory.some(bankable)) return this.fail('the bank backpack still contains items after depositing', log);
        if (!this.port.equipment().length) return true;
        if (!(await this.port.closeBank())) return this.fail('could not close the bank to remove equipment', log);
        for (const item of this.port.equipment()) {
            if (!(await this.port.unequip(item.id))) return this.fail(`could not remove equipped ${itemName(item.id, item.name)}`, log);
        }
        if (this.port.equipment().some(item => item.count > 0)) return this.fail('equipment is still worn after removal', log);
        if (!(await this.port.openBank(module, log)) || !(await this.port.bankInventory())) return this.fail('cannot reopen the bank to deposit equipment', log);
        await this.port.depositAll();
        inventory = await this.port.bankInventory();
        if (!inventory || inventory.some(bankable)) return this.fail('the bank backpack still contains removed equipment', log);
        return true;
    }

    private settled(): void {
        this.reason = '';
        this.refusal = null;
        this.retreatedTo = null;
    }

    private fail(reason: string, log: Log, refusal: TemporaryRefusal | null = null): false {
        // Why: a refusal waited out is met again every tick, and one line of it says as much as a hundred.
        if (refusal === null || reason !== this.reason) log(`recovery: ${reason}`);
        this.reason = reason;
        this.refusal = refusal;
        return false;
    }
}
