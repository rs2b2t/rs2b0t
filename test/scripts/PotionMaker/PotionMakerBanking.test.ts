import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Input } from '#/bot/input/Input.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import PotionMaker, { POTION_MAKER_SETTINGS } from '#/bot/scripts/PotionMaker/PotionMaker.js';

const VIAL = 227;
const GUAM = 249;
const UNFINISHED = 91;
const EYE = 221;

afterEach(() => {
    mock.restore();
    SettingsStore.clear('PotionMaker', 'potion');
});

async function fixture(settings: Record<string, unknown> = {}) {
    const state = { open: false, closeFails: 0, withdrawFails: 0, ready: true, stops: [] as string[], withdrawals: [] as number[] };
    const pack = new Map<number, number>();
    const pending: (() => void)[] = [];
    const bursts: number[] = [];
    const limits: number[] = [];
    const stock = new Map([[VIAL, 28], [GUAM, 28], [EYE, 28]]);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 3253, z: 3420, level: 0 });
    spyOn(Skills, 'level').mockReturnValue(99);
    spyOn(Skills, 'xp').mockReturnValue(0);
    const varp = spyOn(reader, 'varp').mockReturnValue(0);
    spyOn(reader, 'inventory').mockImplementation(() => [...pack]
        .flatMap(([id, count]) => Array<number>(count).fill(id))
        .map((id, slot) => ({ id, name: String(id), count: 1, slot, comId: 3214, ops: [] })));
    const mix = spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, target) {
        if (state.open || !(target instanceof InvItem)) return false;
        const items = reader.inventory();
        if (items[this.slot]?.id !== this.id || items[target.slot]?.id !== target.id) return false;
        const product = [
            [GUAM, VIAL, UNFINISHED], [EYE, UNFINISHED, 121],
            [257, VIAL, 99], [231, 99, 139],
            [261, VIAL, 103], [2970, 103, 3018]
        ].find(([ingredient, solvent]) => ingredient === this.id && solvent === target.id)?.[2];
        if (!product) return false;
        pending.push(() => {
            pack.set(this.id, pack.get(this.id)! - 1);
            pack.set(target.id, pack.get(target.id)! - 1);
            pack.set(product, (pack.get(product) ?? 0) + 1);
        });
        return true;
    });
    spyOn(Bank, 'isOpen').mockImplementation(() => state.open);
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => { state.open = true; return true; });
    spyOn(Bank, 'ready').mockImplementation(() => state.ready);
    spyOn(Bank, 'countById').mockImplementation(id => stock.get(id) ?? 0);
    spyOn(Bank, 'snapshotGeneration').mockReturnValue(1);
    spyOn(Bank, 'waitSnapshotAfter').mockResolvedValue(true);
    spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { for (const [id, count] of pack) stock.set(id, (stock.get(id) ?? 0) + count); pack.clear(); });
    spyOn(Bank, 'withdrawXById').mockImplementation(async (id, want) => {
        state.withdrawals.push(id);
        if (state.withdrawFails-- > 0) return false;
        const count = Math.min(want, stock.get(id) ?? 0);
        stock.set(id, (stock.get(id) ?? 0) - count);
        pack.set(id, (pack.get(id) ?? 0) + count);
        return count > 0;
    });
    spyOn(Bank, 'close').mockImplementation(async () => { if (state.closeFails-- > 0) return false; state.open = false; return true; });
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => {
        if (pending.length) {
            bursts.push(pending.length);
            const accepted = limits.shift() ?? pending.length;
            for (const mix of pending.splice(0).slice(0, accepted)) mix();
        }
        return predicate();
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(ScriptRunner, 'stop').mockImplementation(reason => { state.stops.push(reason); });
    const bot = new PotionMaker();
    bot.settings = new SettingsBag({ potion: 'Attack potion', fastBank: false, ...settings });
    bot.bindLog(() => {});
    await bot.onStart();
    return { bot, state, pack, stock, mix, bursts, limits, varp };
}

test('failed close after restocking is retried with a loaded pack', async () => {
    const { bot, state, pack } = await fixture();
    state.closeFails = 1;
    await bot.loop();
    expect(state.open).toBe(true);
    await bot.loop();
    expect(state.open).toBe(false);
    expect(pack.get(UNFINISHED)).toBe(14);
    expect(state.withdrawals).toEqual([VIAL, GUAM]);
});

