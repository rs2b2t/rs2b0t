import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { PrayerFlick, meleePrayers } from '#/bot/scripts/ArdyMassacre/prayer.js';

afterEach(() => mock.restore());

test('market prayers choose the highest unlocked attack, strength and melee protection', () => {
    expect(meleePrayers(43)).toEqual(['Protect from melee', 'Ultimate strength', 'Incredible reflexes']);
    expect(meleePrayers(16)).toEqual(['Rock skin', 'Superhuman strength', 'Improved reflexes']);
    expect(meleePrayers(4)).toEqual(['Thick skin', 'Burst of strength']);
});

test('all prayers go off together before the fifth tick and resume before the next attack', () => {
    const active = new Set<number>();
    const clicks: number[] = [];
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    spyOn(reader, 'varp').mockImplementation(id => Number(active.has(id)));
    spyOn(actions, 'ifButton').mockImplementation(id => {
        clicks.push(id);
        const varp = id - 5526;
        if (!active.delete(varp)) active.add(varp);
        return true;
    });
    const flick = new PrayerFlick();
    const hits: number[] = [];
    let lastOff = 1;
    for (let tick = 1; tick <= 101; tick++) {
        const start = clicks.length;
        const attack = flick.tick(tick, true, 5);
        expect(flick.tick(tick, true, 5)).toBe(false);
        expect(clicks.length - start + 2 * Number(attack)).toBeLessThanOrEqual(5);
        expect(active.has(97)).toBe(true);
        if (clicks.slice(start).filter(id => id === 5623).length === 2) lastOff = tick;
        expect(tick - lastOff).toBeLessThan(4);
        if (attack) hits.push(tick);
        if ((tick - 1) % 5 === 0) expect([...active]).toEqual([97, 93, 94]);
    }
    expect(hits.slice(0, 5)).toEqual([1, 6, 11, 16, 21]);
    expect(hits.length).toBe(21);
    flick.tick(102, false);
    expect(active.size).toBe(0);
    const count = clicks.length;
    flick.tick(103, false);
    expect(clicks.length).toBe(count);
});

test('a prayer cycle restores the attack on the same opponent and stops when combat ends', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Npc } = await import('#/bot/api/npcs/Npcs.js');
    const { Game } = await import('#/bot/api/game/Game.js');
    const bot = new ArdyMassacre();
    const knight = new Npc({
        name: 'Knight of Ardougne', id: 23, index: 87, anim: -1, size: 1, level: 21, tile: { x: 2661, z: 3305, level: 0 },
        health: 12, totalHealth: 22, inCombat: true, faceEntity: 32769, ops: ['Attack'], distance: 1
    });
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(reader, 'npcs').mockReturnValue([knight.snap]);
    spyOn(Prayer, 'max').mockReturnValue(50);
    spyOn(Prayer, 'points').mockReturnValue(10);
    const order: number[] = [];
    spyOn(actions, 'ifButton').mockImplementation(id => { order.push(id); return true; });
    spyOn(Npc.prototype, 'interact').mockImplementation(function(this: InstanceType<typeof Npc>, action) {
        expect(action).toBe('Attack');
        order.push(this.index);
        return true;
    });
    bot.beginFight(knight);
    bot['prayerTick'](1);
    expect(order).toEqual([5623, 5619, 5620, 87]);
    spyOn(Prayer, 'active').mockReturnValue(true);
    knight.snap.health = 0;
    bot['prayerTick'](2);
    expect(order.slice(4)).toEqual([5623, 5619, 5620]);
    bot.onStop();
    expect(order.length).toBe(7);
});

test('low prayer waits for combat to end, uses the market church, and returns after recharge', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Reach } = await import('#/bot/api/walking/Reach.js');
    const { Traversal } = await import('#/bot/api/walking/Traversal.js');
    const bot = new ArdyMassacre();
    bot.bindLog(() => {});
    const [task] = bot['beforeCombat']();
    const points = spyOn(Prayer, 'points').mockReturnValue(0);
    spyOn(Prayer, 'max').mockReturnValue(58);
    const fighting = spyOn(bot, 'combatActive').mockReturnValue(true);
    expect(task.validate()).toBe(false);
    fighting.mockReturnValue(false);
    expect(task.validate()).toBe(true);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Reach, 'locOp').mockImplementation(async opts => {
        expect(opts.op).toBe('Pray-at');
        expect(opts.near).toMatchObject({ x: 2617, z: 3309 });
        points.mockReturnValue(58);
        expect(opts.expect()).toBe(true);
        return 'done';
    });
    await task.execute();
    expect(walk.mock.calls.map(([tile]) => [tile.x, tile.z])).toEqual([[2617, 3309], [2661, 3306]]);
    expect(task.validate()).toBe(false);
});

test('late prayer updates do not invert boosts or strand them on after a kill', () => {
    const active = new Set<number>();
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    spyOn(Prayer, 'active').mockReturnValue(false);
    spyOn(actions, 'ifButton').mockImplementation(id => {
        if (!active.delete(id)) active.add(id);
        return true;
    });
    const flick = new PrayerFlick();
    flick.tick(1, true);
    flick.tick(2, true);
    flick.tick(3, true);
    expect([...active]).toEqual([5623]);
    spyOn(Prayer, 'active').mockReturnValue(true);
    expect(flick.tick(4, true)).toBe(false);
    spyOn(Prayer, 'active').mockReturnValue(false);
    flick.tick(5, true);
    expect(flick.tick(6, true)).toBe(true);
    expect([...active]).toEqual([5623, 5619, 5620]);
    spyOn(Prayer, 'active').mockReturnValue(false);
    flick.stop();
    expect(active.size).toBe(0);
});

