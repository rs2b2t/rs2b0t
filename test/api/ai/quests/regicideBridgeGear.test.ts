import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Input } from '#/bot/input/Input.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import Tile from '#/bot/geometry/Tile.js';
import { decide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { enterTirannwn } from '#/bot/api/ai/quests/defs/regicide/pass.js';
import * as bridge from '#/bot/api/ai/quests/defs/upass/bridge.js';
import * as grid from '#/bot/api/ai/quests/defs/upass/grid.js';

const item = (id: number, name: string, slot: number): InvItemSnapshot => ({ id, name, slot, count: 1, comId: 1, ops: [] });
afterEach(() => mock.restore());

function bridgePack(ids: number[], arrows: number, coins: number) {
    const pack = ids.map((id, slot) => ({
        ...item(id, String(id), slot), count: id === 882 ? arrows : id === 995 ? coins : 1,
        ops: id === 1917 || id === 1891 ? [id === 1917 ? 'Drink' : 'Eat', null, null, null, 'Drop']
            : [464, 385, 1971, 2309].includes(id) ? ['Eat'] : []
    }));
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
    spyOn(Input, 'heldOp').mockImplementation((id, slot, _, op) => {
        const action = id === 1917 || id === 1891 ? 'Drop' : 'Eat';
        const index = pack.findIndex(i => i.id === id && i.slot === slot && i.ops[op - 1] === action);
        if (index < 0) return false;
        pack.splice(index, 1);
        return true;
    });
    return pack;
}

test.each([7, 1])('stage 11 wraps a bridge arrow from a full pack with %i bronze arrows', async arrows => {
    const tile = new Tile(2451, 9716, 0);
    const ids = [995, 1275, 843, 3224, 1931, 3220, 405, 3230, 1971, 464, 464, 882, 590, 233, 952,
        954, 954, 954, 1917, ...Array<number>(8).fill(385), 1485];
    const pack = bridgePack(ids, arrows, 954);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'equipment').mockReturnValue([item(1305, 'Dragon longsword', 3)]);
    spyOn(prompts, 'driveUntil').mockImplementation(async ready => ready());
    spyOn(Input, 'useItemOnItem').mockImplementation((id, slot, _, target) => {
        const source = pack.find(i => i.slot === slot && i.id === id)!;
        if (id === 1485 && target === 882) {
            const stack = pack.findIndex(i => i.id === 882);
            if (pack.length === 28 && pack[stack]!.count > 1) return true;
            pack[stack]!.count--;
            if (pack[stack]!.count === 0) pack.splice(stack, 1);
            source.id = 598;
        } else if (id === 598 && target === 590) source.id = 942;
        else return false;
        return true;
    });
    spyOn(bridge, 'armFireArrow').mockResolvedValue(true);
    spyOn(bridge, 'shootGuiderope').mockResolvedValue(true);
    expect(Inventory.free()).toBe(0);
    for (let attempt = 0; attempt < 2 && !Inventory.contains(942); attempt++) {
        const step = decide({
            stage: 11, journal: 'inProgress', tile, noProgress: 0, bankKnown: false, bankCoins: 0,
            inv: new Map(), invIds: new Map(pack.map(i => [i.id, Inventory.count(i.id)])), freeSlots: Inventory.free(),
            worn: new Set(['dragon longsword']), wornIds: new Set([1305]), mining: 41, ranged: 5
        });
        if (step.kind !== 'custom') throw new Error(JSON.stringify(step));
        const logs: string[] = [];
        const ok = await step.run(line => logs.push(line));
        expect(ok, logs.join(' ')).toBe(true);
    }
    expect(Inventory.count(942)).toBe(1);
    expect(Inventory.count(882)).toBe(arrows - 1);
    expect(Inventory.count(464)).toBe(arrows > 1 ? 1 : 2);
    expect(Inventory.count(385)).toBe(8);
});

test('stage 11 eats one spare kebab to fit the damp cloth and fire arrow without spending sharks', async () => {
    const ids = [995, 1275, 843, 3224, 1931, 3220, 1621, 3230, 954, 954, 954, 1971, 1971, 882, 590, 233, 952,
        1917, 1917, ...Array<number>(8).fill(385)];
    const pack = bridgePack(ids, 4, 557);
    const next = () => decide({
        stage: 11, journal: 'inProgress', tile: new Tile(2494, 9716), noProgress: 0, bankKnown: true, bankCoins: 196605,
        inv: new Map(), invIds: new Map(pack.map(i => [i.id, Inventory.count(i.id)])), freeSlots: Inventory.free(),
        worn: new Set(['dragon longsword']), wornIds: new Set([1305]), mining: 41, ranged: 5
    });
    expect(Inventory.free()).toBe(1);
    const step = next();
    if (step.kind !== 'custom') throw new Error(JSON.stringify(step));
    expect(await step.run(() => {})).toBe(true);
    expect(Inventory.free()).toBe(2);
    expect(Inventory.count(1971)).toBe(1);
    expect(Inventory.count(385)).toBe(8);
    expect(next()).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
});

