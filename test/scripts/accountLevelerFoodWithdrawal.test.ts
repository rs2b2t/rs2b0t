import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';
import { producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import { gameSupplyPort, provision } from '#/bot/scripts/AccountLeveler/supplies.js';

afterEach(() => mock.restore());

test.each([
    { outcome: 'normal', held: 12, clicks: [5] },
    { outcome: 'first miss', held: 12, clicks: [5, 5] },
    { outcome: 'no dialog', held: 12, clicks: [5, 5, 3, 1, 1] },
    { outcome: 'no delivery', held: 12, clicks: [5, 5, 3, 1, 1] },
    { outcome: 'late', held: 12, clicks: [5, 5] },
    { outcome: 'partial', held: 5, clicks: [5, 5] },
    { outcome: 'stale', held: 0, clicks: [5, 5] },
    { outcome: 'interrupted', held: 10, clicks: [5, 5, 3] },
    { outcome: 'late dialog', held: 12, clicks: [5, 5, 3, 1, 1] },
    { outcome: 'stalled', held: 0, clicks: [5, 5, 3] }
])('Ardougne steel travel food at Varrock West ($outcome)', async ({ outcome, held, clicks }) => {
    const withdrawals: number[] = [];
    const port = gameSupplyPort(() => {});
    const ops = ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'];
    const lobster = { id: 379, name: 'Lobster', count: 37, slot: 61, comId: 5382, ops };
    const coins = { ...lobster, id: 995, name: 'Coins', count: 152097, slot: 0 };
    const bank = [coins, lobster, { ...lobster, id: 440, name: 'Iron ore', count: 55, slot: 104 },
        { ...lobster, id: 453, name: 'Coal', count: 602, slot: 105 }];
    const pack: InvItemSnapshot[] = [];
    const deliver = (row: InvItemSnapshot, amount: number) => {
        row.count -= amount;
        const count = row === coins ? amount : 1;
        for (let n = 0; n < amount; n += count) pack.push({ ...row, comId: 5064, count, slot: pack.length });
    };
    let opens = 0;
    let dialog: InvItemSnapshot | undefined;
    port.bank = async () => {
        if (++opens === 3) {
            if (outcome === 'late') deliver(lobster, 12);
            if (outcome === 'partial') deliver(lobster, 5);
            if (outcome === 'stale') lobster.count -= 12;
        }
        return true;
    };
    port.closeBank = async () => true;
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(reader, 'worldTile').mockReturnValue({ x: 3185, z: 3436, level: 0 });
    spyOn(reader, 'bankComId').mockReturnValue(5382);
    spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 });
    spyOn(reader, 'bankItems').mockReturnValue(bank);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankSideItems').mockReturnValue(pack);
    spyOn(reader, 'countDialogOpen').mockImplementation(() => !!dialog || (outcome === 'late dialog' && pack.length === 12));
    spyOn(EventSignal, 'pending').mockImplementation(() => outcome === 'interrupted' && pack.length > 0);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Input, 'invButton').mockImplementation((id, slot, com, op) => {
        const row = bank.find(row => row.id === id && row.slot === slot && row.comId === com)!;
        if (row === lobster) withdrawals.push(op);
        if (op === 5) {
            if (row === coins || outcome !== 'no dialog' && (outcome !== 'first miss' || opens > 1)) dialog = row;
        } else {
            expect([1, 2, 3]).toContain(op);
            if (outcome !== 'stalled') deliver(row, [0, 1, 5, 10][op]);
        }
        return true;
    });
    spyOn(actions, 'answerCountDialog').mockImplementation(amount => {
        if (!dialog) return false;
        if (dialog === coins || outcome === 'normal' || outcome === 'first miss') deliver(dialog, amount);
        dialog = undefined;
        return true;
    });

    const order = producer({
        levels: { attack: 20, strength: 20, defence: 20, hitpoints: 25, smithing: 60 },
        stock: port.stock(), bankReady: true, quests: {}, target: 70, wilderness: false, now: 1
    }, 'smithing', { item: 'Steel bar', count: 25 }, emptyMemory(), () => 0)!;
    expect(order.id).toBe('smelt-steel-ardougne');
    if (held === 12 && outcome !== 'late dialog') {
        await provision(order, port);
        expect(lobster.count).toBe(25);
        expect(port.held('Coins')).toBe(200);
    } else {
        await expect(provision(order, port)).rejects.toThrow('Could not withdraw 12 usable Lobster');
        expect(port.held('Coins')).toBe(0);
    }
    expect(port.held('Lobster')).toBe(held);
    expect(withdrawals).toEqual(clicks);
});
