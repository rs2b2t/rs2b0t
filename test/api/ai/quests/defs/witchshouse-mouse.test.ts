import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { WH_NPC, WH_OBJ } from '#/bot/api/ai/quests/defs/witchshouse/areas.js';
import { unlockBackDoor } from '#/bot/api/ai/quests/defs/witchshouse/house.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';

afterEach(() => mock.restore());

/** The porch with the mouse out and a magnet in the pack; `use` is what the server does with it. */
function porch(use: (pack: number[]) => void) {
    const pack: number[] = [WH_OBJ.DOOR_KEY, WH_OBJ.MAGNET];
    const dropped: number[] = [];
    const tile = { x: 2901, z: 3466, level: 0 };
    let now = 0;
    spyOn(performance, 'now').mockImplementation(() => now);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { now += ticks * 600; });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'npcs').mockReturnValue([{ index: 1, id: WH_NPC.MOUSE, name: 'Mouse', level: 0, size: 1, anim: -1,
        ops: [], tile, distance: 0, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1 }]);
    spyOn(reader, 'inventory').mockImplementation(() => pack.map((id, slot) =>
        ({ id, slot, name: null, count: 1, ops: ['Drop'], comId: 3214 })));
    spyOn(InvItem.prototype, 'useOn').mockImplementation(async () => { use(pack); return true; });
    spyOn(InvItem.prototype, 'interact').mockImplementation(async function (this: InvItem, action) {
        if (action !== 'Drop') return false;
        dropped.push(this.id);
        pack.splice(pack.indexOf(this.id), 1);
        return true;
    });
    return { pack, dropped };
}

describe('witchshouse fits the magnet to the mouse', () => {
    test('a magnet the harness takes unlocks the door', async () => {
        const { dropped } = porch(pack => pack.splice(pack.indexOf(WH_OBJ.MAGNET), 1));
        expect(await unlockBackDoor(() => {})).toBe(true);
        expect(dropped).toEqual([]);
    });

    // Why: `quest_ball.rs2` refuses the magnet below varp 2, and the cupboard moves it there only by handing out a new one.
    test('a magnet the mouse refuses is dropped so the cupboard hands out another', async () => {
        const { pack, dropped } = porch(() => {});
        expect(await unlockBackDoor(() => {})).toBe(false);
        expect(dropped).toEqual([WH_OBJ.MAGNET]);
        expect(pack).toEqual([WH_OBJ.DOOR_KEY]);
    });

    test('a door already unlocked keeps the magnet', async () => {
        const { dropped } = porch(() => GameMessages.record('You have already unlocked this door.'));
        expect(await unlockBackDoor(() => {})).toBe(true);
        expect(dropped).toEqual([]);
    });
});
