import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_NPC, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { killSoldier } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import * as pockets from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

test.each([
    { id: RG_NPC.OLD_CAMP_GUARD, start: RG_TILE.OLD_CAMP_WEST, exit: 'old-camp' },
    { id: RG_NPC.CAMP_GUARD, start: RG_TILE.CAMP_ENTRANCE, exit: 'p7' },
    { id: RG_NPC.CAMP_GUARD, start: RG_TILE.CAMP_RETREAT, exit: 'p6' }
])('breaks contact with guard $id via $exit when hurt and out of food, then stays out on retry', async ({ id, start, exit }) => {
    let tile = start;
    let hp = 0.55;
    let retaliate = true;
    const moves: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => {
        retaliate = on;
        return true;
    });
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'npcs').mockImplementation(() => tile === start ? [{
        id, index: 1, name: 'Tyras guard', anim: -1, level: 0, size: 1, tile: start, distance: 1,
        ops: ['Attack'], inCombat: true, health: 80, totalHealth: 110, faceEntity: -1
    }] : []);
    spyOn(Skills, 'hpFraction').mockImplementation(() => hp);
    spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    spyOn(Npc.prototype, 'interact').mockImplementation(op => {
        moves.push(op);
        return true;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async () => {
        if (hp === 0.35) throw new Error('still in combat after the next hit');
        hp = 0.35;
    });
    spyOn(pockets, 'travelTirannwn').mockImplementation(async (dest, _radius, stage) => {
        const from = pockets.pocketAt(tile)!;
        const to = pockets.pocketAt(dest)!;
        moves.push(to);
        const route = pockets.planRoute(from, to, stage);
        expect(route?.length).toBeGreaterThan(0);
        expect(route?.every(leg => leg.seam.kind === 'forest')).toBe(true);
        tile = dest;
        return true;
    });

    expect(await killSoldier(() => {})).toBe(false);
    expect(moves).toEqual(['Attack', exit]);
    expect(retaliate).toBe(false);
    expect(await killSoldier(() => {})).toBe(false);
    expect(moves).toEqual(['Attack', exit]);
});

test.each(['on arrival', 'while healing'])('leaves the camp retreat when attacked with no food %s', async when => {
    let tile = new Tile(2217, 3166);
    let combat = when === 'on arrival';
    const health = [10, 8, 7, 6, 5, 6, 7, 5, 3, 2, 1, 0];
    let sample = 0;
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Game, 'inCombat').mockImplementation(() => combat);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Skills, 'level').mockReturnValue(80);
    spyOn(Skills, 'effective').mockImplementation(() => health[sample]);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'locs').mockReturnValue([{
        id: 3938, typecode: 0, name: 'Dense forest', tile: new Tile(2216, 3164), distance: 2, ops: ['Enter']
    }]);
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => tile.distanceTo(dest) <= 1);
    spyOn(Loc.prototype, 'interact').mockImplementation(op => {
        if (op !== 'Enter') return false;
        tile = new Tile(2217, 3163);
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        if (ready()) return true;
        if (tile.z !== 3166 || sample === health.length - 1) return false;
        combat = true;
        sample++;
        return ready();
    });

    for (let i = 0; i < health.length && tile.z === 3166 && health[sample] > 0; i++) {
        expect(await killSoldier(() => {})).toBe(false);
    }
    expect(health[sample]).toBe(when === 'on arrival' ? 10 : 8);
    expect(pockets.pocketAt(tile)).toBe('p6');
});

test.each([3166, 3163])('a visible guard across the forest cannot bypass healing at the camp retreat at z=%i', async z => {
    let hp = 46;
    const moves: string[] = [];
    spyOn(Game, 'tile').mockReturnValue(new Tile(2217, z));
    spyOn(Skills, 'level').mockReturnValue(80);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([{
        id: RG_NPC.CAMP_GUARD, index: 1, name: 'Tyras guard', anim: -1, level: 0, size: 1,
        tile: { x: 2217, z: 3169, level: 0 }, distance: 3169 - z, ops: ['Attack'],
        inCombat: false, health: 80, totalHealth: 110, faceEntity: -1
    }]);
    spyOn(Npc.prototype, 'interact').mockImplementation(op => {
        moves.push(op);
        return false;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        moves.push('heal');
        hp++;
        return ready();
    });
    spyOn(pockets, 'travelTirannwn').mockImplementation(async dest => {
        moves.push(pockets.pocketAt(dest)!);
        return false;
    });

    expect(await killSoldier(() => {})).toBe(false);
    expect(moves).toEqual(['heal', 'catapult']);
});

test('an interrupt during healing at the tracker prevents a return to the ambush', async () => {
    let interrupted = false;
    spyOn(Game, 'tile').mockReturnValue(RG_TILE.TRACKER);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(Skills, 'hpFraction').mockReturnValue(0.35);
    spyOn(EventSignal, 'pending').mockImplementation(() => interrupted);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        expect(ready()).toBe(false);
        interrupted = true;
        expect(ready()).toBe(true);
        return true;
    });
    const travel = spyOn(pockets, 'travelTirannwn').mockResolvedValue(false);

    expect(await killSoldier(() => {})).toBe(false);
    expect(interrupted).toBe(true);
    expect(travel).not.toHaveBeenCalled();
});
