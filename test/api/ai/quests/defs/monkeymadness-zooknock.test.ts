import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_NPC, MM_OBJ, MM_TILE, ZOOKNOCK_ANOTHER, ZOOKNOCK_LOST } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { zooknockLeg } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { pickPreferred } from '#/bot/api/ai/quests/exec/primitives.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => mock.restore());

const LOST = "I've lost the monkey amulet...";
const ANOTHER = 'Can you make another monkey talisman?';
const AMULET = 'What do we need for the monkey amulet?';
const TALISMAN = 'What do we need for the monkey talisman?';
const LATER = "I'll be back later.";
const SURE = ['Yes', 'No'];
const AMULET_LIST = ['Where do I find a gold bar?', 'Where do I find a monkey amulet mould?', 'Where do I find something to do with monkey speech?', LATER];
const TALISMAN_LIST = ['Where do I find monkey remains?', 'Where do I find a magical monkey talisman?', LATER];

// Why: mm_zooknock.rs2 opens one of four menus, by what he collects for already.
describe('Zooknock is answered whatever he collects for', () => {
    test.each([
        ['amulet lost, not told yet', ZOOKNOCK_LOST, [LOST, ANOTHER], LOST, SURE, 'Yes'],
        ['amulet lost, not told yet, talisman wanted too', ZOOKNOCK_LOST, [LOST, TALISMAN], LOST, SURE, 'Yes'],
        ['amulet lost, told before', ZOOKNOCK_LOST, [AMULET, ANOTHER], AMULET, AMULET_LIST, LATER],
        ['amulet lost, told before, talisman wanted too', ZOOKNOCK_LOST, [AMULET, TALISMAN], AMULET, AMULET_LIST, LATER],
        ['talisman lost, not asked yet', ZOOKNOCK_ANOTHER, [LOST, ANOTHER], ANOTHER, SURE, 'Yes'],
        ['talisman lost, not asked yet, amulet wanted too', ZOOKNOCK_ANOTHER, [AMULET, ANOTHER], ANOTHER, SURE, 'Yes'],
        ['talisman lost, asked before', ZOOKNOCK_ANOTHER, [LOST, TALISMAN], TALISMAN, TALISMAN_LIST, LATER],
        ['talisman lost, asked before, amulet wanted too', ZOOKNOCK_ANOTHER, [AMULET, TALISMAN], TALISMAN, TALISMAN_LIST, LATER]
    ])('%s', (_, stop, menu, pick, next, then) => {
        expect(pickPreferred(menu, stop.prefer)).toBe(pick);
        expect(pickPreferred(next, stop.prefer)).toBe(then);
    });
});

/** Zooknock with the amulet lost, `told` so on an earlier trip or not, and an account beside him with its three parts. */
function zooknock(told: boolean) {
    const state = { tick: 0, told, menu: [] as string[], said: [] as string[], given: [] as number[], pack: [MM_OBJ.GOLD_BAR, MM_OBJ.DENTURES, MM_OBJ.MOULD] as number[] };
    const NEXT: Record<string, string[]> = { [LOST]: SURE, [AMULET]: AMULET_LIST };
    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delay').mockImplementation(async ms => { state.tick += Math.ceil(ms / 600); });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.tick += ticks; });
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) state.tick++;
        return done();
    });
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(reader, 'worldTile').mockReturnValue(MM_TILE.zooknock);
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'locs').mockReturnValue([]);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockImplementation(() => [...state.pack, ...Array<number>(9).fill(385)].map(
        (id, slot): InvItemSnapshot => ({ slot, id, name: `${id}`, count: 1, ops: ['Eat'], comId: 1 })));
    spyOn(reader, 'npcs').mockReturnValue([{ index: 1, id: MM_NPC.ZOOKNOCK, name: 'Zooknock', ops: ['Talk-to'], tile: MM_TILE.zooknock, distance: 1, size: 1 } as never]);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat: state.menu.length > 0 ? 1 : -1 }));
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
    spyOn(reader, 'chatOptions').mockImplementation(() => state.menu.map((text, comId) => ({ comId, text })));
    spyOn(Input, 'interactNpc').mockImplementation(() => {
        state.menu = [state.told ? AMULET : LOST, ANOTHER];
        return true;
    });
    spyOn(actions, 'ifButton').mockImplementation(comId => {
        const line = state.menu[comId];
        state.said.push(line);
        if (line === 'Yes') state.told = true;
        state.menu = NEXT[line] ?? [];
        return true;
    });
    spyOn(InvItem.prototype, 'useOn').mockImplementation(async function (this: InvItem) {
        if (!state.told) return true;
        state.given.push(this.id);
        state.pack = state.pack.filter(id => id !== this.id);
        if (state.given.length === 3) state.pack = [MM_OBJ.ENCHANTED_BAR, MM_OBJ.MOULD];
        return true;
    });
    return state;
}

test.each([
    { told: false, said: [LOST, 'Yes'] },
    { told: true, said: [AMULET, LATER] }
])('the parts of the lost amulet go over to a Zooknock told before: $told', async ({ told, said }) => {
    const state = zooknock(told);
    expect(await zooknockLeg('amuletLost', () => {})).toBe(true);
    expect(state.said).toEqual(said);
    expect(state.given).toEqual([MM_OBJ.GOLD_BAR, MM_OBJ.DENTURES, MM_OBJ.MOULD]);
    expect(state.pack).toContain(MM_OBJ.ENCHANTED_BAR);
});
