import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_NPC, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { killSoldier } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import * as pockets from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';

afterEach(() => mock.restore());

test.each([
    { id: RG_NPC.OLD_CAMP_GUARD, start: RG_TILE.OLD_CAMP_WEST, exit: 'old-camp' },
    { id: RG_NPC.CAMP_GUARD, start: RG_TILE.CAMP_ENTRANCE, exit: 'p7' }
])('breaks contact with guard $id when hurt and out of food, then stays out on retry', async ({ id, start, exit }) => {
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
