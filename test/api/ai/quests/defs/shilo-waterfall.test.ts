import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { SV_ITEM, SV_TILE } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

afterEach(() => mock.restore());

function waterfall() {
    const state = { hp: 24, combat: false, interrupted: false, tile: { x: 2905, z: 9348, level: 0 } };
    const corpse = new InvItem({ ...SV_ITEM.ZADIMUS_CORPSE, count: 1, slot: 0, comId: 3214, ops: ['Bury'] });
    const shard = new InvItem({ ...SV_ITEM.BONE_SHARD, count: 1, slot: 0, comId: 3214, ops: [] });
    let carried = corpse;
    spyOn(Inventory, 'items').mockImplementation(() => [carried]);
    spyOn(corpse, 'interact').mockImplementation(op => {
        if (op !== 'Bury') return false;
        carried = shard;
        return true;
    });
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Game, 'inCombat').mockImplementation(() => state.combat);
    spyOn(Skills, 'level').mockReturnValue(58);
    spyOn(Skills, 'effective').mockImplementation(() => state.hp);
    spyOn(EventSignal, 'pending').mockImplementation(() => state.interrupted);
    const sustain = spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Reach, 'locOp').mockImplementation(async ({ name }) => {
        if (name !== 'Waterfall rocks') return 'unreachable';
        state.tile = { x: 2932, z: 2951, level: 0 };
        state.hp -= 20;
        state.combat = true;
        return 'done';
    });
    const next = () => decide(decisionSnapshot(state.tile, {
        progress: { stage: 7, flags: new Set(['read-tattered', 'read-crumpled', 'bones-placed:0', 'naza:0']) },
        inv: new Map([[carried.name!.toLowerCase(), 1]]), invIds: new Map([[carried.id, 1]])
    }));
    return { state, next, sustain };
}

test('survives a failed waterfall crossing and the foodless walk to bury Zadimus', async () => {
    const { state, next } = waterfall();
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        expect(state.combat).toBe(false);
        state.hp++;
        return ready();
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        expect(dest).toEqual(SV_TILE.SACRED_GROUND);
        for (const delta of [1, -3, -2]) {
            state.hp += delta;
            if (state.hp <= 0) return false;
        }
        state.tile = dest;
        return true;
    });
    expect(await executeStep(next(), [], () => {})).toBe(true);
    const buried = await executeStep(next(), [], () => {});
    expect(state.hp).toBeGreaterThan(0);
    expect(buried).toBe(true);
    expect(Inventory.items()[0]?.id).toBe(SV_ITEM.BONE_SHARD.id);
});

test('an interrupt during recovery keeps the player in the north cave', async () => {
    const { state, next } = waterfall();
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        state.interrupted = true;
        return ready();
    });
    const exit = next();
    expect(await executeStep(exit, [], () => {})).toBe(false);
    expect(state.tile.z).toBe(9348);
    expect(exit).toMatchObject({ interruptedHealHp: 24 });
});

test('uses available healing before waiting for natural recovery', async () => {
    const { state, next, sustain } = waterfall();
    sustain.mockImplementation(async () => { state.hp += 12; });
    spyOn(Execution, 'delayUntil').mockRejectedValue(new Error('unexpected rest'));
    expect(await executeStep(next(), [], () => {})).toBe(true);
    expect(state.hp).toBe(16);
});

test('keeps moving if attacked while resting', async () => {
    const { state, next } = waterfall();
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        state.combat = true;
        expect(ready()).toBe(true);
        return true;
    });
    expect(await executeStep(next(), [], () => {})).toBe(true);
    expect(state.tile.z).toBe(2951);
});
