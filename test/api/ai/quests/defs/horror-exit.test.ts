import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { exitAfterQuest } from '#/bot/api/ai/quests/defs/horror/dungeon.js';
import { horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';

afterEach(() => mock.restore());

function cavern(landing: WorldTile | null) {
    const state: { tile: WorldTile | null } = { tile: { x: 2520, z: 9995, level: 1 } };
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Traversal, 'walkResilient').mockImplementation(async (tile, options) => {
        if (tile.x === 2509 && tile.z === 3636 && options?.radius === 0) state.tile = tile;
        if (tile.x === 2522 && tile.z === 3594 && state.tile?.z === 3635) state.tile = tile;
        return true;
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(reader, 'locs').mockReturnValue([
        { id: 4485, typecode: 0, name: 'Iron ladder', ops: ['Climb'], tile: { x: 2515, z: 10006, level: 1 }, distance: 11 },
        { id: 4412, typecode: 0, name: 'Iron ladder', ops: ['Climb'], tile: { x: 2519, z: 9994, level: 1 }, distance: 1 },
        { id: 4545, typecode: 0, name: 'Doorway', ops: ['Walk-through'], tile: { x: 2509, z: 3636, level: 0 }, distance: 6 },
        { id: 4568, typecode: 0, name: 'Staircase', ops: ['Climb-up'], tile: { x: 2506, z: 3640, level: 0 }, distance: 6 },
        { id: 4541, typecode: 0, name: 'Staircase', ops: ['Climb', 'Climb-up', 'Climb-down'], tile: { x: 2506, z: 3640, level: 1 }, distance: 6 },
        { id: 4542, typecode: 0, name: 'Staircase', ops: ['Climb-down'], tile: { x: 2506, z: 3640, level: 2 }, distance: 6 }
    ]);
    spyOn(Loc.prototype, 'interact').mockImplementation(function(this: Loc, action) {
        if (this.id === 4568 && action === 'Climb-up' && state.tile?.level === 0) {
            state.tile = { x: 2505, z: 3641, level: 1 };
            return true;
        }
        if (this.name === 'Staircase' && action === 'Climb-down' && state.tile?.level === this.tile().level) {
            state.tile = { x: 2506, z: 3642, level: state.tile.level - 1 };
            return true;
        }
        if (this.name === 'Doorway' && action === 'Walk-through' && state.tile?.x === 2509 && state.tile.z === 3636) {
            state.tile = { x: 2509, z: 3635, level: 0 };
            return true;
        }
        if (this.id !== 4412 || action !== 'Climb') return false;
        state.tile = landing;
        return true;
    });
    return state;
}

function reward(book = 3841, options = ['Saradomin', 'Zamorak', 'Guthix']) {
    const state = cavern({ x: 2510, z: 3644, level: 0 });
    const choices: string[] = [];
    let page = 0;
    spyOn(Inventory, 'countById').mockImplementation(id => Number(id === (page === 5 ? book : 3849)));
    spyOn(reader, 'npcs').mockImplementation(() => state.tile?.level === 1 && state.tile.z < 4000 ? [{
        id: 1334, index: 1, name: 'Jossik', anim: -1, level: 0, size: 1, tile: { x: 2509, z: 3639, level: 1 },
        distance: 4, ops: ['Talk-to', 'Trade'], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1
    }] : []);
    spyOn(Reach, 'entityOp').mockImplementation(async op => {
        if (op.op !== 'Talk-to' || !op.find()) return 'retry';
        page = 1;
        return 'done';
    });
    spyOn(ChatDialog, 'texts').mockReturnValue([]);
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => page > 0 && page < 5);
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => page === 1 || page === 3);
    spyOn(ChatDialog, 'continue').mockImplementation(async () => { page++; return true; });
    spyOn(ChatDialog, 'options').mockImplementation(() => page === 2 || page === 4 ? options : []);
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async choice => {
        choices.push(String(choice));
        page++;
        return true;
    });
    return { state, choices };
}

test('claims the Zamorak book from Jossik before leaving the completed cavern for the bank', async () => {
    const { state, choices } = reward();
    const step = horror.recover?.(state.tile!);
    if (step?.kind !== 'custom') throw Error('missing postquest recovery');
    expect(await step.run(() => {})).toBe(true);
    expect(choices).toEqual(['Zamorak', 'Zamorak']);
    expect(state.tile).toEqual({ x: 2522, z: 3594, level: 0 });
});

test('does not accept a different damaged book when resuming in the library', async () => {
    const { state } = reward(3839);
    state.tile = { x: 2509, z: 3640, level: 1 };
    expect(await exitAfterQuest(() => {})).toBe(false);
    expect(state.tile.level).toBe(1);
});

test('stays with Jossik without guessing when Zamorak is missing', async () => {
    const { state, choices } = reward(3841, ['Saradomin', 'Guthix']);
    expect(await exitAfterQuest(() => {})).toBe(false);
    expect(choices).toEqual([]);
    expect(state.tile?.level).toBe(1);
});

