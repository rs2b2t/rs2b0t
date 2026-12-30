import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { Input } from '#/bot/input/Input.js';
import BankSorter from '#/bot/scripts/BankSorter/BankSorter.js';

afterEach(() => { mock.restore(); resetLiveCatalog(); });

function item(id: number, slot: number, count = 1): InvItemSnapshot {
    return { id, name: 'Key', slot, count, comId: 3214, ops: [null, null, null, null, 'Drop'] };
}

function fixture(quantities: number[], rejectedSlot = -1, noteId?: number) {
    resetLiveCatalog();
    const sorter = new BankSorter();
    sorter['sort'] = false;
    sorter.bindLog(() => {});
    const pack = new Map<number, InvItemSnapshot>([[0, item(99, 0)]]);
    const bank = new Map(quantities.map((count, i) => [i + 1, count]));
    const stackId = 3;
    let open = true;
    let tick = 0;
    const clicks: number[][] = [];
    const queued: number[] = [];
    const loads: number[] = [];
    const advance = () => {
        for (const slot of queued.splice(0)) pack.delete(slot);
        tick++;
    };
    spyOn(Bank, 'isOpen').mockImplementation(() => open);
    spyOn(Bank, 'waitReady').mockImplementation(async () => open);
    spyOn(Bank, 'backpackReady').mockImplementation(async () => open);
    let noted = false;
    spyOn(reader, 'varp').mockImplementation(id => id === 115 && noted ? 1 : 0);
    spyOn(actions, 'ifButton').mockImplementation(id => { noted = id === 5386; return true; });
    spyOn(reader, 'modals').mockImplementation(() => ({ main: 5292, side: open ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    const catalog = quantities.map((_, i) => ({
        id: i + 1, name: 'Key', stackable: i + 1 === stackId, cost: 1,
        members: false, equippable: false, certlink: -1, certtemplate: -1
    }));
    if (noteId) catalog.push({ ...catalog[0], id: noteId, stackable: true, certlink: 1, certtemplate: 799 });
    spyOn(reader, 'objCatalog').mockReturnValue(catalog);
    spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 1 : -1);
    spyOn(reader, 'bankSideItems').mockImplementation(() => [...pack.values()]);
    spyOn(reader, 'inventory').mockImplementation(() => [...pack.values()]);
    spyOn(reader, 'bankItems').mockImplementation(() => [...bank].filter(([, n]) => n > 0).map(([id, n], i) => ({
        ...item(id, i, n), ops: ['Withdraw-All', 'Withdraw-X']
    })));
    const withdraw = (key: number, requested: number) => {
        if (!open) throw new Error('withdraw while closed');
        const held = noted && key === 1 && noteId ? noteId : key;
        const available = bank.get(key) ?? 0;
        let n = Math.min(available, requested);
        const stack = held === stackId || held === noteId;
        const carried = [...pack.values()].find(item => item.id === held);
        if (stack && carried) {
            pack.set(carried.slot, item(held, carried.slot, carried.count + n));
            n = 0;
        }
        for (let slot = 0; slot < 28 && n > 0; slot++) {
            if (pack.has(slot)) continue;
            const amount = stack ? n : 1;
            pack.set(slot, item(held, slot, amount));
            n -= amount;
        }
        bank.set(key, available - Math.min(available, requested) + n);
    };
    let prompt: number | null = null;
    spyOn(Input, 'invButton').mockImplementation((id, _slot, _com, op) => {
        if (op === 1) withdraw(id, Infinity);
        else prompt = id;
        return true;
    });
    spyOn(reader, 'countDialogOpen').mockImplementation(() => prompt !== null);
    spyOn(actions, 'answerCountDialog').mockImplementation(count => {
        if (prompt === null) return false;
        withdraw(prompt, count);
        prompt = null;
        return true;
    });
    spyOn(Bank, 'close').mockImplementation(async () => { loads.push(pack.size - 1); open = false; return true; });
    const reopen = spyOn(Banking, 'open').mockImplementation(async () => { open = true; return true; });
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        if (open || pack.get(slot)?.id !== id || slot === 0) throw new Error('unexpected drop');
        (clicks[tick] ??= []).push(slot);
        if (slot !== rejectedSlot) queued.push(slot);
        return true;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { for (let i = 0; i < n; i++) advance(); });
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => {
        for (let i = 0; i < 5 && !cond(); i++) advance();
        return cond();
    });
    const findings = quantities.map((_, i) => ({ id: i + 1, name: 'Key', quest: 'A Quest', status: 'complete' as const, droppable: true }));
    return { sorter, run: () => sorter['dropAll'](findings), pack, bank, clicks, loads, reopen };
}

test('fills the pack across IDs, confirms five drops per tick and drains a second load', async () => {
    const f = fixture([13, 20, 400]);
    expect(await f.run()).toBe(433);
    expect(f.loads).toEqual([27, 7]);
    expect(f.clicks.filter(Boolean).map(clicks => clicks.length)).toEqual([5, 5, 5, 5, 5, 2, 5, 2]);
    expect([...f.pack.keys()]).toEqual([0]);
    expect([...f.bank.values()]).toEqual([0, 0, 0]);
    expect(f.reopen).toHaveBeenCalledTimes(1);
});

test('a refused drop is bounded and is excluded from the disposal count', async () => {
    const f = fixture([8], 1);
    expect(await f.run()).toBe(7);
    expect([...f.pack.keys()]).toEqual([0, 1]);
    expect(f.clicks.flat().filter(slot => slot === 1).length).toBeLessThanOrEqual(3);
});

test('preserves carried copies and skips withdrawals that would merge into a carried stack', async () => {
    const f = fixture([3, 0, 20]);
    f.pack.set(1, item(1, 1));
    f.pack.set(4, item(3, 4, 7));
    expect(await f.run()).toBe(3);
    expect([...f.pack.values()]).toEqual([item(99, 0), item(1, 1), item(3, 4, 7)]);
    expect(f.bank.get(3)).toBe(20);
});

test('leaves a full backpack alone', async () => {
    const f = fixture([5]);
    for (let slot = 1; slot < 28; slot++) f.pack.set(slot, item(99, slot));
    expect(await f.run()).toBe(0);
    expect(f.bank.get(1)).toBe(5);
    expect(f.clicks).toEqual([]);
});

test('drops a whole bank stack as one note alongside unnoteable junk', async () => {
    const f = fixture([80, 2], -1, 101);
    f.pack.set(5, item(1, 5));
    expect(await f.run()).toBe(82);
    expect(f.clicks.flat()).toEqual([1, 2, 3]);
    expect([...f.pack.values()]).toEqual([item(99, 0), item(1, 5)]);
    expect([...f.bank.values()]).toEqual([0, 0]);
});

test('leaves banked junk alone when its notes would merge with carried notes', async () => {
    const f = fixture([80, 2], -1, 101);
    f.pack.set(1, item(101, 1, 7));
    expect(await f.run()).toBe(2);
    expect(f.bank.get(1)).toBe(80);
    expect(f.pack.get(1)).toEqual(item(101, 1, 7));
});

test('a refused note drop leaves the whole stack out of the total', async () => {
    const f = fixture([80, 2], 1, 101);
    expect(await f.run()).toBe(2);
    expect(f.pack.get(1)).toEqual(item(101, 1, 80));
});

test('reopens the bank after the final load when sorting is enabled', async () => {
    const f = fixture([2]);
    f.sorter['sort'] = true;
    expect(await f.run()).toBe(2);
    expect(f.reopen).toHaveBeenCalledTimes(1);
    expect(Bank.isOpen()).toBe(true);
});