test('finishing potions reopens the guild banker to deposit the batch', async () => {
    const { bot, state, pack } = await fixture();
    spyOn(Game, 'tile').mockReturnValue({ x: 2732, z: 3378, level: 2 });
    spyOn(Quests, 'status').mockReturnValue('complete');
    const npc = spyOn(Bank, 'openNpcAccess').mockImplementation(async () => { state.open = true; return true; });
    const booth = spyOn(Bank, 'openNearestAccess').mockResolvedValue(false);
    pack.set(UNFINISHED, 14);
    pack.set(EYE, 14);

    await bot.loop();

    expect(npc).toHaveBeenCalledTimes(1);
    expect(booth).not.toHaveBeenCalled();
    expect(pack.size).toBe(0);
    expect(state.open).toBe(true);
});

test('failed close after a secondary failure does not strand the unfinished batch', async () => {
    const { bot, state, pack } = await fixture();
    pack.set(UNFINISHED, 14);
    state.closeFails = 1;
    state.withdrawFails = 1;
    await bot.loop();
    expect(state.open).toBe(true);
    await bot.loop();
    expect(state.withdrawals).toEqual([EYE, EYE]);
});

test('missing herb stops before withdrawing water', async () => {
    const { bot, state, stock } = await fixture();
    stock.delete(GUAM);
    await bot.loop();
    expect(state.withdrawals).toEqual([]);
    expect(state.stops).toEqual(['no Guam leaf in the bank']);
});

test('three missed withdrawals recover without losing the unfinished batch', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(UNFINISHED, 14);
    state.withdrawFails = 3;
    for (let i = 0; i < 4; i++) await bot.loop();
    expect(state.stops).toEqual([]);
    expect(stock.get(121)).toBe(14);
});

test('persistent withdrawal failures close the bank and stop with the batch intact', async () => {
    const { bot, state, pack } = await fixture();
    pack.set(UNFINISHED, 14);
    state.withdrawFails = 20;
    for (let i = 0; i < 20 && !state.stops.length; i++) await bot.loop();
    expect(state.stops).toEqual(['could not withdraw Eye of newt']);
    expect(state.open).toBe(false);
    expect(pack.get(UNFINISHED)).toBe(14);
});

test('missing secondary closes the bank and preserves unfinished potions', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(UNFINISHED, 14);
    stock.delete(EYE);
    await bot.loop();
    expect(state.stops).toEqual(['no Eye of newt in the bank']);
    expect(state.open).toBe(false);
    expect(pack.get(UNFINISHED)).toBe(14);
});

test('a secondary already withdrawn is retained after a failed close', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(UNFINISHED, 14);
    stock.set(EYE, 14);
    state.closeFails = 1;
    await bot.loop();
    expect(pack.get(EYE)).toBe(14);
    await bot.loop();
    expect(state.stops).toEqual([]);
    expect(state.withdrawals).toEqual([EYE]);
});

test('an unready bank leaves the unfinished batch eligible to retry', async () => {
    const { bot, state, pack } = await fixture();
    pack.set(UNFINISHED, 14);
    state.ready = false;
    await bot.loop();
    expect(state.open).toBe(false);
    expect(state.withdrawals).toEqual([]);
    state.ready = true;
    state.withdrawFails = 1;
    await bot.loop();
    expect(state.withdrawals).toEqual([EYE]);
});

test('restock retains a timed-out deposit barrier after the backpack empties', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(VIAL, 14);
    stock.set(VIAL, 0);
    let refreshed = false;
    const wait = spyOn(Bank, 'waitSnapshotAfter').mockImplementation(async generation => {
        expect(generation).toBe(1);
        if (refreshed) stock.set(VIAL, 14);
        return refreshed;
    });
    const deposit = spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { pack.clear(); });
    await bot.loop();
    await bot.loop();
    expect(wait).toHaveBeenCalledTimes(2);
    expect(state.withdrawals).toEqual([]);
    expect(state.stops).toEqual([]);
    refreshed = true;
    await bot.loop();
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(state.withdrawals).toEqual([VIAL, GUAM]);
    expect(state.stops).toEqual([]);
});

test('the final deposit barrier carries over into the next restock phase', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(UNFINISHED, 14);
    stock.set(VIAL, 0);
    let refreshed = false;
    const wait = spyOn(Bank, 'waitSnapshotAfter').mockImplementation(async generation => {
        expect(generation).toBe(1);
        if (refreshed) stock.set(VIAL, 14);
        return refreshed;
    });
    const deposit = spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { pack.clear(); });
    await bot.loop();
    await bot.loop();
    expect(wait).toHaveBeenCalledTimes(2);
    expect(state.withdrawals).toEqual([EYE]);
    expect(state.stops).toEqual([]);
    refreshed = true;
    await bot.loop();
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(state.withdrawals).toEqual([EYE, VIAL, GUAM]);
    expect(state.stops).toEqual([]);
});

