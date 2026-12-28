import { afterEach, beforeEach, expect, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Inventory, type InvItem } from '#/bot/api/inventory/Inventory.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { Input } from '#/bot/input/Input.js';
import BoneBurier from '#/bot/scripts/BoneBurier/BoneBurier.js';

const original = {
    closeModal: actions.closeModal,
    bankNearest: Banking.bankNearest,
    delayUntil: Execution.delayUntil,
    bankIsOpen: Bank.isOpen,
    bankLoaded: Bank.loaded,
    bankItems: Bank.items,
    bankCount: Bank.count,
    bankSetNoteMode: Bank.setNoteMode,
    bankWithdraw: Bank.withdraw,
    inventoryCount: Inventory.count,
    inventoryFirst: Inventory.first,
    inventoryItems: Inventory.items,
    delayTicks: Execution.delayTicks,
    delay: Execution.delay,
    inventoryFree: Inventory.free,
    inventorySize: reader.inventorySize,
    stop: ScriptRunner.stop,
    invButton: Input.invButton,
    pending: EventSignal.pending
};

let bankOpen: boolean;
let bankItems: InvItemSnapshot[];
let boneCount: number;
let stops: number;
let withdrawals: { name: string; op: string }[];
let bankCalls: { deposit: (name: string) => boolean }[];

function bot(name = 'Bones'): BoneBurier {
    const instance = new BoneBurier();
    instance.settings = new SettingsBag({ boneName: name });
    (instance as unknown as { boneName: string }).boneName = name;
    return instance;
}

async function restock(instance: BoneBurier): Promise<void> {
    await (instance as unknown as { restock(): Promise<void> }).restock();
}

async function buryLoad(instance: BoneBurier): Promise<void> {
    await (instance as unknown as { buryLoad(): Promise<void> }).buryLoad();
}

beforeEach(() => {
    bankOpen = false;
    bankItems = [];
    boneCount = 0;
    stops = 0;
    withdrawals = [];
    bankCalls = [];

    actions.closeModal = () => {
        bankOpen = false;
        return true;
    };
    Banking.bankNearest = async opts => {
        bankCalls.push({ deposit: opts.deposit });
        bankOpen = true;
        return true;
    };
    Execution.delayUntil = async condition => condition();
    Bank.isOpen = () => bankOpen;
    Bank.loaded = () => bankItems.length > 0;
    Bank.items = () => bankItems;
    Bank.count = name => bankItems.find(item => item.name?.toLowerCase() === name.toLowerCase())?.count ?? 0;
    Bank.setNoteMode = async () => {};
    Bank.withdraw = async (name, op = 'Withdraw-1') => {
        withdrawals.push({ name, op });
        boneCount = 28;
        return true;
    };
    Inventory.count = () => boneCount;
    Inventory.free = () => 28 - boneCount;
    reader.inventorySize = () => 28;
    Inventory.items = () => Array.from({ length: boneCount }, (_, slot) => ({
        id: 526, name: 'Bones', count: 1, slot, comId: 3214,
        actions: () => ['Bury'],
        interact: async (op: string) => {
            if (op === 'Bury' && boneCount > 0) {
                boneCount--;
                return true;
            }
            return false;
        }
    })) as unknown as InvItem[];
    Execution.delayTicks = async () => {};
    Execution.delay = async () => {};
    ScriptRunner.stop = () => {
        stops++;
    };
    EventSignal.pending = () => false;
    Input.invButton = (id, _slot, _comId, _op) => {
        const item = bankItems.find(row => row.id === id);
        withdrawals.push({ name: item?.name ?? String(id), op: 'Withdraw-All' });
        boneCount = 28;
        return true;
    };
});

afterEach(() => {
    actions.closeModal = original.closeModal;
    Banking.bankNearest = original.bankNearest;
    Execution.delayUntil = original.delayUntil;
    Bank.isOpen = original.bankIsOpen;
    Bank.loaded = original.bankLoaded;
    Bank.items = original.bankItems;
    Bank.count = original.bankCount;
    Bank.setNoteMode = original.bankSetNoteMode;
    Bank.withdraw = original.bankWithdraw;
    Inventory.count = original.inventoryCount;
    Inventory.first = original.inventoryFirst;
    Inventory.items = original.inventoryItems;
    Inventory.free = original.inventoryFree;
    reader.inventorySize = original.inventorySize;
    Execution.delayTicks = original.delayTicks;
    Execution.delay = original.delay;
    ScriptRunner.stop = original.stop;
    Input.invButton = original.invButton;
    EventSignal.pending = original.pending;
});

