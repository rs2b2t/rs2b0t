import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide, HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { BANK_SLOTS } from '#/bot/api/ai/quests/engine/room.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { itemName } from '#/bot/data/itemName.js';
import { Input } from '#/bot/input/Input.js';
import { heroSnapshot } from './heroquest-snapshot.fixture.js';

const previousFood = QuestFood.name;
afterEach(() => {
    QuestFood.name = previousFood;
    mock.restore();
});

test.each([0, 3])('Hero banks the Ice Queen gear with %i free bank slots and keeps mixed rations', async free => {
    QuestFood.name = 'Swordfish';
    const pack = new Map([[995, 8290], [385, 7], [373, 1], [1580, 1]]);
    const gear = [2613, 1305, 1127, 1197, 1093];
    const worn = new Set(gear);
    const bank = new Map([[995, 816952], [373, 11], [1127, 1], [1197, 2], [1275, 1],
        [1579, 1], [2149, 1], [1590, 1], [1591, 1], [1588, 1], [1585, 1]]);
    while (bank.size < BANK_SLOTS - free) bank.set(10000 + bank.size, 2);
    const rows = (items: Map<number, number>) => [...items].map(([id, count], slot) =>
        ({ id, count, slot, name: itemName(id), comId: 1, ops: ['Deposit-All'] }));
    const next = () => decide(heroSnapshot({
        stage: HERO_STAGE.BLACKARM_ARMBAND, tile: { x: 3092, z: 3245, level: 0 },
        invIds: pack, inv: new Map(rows(pack).map(item => [item.name.toLowerCase(), item.count])),
        wornIds: worn, worn: new Set([...worn].map(id => itemName(id).toLowerCase())), bankIds: bank
    }));

    spyOn(Banking, 'open').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async cond => cond());
    spyOn(reader, 'bankComId').mockReturnValue(1);
    spyOn(reader, 'bankSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankItems').mockImplementation(() => rows(bank));
    spyOn(reader, 'bankSideItems').mockImplementation(() => rows(pack));
    spyOn(Bank, 'backpackReady').mockResolvedValue(true);
    const withdraw = spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
        if (qty !== 1 || bank.get(id) !== 1) return false;
        bank.delete(id);
        pack.set(id, 1);
        return true;
    });
    spyOn(Input, 'invButton').mockImplementation(id => {
        if (bank.has(id) || bank.size < BANK_SLOTS) {
            bank.set(id, (bank.get(id) ?? 0) + pack.get(id)!);
            pack.delete(id);
        }
        return true;
    });

    expect(next()).toMatchObject({ kind: 'custom', name: 'strip the Entrana-restricted equipment' });
    for (const id of worn) pack.set(id, 1);
    worn.clear();
    const deposit = next();
    if (deposit.kind !== 'deposit') throw new Error(`Expected deposit, got ${deposit.kind}`);
    expect(await executeStep({ ...deposit, leaveOpen: true }, [], () => {})).toBe(true);
    expect(withdraw).toHaveBeenCalledTimes(3 - free);
    expect(gear.every(id => bank.has(id) && !pack.has(id))).toBe(true);
    expect(bank.size).toBe(BANK_SLOTS);
    expect(pack.get(385)).toBe(7);
    expect(pack.get(373)).toBe(1);
    expect(next()).toMatchObject({ kind: 'custom', name: 'sail from Port Sarim to Entrana' });
});