test('a deposit that sends nothing reopens and retries held ingredients after a failed close', async () => {
    const { bot, state, pack, stock } = await fixture();
    pack.set(VIAL, 14);
    stock.set(VIAL, 0);
    state.open = true;
    state.closeFails = 1;
    let generation = 1;
    spyOn(Bank, 'openNearestAccess').mockImplementation(async () => {
        if (!state.open) generation++;
        state.open = true;
        return true;
    });
    spyOn(Bank, 'snapshotGeneration').mockImplementation(() => generation);
    spyOn(Bank, 'waitSnapshotAfter').mockImplementation(async before => generation > before);
    const deposit = spyOn(Bank, 'depositAllMatching').mockImplementation(async () => {
        if (deposit.mock.calls.length === 1) return;
        stock.set(VIAL, pack.get(VIAL) ?? 0);
        pack.clear();
        generation++;
    });
    await bot.loop();
    await bot.loop();
    expect(state.open).toBe(false);
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(state.withdrawals).toEqual([]);
    expect(state.stops).toEqual([]);
    await bot.loop();
    expect(deposit).toHaveBeenCalledTimes(2);
    expect(state.withdrawals).toEqual([VIAL, GUAM]);
    expect(state.stops).toEqual([]);
});

test('banked unfinished potions are withdrawn before gathering another herb batch', async () => {
    const { bot, state, stock, pack } = await fixture();
    stock.delete(GUAM); stock.delete(VIAL);
    stock.set(UNFINISHED, 2);
    await bot.loop();
    expect(state.withdrawals).toEqual([UNFINISHED]);
    expect(pack.get(UNFINISHED)).toBe(2);
    expect(state.stops).toEqual([]);
    expect(state.open).toBe(false);
});

test('a quest output target limits brewing to the remaining bottles', async () => {
    const { bot, stock, pack } = await fixture();
    bot.settings = new SettingsBag({ outputId: 121, outputCount: 2 });
    stock.set(121, 1);
    await bot.loop();
    expect(pack.get(GUAM)).toBe(1);
    expect(pack.get(VIAL)).toBe(1);
});

test('brews ten prayer potions from a loaded pack of ten waters and fourteen Ranarr', async () => {
    const { bot, state, pack, stock, mix, bursts } = await fixture({ potion: 'Prayer potion' });
    stock.clear();
    stock.set(231, 10);
    pack.set(257, 14);
    pack.set(VIAL, 10);
    for (let i = 0; i < 40 && !state.stops.length; i++) await bot.loop();
    expect(stock.get(139)).toBe(10);
    expect(stock.get(257)).toBe(4);
    expect(state.stops).toEqual(['no vials of water in the bank']);
    expect(mix).toHaveBeenCalledTimes(20);
    expect(bursts).toEqual([5, 5, 5, 5]);
});

test('rechecks remaining pairs after a partially processed batch', async () => {
    const { bot, pack, bursts, limits } = await fixture();
    pack.set(GUAM, 14);
    pack.set(VIAL, 14);
    limits.push(2);
    expect(await bot.mixBatch(GUAM, VIAL, 'guam and water')).toBe(true);
    expect(bursts).toEqual([5, 5, 5, 2]);
    expect(pack.get(UNFINISHED)).toBe(14);
});

test.each([false, true])('recovers the final four prayer pairs after four stalled attempts (finishing: %s)', async finishing => {
    const { bot, state, pack, stock, bursts, limits } = await fixture({ potion: 'Prayer potion' });
    pack.set(finishing ? 99 : VIAL, 14);
    pack.set(finishing ? 231 : 257, 14);
    stock.set(231, 14);
    limits.push(5, 5, 0, 0, 0, 0);
    for (let i = 0; i < 12 && !state.stops.length && !stock.get(139); i++) await bot.loop();
    expect(state.stops).toEqual([]);
    expect(bursts).toEqual([5, 5, 4, 1, 1, 1, 1, 3, ...(finishing ? [] : [5, 5, 4])]);
    expect(state.withdrawals).toEqual(finishing ? [] : [231]);
    expect(stock.get(139)).toBe(14);
});