test('withdraws only the exact configured bone name', async () => {
    bankItems = [
        { id: 526, count: 100, slot: 0, name: 'Bones', comId: 5382, ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'] },
        { id: 536, count: 100, slot: 1, name: 'Dragon bones', comId: 5382, ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'] }
    ];

    await restock(bot('Bones'));

    expect(withdrawals).toEqual([{ name: 'Bones', op: 'Withdraw-All' }]);
    expect(stops).toBe(0);
});

test('closes the bank and stops when the configured bones run out', async () => {
    bankItems = [
        { id: 536, count: 100, slot: 0, name: 'Dragon bones', comId: 5382, ops: ['Withdraw-1', 'Withdraw-All'] }
    ];

    await restock(bot('Bones'));

    expect(bankOpen).toBe(false);
    expect(withdrawals).toEqual([]);
    expect(stops).toBe(1);
});

test('deposits the whole pack on restock, even when it is already full', async () => {
    bankItems = [
        { id: 526, count: 100, slot: 0, name: 'Bones', comId: 5382, ops: ['Withdraw-1', 'Withdraw-All'] }
    ];
    Inventory.free = () => 0;

    await restock(bot('Bones'));

    expect(stops).toBe(0);
    expect(bankCalls).toHaveLength(1);
    expect(bankCalls[0]!.deposit('Strange fruit')).toBe(true);
    expect(bankCalls[0]!.deposit('Bones')).toBe(true);
    expect(withdrawals).toEqual([{ name: 'Bones', op: 'Withdraw-All' }]);
});

test('the instant pass withdraws and closes without the slow route', async () => {
    bankItems = [
        { id: 526, count: 100, slot: 0, name: 'Bones', comId: 5382, ops: ['Withdraw-1', 'Withdraw-All'] }
    ];
    let slow = 0;
    Bank.withdraw = async () => { slow++; boneCount = 28; return true; };

    await restock(bot('Bones'));

    expect(slow).toBe(0);
    expect(boneCount).toBe(28);
    expect(bankOpen).toBe(false);
    expect(withdrawals).toEqual([{ name: 'Bones', op: 'Withdraw-All' }]);
});
test('a missed instant pass reopens the bank and falls back', async () => {
    bankItems = [
        { id: 526, count: 100, slot: 0, name: 'Bones', comId: 5382, ops: ['Withdraw-All'] }
    ];
    Input.invButton = () => true;
    let slow = 0;
    Bank.withdraw = async () => { slow++; boneCount = 28; return true; };

    await restock(bot('Bones'));

    expect(slow).toBe(1);
    expect(boneCount).toBe(28);
    expect(bankOpen).toBe(true);
});
test('falls back to the confirmed withdraw when the bank has no Withdraw-All', async () => {
    bankItems = [
        { id: 526, count: 100, slot: 0, name: 'Bones', comId: 5382, ops: ['Withdraw-1'] }
    ];
    let slow = 0;
    Bank.withdraw = async () => { slow++; boneCount = 28; return true; };

    await restock(bot('Bones'));

    expect(slow).toBe(1);
    expect(boneCount).toBe(28);
});
test('closes the bank and buries the whole load in batches', async () => {
    bankOpen = true;
    boneCount = 3;
    const instance = bot();

    await buryLoad(instance);

    expect(bankOpen).toBe(false);
    expect(boneCount).toBe(0);
    expect((instance as unknown as { burials: number }).burials).toBe(3);
    expect(stops).toBe(0);
});

test('a pending random event interrupts the bury load after the first bury', async () => {
    boneCount = 3;
    EventSignal.pending = () => boneCount < 3;
    const instance = bot();

    await buryLoad(instance);

    expect(boneCount).toBe(2);
    expect((instance as unknown as { burials: number }).burials).toBe(1);
    expect(stops).toBe(0);
});