test('stage 11 frees the second bridge slot with one spare beer when there are no snacks', async () => {
    const ids = [995, 1275, 843, 3224, 1931, 3220, 1621, 3230, 405, 954, 954, 954, 590, 233, 952, 882,
        1917, 1917, 1917, ...Array<number>(8).fill(385)];
    const pack = bridgePack(ids, 2, 669);
    const next = () => decide({
        stage: 11, journal: 'inProgress', tile: new Tile(2494, 9716), noProgress: 0, bankKnown: true, bankCoins: 195821,
        inv: new Map(), invIds: new Map(pack.map(i => [i.id, Inventory.count(i.id)])), freeSlots: Inventory.free(),
        worn: new Set(['dragon longsword']), wornIds: new Set([1305]), mining: 41, ranged: 5
    });
    expect(Inventory.free()).toBe(1);
    const step = next();
    if (step.kind !== 'custom') throw new Error(JSON.stringify(step));
    expect(await step.run(() => {})).toBe(true);
    expect(Inventory.free()).toBe(2);
    expect(Inventory.count(1917)).toBe(2);
    expect(Inventory.count(385)).toBe(8);
    expect(next()).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
});

test.each([
    { food: 2309, arrows: 8, coins: 534 },
    { food: 1891, arrows: 6, coins: 479 }
])('stage 11 frees the second bridge slot with one spare ration ($food) and keeps the only beer', async ({ food, arrows, coins }) => {
    const ids = [1275, 843, 3224, 1931, 3220, 3230, 590, 233, 952, 405, 1623, 1623, 1623, 954, 954, 954,
        ...Array<number>(8).fill(food), 995, 882, 1917];
    const pack = bridgePack(ids, arrows, coins);
    const next = () => decide({
        stage: 11, journal: 'inProgress', tile: new Tile(2494, 9716), noProgress: 0, bankKnown: true, bankCoins: 193687,
        inv: new Map(), invIds: new Map(pack.map(i => [i.id, Inventory.count(i.id)])), freeSlots: Inventory.free(),
        worn: new Set(['dragon longsword']), wornIds: new Set([1305]), mining: 41, ranged: 5
    });
    expect(Inventory.free()).toBe(1);
    const step = next();
    if (step.kind !== 'custom') throw new Error(JSON.stringify(step));
    expect(await step.run(() => {})).toBe(true);
    expect(Inventory.free()).toBe(2);
    expect(Inventory.count(food)).toBe(7);
    expect(Inventory.count(1917)).toBe(1);
    expect(next()).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
});

test('reserves room before collecting the cloth only on the east bank', () => {
    const snap = {
        stage: 11, journal: 'inProgress' as const, tile: new Tile(2451, 9716), bankKnown: false, bankCoins: 0, noProgress: 0,
        inv: new Map<string, number>(), invIds: new Map([[3224, 1], [1275, 1], [843, 1], [882, 7], [590, 1],
            [233, 1], [952, 1], [954, 3], [385, 8]]), freeSlots: 1, mining: 41, ranged: 5,
        worn: new Set(['dragon longsword']), wornIds: new Set([1305])
    };
    expect(decide(snap)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('2 free slot') });
    expect(decide({ ...snap, invIds: new Map(snap.invIds).set(1917, 1) })).toMatchObject({ kind: 'wait' });
    expect(decide({ ...snap, invIds: new Map(snap.invIds).set(385, 0).set(2309, 5) })).toMatchObject({ kind: 'wait' });
    expect(decide({ ...snap, invIds: new Map(snap.invIds).set(385, 0).set(1891, 5) })).toMatchObject({ kind: 'wait' });
    expect(decide({ ...snap, inv: new Map([['rune platelegs', 1]]) })).toMatchObject({ name: 'wear rune platelegs' });
    const walk = { kind: 'custom', name: expect.stringContaining('Underground Pass') };
    expect(decide({ ...snap, freeSlots: 2 })).toMatchObject(walk);
    expect(decide({ ...snap, tile: new Tile(2442, 9716) })).toMatchObject(walk);
    expect(decide({ ...snap, freeSlots: 0, invIds: new Map(snap.invIds).set(598, 1) })).toMatchObject(walk);
});

