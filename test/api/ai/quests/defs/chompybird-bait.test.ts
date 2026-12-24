import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { CB_ID, CB_TILE } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { watchRantzShoot } from '#/bot/api/ai/quests/defs/chompybird/hunt.js';
import { chompybird } from '#/bot/api/ai/quests/defs/chompybird/index.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';

afterEach(() => mock.restore());

/** One toad in the pack, in the clearing; the server throws the first `lost` Drop clicks away. */
function clearing(lost: number) {
    const state = { toads: 1, clicks: 0 };
    spyOn(Game, 'tile').mockReturnValue({ ...CB_TILE.BAIT });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 } as never);
    spyOn(Inventory, 'countById').mockImplementation(id => (id === CB_ID.TOAD ? state.toads : 0));
    spyOn(Inventory, 'items').mockImplementation(() =>
        state.toads > 0 ? [new InvItem({ id: CB_ID.TOAD, slot: 0, count: 1, name: 'Bloated toad', ops: ['Drop'], comId: 3214 })] : []);
    spyOn(InvItem.prototype, 'interact').mockImplementation(async action => {
        expect(action).toBe('Drop');
        if (++state.clicks > lost) {
            state.toads = 0;
        }
        return true;
    });
    const query = { name: () => query, within: () => query, where: () => query, exists: () => false };
    spyOn(Npcs, 'query').mockReturnValue(query as never);
    spyOn(GameMessages, 'sawSince').mockImplementation(() => state.toads === 0);
    return state;
}

test('a Drop the server threw away is clicked again', async () => {
    const state = clearing(2);
    expect(await watchRantzShoot(() => {})).toBe(true);
    expect(state.clicks).toBe(3);
});

test('a toad that went down is not clicked again', async () => {
    const state = clearing(0);
    expect(await watchRantzShoot(() => {})).toBe(true);
    expect(state.clicks).toBe(1);
});

test('three lost clicks give the step back', async () => {
    const state = clearing(99);
    expect(await watchRantzShoot(() => {})).toBe(false);
    expect(state.clicks).toBe(3);
});

test('the wolves and ogres are met under Protect from Melee, with no potions drawn for it', () => {
    expect(chompybird.pray).toEqual({ protect: 'melee' });
});
