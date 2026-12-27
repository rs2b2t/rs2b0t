import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_OBJ } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { disguiseOn } from '#/bot/api/ai/quests/defs/monkeymadness/live.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

const item = (id: number, slot: number, ops: string[]): InvItemSnapshot => ({ slot, id, name: 'Monkey greegree', count: 1, ops, comId: 1 });

test('the greegree goes on by its own option, Hold', async () => {
    let worn = false;
    // Why: quest_mm.obj gives a greegree iop2=Hold where other gear reads Wear or Wield.
    spyOn(reader, 'inventory').mockImplementation(() => (worn ? [] : [item(MM_OBJ.GREEGREE, 3, ['', 'Hold', '', '', 'Drop'])]));
    spyOn(reader, 'equipment').mockImplementation(() => (worn ? [item(MM_OBJ.GREEGREE, 3, ['Remove'])] : []));
    spyOn(Input, 'heldOp').mockImplementation((...args) => { worn = args.includes(2); return true; });
    spyOn(Execution, 'delayUntil').mockImplementation(async done => done());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delay').mockResolvedValue(undefined);
    expect(await disguiseOn(() => {})).toBe(true);
});
