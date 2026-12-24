import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_LOC, MM_TILE, inAtollSouth, inJail } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { go } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const VILLAGE = new Tile(2745, 2795, 0);
const CELL = new Tile(2771, 2793, 0);
const YARD = new Tile(2771, 2796, 0);
const BRIDGE_TOP = new Tile(2803, 2733, 2);
const LANDING = new Tile(2803, 2724, 0);
const LADDER_DOWN = new Tile(2763, 2703, 0);
const LOCS = [
    { id: MM_LOC.BRIDGE_LADDER, tile: new Tile(2803, 2734, 0), op: 'Climb-up', to: BRIDGE_TOP },
    { id: MM_LOC.JUMP_SQUARE, tile: MM_TILE.bridgeEnd, op: 'Jump off', to: LANDING },
    { id: MM_LOC.JAIL_DOOR, tile: MM_TILE.jailDoor, op: 'Pick-lock', to: YARD }
];

afterEach(() => mock.restore());

/** The atoll's bridge, whose walk ends in the jail's knock-out cell the first `knockOuts` times. */
function server(knockOuts: number) {
    const state = { tick: 0, tile: VILLAGE, left: knockOuts, did: [] as number[] };
    const wait = (ticks: number): void => { state.tick += ticks; };
    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delay').mockImplementation(async ms => wait(Math.ceil(ms / 600)));
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => wait(ticks));
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) wait(1);
        return done();
    });
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(Array.from({ length: 10 }, (_, slot): InvItemSnapshot => ({ slot, id: 385, name: 'Shark', count: 1, ops: ['Eat'], comId: 1 })));
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(reader, 'locs').mockImplementation(() => LOCS.filter(loc => loc.tile.level === state.tile.level && loc.tile.distanceTo(state.tile) < 20).map(
        ({ id, tile, op }): LocSnapshot => ({ id, typecode: id, name: 'Loc', ops: [op], tile, distance: tile.distanceTo(state.tile) })));
    spyOn(Input, 'interactLoc').mockImplementation((_x, _z, id) => {
        const loc = LOCS.find(l => l.id === id);
        if (!loc) return false;
        state.did.push(id);
        state.tile = loc.to;
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        const to = Tile.from(dest);
        wait(5);
        if (to.level !== state.tile.level || inJail(state.tile) && !to.equals(MM_TILE.jailYardExit)) return false;
        const knocked = to.level === 2 && state.left-- > 0;
        state.tile = knocked ? CELL : to;
        return !knocked;
    });
    return state;
}

const quiet = (): void => {};

test.each([{ knockOuts: 0 }, { knockOuts: 1 }, { knockOuts: 2 }])('crosses the bridge south after $knockOuts knock-outs on it', async ({ knockOuts }) => {
    const state = server(knockOuts);
    expect(await go(LADDER_DOWN, 1, quiet)).toBeNull();
    expect(inAtollSouth(state.tile)).toBe(true);
    expect(state.did.filter(id => id === MM_LOC.BRIDGE_LADDER)).toHaveLength(knockOuts + 1);
});

test('gives the bridge up after its third knock-out', async () => {
    const state = server(9);
    expect(await go(LADDER_DOWN, 1, quiet)).toContain('bridge south was not crossed');
    expect(state.did.filter(id => id === MM_LOC.BRIDGE_LADDER)).toHaveLength(3);
});
