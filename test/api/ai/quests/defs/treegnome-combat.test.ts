import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { TG_ITEM, TG_TILE } from '#/bot/api/ai/quests/defs/treegnome/areas.js';
import { killTheWarlord } from '#/bot/api/ai/quests/defs/treegnome/combat.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { item } from '../startup-bank.fixture.js';

afterEach(() => mock.restore());

function warlord() {
    const state = { hp: 31, tick: 16074, retaliate: true, protected: false, combat: true };
    const pack: InvItemSnapshot[] = [{ ...item(1895, 'Slice of cake', 0), ops: ['Eat'] }];
    const walks: { dest: WorldTile; hp: number; retaliate: boolean }[] = [];
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'npcs').mockReturnValue([{
        id: 477, index: 1, name: 'Khazard warlord', anim: -1, level: 0, size: 1, tile: TG_TILE.WARLORD,
        distance: 1, ops: ['Attack'], inCombat: true, health: 60, totalHealth: 170, faceEntity: -1
    }]);
    spyOn(Game, 'tick').mockImplementation(() => state.tick);
    spyOn(Game, 'inCombat').mockImplementation(() => state.combat);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => state.retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        state.retaliate = on;
        return true;
    });
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'prayer' ? 43 : 50);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? (state.protected ? 20 : 0) : state.hp);
    spyOn(Prayer, 'active').mockImplementation(() => state.protected);
    spyOn(Prayer, 'set').mockImplementation(async (_, on) => {
        // An empty bar raises nothing.
        if (on && !state.protected) return false;
        state.protected = on;
        return true;
    });
    spyOn(EventSignal, 'pending').mockImplementation(() => state.hp === 0);
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        walks.push({ dest, hp: state.hp, retaliate: state.retaliate });
        if (dest === TG_TILE.BANK) state.combat = false;
        return true;
    });
    const attack = spyOn(Npc.prototype, 'interact').mockReturnValue(true);
    return { state, pack, walks, attack };
}

test('breaks contact after the last cake bite and stays out until resupplied', async () => {
    const { state, pack, walks, attack } = warlord();
    const health = new Map([[16100, 30], [16104, 21], [16116, 14], [16128, 12], [16135, 13], [16152, 4], [16156, 0]]);
    spyOn(Sustain, 'run').mockImplementation(async () => {
        if (pack.pop()) {
            state.hp = 35;
            state.tick++;
        }
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => {
        for (let i = 0; i < ticks; i++) state.hp = health.get(++state.tick) ?? state.hp;
    });

    expect(await killTheWarlord('melee', () => {})).toBe(false);
    expect(state.hp).toBe(35);
    expect(walks[1]).toEqual({ dest: TG_TILE.BANK, hp: 35, retaliate: false });
    expect(attack.mock.calls.length).toBeLessThanOrEqual(1);
    expect(await killTheWarlord('melee', () => {})).toBe(false);
    expect(walks).toHaveLength(2);
});

test('fights on with melee protection and finishes when the two orbs arrive', async () => {
    const { state, pack, walks, attack } = warlord();
    state.protected = true;
    pack.length = 0;
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    attack.mockImplementation(() => {
        pack.push(item(TG_ITEM.ORBS.id, TG_ITEM.ORBS.name, 0));
        spyOn(reader, 'npcs').mockReturnValue([]);
        return true;
    });

    expect(await killTheWarlord('melee', () => {})).toBe(true);
    expect(state.protected).toBe(false);
    expect(walks).toHaveLength(1);
});
