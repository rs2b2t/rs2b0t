import EntityQuery from '#/bot/api/query/Query.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { lightAltar } from '#/bot/api/ai/quests/defs/mortton/temple.js';
import { describe, expect, spyOn, test } from 'bun:test';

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

const MAX_HP = 50;

function temple(climb: number) {
    const state = { tick: 0, since: -1, hp: MAX_HP, lit: false, event: false };
    const progress = (): number => state.since < 0 ? 0 : Math.min(1, (state.tick - state.since) / climb);
    const loc = (id: number, op: string): LocSnapshot =>
        ({ typecode: id, id, name: null, ops: [op], tile: { x: 3505, z: 3316, level: 0 }, distance: 1 });
    spyOn(Game, 'tick').mockImplementation(() => state.tick);
    spyOn(Game, 'tile').mockReturnValue(SM_TILE.TEMPLE_INSIDE);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'animating').mockImplementation(() => state.since >= 0);
    spyOn(EventSignal, 'pending').mockImplementation(() => state.event);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.tick += ticks; });
    spyOn(Skills, 'level').mockReturnValue(MAX_HP);
    spyOn(Skills, 'effective').mockImplementation(() => state.hp);
    spyOn(Sustain, 'run').mockImplementation(async () => { state.hp = MAX_HP; });
    spyOn(reader, 'inventory').mockReturnValue([SM_ID.HAMMER, SM_ID.TINDERBOX, 379].map((id, slot) =>
        ({ id, slot, name: null, count: 1, ops: [id === 379 ? 'Eat' : null], comId: 3214 })));
    spyOn(reader, 'varp').mockImplementation(index =>
        index === SM_VARP.TEMPLE_SANCTITY ? Math.floor(progress() * 25)
            : index === SM_VARP.TEMPLE_REPAIRED ? Math.floor(progress() * 100) : 50);
    spyOn(reader, 'locs').mockImplementation(() => [
        loc(SM_LOC_ID.WALL_BASE, progress() < 1 ? 'Repair' : 'Reinforce'),
        state.lit ? loc(SM_LOC_ID.ALTAR_LIT, 'Examine')
            : progress() < 1 ? loc(SM_LOC_ID.ALTAR_BROKEN, 'Examine') : loc(SM_LOC_ID.ALTAR_UNLIT, 'Light')
    ]);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 } as never);
    const interact = async (action: string): Promise<boolean> => {
        if (action === 'Light') state.lit = true;
        else if (state.since < 0) state.since = state.tick;
        return true;
    };
    // Why: many test files patch `Loc.prototype`, and in some file orders this one's patch did not take, so the click sits on each loc.
    spyOn(Locs, 'query').mockImplementation(() =>
        EntityQuery.fromSnapshots(() => reader.locs(), (snap): Loc => Object.assign(new Loc(snap), { interact })));
    return state;
}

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

describe('mortton temple budgets count game ticks', () => {
    // Why: `flamtaer_temple.rs2` builds once every 4 ticks and can fail, so 25% sanctity from cold takes about 765 ticks at Crafting 20.
    test('the altar is lit after a climb of 765 ticks', async () => {
        const state = temple(765);
        expect(await lightAltar(() => {})).toBe(true);
        expect(state.tick).toBeGreaterThan(765);
    });

    test('an altar that never catches is given up at 1,200 ticks', async () => {
        const state = temple(Infinity);
        expect(await lightAltar(() => {})).toBe(false);
        expect(state.tick).toBe(1200);
    });

    test('a rebuild of 2,000 ticks is seen through', async () => {
        const state = temple(2000);
        expect(await repairTemple(() => {})).toBe(true);
        expect(state.tick).toBeGreaterThanOrEqual(2000);
    });

    test('a rebuild that never ends is given up at 2,500 ticks', async () => {
        const state = temple(Infinity);
        expect(await repairTemple(() => {})).toBe(false);
        expect(state.tick).toBe(2500);
    });
});

describe('mortton altar climb upkeep', () => {
    test('eats when hurt and goes on to light the altar', async () => {
        const state = temple(765);
        state.hp = 30;
        expect(await lightAltar(() => {})).toBe(true);
        expect(Sustain.run).toHaveBeenCalledTimes(1);
    });

    // Why: `Sustain` waits until the bite fits, so an account can be hurt and hold food for a long time without eating.
    test('a rebuild goes on while the food does not fit yet', async () => {
        const state = temple(20);
        state.hp = 37;
        spyOn(Sustain, 'run').mockImplementation(async () => {});
        expect(await repairTemple(() => {})).toBe(true);
        expect(state.tick).toBeLessThan(100);
    });

    test('yields to a random event', async () => {
        const state = temple(765);
        state.event = true;
        expect(await lightAltar(() => {})).toBe(false);
        expect(state.tick).toBe(0);
    });
});
