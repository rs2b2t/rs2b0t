import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../lib/stubSingletons.js';

test.each(['full', 'space', 'no railing', 'drop failed', 'no spare kit', 'no gift'])("Klank's step requires the gauntlets in the pack (%s)", async state => {
    const pack = [
        995, 85, 86, 1486, 954, 954, 882, 590, 952, 1925, 2875, 2875, 385, 385, 385, 385, 385, 385, 385, 385,
        859, 1135, 78, 2327, 2327, 1492, 1494, 145
    ];
    if (state === 'space' || state === 'no gift') pack.splice(pack.indexOf(385), 1);
    if (state === 'no railing' || state === 'no spare kit') pack[pack.indexOf(1486)] = 385;
    if (state === 'no spare kit') pack[pack.indexOf(1494)] = 385;
    const stacks = new Map([[995, 856], [882, 9], [78, 5]]);
    const tile = new Tile(2322, 9804);
    const step = () => decide({
        tile, journal: 'inProgress', stage: 7, noProgress: 8, bankKnown: true, bankCoins: 34604689, freeSlots: Inventory.free(),
        progress: { stage: 7, flags: new Set(['started', 'arrowParts', 'wellInscription', 'koftikInsane']) },
        inv: new Map(), invIds: new Map(pack.map(id => [id, Inventory.countById(id)])),
        worn: new Set(), wornIds: new Set([1161, 87, 1305, 1127, 1197, 1079, 89])
    });
    let open = false;
    let talks = 0;
    const restore = [
        stubProps(Game, { tile: () => tile }),
        stubProps(reader, {
            bankComId: () => -1, inventorySize: () => 28,
            inventory: () => pack.map((id, slot) => ({
                id, slot, count: stacks.get(id) ?? 1, name: null, ops: [null, null, null, null, 'Drop'], comId: 3214
            })),
            npcs: () => [{ index: 1, id: 995, name: 'Klank', tile: tile.translate(1, 0), distance: 1,
                ops: ['Talk-to'], health: 0, totalHealth: 0, size: 1, level: 0, anim: -1, faceEntity: -1, inCombat: false }]
        }),
        stubProps(Input, { heldOp: (id, slot, _com, op) => {
            const spent = state === 'no railing' ? 1494 : 1486;
            expect([id, pack[slot], op]).toEqual([spent, spent, 5]);
            if (state !== 'drop failed') pack.splice(slot, 1);
            return true;
        } }),
        stubProps(Reach, { npcDialog: async () => { talks++; open = true; return 'done'; } }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(ChatDialog, {
            isOpen: () => open, canContinue: () => open, texts: () => [], options: () => [],
            continue: async () => {
                open = false;
                if (pack.length < 28 && state !== 'no gift') pack.push(1495);
                return true;
            }
        }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async pred => pred(), delayUntilTicks: async pred => pred() })
    ];
    try {
        const take = step();
        if (take.kind !== 'custom') throw new Error(take.kind);
        expect(take.name).toBe("take Klank's gauntlets");
        const ok = await take.run(() => {});
        if (state === 'drop failed' || state === 'no spare kit' || state === 'no gift') {
            expect(ok).toBe(false);
            expect(talks).toBe(state === 'no gift' ? 1 : 0);
            return;
        }
        expect(ok).toBe(true);
        expect(step()).toMatchObject({ kind: 'custom', name: 'fill the bucket with dwarf brew' });
        expect(await take.run(() => {})).toBe(true);
        expect(talks).toBe(1);
        expect(pack.includes(1486)).toBe(state === 'space');
        expect(pack.includes(1494)).toBe(state !== 'no railing');
    } finally {
        for (const undo of restore.reverse()) undo();
    }
});
