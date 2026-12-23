import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import * as quest from '#/bot/api/ai/quests/exec/primitives.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import Tile from '#/bot/geometry/Tile.js';
import { RedCannon, cannonParts } from '#/bot/scripts/JiveDragons/redCannon.js';

const center = new Tile(3216, 3820);
const origin = center.translate(-1, -1);
afterEach(() => { mock.restore(); localStorage.clear(); });

function deployed(stage = 4) {
    spyOn(Game, 'myName').mockReturnValue('Red Tester');
    spyOn(Game, 'tile').mockReturnValue(center);
    localStorage.setItem('rs2b0t:red-cannon:red tester', JSON.stringify({ x: origin.x, z: origin.z, world: 1, stage, decayed: false }));
    spyOn(Inventory, 'count').mockImplementation(n => n === 'Cannonball' ? 80 : 0);
    return new RedCannon(center, 1, () => {});
}

test('returning from the bank resumes the deployed cannon, even without its parts in inventory', () => {
    const cannon = deployed();
    expect(cannon.partsNeeded()).toEqual([]);
    expect(cannon.needsBank()).toBe(false);
    expect(cannon.groupCombat()).toBe(true);
});

test('decay survives restart and sends the owner to reclaim even if spare parts are available', () => {
    const cannon = deployed();
    cannon.message('Your cannon has decayed!');
    const next = new RedCannon(center, 1, () => {});
    expect(next.needsBank()).toBe(true);
    expect(next.needsReclaim()).toBe(true);
    expect(next.groupCombat()).toBe(false);
});

test('interrupted assembly resumes with only the uninstalled parts', () => {
    const cannon = deployed(2);
    expect(cannon.partsNeeded()).toEqual(cannonParts.slice(2));
    expect(cannon.needsBank()).toBe(true);
    expect(cannon.groupCombat()).toBe(false);
});

test('loads the owned cannon and explicitly fires it without a pickup interaction', async () => {
    const cannon = deployed();
    spyOn(reader, 'locs').mockReturnValue([origin, origin.translate(4, 0)].map(tile => ({
        id: 6, tile, name: 'Dwarf MultiCannon', typecode: 6 << 14, ops: ['Fire','Pick-up'], distance: 1
    })));
    let balls = 80;
    spyOn(Inventory, 'count').mockImplementation(n => n === 'Cannonball' ? balls : 0);
    const used: Tile[] = [];
    const ammo = new InvItem({ id: 2, slot: 1, comId: 1, ops: [], name: 'Cannonball', count: balls });
    spyOn(ammo, 'useOn').mockImplementation(target => {
        if (!(target instanceof Loc)) throw new Error('Expected a cannon loc');
        used.push(target.tile());
        balls -= 30;
        return true;
    });
    spyOn(Inventory, 'first').mockReturnValue(ammo);
    const op = spyOn(Loc.prototype, 'interact').mockReturnValue(true);
    await cannon.service();
    await cannon.service();
    expect(used).toEqual([origin]);
    expect(op.mock.calls).toEqual([['Fire']]);
});

test('reclaims decayed parts through the lost-cannon dialogue before packing any new trip', async () => {
    const cannon = deployed(2);
    cannon.message('Your cannon has decayed!');
    const held = new Set(['Cannon barrels', 'Cannon furnace']);
    spyOn(Inventory, 'count').mockImplementation(name => Number(typeof name === 'string' && held.has(name)));
    spyOn(Inventory, 'contains').mockImplementation(name => typeof name === 'string' && held.has(name));
    spyOn(Inventory, 'used').mockReturnValue(2);
    spyOn(Bank, 'count').mockReturnValue(100);
    spyOn(Bank, 'close').mockResolvedValue(true);
    const walk = spyOn(quest, 'gotoNpc').mockResolvedValue(true);
    const talk = spyOn(quest, 'talkStrict').mockImplementation(async () => {
        held.add('Cannon base');
        held.add('Cannon stand');
        return true;
    });
    const withdraw = mock(async (name: string, count: number) => { held.add(name); return count; });
    expect(await cannon.stock(90, withdraw)).toBe(false);
    expect(walk.mock.calls[0][0].npc).toBe('Nulodion');
    expect(talk.mock.calls[0].slice(0, 2)).toEqual(['Nulodion', ["I've lost my cannon."]]);
    expect(withdraw).not.toHaveBeenCalled();
    expect(cannon.needsReclaim()).toBe(false);
    expect(cannon.needsBank()).toBe(true);
    expect(await cannon.stock(90, withdraw)).toBe(true);
    expect(withdraw.mock.calls).toEqual([['Cannonball', 90]]);
    expect(cannon.needsBank()).toBe(false);
});

