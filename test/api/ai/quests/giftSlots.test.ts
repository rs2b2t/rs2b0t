import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { IKOV_OBJ, IKOV_TILE } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { suppliesStep } from '#/bot/api/ai/quests/defs/ikov/supplies.js';
import { ER_ITEM, ER_TILE } from '#/bot/api/ai/quests/defs/eadgar/areas.js';
import { prepare as prepareEadgar } from '#/bot/api/ai/quests/defs/eadgar/supplies.js';
import { TILE } from '#/bot/api/ai/quests/defs/trollstronghold/areas.js';
import { prepare as prepareTrolls } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

// Why: the server's `inv_add` drops what it hands over on the ground when the pack is full, so each of these asks only with a slot free.

const LOBSTER = { id: 379, name: 'Lobster' };
const COINS = { id: 995, name: 'Coins' };
const LOGS = { id: 1511, name: 'Logs' };
const BOOTS = ER_ITEM.CLIMBING_BOOTS;
const quiet = (): void => {};

afterEach(() => mock.restore());

/** 28 slots: the coins and nothing but `filler`, which is eaten when it is food. */
function fullOf(filler: { id: number; name: string }, at: Tile): { free: () => number; pack: { id: number; name: string }[] } {
    const pack = [COINS, ...Array.from({ length: 27 }, () => filler)];
    const items = (): InvItem[] => pack.map((item, slot) => new InvItem({ ...item, slot, ops: ['Eat'], count: item.id === COINS.id ? 1000 : 1, comId: 3214 }));
    spyOn(Inventory, 'items').mockImplementation(items);
    spyOn(Inventory, 'isFull').mockImplementation(() => pack.length >= 28);
    spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length);
    spyOn(Inventory, 'contains').mockImplementation(name => pack.some(item => item.name === name));
    spyOn(Inventory, 'count').mockImplementation(name => items().filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0));
    spyOn(InvItem.prototype, 'interact').mockImplementation(async function (this: InvItem) {
        pack.splice(this.slot, 1);
        return true;
    });
    spyOn(Equipment, 'contains').mockReturnValue(false);
    spyOn(Game, 'tile').mockImplementation(() => at);
    spyOn(reader, 'serverTile').mockImplementation(() => at);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition());
    return { free: () => 28 - pack.length, pack };
}

const snap = (pack: { id: number; name: string }[]): QuestSnapshot => ({
    journal: 'inProgress',
    inv: new Map([['coins', 1000], ['lobster', pack.filter(item => item.id === LOBSTER.id).length]]),
    invIds: new Map([[COINS.id, 1000], [LOBSTER.id, pack.filter(item => item.id === LOBSTER.id).length]]),
    worn: new Set(['rune scimitar']),
    wornIds: new Set(),
    noProgress: 0,
    bankCoins: 0,
    bank: new Map(),
    bankIds: new Map(),
    bankKnown: true,
    freeSlots: 0
});

const run = (step: QuestStep | null): Promise<boolean> => {
    if (step?.kind !== 'custom') throw new Error(`expected a custom step, got ${step?.kind}`);
    return step.run(quiet);
};

const BOOT_STEPS: [string, () => QuestStep | null, Tile][] = [
    ['Troll Stronghold', () => prepareTrolls(snap(Array(27).fill(LOBSTER)), 'mainland'), TILE.TENZING],
    ["Eadgar's Ruse", () => prepareEadgar(snap(Array(27).fill(LOBSTER)), 'mainland'), ER_TILE.TENZING]
];

test.each(BOOT_STEPS)('%s eats for a slot before Tenzing hands the boots over', async (_, step, at) => {
    const { free, pack } = fullOf(LOBSTER, at);
    const talk = spyOn(primitives, 'talkChoosingBy').mockImplementation(async () => {
        if (free() > 0) pack.push(BOOTS);
        return true;
    });
    expect(await run(step())).toBe(true);
    expect(talk).toHaveBeenCalledTimes(1);
    expect(pack.filter(item => item.id === LOBSTER.id)).toHaveLength(26);
});

test.each(BOOT_STEPS)('%s does not buy the boots onto the ground', async (_, step, at) => {
    fullOf(LOGS, at);
    const talk = spyOn(primitives, 'talkChoosingBy').mockResolvedValue(true);
    expect(await run(step())).toBe(false);
    expect(talk).not.toHaveBeenCalled();
});

test('Temple of Ikov eats for the slot a limpwurt root needs', async () => {
    const { free, pack } = fullOf(LOBSTER, IKOV_TILE.HOBGOBLINS);
    spyOn(reader, 'groundItems').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([]);
    const held = snap(pack);
    held.wornIds = new Set([IKOV_OBJ.IRON_AXE]);
    spyOn(Equipment, 'items').mockReturnValue([{ id: IKOV_OBJ.IRON_AXE, slot: 3, name: 'Iron axe', count: 1 }] as never);
    await run(suppliesStep(held, { candle: false, bow: false, roots: true }));
    expect(free()).toBe(1);
});