test('an adjacent opening attack gets all three prayers even after an idle tick callback', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Npc } = await import('#/bot/api/npcs/Npcs.js');
    const { Game } = await import('#/bot/api/game/Game.js');
    spyOn(Game, 'tick').mockReturnValue(10);
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    spyOn(Prayer, 'active').mockReturnValue(false);
    const clicks = spyOn(actions, 'ifButton').mockReturnValue(true);
    const bot = new ArdyMassacre();
    bot['flick'].tick(10, false);
    const knight = new Npc({
        name: 'Knight of Ardougne', id: 23, index: 87, anim: -1, size: 1, level: 21, tile: { x: 2661, z: 3305, level: 0 },
        health: 12, totalHealth: 22, inCombat: false, faceEntity: -1, ops: ['Attack'], distance: 1
    });
    bot.beginFight(knight);
    bot.beginFight(knight);
    expect(clicks.mock.calls.flat()).toEqual([5623, 5619, 5620]);
    expect(bot['flick'].tick(10, true)).toBe(false);
});

test('idle cleanup also clears inherited boosts and retries a dropped deactivation', () => {
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    spyOn(Prayer, 'active').mockImplementation(name => name === 'Ultimate strength');
    const clicks = spyOn(actions, 'ifButton').mockReturnValue(true);
    const flick = new PrayerFlick();
    for (let tick = 1; tick <= 4; tick++) flick.tick(tick, false);
    expect(clicks.mock.calls.flat()).toEqual([5619, 5619]);
    spyOn(Prayer, 'active').mockReturnValue(false);
    flick.tick(5, false);
    expect(clicks).toHaveBeenCalledTimes(2);
});

test('a dropped boost is corrected after a full quiet tick without toggling it on during shutdown', () => {
    const active = new Set<number>();
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    spyOn(reader, 'varp').mockImplementation(id => Number(active.has(id)));
    spyOn(actions, 'ifButton').mockImplementation(id => {
        if (!active.delete(id - 5526)) active.add(id - 5526);
        return true;
    });
    const flick = new PrayerFlick();
    flick.tick(1, true);
    active.delete(94);
    flick.tick(2, true);
    flick.tick(3, true);
    expect([...active]).toEqual([97]);
    flick.tick(4, true);
    flick.tick(5, true);
    flick.tick(6, true);
    expect([...active]).toEqual([97, 93, 94]);
});

test('a lost approach resumes without flicking, then a missing swing retries once on the same NPC', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Npc } = await import('#/bot/api/npcs/Npcs.js');
    const { Game } = await import('#/bot/api/game/Game.js');
    const bot = new ArdyMassacre();
    const knight = new Npc({
        name: 'Knight of Ardougne', id: 23, index: 3566, anim: 401, size: 1, level: 21, tile: { x: 2661, z: 3305, level: 0 },
        health: 11, totalHealth: 22, inCombat: true, faceEntity: 32769, ops: ['Attack'], distance: 3
    });
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    const face = spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    spyOn(reader, 'selfAnim').mockReturnValue(-1);
    spyOn(reader, 'npcs').mockReturnValue([knight.snap]);
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    const clicks = spyOn(actions, 'ifButton').mockReturnValue(true);
    const attacks: number[] = [];
    spyOn(Npc.prototype, 'interact').mockImplementation(function(this: InstanceType<typeof Npc>) {
        attacks.push(this.index);
        return true;
    });
    bot.beginFight(knight);
    bot['prayerTick'](1);
    bot['prayerTick'](2);
    expect(clicks).not.toHaveBeenCalled();
    expect(attacks).toEqual([3566]);
    knight.snap.distance = 1;
    bot['prayerTick'](3);
    expect(clicks).toHaveBeenCalledTimes(3);
    bot['prayerTick'](4);
    bot['prayerTick'](4);
    bot['prayerTick'](5);
    expect(attacks).toEqual([3566, 3566, 3566]);
    face.mockReturnValue(3566);
    for (let tick = 6; tick <= 9; tick++) bot['prayerTick'](tick);
    expect(attacks).toHaveLength(4);
    knight.snap.faceEntity = 32770;
    bot['prayerTick'](10);
    expect(attacks).toHaveLength(4);
});

test('an adjacent attacker is recovered after the old target clears and a one-tile gap keeps protection up', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Npc } = await import('#/bot/api/npcs/Npcs.js');
    const { Game } = await import('#/bot/api/game/Game.js');
    const bot = new ArdyMassacre();
    const hero = new Npc({
        name: 'Hero', id: 21, index: 3570, anim: 403, size: 1, level: 69, tile: { x: 2667, z: 3316, level: 0 },
        health: 82, totalHealth: 83, inCombat: true, faceEntity: 32769, ops: ['Attack'], distance: 1
    });
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(3570);
    spyOn(reader, 'npcs').mockReturnValue([hero.snap]);
    spyOn(Prayer, 'max').mockReturnValue(60);
    spyOn(Prayer, 'points').mockReturnValue(10);
    const clicks = spyOn(actions, 'ifButton').mockReturnValue(true);
    const attack = spyOn(Npc.prototype, 'interact').mockReturnValue(true);
    bot['prayerTick'](1);
    expect(attack).toHaveBeenCalledWith('Attack');
    hero.snap.distance = 2;
    bot['prayerTick'](2);
    expect(clicks.mock.calls.flat()).toEqual([5623, 5619, 5620]);
    expect(bot['opponent']?.index).toBe(3570);
    hero.snap.faceEntity = 32770;
    bot['prayerTick'](3);
    expect(bot['flick'].active).toBe(false);
    expect(attack).toHaveBeenCalledTimes(1);
});