test('observed assembly consumes each installed part without triggering a bank trip', () => {
    const cannon = deployed(1);
    const held = new Set(['Cannon barrels', 'Cannon furnace', 'Cannonball']);
    spyOn(Inventory, 'count').mockImplementation(name => Number(typeof name === 'string' && held.has(name)));
    spyOn(reader, 'locs').mockReturnValue([{ id: 8, tile: origin, name: 'Cannon stand', ops: ['Pick-up'], typecode: 8 << 14, distance: 1 }]);
    expect(cannon.needsBank()).toBe(false);
    expect(cannon.partsNeeded()).toEqual(['Cannon barrels', 'Cannon furnace']);
});

test('a cannon appearing on a proposed tile while the base is still held is never operated', async () => {
    const cannon = deployed(0);
    spyOn(Inventory, 'count').mockReturnValue(1);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(reader, 'locs').mockReturnValue([{ id: 6, tile: origin, name: 'Dwarf MultiCannon', ops: ['Fire', 'Pick-up'], typecode: 6 << 14, distance: 1 }]);
    const action = spyOn(Loc.prototype, 'interact').mockReturnValue(true);
    expect(cannon.needsBank()).toBe(false);
    await cannon.service();
    expect(cannon.groupCombat()).toBe(false);
    expect(action).not.toHaveBeenCalled();
});

test('sets up on a clear tile and assembles each partial cannon using its next inventory part', async () => {
    spyOn(Game, 'myName').mockReturnValue('assembly');
    spyOn(Game, 'tile').mockReturnValue(center);
    spyOn(Reachability, 'walkable').mockReturnValue(true);
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    const ids = [7, 8, 9, 6];
    let stage = 0;
    const used: string[] = [];
    spyOn(reader, 'locs').mockImplementation(() => stage ? [{ id: ids[stage - 1], tile: origin, name: 'Cannon', ops: ['Pick-up'], typecode: 1, distance: 1 }] : []);
    spyOn(Inventory, 'count').mockImplementation(name => Number(name === 'Cannonball' || cannonParts.slice(stage).includes(String(name))));
    spyOn(Inventory, 'first').mockImplementation(name => {
        if (typeof name !== 'string' || !Inventory.count(name)) return null;
        const item = new InvItem({ id: stage + 6, slot: 0, comId: 1, ops: [], name, count: 1 });
        spyOn(item, 'interact').mockImplementation(option => {
            expect([name, option]).toEqual(['Cannon base', 'Set-up']);
            used.push(name);
            stage++;
            return true;
        });
        spyOn(item, 'useOn').mockImplementation(target => {
            expect(target).toBeInstanceOf(Loc);
            expect((target as Loc).id).toBe(ids[stage - 1]);
            expect(name).toBe(cannonParts[stage]);
            used.push(name);
            stage++;
            return true;
        });
        return item;
    });
    const cannon = new RedCannon(center, 1, () => {});
    for (const part of cannonParts) {
        expect(cannon.needsBank()).toBe(false);
        await cannon.service();
        expect(used.at(-1)).toBe(part);
    }
    expect(cannon.groupCombat()).toBe(true);
    expect(cannon.partsNeeded()).toEqual([]);
});
