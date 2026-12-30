import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { ELDER_GUARD_ZONES, MM_LOC, MM_NPC, MM_OBJ, MM_TILE, inAtollSouth, inJail } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { audienceLeg, caveLegFromStart, go, zooknockLeg } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { searchCrate } from '#/bot/api/ai/quests/defs/monkeymadness/live.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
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

const GATE = { id: MM_LOC.BAMBOO_GATES[0], tile: new Tile(2719, 2766, 0), op: 'Open', to: new Tile(2720, 2764, 0) };

/** The bridge and the gate as quest_mm.rs2 has them for a monkey: its square refuses the jump, the gate opens unless `shut`. */
function monkey(shut: boolean) {
    const state = server(0);
    const worn = new Set<number>([MM_OBJ.GREEGREE, MM_OBJ.AMULET]);
    const refused: number[] = [];
    spyOn(reader, 'equipment').mockImplementation(() => [...worn].map((id, slot): InvItemSnapshot => ({ slot, id, name: `${id}`, count: 1, ops: ['Remove'], comId: 1 })));
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Equipment, 'unequip').mockImplementation(async name => worn.delete(Number(name)));
    spyOn(reader, 'locs').mockImplementation(() => [...LOCS, GATE].filter(loc => loc.tile.level === state.tile.level && loc.tile.distanceTo(state.tile) < 20).map(
        ({ id, tile, op }): LocSnapshot => ({ id, typecode: id, name: 'Loc', ops: [op], tile, distance: tile.distanceTo(state.tile) })));
    spyOn(Input, 'interactLoc').mockImplementation((_x, _z, id) => {
        if ((id === MM_LOC.JUMP_SQUARE && worn.has(MM_OBJ.GREEGREE)) || (id === GATE.id && shut)) {
            refused.push(id);
            return true;
        }
        const loc = [...LOCS, GATE].find(l => l.id === id);
        if (!loc) return false;
        state.did.push(id);
        state.tile = loc.to;
        return true;
    });
    return { state, worn, refused };
}

test('a monkey goes south by the bamboo gate, not by the bridge that refuses it', async () => {
    const { state, worn, refused } = monkey(false);
    expect(await go(LADDER_DOWN, 1, quiet)).toBeNull();
    expect(state.did).toEqual([GATE.id]);
    expect(refused).toEqual([]);
    expect(worn.has(MM_OBJ.GREEGREE)).toBe(true);
});

test('where the gate stays shut the greegree comes off before the jump', async () => {
    const { state, worn, refused } = monkey(true);
    expect(await go(LADDER_DOWN, 1, quiet)).toBeNull();
    expect(state.did).toEqual([MM_LOC.BRIDGE_LADDER, MM_LOC.JUMP_SQUARE]);
    expect(refused).toEqual([GATE.id]);
    expect(worn.has(MM_OBJ.GREEGREE)).toBe(false);
});

test("refused at the hall's door the account walks to Kruk's ladder round the elder guards", async () => {
    const { state } = monkey(false);
    state.tile = MM_TILE.elderGuard;
    const walks: { to: Tile; avoid: unknown }[] = [];
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, opts) => {
        walks.push({ to: Tile.from(dest), avoid: opts?.avoidZones });
        return false;
    });
    expect(await audienceLeg(quiet)).toBe(false);
    const toLadder = walks.filter(walk => walk.to.equals(MM_TILE.westLadder));
    expect(toLadder[0]?.avoid).toEqual(expect.arrayContaining([...ELDER_GUARD_ZONES]));
});

test.each([{ cut: 0, found: true }, { cut: 2, found: true }, { cut: 3, found: false }])('a crate whose question was cut off $cut times: found $found', async ({ cut, found }) => {
    const state = server(0);
    const crate = MM_TILE.mouldCrate;
    state.tile = new Tile(crate.x, crate.z - 1, 0);
    let searches = 0;
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'locs').mockReturnValue([{ id: MM_LOC.MOULD_CRATE, typecode: 1, name: 'Crate', ops: ['Search'], tile: crate, distance: 1 }]);
    spyOn(reader, 'inventory').mockImplementation(() => (searches > cut ? [{ slot: 0, id: MM_OBJ.MOULD, name: 'Mould', count: 1, ops: [], comId: 1 }] : []));
    spyOn(Input, 'interactLoc').mockImplementation(() => { searches++; return true; });
    expect(await searchCrate(MM_LOC.MOULD_CRATE, crate, 4, MM_OBJ.MOULD, quiet)).toBe(found);
    expect(searches).toBe(Math.min(cut + 1, 3));
});

test('knocked out of the warehouse at the crate, the account does not walk back to it past the sleeping guard', async () => {
    const state = server(0);
    const crate = MM_TILE.dentureCrate;
    state.tile = MM_TILE.dentureEastStand;
    let searches = 0;
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'locs').mockReturnValue([{ id: MM_LOC.DENTURE_CRATE, typecode: 1, name: 'Crate', ops: ['Search'], tile: crate, distance: 1 }]);
    spyOn(Input, 'interactLoc').mockImplementation(() => { searches++; state.tile = YARD; return true; });
    const walks = spyOn(Traversal, 'walkResilient');
    expect(await searchCrate(MM_LOC.DENTURE_CRATE, crate, 4, MM_OBJ.DENTURES, quiet)).toBe(false);
    expect(searches).toBe(1);
    expect(walks).not.toHaveBeenCalled();
});

test('a visit to the cave that brings bananas but no mould counts as failed', async () => {
    const state = server(0);
    state.tile = MM_TILE.mouldCrate;
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockReturnValue([{ slot: 0, id: MM_OBJ.BANANA, name: 'Banana', count: 6, ops: ['Eat'], comId: 1 }]);
    const crates = [{ id: MM_LOC.MOULD_CRATE, tile: MM_TILE.mouldCrate }, { id: MM_LOC.ROPE_EAST, tile: MM_TILE.ropeEast }];
    spyOn(reader, 'locs').mockImplementation(() => crates.map(({ id, tile }): LocSnapshot => ({ id, typecode: id, name: 'Loc', ops: ['Search', 'Climb'], tile, distance: 1 })));
    spyOn(Input, 'interactLoc').mockImplementation((_x, _z, id) => {
        if (id === MM_LOC.ROPE_EAST) state.tile = MM_TILE.dentureApproach;
        return true;
    });
    expect(await caveLegFromStart(quiet)).toBe(false);
});

test.each([{ errand: 'first', begins: 'talk' }, { errand: 'give', begins: 'hand over' }] as const)('Zooknock ($errand): the account begins with $begins', async ({ errand, begins }) => {
    const state = server(0);
    state.tile = MM_TILE.zooknock;
    const did: string[] = [];
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockReturnValue([
        { slot: 0, id: MM_OBJ.GOLD_BAR, name: 'Gold bar', count: 1, ops: [], comId: 1 },
        { slot: 1, id: 385, name: 'Shark', count: 9, ops: ['Eat'], comId: 1 }
    ]);
    spyOn(reader, 'npcs').mockReturnValue([{ index: 1, id: MM_NPC.ZOOKNOCK, name: 'Zooknock', ops: ['Talk-to'], tile: MM_TILE.zooknock, distance: 1, size: 1 } as never]);
    spyOn(InvItem.prototype, 'useOn').mockImplementation(async () => { did.push('hand over'); return true; });
    spyOn(Input, 'interactNpc').mockImplementation(() => { did.push('talk'); return true; });
    await zooknockLeg(errand, quiet);
    expect(did[0]).toBe(begins);
});
