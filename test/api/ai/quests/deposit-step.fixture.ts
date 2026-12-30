import { spyOn } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const PACK_SLOTS = 28;

/** One pack slot; `count` above 1 is a stack. */
export interface PackSlot { id: number; name: string; count?: number }

export function slots(id: number, name: string, copies: number): PackSlot[] {
    return Array.from({ length: copies }, () => ({ id, name }));
}

function tally<K>(pack: readonly PackSlot[], key: (slot: PackSlot) => K): Map<K, number> {
    const out = new Map<K, number>();
    for (const slot of pack) out.set(key(slot), (out.get(key(slot)) ?? 0) + (slot.count ?? 1));
    return out;
}

/** The pack fields of a quest snapshot, read from the same slots the deposit is run on. */
export function packFields(pack: readonly PackSlot[]): { inv: Map<string, number>; invIds: Map<number, number>; freeSlots: number } {
    return { inv: tally(pack, slot => slot.name.toLowerCase()), invIds: tally(pack, slot => slot.id), freeSlots: PACK_SLOTS - pack.length };
}

export interface DepositRun { ok: boolean; pack: PackSlot[]; held: Map<number, number>; free: number; log: string[] }

/** Runs a quest's own deposit step against a bank that takes everything it is offered, and reads the pack back. */
export async function runDeposit(step: QuestStep, pack: readonly PackSlot[]): Promise<DepositRun> {
    if (step.kind !== 'deposit') throw new Error(`expected a deposit, got ${step.kind === 'wait' ? `wait: ${step.reason}` : step.kind}`);
    let nextSlot = 0;
    const side = (slot: PackSlot): InvItemSnapshot => ({
        id: slot.id, name: slot.name, slot: nextSlot++, count: slot.count ?? 1, comId: 5064, ops: ['Deposit-1', null, null, 'Deposit-All']
    });
    const names = new Map(pack.map(slot => [slot.id, slot.name]));
    let items = pack.map(side);
    const log: string[] = [];
    const spies = [
        spyOn(Banking, 'open').mockResolvedValue(true),
        spyOn(reader, 'bankComId').mockReturnValue(5382),
        spyOn(reader, 'modals').mockReturnValue({ main: 5292, side: 5063, chat: -1 }),
        spyOn(reader, 'bankSideItems').mockImplementation(() => items),
        spyOn(reader, 'bankSideSnapshotReady').mockReturnValue(true),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(Input, 'invButton').mockImplementation((id, slot, _comId, op) => {
            items = items.filter(item => op === 1 ? item.slot !== slot : item.id !== id);
            return true;
        }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
            items = [...items, ...slots(id, names.get(id) ?? '', qty).map(side)];
            return true;
        }),
        spyOn(Modals, 'close').mockResolvedValue(true)
    ];
    try {
        const ok = await executeStep({ ...step, bank: step.bank ?? new Tile(2616, 3332, 0) }, [], message => log.push(message));
        const left = items.map(item => ({ id: item.id, name: item.name ?? '', count: item.count }));
        return { ok, pack: left, held: packFields(left).invIds, free: PACK_SLOTS - left.length, log };
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
}
