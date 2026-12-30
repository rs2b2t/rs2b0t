import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { tbwt } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { itemName } from '#/bot/data/itemName.js';
import { emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import * as vials from '#/bot/scripts/AccountLeveler/vials.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';
import { QuestPreparation } from '#/bot/scripts/AIOQuester/preparationRuntime.js';

afterEach(() => mock.restore());

function fixture() {
    const bank = new Map([[995, 50859066], [303, 1], [401, 1], [946, 2], [590, 191], [233, 1], [1891, 158], [2150, 1], [229, 5]]);
    while (bank.size < 288) bank.set(10000 + bank.size, 1);
    const pack = [2998, 2998];
    let open = true;
    const row = (id: number, slot: number, count = 1) => ({ id, count, name: itemName(id), slot, comId: 5382, ops: [] });
    const items = () => pack.map((id, slot) => row(id, slot));
    spyOn(reader, 'bankItems').mockImplementation(() => [...bank].map(([id, count], slot) => row(id, slot, count)));
    spyOn(reader, 'bankComId').mockImplementation(() => open ? 5382 : -1);
    spyOn(reader, 'bankSnapshotReady').mockImplementation(() => open);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => open);
    spyOn(reader, 'bankSideItems').mockImplementation(items);
    spyOn(reader, 'inventory').mockImplementation(items);
    spyOn(reader, 'inventorySnapshotReady').mockImplementation(() => !open);
    spyOn(reader, 'worldTile').mockReturnValue({ x: 2653, z: 3283, level: 0 });
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    spyOn(Banking, 'open').mockImplementation(async () => { open = true; return true; });
    spyOn(Bank, 'backpackReady').mockImplementation(async () => open);
    spyOn(Bank, 'setNoteMode').mockResolvedValue();
    spyOn(Bank, 'close').mockImplementation(async () => { open = false; return true; });
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, count) => {
        const have = bank.get(id) ?? 0;
        if (!open || have < count) return false;
        if (have === count) bank.delete(id);
        else bank.set(id, have - count);
        pack.push(...Array(count).fill(id));
        return true;
    });
    spyOn(vials, 'fillSupplyVials').mockImplementation(async count => {
        if (open || Inventory.count(229) < count) return false;
        for (let i = 0; i < count; i++) pack[pack.indexOf(229)] = 227;
        return true;
    });
    const env = new QuestPreparation(() => {})['environment'];
    const request = questPreparationRequest(tbwt, 'Cake', 'notStarted', new Map(Object.entries(env.snapshot().stock)), bank,
        { stage: 0, flags: new Set(['tiadeche:0']) })!;
    async function prepare(id: string) {
        open = true;
        const decision = planPreparation(env.snapshot(), request, emptyMemory());
        if (decision.kind !== 'activity') throw new Error(JSON.stringify(decision));
        expect(decision.plan.id).toBe(id);
        await env.prepare(decision.plan);
        expect(open).toBe(false);
    }
    return { bank, pack, prepare, openBank: () => { open = true; } };
}

test('TBWT uses the last banked swamp toad to leave room for the finished agility potions', async () => {
    const { bank, pack, prepare, openBank } = fixture();
    const reset = new QuestBankReset();
    const log = () => {};
    spyOn(reader, 'inCombat').mockReturnValue(false);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => {
        for (const id of pack.splice(0)) bank.set(id, (bank.get(id) ?? 0) + 1);
    });
    pack.length = 0;
    expect(await reset.prepare(tbwt, {
        journal: 'notStarted', tile: reader.worldTile()!, inv: new Map(), worn: new Set(), bankCoins: 50859066, noProgress: 0
    }, log)).toBe(true);
    pack.push(2998, 2998);
    expect(await reset.restore(log)).toBe(false);
    expect(reset.reason).toBe('free 1 more bank slot for the loadout');
    await prepare('quest-toad-legs');
    expect(pack).toEqual([2998, 2998, 2150]);
    pack.splice(2, 1, 2152, 2152);
    await prepare('quest-agility-potions');
    expect(pack).toEqual([2998, 2998, 2152, 2152, 227, 227]);
    expect(bank.get(229)).toBe(3);
    pack.splice(0, pack.length, 3034, 3034);
    openBank();
    expect(await reset.restore(log)).toBe(true);
    expect(bank.get(3034)).toBe(2);
    expect(bank.size).toBe(288);
});

test('TBWT resumes gathering after processing the banked swamp toad', async () => {
    const { bank, pack, prepare } = fixture();
    bank.delete(2150);
    pack.push(2152);
    await prepare('quest-toad-legs');
    expect(pack).toEqual([2998, 2998, 2152]);
});

test('TBWT keeps the deposit guard when withdrawing toads would leave a stack in the full bank', async () => {
    const { bank, pack, prepare } = fixture();
    bank.set(2150, 3);
    await expect(prepare('quest-toad-legs')).rejects.toThrow('Free 1 more bank slot');
    expect(pack).toEqual([2998, 2998]);
});

test('TBWT resumes a partially filled agility batch without taking more vials', async () => {
    const { bank, pack, prepare } = fixture();
    bank.delete(2150);
    pack.push(2152, 2152, 227, 229);
    await prepare('quest-agility-potions');
    expect(pack).toEqual([2998, 2998, 2152, 2152, 227, 227]);
    expect(bank.get(229)).toBe(5);
});
