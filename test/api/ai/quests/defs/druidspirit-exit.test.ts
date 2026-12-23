import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { leaveGrotto } from '#/bot/api/ai/quests/defs/druidspirit/grotto.js';
import { druidspirit } from '#/bot/api/ai/quests/defs/druidspirit/index.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

function grotto(level: number) {
    let tile = { x: 3442, z: 9734, level };
    let exiting = false;
    let farewell = level === 1 ? 'queued' : 'closed';
    spyOn(Game, 'tile').mockImplementation(() => tile);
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
        if (farewell === 'queued') farewell = 'open';
        if (exiting && farewell === 'closed') tile = { x: 3440, z: 3337, level: 0 };
    }
    spyOn(Execution, 'delayTicks').mockImplementation(async () => tick());
    spyOn(Execution, 'delayUntil').mockImplementation(async check => {
        for (let i = 0; i < 25 && !check(); i++) tick();
        return check();
    });
}

test('the bank retreat continues the queued farewell when it interrupts the level 1 grotto exit', async () => {
    grotto(1);
    expect(await druidspirit.exit?.(() => {})).toBe(true);
    expect(Game.tile()).toEqual({ x: 3440, z: 3337, level: 0 });
});

test('the mid-quest grotto exit reaches camp without a dialogue', async () => {
    grotto(0);
    expect(await leaveGrotto(() => {})).toBe(true);
    expect(Game.tile()).toEqual({ x: 3440, z: 3337, level: 0 });
});
