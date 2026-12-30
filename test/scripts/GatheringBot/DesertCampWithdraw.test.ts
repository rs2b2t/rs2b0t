import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';
import { DesertMiningCampRoute } from '#/bot/scripts/GatheringBot/DesertMiningCampRoute.js';

afterEach(() => mock.restore());

function row(id: number, name: string, slot: number, count = 1): InvItemSnapshot {
    return { id, name, slot, count, comId: 5382, ops: ['Withdraw-1', 'Withdraw-5'] };
}

test.each(['late', 'missing'])('Shantay pass coins land during a bank close with a %s acknowledgement', async outcome => {
    const stops: string[] = [];
    const route = new DesertMiningCampRoute({ log() {}, setStatus() {}, stop: reason => stops.push(reason), foodCount: () => 4 }, 'campSurface');
    const pack = Array.from({ length: 4 }, (_, i) => row(385, 'Shark', i));
    pack.push(row(1839, 'Metal key', 5));
    const coins = row(995, 'Coins', 0, 100);
    const session = Symbol();
    let open = true;
    let elapsed = 0;
    let acknowledged = false;
    spyOn(reader, 'equipment').mockReturnValue([
        row(1275, 'Rune pickaxe', 3), row(1833, 'Desert shirt', 4), row(1835, 'Desert robe', 7), row(1837, 'Desert boots', 10)
    ]);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: open ? 5292 : -1, side: open ? 5063 : -1, chat: -1 }));
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open);
    spyOn(reader, 'bankItems').mockImplementation(() => open ? [coins] : []);
    spyOn(reader, 'bankSideItems').mockImplementation(() => open ? pack.map(item => ({ ...item, comId: 5064 })) : []);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(reader, 'countDialogOpen').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(reader, 'modalCloseObservation').mockImplementation(() => ({ session, generation: Number(acknowledged) }));
    const close = spyOn(actions, 'closeModal').mockImplementation(() => { open = false; return true; });
    const click = spyOn(Input, 'invButton').mockReturnValue(true);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
    spyOn(Execution, 'delayUntil').mockImplementation(async (check, ms = 6000) => {
        if (!open && !check()) {
            if (!elapsed) {
                coins.count -= 5;
                pack.splice(4, 0, row(995, 'Coins', 4, 5));
            }
            elapsed += ms;
            acknowledged = outcome === 'late' && elapsed >= 4200;
        }
        return check();
    });
    const reopen = spyOn(Banking, 'open').mockImplementation(async () => {
        expect(acknowledged).toBe(true);
        open = true;
        return true;
    });
    try {
        const plan = route.planSuppliesAtOpenBank();
        expect(plan.withdraw).toEqual([{ name: 'Coins', qty: 5 }]);
        const ready = await route.withdrawPlannedSuppliesAtOpenBank(plan);
        expect(stops).toEqual(outcome === 'late' ? [] : ['desert camp: failed to withdraw 5 Coins']);
        expect(ready).toBe(outcome === 'late');
        expect(click.mock.calls).toEqual([[995, 0, 5382, 2]]);
        expect(close).toHaveBeenCalledTimes(1);
        expect(reopen).toHaveBeenCalledTimes(outcome === 'late' ? 1 : 0);
    } finally {
        if (Bank.closePending()) {
            acknowledged = true;
            await Bank.close();
        }
    }
});

test.each([
    { result: 'normal', clicks: 1, opens: 0, ok: true },
    { result: 'miss', clicks: 2, opens: 1, ok: true },
    { result: 'late', clicks: 1, opens: 1, ok: true },
    { result: 'stock changed', clicks: 1, opens: 1, ok: false },
    { result: 'bank unreadable', clicks: 1, opens: 1, ok: false },
    { result: 'pack unreadable', clicks: 1, opens: 1, ok: false },
    { result: 'dialog', clicks: 1, opens: 0, ok: false },
    { result: 'event', clicks: 1, opens: 0, ok: false },
    { result: 'blocked', clicks: 2, opens: 1, ok: false }
])('Shantay surface supplies after a robe withdrawal ($result)', async ({ result, clicks, opens, ok }) => {
    const stops: string[] = [];
    const route = new DesertMiningCampRoute({ log() {}, setStatus() {}, stop: reason => stops.push(reason), foodCount: () => 4 }, 'campSurface');
    const pack = Array.from({ length: 4 }, (_, i) => ({ ...row(385, 'Shark', i + 1), comId: 5064 }));
    const robe = row(1835, 'Desert robe', 269);
    const bank = [row(995, 'Coins', 0, 1414540), row(1839, 'Metal key', 267), row(1833, 'Desert shirt', 268), robe, row(1837, 'Desert boots', 270)];
    const attempts: number[] = [];
    let open = true;
    let refreshed = false;
    const deliver = (item: InvItemSnapshot, count = 1) => {
        item.count -= count;
        pack.push({ ...item, count, comId: 5064, slot: pack.length === 4 ? 0 : pack.length });
    };
    spyOn(reader, 'equipment').mockReturnValue([row(1275, 'Rune pickaxe', 3)]);
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1);
    spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 });
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open && !(refreshed && result === 'bank unreadable'));
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open && !(refreshed && result === 'pack unreadable'));
    spyOn(reader, 'bankItems').mockImplementation(() => bank.filter(item => item.count > 0));
    spyOn(reader, 'bankSideItems').mockReturnValue(pack);
    spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(reader, 'countDialogOpen').mockImplementation(() => result === 'dialog' && attempts.includes(robe.id));
    spyOn(EventSignal, 'pending').mockImplementation(() => result === 'event' && attempts.includes(robe.id));
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    const reopen = spyOn(Banking, 'open').mockImplementation(async opts => {
        expect(open).toBe(false);
        expect(opts?.stand).toMatchObject({ x: 3308, z: 3120, level: 0 });
        open = true;
        refreshed = true;
        robe.slot = 268;
        if (result === 'late') deliver(robe);
        if (result === 'stock changed') robe.count = 0;
        return true;
    });
    spyOn(Input, 'invButton').mockImplementation((id, slot, _com, op) => {
        const item = bank.find(item => item.id === id && item.slot === slot)!;
        attempts.push(id);
        if (item !== robe || result === 'normal' || (result === 'miss' && refreshed)) {
            deliver(item, op === 2 ? 5 : 1);
        }
        return true;
    });

    const plan = route.planSuppliesAtOpenBank();
    expect(plan).toMatchObject({ ok: true, requiredSlots: 6, buyPass: true });
    const ready = await route.withdrawPlannedSuppliesAtOpenBank(plan);
    expect(stops).toEqual(ok ? [] : ['desert camp: failed to withdraw 1 Desert robe']);
    expect(ready).toBe(ok);
    expect(reopen).toHaveBeenCalledTimes(opens);
    expect(attempts).toEqual([1833, ...Array(clicks).fill(1835), ...(ok ? [1837, 1839, 995] : [])]);
    expect(pack.slice(4).map(item => [item.id, item.count])).toEqual(ok ? [[1833, 1], [1835, 1], [1837, 1], [1839, 1], [995, 5]] : [[1833, 1]]);
});
