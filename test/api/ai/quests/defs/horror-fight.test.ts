import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { fightJunior, fightMother } from '#/bot/api/ai/quests/defs/horror/fight.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { item } from '../startup-bank.fixture.js';

afterEach(() => mock.restore());

function cavern(magic = 60) {
    const state = { points: 30, hp: 35, overhead: '', npc: 0, tick: 10 };
    const ops: string[] = [];
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'tick').mockImplementation(() => state.tick++);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async done => done());
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'magic' ? magic : 60);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? state.points : state.hp);
    spyOn(Prayer, 'active').mockImplementation(name => state.overhead === name);
    spyOn(Prayer, 'set').mockImplementation(async (name, on) => {
        if (on) ops.push(name);
        if (on || state.overhead === name) state.overhead = on ? name : '';
        return true;
    });
    spyOn(reader, 'inventory').mockReturnValue([item(1891, 'Cake', 0), item(385, 'Shark', 1), item(139, 'Prayer potion(3)', 2)]);
    spyOn(reader, 'equipment').mockReturnValue([item(1381, 'Staff of air', 3)]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        ops.push(op + ' ' + this.name);
        if (op === 'Eat') state.hp = 55;
        if (op === 'Drink') state.points = 60;
        return true;
    });
    spyOn(reader, 'npcs').mockImplementation(() => state.npc ? [{
        id: state.npc, index: 1, name: 'Dagannoth', anim: -1, level: 0, size: 1, tile: { x: 2515, z: 4631, level: 0 },
        distance: 1, ops: ['Attack'], inCombat: true, health: 1, totalHealth: 120, faceEntity: -1
    }] : []);
    const talk = spyOn(Reach, 'entityOp').mockImplementation(async () => {
        ops.push('Talk at ' + state.points);
        return 'retry';
    });
    return { state, ops, talk };
}

test('uses the shark and reaches full prayer with Missiles active before talking to Jossik', async () => {
    const { ops } = cavern();
    await fightMother(() => {});
    expect(ops).toEqual(['Eat Shark', 'Drink Prayer potion(3)', 'protect from missiles', 'Talk at 60']);
    expect(QuestPrayerState.held).toBeNull();
});

test('does not summon the Mother when protection failed to activate', async () => {
    const { talk } = cavern();
    spyOn(Prayer, 'set').mockResolvedValue(false);
    expect(await fightMother(() => {})).toBe(false);
    expect(talk).not.toHaveBeenCalled();
});

test('holds off summoning when carried doses cannot fill the bar', async () => {
    const { talk, state } = cavern();
    state.hp = 60;
    spyOn(reader, 'inventory').mockReturnValue([item(385, 'Shark', 0)]);
    expect(await fightMother(() => {})).toBe(false);
    expect(talk).not.toHaveBeenCalled();
});

test.each([
    { magic: 16, spell: 'Wind strike' },
    { magic: 17, spell: 'Wind bolt' },
    { magic: 31, spell: 'Wind bolt' },
    { magic: 41, spell: 'Wind blast' },
    { magic: 60, spell: 'Wind blast' }
])('casts %j and switches to Missiles with full prayer when the junior dies', async ({ magic, spell }) => {
    const { state, ops } = cavern(magic);
    state.npc = 1347;
    state.hp = 60;
    state.points = 60;
    spyOn(Game, 'castOnNpc').mockImplementation(async cast => {
        ops.push(cast);
        state.npc = 1351;
        state.points = 51;
        return true;
    });
    expect(await fightJunior(() => {})).toBe(true);
    expect(ops).toEqual(['protect from melee', spell, 'protect from missiles', 'Drink Prayer potion(3)']);
    expect(state.points).toBe(60);
    expect(state.overhead).toBe('protect from missiles');
});