test('makes room after a full-pack completion and retries Jossik without a casket', async () => {
    const options = ['Saradomin', 'Guthix'];
    const { state, choices } = reward(3841, options);
    spyOn(Game, 'myName').mockReturnValue('Quester');
    state.tile = { x: 2515, z: 10001, level: 1 };
    spyOn(Inventory, 'countById').mockImplementation(id => Number(id === 3841 && choices.length === 2));
    let full = true;
    spyOn(Inventory, 'isFull').mockImplementation(() => full);
    spyOn(Inventory, 'items').mockReturnValue([new InvItem({ id: 385, name: 'Shark', slot: 1, count: 1, comId: 3214, ops: ['Eat'] })]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(op => { if (op === 'Eat') full = false; return true; });
    expect(await exitAfterQuest(() => {})).toBe(false);
    expect(full).toBe(false);
    expect(choices).toEqual([]);
    options.push('Zamorak');
    expect(await exitAfterQuest(() => {})).toBe(true);
    expect(choices).toEqual(['Zamorak', 'Zamorak']);
});

test('recovers a completed Horror cavern before another quest can bank', async () => {
    const state = cavern({ x: 2510, z: 3644, level: 0 });
    const step = horror.recover?.({ x: 2520, z: 9995, level: 1 });
    expect(step?.kind).toBe('custom');
    if (step?.kind !== 'custom') return;
    expect(await step.run(() => {})).toBe(true);
    expect(state.tile).toEqual({ x: 2522, z: 3594, level: 0 });
});

test.each([
    { x: 2515, z: 10001, level: 1 },
    { x: 2519, z: 9995, level: 1 }
])('recovers the completion landing and exit approach at %j', tile => {
    expect(horror.recover?.(tile)?.kind).toBe('custom');
});

test.each([
    { x: 2510, z: 3644, level: 0 },
    { x: 2519, z: 4619, level: 1 },
    { x: 2519, z: 9995, level: 0 },
    { x: 2495, z: 9995, level: 1 },
    { x: 2560, z: 9995, level: 1 },
    { x: 2519, z: 9983, level: 1 },
    { x: 2519, z: 10048, level: 1 },
    { x: 3200, z: 10000, level: 1 }
])('does not divert other areas into the Horror exit at %j', tile => {
    expect(horror.recover?.(tile)).toBeNull();
});

test('does not treat a missing tile during the ladder transition as a successful exit', async () => {
    cavern(null);
    expect(await exitAfterQuest(() => {})).toBe(false);
});

test('waits for the ladder teleport before restoring retaliation can cancel the climb', async () => {
    const state = cavern(null);
    let climbing = false;
    spyOn(Loc.prototype, 'interact').mockImplementation(function(this: Loc) {
        if (this.name === 'Doorway' && state.tile?.z === 3636) {
            state.tile = { x: 2509, z: 3635, level: 0 };
            return true;
        }
        climbing = true;
        return true;
    });
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        if (on) climbing = false;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        await Promise.resolve();
        if (climbing) {
            state.tile = { x: 2510, z: 3644, level: 0 };
            climbing = false;
        }
        return condition();
    });
    expect(await exitAfterQuest(() => {})).toBe(true);
    expect(state.tile).toEqual({ x: 2522, z: 3594, level: 0 });
});

test.each([0, 1, 2])('completed Horror resumes on lighthouse floor %i and reaches the mainland', async level => {
    const state = cavern(null);
    state.tile = { x: 2511, z: 3642, level };
    spyOn(Quests, 'status').mockReturnValue('complete');
    const step = horror.recover?.(state.tile);
    expect(step?.kind).toBe('custom');
    if (step?.kind !== 'custom') return;
    expect(await step.run(() => {})).toBe(true);
    expect(state.tile).toEqual({ x: 2522, z: 3594, level: 0 });
});

test.each([0, 1, 2])('active Horror keeps control of repaired lighthouse floor %i', level => {
    spyOn(Quests, 'status').mockReturnValue('inProgress');
    expect(horror.recover?.({ x: 2510, z: 3642, level })).toBeNull();
});

test.each([{ x: 2509, z: 3635, level: 0 }, { x: 2505, z: 3636, level: 0 }, { x: 2510, z: 3642, level: 3 }])('does not recover outside the lighthouse at %j', tile => {
    spyOn(Quests, 'status').mockReturnValue('complete');
    expect(horror.recover?.(tile)).toBeNull();
});

test('does not walk to the Horror ladder from an unrelated dungeon', async () => {
    spyOn(Game, 'tile').mockReturnValue({ x: 3200, z: 10000, level: 1 });
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    expect(await exitAfterQuest(() => {})).toBe(true);
    expect(walk).not.toHaveBeenCalled();
});
