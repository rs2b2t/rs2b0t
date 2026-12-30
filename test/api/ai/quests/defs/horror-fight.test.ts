import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { HD_ID, HD_TILE } from '#/bot/api/ai/quests/defs/horror/areas.js';
import { fightJunior, fightMother, MELEE_FORM } from '#/bot/api/ai/quests/defs/horror/fight.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { item } from '../startup-bank.fixture.js';

afterEach(() => mock.restore());

const spot = ({ x, z, level }: { x: number; z: number; level: number }) => ({ x, z, level });
const LANDING = spot(HD_TILE.CAVERN_LANDING);
const SAFESPOT = spot(HD_TILE.SAFESPOT);

function cavern(magic = 60) {
    const state = {
        points: 30, hp: 35, overhead: '', npc: 0, tick: 10, at: SAFESPOT, sight: true, style: 0,
        runes: new Map<number, number>([[HD_ID.DEATH_RUNE, 80], [HD_ID.CHAOS_RUNE, 80], [HD_ID.WATER_RUNE, 120], [HD_ID.EARTH_RUNE, 120], [HD_ID.FIRE_RUNE, 130]])
    };
    const ops: string[] = [];
    spyOn(reader, 'serverTile').mockImplementation(() => state.at);
    spyOn(Reachability, 'lineOfSight').mockImplementation(() => state.sight);
    spyOn(DirectNavigator, 'walk').mockImplementation(tile => {
        ops.push(`walk to ${tile.x},${tile.z}`);
        state.at = spot(tile);
        return true;
    });
    spyOn(Game, 'combatMode').mockImplementation(() => state.style);
    spyOn(Game, 'setCombatMode').mockImplementation(style => {
        ops.push(`style ${style}`);
        state.style = style;
        return true;
    });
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
    spyOn(reader, 'inventory').mockImplementation(() => [item(1891, 'Cake', 0), item(385, 'Shark', 1), item(139, 'Prayer potion(3)', 2),
        ...[...state.runes].map(([id, count], i) => ({ ...item(id, 'rune', i + 3), count }))]);
    spyOn(reader, 'equipment').mockReturnValue([item(1381, 'Staff of air', 3)]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        ops.push(op + ' ' + this.name);
        if (op === 'Eat') state.hp = 55;
        if (op === 'Drink') state.points = 60;
        return true;
    });
    spyOn(reader, 'npcs').mockImplementation(() => state.npc ? [{
        // Caught on the edge 2 tiles north of the safe tile; the client names a body of 3 by its middle.
        id: state.npc, index: 1, name: 'Dagannoth', anim: -1, level: 0, size: 3, tile: { x: 2520, z: 4636, level: 0 },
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

describe('the entrance of the mother, which holds the player still', () => {
    /** The junior falls to one cast; `refuses` says when the server leaves a prayer click unanswered. */
    function entrance(refuses: (clicks: number) => boolean) {
        const world = cavern();
        const { state, ops } = world;
        Object.assign(state, { npc: 1347, hp: 60, points: 60 });
        spyOn(Game, 'castOnNpc').mockImplementation(async spell => {
            ops.push(spell);
            state.npc = 1348;
            state.points = 51;
            return true;
        });
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async (done, ticks) => {
            for (let i = 0; i < ticks && !done(); i++) {
                if (state.npc >= 1348 && state.npc < 1351) state.npc++;
            }
            return done();
        });
        let clicks = 0;
        spyOn(Prayer, 'set').mockImplementation(async (name, on) => {
            if (on && name === 'protect from missiles') {
                clicks++;
                ops.push(`${name} at ${state.npc}`);
                if (state.npc < 1351 || refuses(clicks)) return false;
            }
            if (on || state.overhead === name) state.overhead = on ? name : '';
            return true;
        });
        return world;
    }

    test('is waited out before Missiles is raised and the bar refilled', async () => {
        const { state, ops } = entrance(() => false);
        expect(await fightJunior(() => {})).toBe(true);
        expect(ops).toEqual(['Wind blast', 'protect from missiles at 1351', 'Drink Prayer potion(3)']);
        expect(state.overhead).toBe('protect from missiles');
    });

    test('does not end the fight over one lost click', async () => {
        const { state, ops } = entrance(clicks => clicks === 1);
        expect(await fightJunior(() => {})).toBe(true);
        expect(ops.filter(op => op.startsWith('protect from missiles'))).toHaveLength(2);
        expect(state.overhead).toBe('protect from missiles');
    });

    test('is followed by the way out when the prayer never comes up', async () => {
        const { state, ops } = entrance(() => true);
        await fightJunior(() => {});
        expect(ops.filter(op => op.startsWith('protect from missiles'))).toHaveLength(3);
        expect(ops).not.toContain('Drink Prayer potion(3)');
        expect(state.overhead).not.toBe('protect from missiles');
    });
});

describe('the safe tile', () => {
    /** A rested account against one form of the mother; `after` sees every cast and the ticks it went off at. */
    function fight(npc: number, after: (spell: string, casts: number) => void) {
        const world = cavern();
        const { state, ops } = world;
        Object.assign(state, { npc, hp: 60, points: 60 });
        const ticks: number[] = [];
        spyOn(Game, 'castOnNpc').mockImplementation(async spell => {
            ops.push(spell);
            ticks.push(state.tick);
            state.runes.set(HD_ID.DEATH_RUNE, state.runes.get(HD_ID.DEATH_RUNE)! - 1);
            after(spell, ticks.length);
            return true;
        });
        const melee = spyOn(Npc.prototype, 'interact').mockImplementation(async () => {
            ops.push('melee');
            win();
            return true;
        });
        const win = (): void => { state.runes.set(HD_ID.CASKET, 1); };
        return { ...world, ticks, win, melee, logs: [] as string[] };
    }

    test('is taken before the first cast and gone back to when moved off', async () => {
        const world = fight(1351, (_spell, casts) => {
            if (casts === 1) world.state.at = LANDING;
            else world.win();
        });
        world.state.at = LANDING;
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.ops.slice(1)).toEqual(['walk to 2519,4633', 'Wind blast', 'walk to 2519,4633', 'Wind blast']);
        expect(world.logs.filter(m => m.includes('from the safe tile'))).toHaveLength(1);
    });

    test('no spell is clicked before she is in sight', async () => {
        const world = fight(1352, () => world.win());
        world.state.sight = false;
        const seen = world.state.tick + 20;
        spyOn(Reachability, 'lineOfSight').mockImplementation(() => world.state.tick >= seen);
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.ops.slice(1)).toEqual(['Water blast']);
        expect(world.ticks[0]).toBeGreaterThanOrEqual(seen);
        expect(world.logs.join()).not.toContain('in the open');
    });

    test('is left when no spell has gone off for about 40 ticks', async () => {
        const world = fight(1354, () => world.win());
        world.state.sight = false;
        const start = world.state.tick;
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.ops.slice(1)).toEqual(['Earth blast']);
        expect(world.ticks[0]! - start).toBeGreaterThanOrEqual(40);
        expect(world.ticks[0]! - start).toBeLessThan(50);
        expect(world.logs).toContain('Dagannoth mother: no spell has gone off for 40 ticks, fighting on in the open');
    });

    test('is left when the spells clicked from it never cost a rune', async () => {
        const world = fight(1353, () => {
            world.state.runes.set(HD_ID.DEATH_RUNE, 80);
            if (world.logs.some(m => m.includes('in the open'))) world.win();
        });
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.ticks.length).toBeGreaterThan(5);
        expect(world.ticks.length).toBeLessThan(12);
    });

    test('is given up when it cannot be reached', async () => {
        const world = fight(1351, () => world.win());
        world.state.at = LANDING;
        spyOn(DirectNavigator, 'walk').mockReturnValue(false);
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.ops.slice(1)).toEqual(['Wind blast']);
        expect(world.logs).toContain('Dagannoth mother: cannot reach the safe tile, fighting on in the open');
    });

    test('is held through the colours no spell touches, however long they last', async () => {
        const world = fight(MELEE_FORM, () => world.win());
        const turn = world.state.tick + 100;
        const tick = world.state;
        spyOn(Game, 'tick').mockImplementation(() => {
            if (tick.tick >= turn) tick.npc = 1354;
            return tick.tick++;
        });
        expect(await fightMother(m => world.logs.push(m))).toBe(true);
        expect(world.melee).not.toHaveBeenCalled();
        expect(world.ops.slice(1)).toEqual(['Earth blast']);
        expect(world.logs.join()).not.toContain('in the open');
    });

    test('her melee colour is still fought by hand in the open', async () => {
        const world = fight(MELEE_FORM, () => {});
        world.state.at = LANDING;
        spyOn(DirectNavigator, 'walk').mockReturnValue(false);
        expect(await fightMother(() => {})).toBe(true);
        expect(world.ops.slice(1)).toEqual(['melee']);
    });

    test('a defensive style is left before anything is cast', async () => {
        const world = fight(1351, () => world.win());
        world.state.style = 2;
        expect(await fightMother(() => {})).toBe(true);
        expect(world.ops.slice(1)).toEqual(['style 0', 'Wind blast']);
    });

    test('nothing is cast in a defensive style that cannot be left', async () => {
        const world = fight(1351, () => world.win());
        world.state.style = 2;
        spyOn(Game, 'setCombatMode').mockReturnValue(false);
        expect(await fightMother(() => {})).toBe(false);
        expect(world.ops.slice(1)).toEqual([]);
    });
});

