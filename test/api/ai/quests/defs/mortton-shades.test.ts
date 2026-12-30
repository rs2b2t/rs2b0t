import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { SM_ID, SM_NPC_ID, SM_STAGE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/mortton/index.js';
import { huntShade } from '#/bot/api/ai/quests/defs/mortton/shades.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { NO_PROGRESS_PARK, ProgressWatchdog, progressSignature } from '#/bot/api/ai/quests/engine/watchdog.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

function scene(shadow: Tile, remains = 0) {
    const state = { tile: SM_TILE.RAZMIRE as WorldTile, killed: false, remains, tick: 0 };
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'npcs').mockImplementation(() => {
        const distance = shadow.distanceTo(state.tile);
        if (state.killed || distance > 15) return [];
        return [{
            id: SM_NPC_ID.SHADOW, index: 7, name: 'Loar Shadow', tile: shadow, distance, ops: [null, 'Attack'],
            level: 40, size: 1, anim: -1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
        }];
    });
    const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        state.tile = dest;
        return true;
    });
    const reachable = spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Game, 'tick').mockImplementation(() => state.tick);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Skills, 'level').mockReturnValue(59);
    spyOn(Skills, 'effective').mockReturnValue(59);
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { state.tick += n; });
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());
    const attack = spyOn(Npc.prototype, 'interact').mockImplementation(op => {
        if (op !== 'Attack') return false;
        state.tile = shadow;
        state.killed = true;
        return true;
    });
    spyOn(reader, 'groundItems').mockImplementation(() => state.killed && state.remains === remains ? [{
        id: SM_ID.REMAINS, name: 'Loar remains', tile: shadow, count: 1, ops: ['Take'], distance: 0
    }] : []);
    spyOn(Inventory, 'countById').mockImplementation(id => id === SM_ID.REMAINS ? state.remains : 0);
    spyOn(GroundItem.prototype, 'interact').mockImplementation(op => {
        if (op !== 'Take') return false;
        state.remains++;
        return true;
    });
    return { state, walk, reachable, attack };
}

async function huntBeforeRecovery(state: { tile: WorldTile }, initial: Omit<QuestSnapshot, 'tile' | 'noProgress'>) {
    const watchdog = new ProgressWatchdog();
    let noProgress = 0;
    for (let attempt = 0; attempt <= NO_PROGRESS_PARK && noProgress < NO_PROGRESS_PARK; attempt++) {
        const snap = { ...initial, tile: state.tile, noProgress };
        const step = decide(snap);
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(step.name).toBe('hunt a Loar Shade');
        if (await step.run(() => {})) break;
        noProgress = watchdog.noteFailure(progressSignature(snap), progressSignature({ ...snap, tile: state.tile }));
    }
    expect(noProgress).toBeLessThan(NO_PROGRESS_PARK);
}

test('stage 15 finds a Loar by the temple before repeated empty town scans trigger recovery', async () => {
    const { state } = scene(new Tile(3502, 3314));
    await huntBeforeRecovery(state, {
        stage: SM_STAGE.KILL_SHADES, journal: 'inProgress',
        inv: new Map([['swordfish', 3], ['lobster', 2]]),
        invIds: new Map([[995, 30000], [590, 1], [3412, 1], [3410, 1], [1511, 1], [373, 3], [379, 2]]),
        worn: new Set<string>(), wornIds: new Set([1161, 1323, 1121, 1073]), bankKnown: true, bankCoins: 2137105
    });
    expect(state.remains).toBe(1);
});

test('stage 35 collects the fifth set by the temple when town is empty after restocking', async () => {
    const { state } = scene(new Tile(3502, 3314), 4);
    state.tile = SM_TILE.TOWN;
    await huntBeforeRecovery(state, {
        stage: SM_STAGE.KILLED_4, journal: 'inProgress',
        inv: new Map([['shrimps', 5], ['loar remains', 4]]),
        invIds: new Map([[995, 30000], [3412, 1], [3410, 1], [3396, 4], [1623, 1], [590, 1], [315, 5], [1511, 1]]),
        worn: new Set<string>(), wornIds: new Set([1139, 552, 1329, 1123, 1073]), bankKnown: true, bankCoins: 4012039
    });
    expect(state.remains).toBe(5);
});

test('a nearby Loar needs no walk', async () => {
    const { walk, state } = scene(SM_TILE.TOWN);
    expect(await huntShade(() => {})).toBe(true);
    expect(walk).not.toHaveBeenCalled();
    expect(state.remains).toBe(1);
});

test('the hunt stops after checking both sites when the only Loar is unreachable', async () => {
    const { walk, reachable, attack } = scene(new Tile(3502, 3314));
    reachable.mockReturnValue(false);
    expect(await huntShade(() => {})).toBe(false);
    expect(attack).not.toHaveBeenCalled();
    expect(walk.mock.calls.map(([dest]) => dest)).toEqual([SM_TILE.TOWN, SM_TILE.TEMPLE_DOOR]);
});