test('rejected clicks back off and retry a different inventory pair', async () => {
    const { bot, state, pack, mix } = await fixture();
    pack.set(GUAM, 4);
    pack.set(VIAL, 4);
    for (let i = 0; i < 7; i++) mix.mockReturnValueOnce(false);
    for (let i = 0; i < 8 && !pack.get(UNFINISHED) && !state.stops.length; i++) await bot.loop();
    expect(state.stops).toEqual([]);
    expect(pack.get(UNFINISHED)).toBe(4);
    expect(mix.mock.calls[0][0]).not.toEqual(mix.mock.calls[4][0]);
    expect(Execution.delayTicks).toHaveBeenCalled();
});

test('a delayed acknowledgement resumes at full speed without withdrawing more herbs', async () => {
    const { bot, pack, state, limits, bursts } = await fixture();
    pack.set(GUAM, 10);
    pack.set(VIAL, 10);
    limits.push(0);
    await bot.loop();
    pack.set(GUAM, 8);
    pack.set(VIAL, 8);
    pack.set(UNFINISHED, 2);
    await bot.loop();
    expect(bursts).toEqual([5, 5, 3]);
    expect(state.withdrawals).toBeEmpty();
    expect(pack.get(UNFINISHED)).toBe(10);
});

test('continues through a level-up dialogue before clicking any pairs', async () => {
    const { bot, pack, mix } = await fixture();
    pack.set(GUAM, 4);
    pack.set(VIAL, 4);
    spyOn(ChatDialog, 'canContinue').mockReturnValueOnce(true);
    const proceed = spyOn(ChatDialog, 'continue').mockResolvedValue(true);
    await bot.loop();
    expect(proceed).toHaveBeenCalled();
    expect(mix).not.toHaveBeenCalled();
    await bot.loop();
    expect(pack.get(UNFINISHED)).toBe(4);
});

test('an event interrupt preserves the remaining pairs and does not use up retries', async () => {
    const { bot, state, pack, bursts, limits } = await fixture();
    pack.set(GUAM, 14);
    pack.set(VIAL, 14);
    limits.push(0);
    await bot.loop();
    const event = spyOn(EventSignal, 'pending').mockReturnValue(true);
    for (let i = 0; i < 15; i++) await bot.loop();
    expect(bursts).toEqual([5]);
    expect(state.stops).toBeEmpty();
    event.mockReturnValue(false);
    await bot.loop();
    expect(bursts).toEqual([5, 1, 5, 5, 3]);
    expect(pack.get(UNFINISHED)).toBe(14);
});

test('retries a loaded backpack when the recovery bank close fails', async () => {
    const { bot, state, pack, limits } = await fixture();
    pack.set(GUAM, 4);
    pack.set(VIAL, 4);
    state.closeFails = 1;
    limits.push(0, 0, 0);
    for (let i = 0; i < 3; i++) await bot.loop();
    expect(state.open).toBe(true);
    await bot.loop();
    expect(pack.get(UNFINISHED)).toBe(4);
    expect(state.withdrawals).toBeEmpty();
    expect(state.stops).toBeEmpty();
});

test.each([false, true])('limits persistent mix failures and leaves pairs in the pack (finishing: %s)', async finishing => {
    const { bot, state, pack } = await fixture({ potion: 'Prayer potion' });
    pack.set(finishing ? 99 : VIAL, 10);
    pack.set(finishing ? 231 : 257, 10);
    const mix = spyOn(InvItem.prototype, 'useOn').mockReturnValue(true);
    for (let i = 0; i < 20 && !state.stops.length; i++) await bot.loop();
    expect(state.stops).toEqual([finishing ? 'could not mix Snape grass with unfinished potions' : 'could not mix Ranarr weed with vials of water']);
    expect(pack.get(finishing ? 231 : 257)).toBe(10);
    expect(mix).toHaveBeenCalledTimes(16);
});

test.each([[1, 3], [3, 1]])('restocks a matched batch from %i water and %i Kwuarm', async (vials, herbs) => {
    const { bot, stock, pack } = await fixture({ potion: 'Super strength' });
    stock.set(VIAL, vials);
    stock.set(263, herbs);
    await bot.loop();
    expect(pack.get(VIAL)).toBe(1);
    expect(pack.get(263)).toBe(1);
});

