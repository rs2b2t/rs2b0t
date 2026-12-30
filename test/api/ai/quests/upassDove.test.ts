import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { itemName } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../lib/stubSingletons.js';

test.each(['full', 'space', 'drop failed', 'no spare kit'])("soulless cage reserves a slot for Iban's dove (%s)", async state => {
    const pack = [
        85, 86, 995, 1925, 954, 954, 882, 590, 952, 2295, 2313, 1492, 385, 385, 385, 385, 385, 385,
        861, 1135, 1099, 78, 2331, 1065, 1494, 145, 127, 405
    ];
    if (state === 'space') pack.splice(pack.indexOf(385), 1);
    if (state === 'no spare kit') pack[pack.indexOf(1494)] = 385;
    const stacks = new Map([[995, 1430], [882, 9], [78, 5]]);
    const tile = new Tile(2134, 4701, 1);
    const wornIds = new Set([1163, 87, 1305, 1127, 1191, 1093, 1495, 89]);
    const flags = new Set(['started', 'arrowParts', 'wellInscription', 'koftikInsane', 'ashesOnDoll', 'bloodOnDoll']);
    const step = () => decide({
        tile, journal: 'inProgress', stage: 7, progress: { stage: 7, flags }, noProgress: 8, bankKnown: false, bankCoins: 0,
        freeSlots: Inventory.free(), invIds: new Map(pack.map(id => [id, Inventory.countById(id)])),
        inv: new Map(pack.map(id => [itemName(id).toLowerCase(), Inventory.countById(id)])),
        wornIds, worn: new Set([...wornIds].map(id => itemName(id).toLowerCase()))
    });
    let now = 0;
    let searches = 0;
    const restore = [
        stubProps(performance, { now: () => now }),
        stubProps(Execution, { delayTicks: async n => { now += n * 600; }, delayUntil: async pred => pred() }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            bankComId: () => -1, inventorySize: () => 28,
            inventory: () => pack.map((id, slot) => ({
                id, slot, count: stacks.get(id) ?? 1, name: itemName(id), ops: [null, null, null, null, 'Drop'], comId: 3214
            })),
            locs: () => [{ id: 3351, typecode: 3351 << 14, name: 'Cage', ops: ['Search'], tile: tile.translate(0, 1), distance: 1 }],
            toLocal: () => ({ lx: 52, lz: 53 })
        }),
        stubProps(Input, {
            heldOp: (id, slot, _com, op) => {
                expect([id, pack[slot], op]).toEqual([1494, 1494, 5]);
                if (state !== 'drop failed') pack.splice(slot, 1);
                return true;
            },
            interactLoc: (_lx, _lz, loc, op) => {
                expect([loc, op]).toEqual([3351 << 14, 1]);
                searches++;
                if (pack.length < 28) pack.push(1496);
                return true;
            }
        })
    ];
    try {
        const search = step();
        if (search.kind !== 'custom') throw new Error(search.kind);
        expect(search.name).toBe('search the soulless cages for the dove');
        const ok = await search.run(() => {});
        if (state === 'drop failed' || state === 'no spare kit') {
            expect(ok).toBe(false);
            expect(searches).toBe(0);
            return;
        }
        expect(searches).toBe(1);
        expect(ok, `cage search took ${now}ms with ${Inventory.free()} slots free`).toBe(true);
        expect(pack.includes(1494)).toBe(state === 'space');
        expect(step()).toMatchObject({ kind: 'custom', name: "crumble Iban's dove into the doll" });
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
