import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { Input } from '#/bot/input/Input.js';
import { resetLiveCatalog } from '#/bot/api/market/catalog.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { withdrawTo } from '#/bot/api/bank/withdrawTo.js';

const lobster = { id: 379, name: 'Lobster', count: 1, slot: 1, comId: 3214, ops: ['Eat'] };
const note = { ...lobster, id: 380, noted: true, slot: 0, count: 12, ops: ['Sell 1'] };
let pack: InvItemSnapshot[];
let mode: number;

beforeEach(() => {
    pack = [{ ...note }, lobster];
    mode = 0;
    resetLiveCatalog();
    const base = { id: 379, name: 'Lobster', cost: 1, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([base, { ...base, id: 380, certlink: 379, certtemplate: 799 }]);
    spyOn(reader, 'bankComId').mockReturnValue(5382);
    spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true);
    spyOn(reader, 'bankSideItems').mockImplementation(() => pack);
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'bankItems').mockReturnValue([{ ...lobster, comId: 5382, ops: ['Withdraw-1', 'Withdraw-All'] }]);
    spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 });
    spyOn(reader, 'varp').mockImplementation(index => index === 115 ? mode : 0);
    spyOn(actions, 'ifButton').mockImplementation(id => {
        if (id === 5386) mode = 1;
        if (id === 5387) mode = 0;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
});

afterEach(() => { mock.restore(); resetLiveCatalog(); });

test.each([-1, 5382])('name queries distinguish a note from a usable item with bank component %i', bank => {
    spyOn(reader, 'bankComId').mockReturnValue(bank);
    expect(Inventory.first('lobster', 'unnoted')?.id).toBe(379);
    expect(Inventory.count('Lobster', 'unnoted')).toBe(1);
    expect(Inventory.count('Lobster', 'noted')).toBe(12);
    expect(Inventory.count('Lobster', 'any')).toBe(13);
    expect(Inventory.first('Lobster', 'noted')?.id).toBe(380);
    expect(Inventory.used()).toBe(2);
    pack.pop();
    expect(Inventory.contains('Lobster', 'unnoted')).toBe(false);
    expect(Inventory.contains('Lobster', 'any')).toBe(true);
    expect(Inventory.countById(380)).toBe(12);
});

test('named withdrawals select the requested form before clicking', async () => {
    mode = 1;
    spyOn(Input, 'invButton').mockImplementation(() => {
        if (mode) pack[0].count++;
        else pack.push(lobster);
        return true;
    });
    expect(await Bank.withdrawX('Lobster', 1)).toBe(true);
    expect(Inventory.countById(379)).toBe(2);
    expect(await Bank.withdrawX('Lobster', 1, 'noted')).toBe(true);
    expect(Inventory.countById(380)).toBe(13);
});

test('a dropped Item button prevents the withdrawal', async () => {
    mode = 1;
    spyOn(actions, 'ifButton').mockReturnValue(true);
    const click = spyOn(Input, 'invButton').mockReturnValue(true);
    expect(await Bank.withdrawX('Lobster', 1)).toBe(false);
    expect(click).not.toHaveBeenCalled();
});

test('a same-name note cannot confirm an item withdrawal or a full load', async () => {
    spyOn(Input, 'invButton').mockImplementation(() => { pack[0].count++; return true; });
    expect(await Bank.withdrawX('Lobster', 1)).toBe(false);
    expect(await Bank.withdrawLoad('Lobster')).toBe(false);
});

test('an unnoted item cannot confirm a requested note', async () => {
    spyOn(Input, 'invButton').mockImplementation(() => { pack.push(lobster); return true; });
    expect(await Bank.withdrawX('Lobster', 1, 'noted')).toBe(false);
});

test('selling a note still tracks the sold stack when an unnoted copy is held', async () => {
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(Shop, 'isOpen').mockReturnValue(true);
    spyOn(reader, 'shopInv').mockImplementation(() => pack);
    spyOn(Input, 'invButton').mockImplementation(() => { pack[0].count--; return true; });
    expect(await Shop.sell('Lobster', 1, i => i.id === 380)).toBe(1);
    expect(Inventory.countById(379)).toBe(1);
});

test('exact IDs distinguish notes while original name queries include both forms', () => {
    expect(Inventory.count('Lobster')).toBe(13);
    expect(Inventory.first('Lobster')?.id).toBe(380);
    expect(Inventory.first(379)?.slot).toBe(1);
    expect(Inventory.count(380)).toBe(12);
    pack.pop();
    expect(Inventory.contains(379)).toBe(false);
    expect(Inventory.contains(380)).toBe(true);
});

