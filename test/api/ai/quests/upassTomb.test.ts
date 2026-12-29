import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../lib/stubSingletons.js';

test.each(['full', 'space', 'no railing', 'drop failed', 'no spare kit'])("Iban's tomb reserves a slot for ashes (%s)", async state => {
    const pack = [
        85, 86, 995, 1486, 954, 954, 882, 590, 952, 1501, 2331, 1492, 385, 385, 385, 385, 385, 385,
        861, 1135, 1099, 78, 2327, 2293, 1494, 145, 127, 1495
    ];
    if (state === 'space') pack.splice(pack.indexOf(385), 1);
    if (state === 'no railing' || state === 'no spare kit') pack[pack.indexOf(1486)] = 385;
    if (state === 'no spare kit') pack[pack.indexOf(1494)] = 385;
    const stacks = new Map([[995, 1430], [882, 9], [78, 5]]);
    const tomb = new Tile(2357, 9800);
    const stepAt = (tile: Tile) => decide({
        tile, journal: 'inProgress', stage: 7, noProgress: 8, bankCoins: 220824, freeSlots: Inventory.free(),
        progress: { stage: 7, flags: new Set(['started', 'arrowParts', 'wellInscription', 'koftikInsane']) },
        inv: new Map(), invIds: new Map(pack.map(id => [id, Inventory.countById(id)])), worn: new Set()
    });
    let now = 0;
    const restore = [
        stubProps(performance, { now: () => now }),
        stubProps(Execution, { delayTicks: async n => { now += n * 600; }, delayUntil: async pred => pred() }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false }),
        stubProps(Game, { tile: () => tomb.translate(-1, 0) }),
        stubProps(reader, {
            bankComId: () => -1, inventorySize: () => 28,
            inventory: () => pack.map((id, slot) => ({
                id, slot, count: stacks.get(id) ?? 1, name: null, ops: [null, null, null, null, 'Drop'], comId: 3214
            })),
            locs: () => [{ id: 3353, typecode: 3353 << 14, name: 'Tomb', ops: [], tile: tomb, distance: 1 }],
            toLocal: () => ({ lx: 53, lz: 8 })
        }),
        stubProps(Input, {
            heldOp: (id, slot, _com, op) => {
                expect([id, op]).toEqual([state === 'no railing' ? 1494 : 1486, 5]);
                if (state !== 'drop failed') pack.splice(slot, 1);
                return true;
            },
            useItemOnLoc: (id, slot, _com, _lx, _lz, loc) => {
                expect(loc).toBe(3353 << 14);
                expect(pack[slot]).toBe(id);
                if (id === 1501) pack[slot] = 1925;
                if (id === 590 && pack.includes(1925) && pack.length < 28) pack.push(1502);
                return true;
            }
        })
    ];
    try {
        const burn = stepAt(new Tile(2326, 9799));
        if (burn.kind !== 'custom') throw new Error(burn.kind);
        expect(burn.name).toBe("soak and burn Iban's tomb");
        const ok = await burn.run(() => {});
        if (state === 'drop failed' || state === 'no spare kit') {
            expect(ok).toBe(false);
            expect(pack).toContain(1501);
            return;
        }
        expect(stepAt(tomb)).toMatchObject({ kind: 'custom', name: "rub Iban's ashes into the doll" });
        expect(ok).toBe(true);
        expect(pack.includes(1486)).toBe(state === 'space');
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