test('finishes a stranded Kwuarm potion and banks the spare herbs when water runs out', async () => {
    const { bot, state, stock, pack } = await fixture({ potion: 'Super strength' });
    stock.set(VIAL, 0);
    stock.set(225, 3);
    pack.set(263, 2);
    pack.set(105, 1);
    spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem, target) {
        if (this.id !== 225 || !(target instanceof InvItem) || target.id !== 105) return false;
        pack.delete(225);
        pack.delete(105);
        pack.set(157, 1);
        return true;
    });
    for (let i = 0; i < 5 && !state.stops.length; i++) await bot.loop();
    expect(stock.get(157)).toBe(1);
    expect(stock.get(263)).toBe(2);
    expect(state.stops).toEqual(['no vials of water in the bank']);
});

test('the only saved choice is the potion, and Super energy brews from clean Avantoe', async () => {
    expect(Object.keys(POTION_MAKER_SETTINGS)).toEqual(['potion', 'fastBank']);
    expect(POTION_MAKER_SETTINGS.potion.options).toContain('Super energy');
    SettingsStore.save('PotionMaker', 'potion', 'Super energy');
    sessionStorage.clear();
    const { bot, state, stock } = await fixture({ ...SettingsStore.resolve('PotionMaker', POTION_MAKER_SETTINGS), fastBank: false });
    stock.set(261, 14);
    stock.set(2970, 14);
    for (let i = 0; i < 10 && !state.stops.length; i++) await bot.loop();
    expect(state.withdrawals).toEqual([VIAL, 261, 2970]);
    expect(stock.get(3018)).toBe(14);
});

test('Super energy finishes banked Avantoe potions without needing herbs or water', async () => {
    const { bot, stock, state } = await fixture({ potion: 'Super energy' });
    stock.clear();
    stock.set(103, 4);
    stock.set(2970, 4);
    for (let i = 0; i < 10 && !state.stops.length; i++) await bot.loop();
    expect(state.withdrawals).toEqual([103, 2970]);
    expect(stock.get(3018)).toBe(4);
});

test('an old custom selection opens on the matching potion until a new choice is saved', () => {
    SettingsStore.save('PotionMaker', 'herb', 'Custom');
    SettingsStore.save('PotionMaker', 'herbCustom', 'ranarr');
    SettingsStore.save('PotionMaker', 'secondary', 'Snape grass');
    expect(SettingsStore.resolve('PotionMaker', POTION_MAKER_SETTINGS)).toEqual({ potion: 'Prayer potion', fastBank: true });
    SettingsStore.save('PotionMaker', 'potion', 'Super energy');
    expect(SettingsStore.resolve('PotionMaker', POTION_MAKER_SETTINGS)).toEqual({ potion: 'Super energy', fastBank: true });
    SettingsStore.clear('PotionMaker', 'potion');
    expect(SettingsStore.resolve('PotionMaker', POTION_MAKER_SETTINGS)).toEqual({ potion: 'Attack potion', fastBank: true });
});

test('child activities can still override the schema defaults with a known ingredient pair', async () => {
    const { bot } = await fixture({ potion: POTION_MAKER_SETTINGS.potion.default, herb: 'Toadflax', secondary: "Toad's legs" });
    expect(bot.herbDef()?.unfId).toBe(3002);
    expect(bot.secondaryDef()?.id).toBe(2152);
});


const X_OPS = ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All', 'Withdraw-X'];

function bankRow(id: number, name: string, count: number, slot: number) {
    return { id, name, count, slot, comId: 5382, ops: X_OPS };
}

function wireFastClicks(pack: Map<number, number>, take: number) {
    spyOn(reader, 'countDialogOpen').mockReturnValue(true);
    spyOn(actions, 'answerCountDialog').mockReturnValue(true);
    spyOn(actions, 'closeModal').mockImplementation(() => true);
    return spyOn(Input, 'invButton').mockImplementation((id, _slot, _comId, op) => {
        if (op === 1) {
            pack.clear();
            return true;
        }
        if (op === 5) {
            pack.set(id, (pack.get(id) ?? 0) + take);
        }
        return true;
    });
}

test('the instant bank leg deposits the pack and takes vials and herbs in one pass', async () => {
    const { bot, state, pack } = await fixture({ potion: 'Attack potion', fastBank: true });
    spyOn(Bank, 'items').mockReturnValue([bankRow(VIAL, 'Vial of water', 28, 0), bankRow(GUAM, 'Guam leaf', 28, 1)]);
    const side = [{ id: 89, name: 'Attack potion(3)', count: 14, slot: 0, comId: 3214, ops: ['Deposit-All'] }];
    spyOn(reader, 'bankSideItems').mockReturnValue(side as never);
    wireFastClicks(pack, 14);

    await bot.loop();

    expect(state.withdrawals).toEqual([]);
    expect(pack.get(VIAL)).toBe(14);
    expect(pack.get(GUAM)).toBe(14);
    expect(state.stops).toEqual([]);
});

