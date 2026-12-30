import { expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { LQ_ID, LQ_TILE } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/legends/index.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

test.each([
    { scenario: 'already clear', vacatedAt: 0, clicks: 1 },
    { scenario: 'clears just before recovery', vacatedAt: 297_000, clicks: 1 },
    { scenario: 'occupied at the first click', vacatedAt: 60_000, clicks: 2, race: true },
    { scenario: 'stays occupied', vacatedAt: Infinity, clicks: 0 }
])('stage 20 dagger hand-in ($scenario)', async ({ vacatedAt, clicks, race }) => {
    let ms = 0;
    let tile = new Tile(2788, 9325);
    const wall = tile;
    const touches: number[] = [];
    const occupied = () => ms < vacatedAt && (!race || touches.length > 0);
    const item = (id: number) => new InvItem({ id, slot: 1, count: 1, name: '', comId: 3214, ops: [] });
    const dagger = item(746);
    const pack = [dagger];
    const undo = [
        stubProps(performance, { now: () => ms }),
        stubProps(Execution, {
            delayTicks: async ticks => { ms += ticks * 600; },
            delayUntil: async (done, timeout = 6000) => {
                const end = ms + timeout;
                while (!done() && ms < end) ms += 600;
                return done();
            }
        }),
        stubProps(reader, {
            worldTile: () => tile,
            players: () => [{ name: 'Other', index: 2, tile: occupied() ? LQ_TILE.OCTAGRAM_INSIDE : wall,
                distance: 3, inCombat: false, combatLevel: 90, faceEntity: -1 }],
            locs: () => [{ typecode: 0, id: 2908, name: 'Fire Wall', ops: ['Touch', 'Investigate'], tile: wall, distance: 0 }],
            npcs: () => [{ name: 'Ungadulu', id: 1, index: 1, anim: -1, level: 0, size: 1, tile: LQ_TILE.UNGADULU,
                distance: 4, ops: ['Talk-to'], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1 }]
        }),
        stubProps(Traversal, { walkResilient: async target => {
            if (target.x === wall.x && target.z === wall.z) return true;
            if (tile === wall) return false;
            tile = Tile.from(target);
            return true;
        } }),
        stubProps(Loc.prototype, { interact: op => {
            if (op !== 'Touch') return false;
            touches.push(ms);
            if (occupied()) GameMessages.record('The shaman looks busy.');
            else tile = new Tile(2789, 9325);
            return true;
        } }),
        stubProps(Inventory, { items: () => pack }),
        stubProps(dagger, { useOn: target => {
            if (!(target instanceof Npc) || target.name !== 'Ungadulu' || tile === wall) return false;
            pack[0] = item(LQ_ID.HOLY_FORCE);
            return true;
        } })
    ];
    try {
        const attempts: number[] = [];
        let traded = false;
        while (!traded && ms < 300_000 && attempts.length < 8) {
            const step = decide({ journal: 'inProgress', stage: 20, tile, inv: new Map(), invIds: new Map([[746, 1]]),
                worn: new Set(), bankCoins: 753873, noProgress: attempts.length });
            if (step.kind !== 'custom') throw new Error(step.kind);
            const start = ms;
            traded = await step.run(() => {});
            attempts.push(ms - start);
        }
        const clears = Number.isFinite(vacatedAt);
        expect(traded, JSON.stringify({ attempts, touches })).toBe(clears);
        expect(pack[0].id).toBe(clears ? 748 : 746);
        expect(touches).toHaveLength(clicks);
        if (clears) expect(ms).toBeLessThan(300_000);
        else expect(ms).toBeGreaterThanOrEqual(300_000);
    } finally {
        GameMessages.reset();
        undo.forEach(restore => restore());
    }
});