test.each([true, false])('restores the chosen weapon and shield after the bridge shot returns %s', async crossed => {
    let worn = [item(1333, 'Rune scimitar', 3), item(1189, 'Bronze kiteshield', 5), item(1129, 'Leather body', 4)];
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    let pack = [item(942, 'Lit arrows', 0)];
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2450, 9716, 0));
    spyOn(bridge, 'makeFireArrow').mockResolvedValue(true);
    spyOn(bridge, 'armFireArrow').mockImplementation(async () => {
        pack.push(...worn.filter(i => i.slot === 3 || i.slot === 5));
        worn = [item(859, 'Magic longbow', 3), item(1129, 'Leather body', 4)];
        return true;
    });
    spyOn(bridge, 'shootGuiderope').mockResolvedValue(crossed);
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        const restored = name === 'Rune scimitar' ? item(1333, name, 3) : item(1189, name, 5);
        pack = pack.filter(i => i.name !== name);
        worn = [...worn.filter(i => i.slot !== restored.slot), restored];
        return true;
    });

    expect(await enterTirannwn(() => {})).toBe(crossed);
    expect(worn.map(i => i.name).sort()).toEqual(['Bronze kiteshield', 'Leather body', 'Rune scimitar']);
});

test.each([false, true])('recovers after a bridge equip lock, with the shield subsequently missing: %s', async missing => {
    let worn = [item(1333, 'Rune scimitar', 3), item(1189, 'Bronze kiteshield', 5)];
    let locked = true;
    spyOn(grid, 'crossGrid').mockResolvedValue(false);
    spyOn(reader, 'equipment').mockImplementation(() => worn);
    let pack = [item(942, 'Lit arrows', 0)];
    spyOn(reader, 'inventory').mockImplementation(() => pack);
    const tile = spyOn(Game, 'tile').mockReturnValue(new Tile(2450, 9716, 0));
    spyOn(bridge, 'makeFireArrow').mockResolvedValue(true);
    spyOn(bridge, 'armFireArrow').mockImplementation(async () => {
        pack.push(...worn.filter(i => i.slot === 3 || i.slot === 5));
        worn = [item(859, 'Magic longbow', 3)];
        return true;
    });
    spyOn(bridge, 'shootGuiderope').mockResolvedValue(false);
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        if (locked || !pack.some(i => i.name === name)) return false;
        const restored = name === 'Rune scimitar' ? item(1333, name, 3) : item(1189, name, 5);
        pack = pack.filter(i => i.name !== name);
        worn = [...worn.filter(i => i.slot !== restored.slot), restored];
        return true;
    });
    expect(await enterTirannwn(() => {})).toBe(false);
    locked = false;
    if (missing) { worn = [item(1333, 'Rune scimitar', 3)]; pack = []; }
    tile.mockReturnValue(new Tile(2442, 9716, 0));

    expect(await enterTirannwn(() => {})).toBe(true);
    expect(worn.map(i => i.name).sort()).toEqual(missing ? ['Rune scimitar'] : ['Bronze kiteshield', 'Rune scimitar']);
});

test('stage 2 retries the displaced longsword when the bridge equip lock lasts another decision', async () => {
    const sword = item(1305, 'Dragon longsword', 3);
    const bow = item(857, 'Yew shortbow', 3);
    let worn = sword;
    let packed = item(942, 'Bronze fire arrows', 0);
    let locked = true;
    const tile = spyOn(Game, 'tile').mockReturnValue(new Tile(2450, 9716, 0));
    spyOn(reader, 'equipment').mockImplementation(() => [worn]);
    spyOn(reader, 'inventory').mockImplementation(() => [packed]);
    spyOn(bridge, 'makeFireArrow').mockResolvedValue(true);
    spyOn(bridge, 'armFireArrow').mockImplementation(async () => {
        worn = bow;
        packed = sword;
        return true;
    });
    spyOn(bridge, 'shootGuiderope').mockResolvedValue(true);
    spyOn(Equipment, 'equip').mockImplementation(async name => {
        if (locked || name.toLowerCase() !== 'dragon longsword') return false;
        worn = sword;
        packed = bow;
        return true;
    });
    expect(await enterTirannwn(() => {})).toBe(false);
    tile.mockReturnValue(new Tile(2442, 9716, 0));
    const next = () => decide({
        journal: 'inProgress', stage: 2, tile: Game.tile(), bankKnown: true, bankCoins: 0, noProgress: 0, mining: 41,
        inv: new Map([[packed.name!.toLowerCase(), 1]]),
        invIds: new Map([[packed.id, 1], [1759, 4], [1275, 1], [954, 3], [882, 9], [590, 1], [233, 1], [952, 1], [379, 3], [333, 3]]),
        worn: new Set([worn.name!.toLowerCase()]), wornIds: new Set([worn.id])
    });
    const retry = next();
    if (retry.kind !== 'custom') throw new Error(JSON.stringify(retry));
    await retry.run(() => {});
    locked = false;
    const recovery = next();
    if (recovery.kind !== 'custom') throw new Error(JSON.stringify(recovery));
    expect(await recovery.run(() => {})).toBe(true);
    expect(worn.id).toBe(1305);
    expect(next()).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
});
