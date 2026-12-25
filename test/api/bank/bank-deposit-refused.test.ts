import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';
import { BotHost } from '#/bot/runtime/BotHost.js';

const TOAD = 2875;
const LOGS = 1511;
const HERB = 249;
const PICKAXE = 1265;
const TICK_MS = 600;

let ticksBefore = 0;
beforeEach(() => { ticksBefore = BotHost.tickCount; });
afterEach(() => {
    mock.restore();
    BotHost.tickCount = ticksBefore;
});

function item(id: number, slot: number, count = 1): InvItemSnapshot {
    return { id, slot, count, name: `obj ${id}`, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All'] };
}

interface Server {
    /** Milliseconds between a click and the pack update that answers it. */
    delay?: number;
    refuses?: readonly number[];
    /** False while the server sends nothing at all, as on a stalled connection. */
    ticking?: boolean;
}

/** An open bank whose server answers clicks in order, `delay` after each, and says nothing about one it refuses. */
function bankWith(pack: InvItemSnapshot[], server: Server = {}) {
    const state = { pack, open: true, elapsed: 0, clicks: [] as number[], closeAt: Infinity };
    const pending: { id: number; at: number }[] = [];
    const started = BotHost.tickCount;
    spyOn(reader, 'bankComId').mockImplementation(() => state.open ? 5382 : -1);
    spyOn(reader, 'bankSideSnapshotReady').mockImplementation(() => state.open);
    spyOn(reader, 'bankSideItems').mockImplementation(() => state.open ? state.pack : []);
    spyOn(Input, 'invButton').mockImplementation(id => {
        state.clicks.push(id);
        pending.push({ id, at: state.elapsed + (server.delay ?? 100) });
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async (condition, timeout = 6000) => {
        const deadline = state.elapsed + timeout;
        while (!condition() && state.elapsed < deadline) {
            state.elapsed += 20;
            if (server.ticking !== false) BotHost.tickCount = started + Math.floor(state.elapsed / TICK_MS);
            if (state.elapsed >= state.closeAt) state.open = false;
            while (pending.length && pending[0]!.at <= state.elapsed) {
                const { id } = pending.shift()!;
                if (!server.refuses?.includes(id)) state.pack = state.pack.filter(row => row.id !== id);
            }
        }
        return condition();
    });
    return state;
}

const held = (state: { pack: InvItemSnapshot[] }): number[] => state.pack.map(row => row.id);

test('a refused item at the front is clicked once and everything behind it is banked', async () => {
    const state = bankWith([item(TOAD, 0), item(LOGS, 1), item(HERB, 2)], { refuses: [TOAD] });
    const log: string[] = [];
    await Bank.depositAllMatching(() => true, line => log.push(line));
    expect(state.clicks).toEqual([TOAD, LOGS, HERB]);
    expect(held(state)).toEqual([TOAD]);
    expect(state.elapsed).toBeLessThan(2500);
    expect(log).toEqual([`the bank will not take obj ${TOAD}, leaving it in the pack`]);
});

test('several copies of a refused item cost one click between them', async () => {
    const state = bankWith([item(TOAD, 0), item(TOAD, 1), item(TOAD, 2), item(PICKAXE, 3), item(LOGS, 4)], { refuses: [TOAD, PICKAXE] });
    await Bank.depositInventory();
    expect(state.clicks).toEqual([TOAD, PICKAXE, LOGS]);
    expect(held(state)).toEqual([TOAD, TOAD, TOAD, PICKAXE]);
});

test('a refused item with nothing behind it is given up while the server keeps ticking', async () => {
    const state = bankWith([item(LOGS, 0), item(TOAD, 1)], { refuses: [TOAD] });
    await Bank.depositInventory();
    expect(held(state)).toEqual([TOAD]);
    expect(state.clicks.filter(id => id === TOAD).length).toBeLessThanOrEqual(2);
    expect(state.elapsed).toBeLessThan(5000);
});

test('an update that lands after the wait is not taken for a refusal', async () => {
    const state = bankWith([item(HERB, 0), item(LOGS, 1), item(PICKAXE, 2)], { delay: 2700 });
    await Bank.depositInventory();
    expect(state.pack).toEqual([]);
});

test('a lone item that lands late is still waited for', async () => {
    const state = bankWith([item(HERB, 0)], { delay: 3400 });
    await Bank.depositInventory();
    expect(state.pack).toEqual([]);
});

test('a slow bank still tells the refused item from the accepted ones', async () => {
    const state = bankWith([item(TOAD, 0), item(LOGS, 1), item(HERB, 2)], { delay: 2700, refuses: [TOAD] });
    await Bank.depositInventory();
    expect(held(state)).toEqual([TOAD]);
});

test('a stalled server refuses nothing, however long it is silent', async () => {
    const state = bankWith([item(HERB, 0), item(LOGS, 1)], { delay: 15_000, ticking: false });
    await Bank.depositInventory();
    expect(state.pack).toEqual([]);
});

test('a kept item is never clicked and a bank that closes ends the pass', async () => {
    const state = bankWith([item(TOAD, 0), item(LOGS, 1), item(HERB, 2)], { refuses: [LOGS] });
    state.closeAt = 1000;
    await Bank.depositAllMatching((_name, id) => id !== TOAD);
    expect(state.clicks).toEqual([LOGS]);
    expect(held(state)).toEqual([TOAD, LOGS, HERB]);
});