test('an ambiguous withdrawal needs an ID and checks that exact ID on arrival', async () => {
    const rows = [64, 853].map((id, slot) => ({ ...lobster, id, slot, name: 'Maple shortbow', ops: ['Withdraw-1', 'Withdraw-All'] }));
    spyOn(reader, 'bankItems').mockReturnValue(rows);
    const click = spyOn(Input, 'invButton').mockImplementation(() => { pack.push(rows[0]); return true; });
    expect(await Bank.withdrawX('Maple shortbow', 1)).toBe(false);
    expect(await Bank.withdrawLoad('Maple shortbow')).toBe(false);
    expect(click).not.toHaveBeenCalled();
    spyOn(reader, 'bankItems').mockReturnValue([rows[0]]);
    expect(await Bank.withdrawX('Maple shortbow', 1)).toBe(false);
    expect(click).not.toHaveBeenCalled();
    spyOn(reader, 'bankItems').mockReturnValue(rows);
    expect(await Bank.withdrawX(853, 1)).toBe(false);
    click.mockImplementation(id => { pack.push(rows.find(row => row.id === id)!); return true; });
    expect(await Bank.withdrawX(853, 1)).toBe(true);
    expect(Inventory.count(853)).toBe(1);
});

test('note withdrawals verify a non-adjacent certificate ID and reject an unrelated note', async () => {
    const base = { id: 379, name: 'Lobster', cost: 1, stackable: false, members: false, equippable: false, certlink: -1, certtemplate: -1 };
    spyOn(reader, 'objCatalog').mockReturnValue([base, { ...base, id: 999, certlink: 379, certtemplate: 799 }]);
    const click = spyOn(Input, 'invButton').mockImplementation(() => { pack[0].count++; return true; });
    expect(await Bank.withdrawX(379, 1, 'noted')).toBe(false);
    click.mockImplementation(() => { pack.push({ ...note, count: 1, id: 999 }); return true; });
    expect(await Bank.withdrawX(379, 1, 'noted')).toBe(true);
    expect(mode).toBe(1);
});

test('an item with no certificate cannot be withdrawn as notes', async () => {
    spyOn(reader, 'objCatalog').mockReturnValue([]);
    const click = spyOn(Input, 'invButton').mockReturnValue(true);
    expect(await Bank.withdrawX(379, 1, 'noted')).toBe(false);
    expect(click).not.toHaveBeenCalled();
});

test('fixed withdrawals do not click if the bank stays in Note mode', async () => {
    mode = 1;
    spyOn(actions, 'ifButton').mockReturnValue(true);
    const click = spyOn(Input, 'invButton').mockImplementation(() => { pack[0].count++; return true; });
    expect(await withdrawTo('Lobster', 2)).toBe(0);
    expect(click).not.toHaveBeenCalled();
});

test('equipping a bow skips its note and its unstrung twin', async () => {
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    pack = [854, 64, 853].map((id, slot) => ({ ...lobster, slot, id, name: 'Maple shortbow', noted: id === 854, ops: [id === 853 ? 'Wield' : 'Drop'] }));
    const worn: InvItemSnapshot[] = [];
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    spyOn(Input, 'heldOp').mockImplementation((_id, slot) => { worn.push(pack[slot]); return true; });
    expect(await Equipment.equip('Maple shortbow')).toBe(true);
    expect(worn[0].id).toBe(853);
});

test('an existing offer cannot confirm a new quantity of the selected ID', async () => {
    const offer = [{ ...note }, { ...lobster }];
    spyOn(reader, 'tradeOfferOpen').mockReturnValue(true);
    spyOn(reader, 'tradeSidePack').mockImplementation(() => pack);
    spyOn(reader, 'tradeMyOffer').mockImplementation(() => offer);
    spyOn(reader, 'countDialogOpen').mockReturnValue(true);
    spyOn(Input, 'invButton').mockReturnValue(true);
    const answer = spyOn(actions, 'answerCountDialog').mockImplementation(() => { offer[0].count++; return true; });
    expect(await Trade.offer('Lobster', 1, item => item.id === 379)).toBe(false);
    answer.mockImplementation(() => { offer.push(lobster); return true; });
    expect(await Trade.offer('Lobster', 1, item => item.id === 379)).toBe(true);
});
