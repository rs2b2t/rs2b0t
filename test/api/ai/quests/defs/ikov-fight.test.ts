import { expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { IKOV_FOODS, IKOV_NAME, IKOV_NPC, IKOV_OBJ, IKOV_TILE } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { fightFireWarrior } from '#/bot/api/ai/quests/defs/ikov/fight.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';
import { Input } from '#/bot/input/Input.js';
import { selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

async function replayWithoutFood(killed: boolean) {
    const tile = IKOV_TILE.FIRE_DOOR_SOUTH;
    const boss = NPC_COMBAT_DB[IKOV_NPC.FIRE_WARRIOR];
    const hpByTick = new Map([[35079, 35], [35091, 28], [35095, 23], [35103, 15], [35111, 13], [35123, 9], [35131, 8], [35139, 0]]);
    let tick = 35078;
    let hp = 41;
    let retaliating = false;
    const retreats: number[] = [];
    const restore = [
        stubProps(reader, {
            worldTile: () => tile, toLocal: () => ({ lx: 1, lz: 1 }), bankComId: () => -1,
            npcs: () => killed && tick > 35095 ? [] : [{
                id: IKOV_NPC.FIRE_WARRIOR, name: boss.name, tile: IKOV_TILE.FIRE_WARRIOR_SPAWN, distance: 3,
                ops: ['Attack'], index: 1, anim: -1, size: 1, level: 0, inCombat: true,
                health: killed && tick === 35095 ? 0 : 10, totalHealth: boss.hitpoints, faceEntity: -1
            }],
            inventory: () => [], groundItems: () => [],
            equipment: () => [
                { id: IKOV_OBJ.PENDANT_LUCIEN, name: IKOV_NAME.PENDANT_LUCIEN, slot: 2, count: 1, comId: 0, ops: [] },
                { id: 855, name: 'Yew longbow', slot: 3, count: 1, comId: 0, ops: [] },
                { id: IKOV_OBJ.ICE_ARROW, name: IKOV_NAME.ICE_ARROWS, slot: 13, count: 6, comId: 0, ops: [] }
            ]
        }),
        stubProps(Traversal, { walkResilient: async dest => {
            if (dest === IKOV_TILE.TRAPLEVER_DOOR_SOUTH) {
                expect(retaliating).toBe(false);
                retreats.push(hp);
            }
            return true;
        } }),
        stubProps(Game, {
            tick: () => tick, inCombat: () => true, setCombatMode: () => true,
            autoRetaliateOn: () => retaliating, setAutoRetaliate: on => { retaliating = on; return true; }
        }),
        stubProps(EventSignal, { pending: () => hp <= 0 }),
        stubProps(Skills, { level: () => 61, effective: () => hp }),
        stubProps(Input, { interactNpc: () => true }),
        stubProps(Execution, { delayTicks: async n => {
            for (let i = 0; i < n; i++) hp = hpByTick.get(++tick) ?? hp;
        } })
    ];
    try {
        const won = await fightFireWarrior(() => {}, 855);
        return { won, hp, retreats };
    } finally {
        restore.reverse().forEach(reset => reset());
    }
}

test('retreats from the Fire Warrior with no food and six arrows still equipped', async () => {
    const { won, hp, retreats } = await replayWithoutFood(false);
    expect(won).toBe(false);
    expect(hp).toBeGreaterThan(0);
    expect(retreats).toEqual([23]);
});

test('stays for the kill if the Fire Warrior hits zero HP on the retreat tick', async () => {
    const { won, retreats } = await replayWithoutFood(true);
    expect(won).toBe(true);
    expect(retreats).toEqual([]);
});

async function sweepArrows(hp: number, maxHp: number, sharks: number, hpByTick?: ReadonlyMap<number, number>) {
    const tile = IKOV_TILE.FIRE_DOOR_SOUTH;
    const boss = NPC_COMBAT_DB[IKOV_NPC.FIRE_WARRIOR];
    const warrior = {
        id: IKOV_NPC.FIRE_WARRIOR, name: boss.name, tile, distance: 1, ops: ['Attack'], index: 1,
        anim: -1, size: 1, level: 0, inCombat: true, health: 1, totalHealth: boss.hitpoints, faceEntity: -1
    };
    const arrows = { id: IKOV_OBJ.ICE_ARROW, name: IKOV_NAME.ICE_ARROWS, count: 1, slot: 13, comId: 0, ops: ['Wield'] };
    const kit = [
        { ...arrows, slot: 2, id: IKOV_OBJ.PENDANT_LUCIEN, name: IKOV_NAME.PENDANT_LUCIEN },
        { ...arrows, slot: 3, id: IKOV_OBJ.YEW_SHORTBOW, name: IKOV_NAME.YEW_SHORTBOW }
    ];
    const food = Array.from({ length: sharks }, (_, slot) => ({ slot, id: 385, name: 'Shark', count: 1, comId: 3214, ops: ['Eat'] }));
    const retreats: number[] = [];
    let tick = 0;
    let shots = 0;
    let quiver = 1;
    let dropped = 12;
    let packed = 0;
    const restore = [
        stubProps(reader, {
            worldTile: () => tile, toLocal: () => ({ lx: 1, lz: 1 }), bankComId: () => -1,
            npcs: () => shots < 2 ? [warrior] : [],
            inventory: () => packed ? [...food, { ...arrows, slot: 2, count: packed }] : food,
            equipment: () => quiver ? [...kit, { ...arrows, count: quiver }] : kit,
            groundItems: () => dropped ? [{ ...arrows, tile, distance: 1, ops: ['Take'] }] : []
        }),
        stubProps(Traversal, { walkResilient: async dest => {
            if (dest === IKOV_TILE.TRAPLEVER_DOOR_SOUTH) retreats.push(hp);
            return true;
        } }),
        stubProps(Game, {
            tick: () => tick, inCombat: () => shots === 1, setCombatMode: () => true,
            autoRetaliateOn: () => true, setAutoRetaliate: () => true
        }),
        stubProps(EventSignal, { pending: () => hp <= 0 }),
        stubProps(Skills, { level: () => maxHp, effective: () => hp }),
        stubProps(Input, {
            interactNpc: () => { shots++; quiver--; return true; },
            takeObj: () => { dropped--; packed++; return true; },
            heldOp: () => { quiver = packed; packed = 0; return true; }
        }),
        stubProps(Execution, {
            delayUntil: async condition => condition(),
            delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    if (hpByTick) hp = hpByTick.get(tick) ?? hp;
                    else if (shots === 1 && tick % boss.attackRate === 0) hp = Math.max(0, hp - 6);
                }
            }
        }),
        stubProps(Sustain, { hook: async () => {
            const meal = selectSustainConsumable(Inventory.items(), IKOV_FOODS, hp, maxHp);
            if (meal) hp += foodHealAmount(food.pop()!.name);
        } })
    ];
    try {
        const won = await fightFireWarrior(() => {}, IKOV_OBJ.YEW_SHORTBOW);
        return { won, hp, food, shots, retreats, quiver, packed };
    } finally {
        restore.reverse().forEach(reset => reset());
    }
}

test('eats during a long ice arrow sweep and resumes shooting the Fire Warrior', async () => {
    const { won, hp, food, shots } = await sweepArrows(34, 50, 2);
    expect(hp).toBeGreaterThan(0);
    expect(food.length).toBeLessThan(2);
    expect(shots).toBe(2);
    expect(won).toBe(true);
});

test('retreats mid-sweep when the Fire Warrior hits an unfed player below the flee threshold', async () => {
    const { won, hp, retreats, quiver, packed } = await sweepArrows(29, 61, 0);
    expect(won).toBe(false);
    expect(hp).toBeGreaterThan(0);
    expect(retreats).toEqual([23]);
    expect(packed).toBeGreaterThan(0);
    expect(quiver).toBe(0);
});

test('leaves at 21 HP before the next hit during an ice arrow sweep', async () => {
    const hpByTick = new Map([[5, 21], [8, 15], [39, 9], [43, 1], [47, 0]]);
    const { retreats } = await sweepArrows(29, 61, 0, hpByTick);
    expect(retreats).toEqual([21]);
});