test('the junior is cast down to bolts once only the mother\'s Death runes are left', async () => {
    const { state, ops } = cavern();
    Object.assign(state, { npc: 1347, hp: 60, points: 60 });
    state.runes.set(HD_ID.DEATH_RUNE, 26);
    spyOn(Game, 'castOnNpc').mockImplementation(async spell => {
        ops.push(spell);
        const rune = spell.endsWith('blast') ? HD_ID.DEATH_RUNE : HD_ID.CHAOS_RUNE;
        state.runes.set(rune, state.runes.get(rune)! - 1);
        if (rune === HD_ID.CHAOS_RUNE) state.npc = 1351;
        return true;
    });
    expect(await fightJunior(() => {})).toBe(true);
    expect(ops).toEqual(['protect from melee', 'Wind blast', 'Wind blast', 'Wind bolt', 'protect from missiles']);
    expect(state.runes.get(HD_ID.DEATH_RUNE)).toBe(24);
});

test('auto-retaliate stays off from the junior to the mother', async () => {
    const { state } = cavern();
    Object.assign(state, { npc: 1347, hp: 60, points: 60 });
    const retaliate = spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'castOnNpc').mockImplementation(async () => { state.npc = 1351; return true; });
    expect(await fightJunior(() => {})).toBe(true);
    expect(retaliate.mock.calls).toEqual([[false]]);
});
