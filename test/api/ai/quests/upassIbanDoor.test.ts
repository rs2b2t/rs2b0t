import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { itemName } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../lib/stubSingletons.js';

test.each([0, 1, 2])("Iban's door frees pack space for the boots with %i robes already worn", async equipped => {
    let tile = new Tile(2153, 4648, 1);
    const door = new Tile(2144, 4647, 1);
    const pack = [
        995, 85, 86, 1035, 1161, 1495, 87, 590, 1305, 1127, 2875, 2875, 2313, 2313,
        385, 385, 385, 385, 385, 385, 385, 1197, 1135, 78, 1033, 1492, 1079, 145
    ];
    const stacks = new Map([[995, 856], [78, 5]]);
    const worn = new Set([89]);
    for (const id of [1035, 1033].slice(0, equipped)) {
        pack.splice(pack.indexOf(id), 1);
        worn.add(id);
    }
    const flags = new Set(['started', 'arrowParts', 'wellInscription', 'koftikInsane', 'ashesOnDoll',
        'bloodOnDoll', 'shadowOnDoll', 'doveOnDoll', 'dollComplete']);
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Execution, { delayUntil: async pred => pred(), delayTicks: async () => {} }),
        stubProps(reader, {
            bankComId: () => -1, inventorySize: () => 28, npcs: () => [],
            inventory: () => pack.map((id, slot) => ({
                id, slot, name: itemName(id), count: stacks.get(id) ?? 1, ops: ['Wear', 'Drop'], comId: 3214
            })),
            equipment: () => [...worn].map((id, slot) => ({
                id, slot, name: itemName(id), count: 1, ops: ['Remove'], comId: 1688
            })),
            toLocal: (x, z) => ({ lx: x - 2112, lz: z - 4608 }),
            locs: () => [{ id: 3334, typecode: 3334 << 14, name: 'Door', ops: ['Open'], tile: door, distance: door.distanceTo(tile) }]
        }),
        stubProps(Input, {
            heldOp: (id, slot, _com, op) => {
                expect(op).toBe(1);
                expect(pack.splice(slot, 1)).toEqual([id]);
                worn.add(id);
                return true;
            },
            invButton: id => {
                if (pack.length < 28 && worn.delete(id)) pack.push(id === 89 ? 88 : id);
                return true;
            },
            interactLoc: () => {
                expect(worn).toEqual(new Set([1035, 1033]));
                tile = door.translate(-1, 0);
                return true;
            }
        }),
        stubProps(Traversal, { walkResilient: async dest => {
            expect(dest).toEqual(door);
            tile = door.translate(1, 0);
            return true;
        } })
    ];
    try {
        const step = decide({
            stage: 7, tile, journal: 'inProgress', progress: { stage: 7, flags }, noProgress: 8, bankCoins: 0,
            freeSlots: Inventory.free(), invIds: new Map(pack.map(id => [id, Inventory.countById(id)])),
            inv: new Map(), wornIds: worn, worn: new Set([...worn].map(id => itemName(id).toLowerCase()))
        });
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(step.name).toBe("open Iban's temple doors");
        const logs: string[] = [];
        const entered = await step.run(message => logs.push(message));
        expect(entered, logs.join('\n')).toBe(true);
        expect(pack).toContain(88);
        expect(pack).toContain(1492);
        expect(tile).toEqual(new Tile(2143, 4647, 1));
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