test('the instant bank leg takes a banked unfinished batch in one draw', async () => {
    const { bot, state, pack } = await fixture({ potion: 'Attack potion', fastBank: true });
    spyOn(Bank, 'items').mockReturnValue([bankRow(UNFINISHED, 'Unfinished potion', 14, 0)]);
    spyOn(reader, 'bankSideItems').mockReturnValue([]);
    wireFastClicks(pack, 14);

    await bot.loop();

    expect(state.withdrawals).toEqual([]);
    expect(pack.get(UNFINISHED)).toBe(14);
    expect(state.stops).toEqual([]);
});

test('a fast leg without a Withdraw-X op falls back to the confirmed restock', async () => {
    const { bot, state, pack } = await fixture({ potion: 'Attack potion', fastBank: true });
    spyOn(Bank, 'items').mockReturnValue([
        { ...bankRow(VIAL, 'Vial of water', 28, 0), ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All'] },
        { ...bankRow(GUAM, 'Guam leaf', 28, 1), ops: ['Withdraw-1', 'Withdraw-5', 'Withdraw-10', 'Withdraw-All'] }
    ]);
    spyOn(reader, 'bankSideItems').mockReturnValue([]);

    await bot.loop();

    expect(state.withdrawals).toEqual([VIAL, GUAM]);
    expect(pack.get(VIAL)).toBe(14);
    expect(pack.get(GUAM)).toBe(14);
});

test('the instant secondary draw tops a partially stocked pack up to the batch target', async () => {
    const { bot, state, pack } = await fixture({ potion: 'Attack potion', fastBank: true });
    state.open = true;
    pack.set(UNFINISHED, 14);
    pack.set(EYE, 5);
    spyOn(Bank, 'items').mockReturnValue([bankRow(EYE, 'Eye of newt', 28, 0)]);
    spyOn(reader, 'countDialogOpen').mockReturnValue(true);
    const answer = spyOn(actions, 'answerCountDialog').mockImplementation(count => {
        expect(count).toBe(9);
        pack.set(EYE, 14);
        return true;
    });
    spyOn(actions, 'closeModal').mockImplementation(() => { state.open = false; return true; });
    const click = spyOn(Input, 'invButton').mockReturnValue(true);

    expect(await bot.fastSecondary()).toBe(true);

    expect(click).toHaveBeenCalledWith(EYE, 0, 5382, 5);
    expect(answer).toHaveBeenCalledWith(9);
    expect(pack.get(EYE)).toBe(14);
    expect(state.open).toBe(false);
});

test('fastSecondary requires the Withdraw-X count to increase', async () => {
    const { bot, state, pack } = await fixture({ potion: 'Attack potion', fastBank: true });
    state.open = true;
    pack.set(UNFINISHED, 14);
    pack.set(EYE, 5);
    pack.set(VIAL, 9);
    spyOn(Bank, 'items').mockReturnValue([bankRow(EYE, 'Eye of newt', 28, 0)]);
    spyOn(reader, 'countDialogOpen').mockReturnValue(true);
    spyOn(actions, 'answerCountDialog').mockReturnValue(true);
    const close = spyOn(actions, 'closeModal').mockImplementation(() => { state.open = false; return true; });
    const click = spyOn(Input, 'invButton').mockReturnValue(true);

    expect(await bot.fastSecondary()).toBe(false);
    expect(pack.get(EYE)).toBe(5);
    expect(state.open).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
});

test('fastSecondary checks unnoted bank mode before the direct click', async () => {
    const { bot, state, pack, varp } = await fixture({ potion: 'Attack potion', fastBank: true });
    state.open = true;
    pack.set(UNFINISHED, 14);
    spyOn(Bank, 'items').mockReturnValue([bankRow(EYE, 'Eye of newt', 28, 0)]);
    varp.mockReturnValue(1);
    const button = spyOn(actions, 'ifButton').mockReturnValue(false);
    const click = spyOn(Input, 'invButton').mockReturnValue(true);

    expect(await bot.fastSecondary()).toBe(false);
    expect(button).toHaveBeenCalledWith(5387);
    expect(click).not.toHaveBeenCalled();
});
