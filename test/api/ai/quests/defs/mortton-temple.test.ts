import { describe, expect, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { SM_ID, SM_LOC_ID, SM_TILE, SM_VARP } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { mortton } from '#/bot/api/ai/quests/defs/mortton/index.js';
import { repairTemple, templeStayEnd } from '#/bot/api/ai/quests/defs/mortton/temple.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { resolveSustainPolicy, selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

async function rebuild(
    scene: (tick: number) => LocSnapshot[],
    meter: (id: number, tick: number) => number,
    pack: InvItemSnapshot[] = [],
    hp = 16
) {
    let tick = 0;
    const restores = [
        stubProps(Game, {
            tick: () => 11619 + tick, tile: () => SM_TILE.TEMPLE_INSIDE,
            inCombat: () => false, animating: () => false, setAutoRetaliate: () => true
        }),
        stubProps(Skills, { level: () => 27, effective: () => Math.min(27, hp + Math.floor(tick / 100)) }),
        stubProps(reader, {
            inventory: () => [{ id: SM_ID.HAMMER, name: 'Hammer', slot: 0, count: 1, ops: [], comId: 3214 }, ...pack],
            locs: () => scene(tick),
            varp: id => meter(id, tick)
        }),
        stubProps(Loc.prototype, { interact: () => true }),
        stubProps(Execution, { delayTicks: async n => { tick += n; } })
    ];
    try {
        const ok = await repairTemple(() => {});
        return { ok, tick };
    } finally {
        for (const restore of restores.reverse()) restore();
    }
}

describe('mortton rebuild', () => {
    const wall = { id: SM_LOC_ID.WALL_BASE, name: 'Broken Wall', ops: ['Repair'], typecode: 1,
        tile: { x: 3505, z: 3314, level: 0 }, distance: 1 };
    const altar = { id: SM_LOC_ID.ALTAR_UNLIT, name: 'Fire altar', ops: ['Light'], typecode: 2,
        tile: SM_TILE.ALTAR, distance: 1 };

    test('at 13 HP a strange fruit cannot keep the rebuild waiting for a heal', async () => {
        const fruit = { id: 464, name: 'Strange fruit', slot: 1, count: 1, ops: ['Eat'], comId: 3214 };
        const result = await rebuild(() => [wall], id => id === SM_VARP.TEMPLE_SANCTITY ? 16 : 0, [fruit], 13);
        expect(result).toEqual({ ok: false, tick: 0 });
    });

    test('uses the last slice of cake before leaving the rebuild to restock', async () => {
        const pack = [{ id: 1895, name: 'Slice of cake', slot: 1, count: 1, ops: ['Eat'], comId: 3214 }];
        const { foods } = resolveSustainPolicy('Lobster', mortton.sustain);
        const restore = stubProps(Sustain, { hook: async () => {
            const bite = selectSustainConsumable(Inventory.items(), foods, Skills.effective('hitpoints'), Skills.level('hitpoints'));
            if (bite?.item.id === 1895) pack.pop();
        } });
        try {
            const result = await rebuild(() => [wall], () => 0, pack, 9);
            expect(pack).toHaveLength(0);
            expect(result).toEqual({ ok: false, tick: 1 });
        } finally {
            restore();
        }
    });

    test('returns control before the watchdog when no wall is visible inside the temple', async () => {
        const result = await rebuild(() => [], id => id === SM_VARP.TEMPLE_RESOURCES ? 40 : 0);
        expect(result).toEqual({ ok: false, tick: 100 });
    });

    test('a sanctity gain extends the stay but repeated clicks afterwards do not', async () => {
        const result = await rebuild(() => [wall], (id, tick) => {
            if (id === SM_VARP.TEMPLE_RESOURCES) return 40;
            if (id === SM_VARP.TEMPLE_SANCTITY && tick >= 80) return 1;
            return 0;
        });
        expect(result.ok).toBe(false);
        expect(result.tick).toBeGreaterThanOrEqual(180);
        expect(result.tick).toBeLessThan(185);
    });

    test('keeps building while the pool falls until the altar appears', async () => {
        const result = await rebuild(tick => tick >= 550 ? [altar] : [wall], (id, tick) => {
            if (id === SM_VARP.TEMPLE_RESOURCES) return 40 - Math.floor(tick / 50);
            if (id === SM_VARP.TEMPLE_REPAIRED && tick >= 550) return 100;
            return 0;
        });
        expect(result.ok).toBe(true);
    });
});

describe('mortton temple stay', () => {
    test('goes on inside the town while there is food or no hurt', () => {
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, false, 0)).toBeNull();
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, true, 3)).toBeNull();
    });

    test('ends hurt with nothing left to eat', () => {
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, true, 0)).toBe('hurt with no food left');
    });

    test('ends outside the town instead of walking back in', () => {
        expect(templeStayEnd({ x: 3222, z: 3218, level: 0 }, false, 5)).toBe("outside Mort'ton");
        expect(templeStayEnd(null, false, 5)).toBe("outside Mort'ton");
    });
});
