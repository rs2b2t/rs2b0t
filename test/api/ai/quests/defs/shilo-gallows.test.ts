import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { SV_ITEM, SV_TILE } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

afterEach(() => mock.restore());

const gallows = { x: 2933, z: 9325, level: 0 };
const surface = { x: 2932, z: 2951, level: 0 };

function next(tile = gallows, food = 0, banked = 6) {
    return decide(decisionSnapshot(tile, {
        progress: { stage: 7, flags: new Set(['read-tattered', 'read-crumpled', 'bones-placed:0', 'naza:0']) },
        inv: new Map([['shrimps', food]]), invIds: new Map([[315, food]]),
        bank: new Map([['shrimps', banked]]), bankIds: new Map([[315, banked]])
    }));
}

test.each(['before', 'during'])('leaves the gallows when attacked %s a search without food', async when => {
    const health = [[15918, 33], [15947, 32], [15959, 27], [15963, 24], [15970, 21], [15979, 22],
        [15990, 15], [16011, 12], [16014, 6], [16032, 3], [16036, 1], [16041, 0]];
    let tick = 15918;
    let tile = gallows;
    let attacked = when === 'before';
    const hp = () => health.findLast(([at]) => at <= tick)![1];
    spyOn(performance, 'now').mockImplementation(() => tick * 600);
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Game, 'inCombat').mockImplementation(() => tile === gallows && attacked);
    spyOn(Skills, 'effective').mockImplementation(hp);
    spyOn(Skills, 'level').mockReturnValue(58);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { tick += n; });
    spyOn(Reach, 'locOp').mockImplementation(async ({ name }) => {
        if (name === 'Cave in') tile = SV_TILE.CAVE_IN_NORTH;
        else if (name === 'Waterfall rocks') tile = surface;
        else if (name === 'Ancient gallows') attacked = true;
        else return 'unreachable';
        return 'done';
    });

    for (let attempt = 0; attempt < 5 && hp() > 0 && tile !== surface; attempt++) {
        const ok = await executeStep(next(tile), [], () => {});
        if (tile === gallows) expect(ok).toBe(false);
    }
    expect(hp()).toBe(33);
    expect(tile).toEqual(surface);
});

test('restocks before going back for the corpse', () => {
    expect(next(surface)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 6 }] });
    expect(next(surface, 0, 0)).toMatchObject({ kind: 'wait', prepareFood: { count: 8 } });
    expect(next(surface, 6, 0)).toMatchObject({ name: 'take the corpse from the ancient gallows' });
});

test('can still collect the corpse in combat with food', async () => {
    const pack = [new InvItem({ id: 315, name: 'Shrimps', count: 1, slot: 0, comId: 3214, ops: ['Eat'] })];
    spyOn(Inventory, 'items').mockReturnValue(pack);
    spyOn(Game, 'tile').mockReturnValue(gallows);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Reach, 'locOp').mockImplementation(async ({ name, op }) => {
        if (name !== 'Ancient gallows' || op !== 'Search') return 'unreachable';
        pack.push(new InvItem({ ...SV_ITEM.ZADIMUS_CORPSE, count: 1, slot: 1, comId: 3214, ops: ['Bury'] }));
        return 'done';
    });
    expect(await executeStep(next(gallows, 1), [], () => {})).toBe(true);
});
