import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { leaveGrotto } from '#/bot/api/ai/quests/defs/druidspirit/grotto.js';
import { druidspirit } from '#/bot/api/ai/quests/defs/druidspirit/index.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

function grotto(level: number, startHp = 40) {
    const state = { hp: startHp };
    let tile = { x: 3442, z: 9734, level };
    let exiting = false;
    let farewell = level === 1 ? 'queued' : 'closed';
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Skills, 'effective').mockImplementation(() => state.hp);
    spyOn(reader, 'locs').mockReturnValue([{
        id: level === 1 ? 3526 : 3525, typecode: 0, name: 'Grotto', ops: ['Exit'], distance: 1, tile: { x: 3442, z: 9733, level }
    }]);
    spyOn(Loc.prototype, 'interact').mockImplementation(action => {
        exiting = action === 'Exit';
        return exiting;
    });
    spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat: farewell === 'open' ? 1 : -1 }));
    spyOn(reader, 'chatContinueComId').mockImplementation(() => farewell === 'open' ? 2 : -1);
    spyOn(Input, 'continueDialog').mockImplementation(() => {
        if (farewell !== 'open') return false;
        farewell = 'closed';
        return true;
    });
    function tick() {
        if (tile.z === 3337) state.hp++;
        if (farewell === 'queued') farewell = 'open';
        if (exiting && farewell === 'closed') tile = { x: 3440, z: 3337, level: 0 };
    }
    spyOn(Execution, 'delayTicks').mockImplementation(async () => tick());
    spyOn(Execution, 'delayUntil').mockImplementation(async check => {
        for (let i = 0; i < 25 && !check(); i++) tick();
        return check();
    });
    return state;
}

test('the bank retreat continues the queued farewell when it interrupts the level 1 grotto exit', async () => {
    grotto(1);
    expect(await druidspirit.exit?.(() => {})).toBe(true);
    expect(Game.tile()).toEqual({ x: 3440, z: 3337, level: 0 });
});

test('the mid-quest grotto exit reaches camp without a dialogue', async () => {
    const state = grotto(0, 3);
    expect(await leaveGrotto(() => {})).toBe(true);
    expect(Game.tile()).toEqual({ x: 3440, z: 3337, level: 0 });
    expect(state.hp).toBe(3);
});

test('the foodless bank retreat survives the two hits at the camp bridge', async () => {
    const state = grotto(1, 7);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 180, expanded: 1, waypoints: [], hops: [] });
    spyOn(Banking, 'open').mockImplementation(async () => {
        for (const delta of [-5, 1, -3]) {
            state.hp += delta;
            if (state.hp <= 0) return false;
        }
        return true;
    });
    const engine = new QuestEngine({
        log() {}, verbose: () => false, foodItem: () => null, pickedIds: () => new Set(['druidspirit']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false, noteState() {}, finish() {}
    });
    const banked = await engine['retreatToBank'](druidspirit, 'druidspirit', []);
    expect(state.hp).toBeGreaterThan(0);
    expect(banked).toBe(true);
});

function bridge(z = 3332) {
    const state = { hp: 3, combat: false, interrupted: false };
    spyOn(Game, 'tile').mockReturnValue({ x: 3440, z, level: 0 });
    spyOn(Game, 'inCombat').mockImplementation(() => state.combat);
    spyOn(EventSignal, 'pending').mockImplementation(() => state.interrupted);
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Skills, 'effective').mockImplementation(() => state.hp);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    return state;
}

test('a retreat retried by the bridge uses available food before walking', async () => {
    const state = bridge();
    spyOn(Sustain, 'run').mockImplementation(async () => { state.hp += 12; });
    spyOn(Execution, 'delayUntil').mockRejectedValue(new Error('unexpected rest'));
    expect(await druidspirit.exit?.(() => {})).toBe(true);
    expect(state.hp).toBe(15);
});

test('an interrupt during recovery stops the bank walk in camp', async () => {
    const state = bridge();
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        state.interrupted = true;
        return ready();
    });
    expect(await druidspirit.exit?.(() => {})).toBe(false);
});

test('a recovery timeout keeps the bank walk from starting at 3 HP', async () => {
    bridge();
    spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    expect(await druidspirit.exit?.(() => {})).toBe(false);
});

test('an attack ends the rest and keeps the retreat moving', async () => {
    const state = bridge();
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        state.combat = true;
        expect(ready()).toBe(true);
        return true;
    });
    expect(await druidspirit.exit?.(() => {})).toBe(true);
});

test('the retreat never waits for regeneration on the swamp side of the bridge', async () => {
    bridge(3329);
    spyOn(Execution, 'delayUntil').mockRejectedValue(new Error('unexpected rest'));
    expect(await druidspirit.exit?.(() => {})).toBe(true);
});
