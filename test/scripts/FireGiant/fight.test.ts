import { expect, test } from 'bun:test';
import { actions, reader, type GroundItemSnapshot, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import type { Task } from '#/bot/api/bot/Bot.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { ScriptRunner } from '#/bot/runtime/ScriptRunner.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import FireGiant from '#/bot/scripts/FireGiant/FireGiant.js';
import { DEFAULT_MELEE_TILE, DEFAULT_SAFESPOT } from '#/bot/scripts/FireGiant/FireGiantLogic.js';
import { stubProps } from '../../lib/stubSingletons.js';

class Fighter extends FireGiant {
    registered: Task[] = [];
    protected override add(...tasks: Task[]): void {
        this.registered.push(...tasks);
    }
}

function giant(index: number, x: number, z: number): NpcSnapshot {
    const tile = new Tile(x, z);
    return {
        index, id: 110, name: 'Fire giant', level: 86, size: 2, anim: -1, faceEntity: -1,
        tile, distance: DEFAULT_SAFESPOT.distanceTo(tile), ops: ['Attack'], inCombat: false, health: 0, totalHealth: 0
    };
}

test.each([
    { label: 'reports a persistently empty room before the watchdog restarts', spawnTick: null, fallback: true },
    { label: 'waits for a normal respawn in place', spawnTick: 20, fallback: false },
    { label: 'attacks a free giant from the fallback after a long wait', spawnTick: 320, fallback: true }
])('ranged safespot $label', async ({ spawnTick, fallback }) => {
    const bot = new FireGiant();
    let now = 1_000_000;
    let here = new Tile(2568, 9892);
    const walks: Tile[] = [];
    const attacks: number[] = [];
    const failures: string[] = [];
    const targets: NpcSnapshot[] = [];
    const food = Array.from({ length: 4 }, (_, slot) => ({ id: 379, name: 'Lobster', count: 1, slot, comId: 1, ops: ['Eat'] }));
    const restores = [
        stubProps(performance, { now: () => now }),
        stubProps(reader, {
            ingame: () => true, sceneState: () => 2, worldTile: () => here,
            selfSlot: () => 0, chatContinueComId: () => -1, inventorySize: () => 28,
            inventory: () => food, equipment: () => [
                { id: 861, name: 'Magic shortbow', count: 1, slot: 3, comId: 1, ops: [] },
                { id: 892, name: 'Rune arrow', count: 20194, slot: 13, comId: 1, ops: [] }
            ],
            npcs: () => targets, groundItems: () => []
        }),
        stubProps(Game, { combatMode: () => 1 }),
        stubProps(Quests, { status: () => 'complete' }),
        stubProps(Skills, { xp: () => 0, level: () => 99, effective: () => 99, hpFraction: () => 1 }),
        stubProps(Execution, { delayUntil: async check => check() }),
        stubProps(RandomEvents, { detect: () => null }),
        stubProps(ScriptRunner, { fail: reason => { failures.push(reason); } }),
        stubProps(DirectNavigator, { walk: dest => { here = Tile.from(dest); walks.push(here); return true; } }),
        stubProps(Input, { interactNpc: index => { attacks.push(index); return false; } })
    ];
    bot.settings = new SettingsBag({ combatStyle: 'range', bow: 'Magic shortbow', ammo: 'Rune arrow', useSpecial: false });
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        const ctx = new ScriptContext();
        Supervisor.resetProgress();
        expect(bot.failureEvidence()).toMatchObject({ action: 'starting', food: 4, ammo: 20194, target: null, giants: [] });
        if (spawnTick !== null) targets.push(giant(2, 2572, 9892), { ...giant(3, 2567, 9889), faceEntity: 32769 });
        let recovery = Supervisor.intercept(ctx, bot);
        for (let tick = 0; tick <= 1000 && !recovery && !failures.length && !attacks.length; tick++) {
            if (tick === spawnTick) targets.push(giant(1, 2568, 9889));
            await bot.loop();
            now += 600;
            recovery = Supervisor.intercept(ctx, bot);
        }
        expect(recovery).toBeNull();
        expect(walks).toEqual(fallback ? [new Tile(2568, 9893)] : []);
        expect(attacks).toEqual(spawnTick === null ? [] : [1]);
        expect(failures).toEqual(spawnTick === null ? [expect.stringMatching(/no .*fire giant/i)] : []);
        expect(bot.kills()).toBe(0);
    } finally {
        bot.disposeSubscriptions();
        for (const restore of restores.reverse()) restore();
        Supervisor.resetProgress();
    }
});

test.each([
    { ammo: 'Iron arrow', remaining: 30 },
    { ammo: 'Steel arrow', remaining: 30 },
    { ammo: 'Iron arrow', remaining: 0 }
])('recovers $ammo with $remaining left and attacks the next in-range giant without an extra wait', async ({ ammo, remaining }) => {
    const bot = new Fighter();
    const first = giant(1, 2568, 9889);
    const next = giant(2, 2565, 9887);
    const far = giant(3, 2570, 9883);
    if (remaining === 0) far.faceEntity = 32768;
    const ammoId = ammo === 'Iron arrow' ? 884 : 886;
    const arrows = { id: ammoId, name: ammo, count: 9, ops: ['Wield'], slot: 1, comId: 1 };
    const food = { id: 379, name: 'Lobster', count: 1, ops: ['Eat'], slot: 0, comId: 1 };
    let here = DEFAULT_SAFESPOT;
    let carried = false;
    let equipped = 30;
    let ticks = 0;
    const actions: string[] = [];
    const drops: GroundItemSnapshot[] = [];
    const restores = [
        stubProps(reader, {
            selfSlot: () => 0, chatContinueComId: () => -1, bankComId: () => -1, inventorySize: () => 28,
            inventory: () => carried ? [food, arrows] : [food],
            equipment: () => equipped ? [{ ...arrows, count: equipped }] : [],
            npcs: () => ticks ? [first, far, next] : [first],
            groundItems: () => drops,
            toLocal: (x, z) => ({ lx: x, lz: z })
        }),
        stubProps(Game, { ingame: () => true, tile: () => here }),
        stubProps(Quests, { status: () => 'complete' }),
        stubProps(Skills, { xp: () => 0, level: () => 99, effective: () => 99, hpFraction: () => 1 }),
        stubProps(DirectNavigator, { walk: dest => { here = Tile.from(dest); actions.push('return'); return true; } }),
        stubProps(Execution, {
            delayUntil: async check => check(),
            delayTicks: async () => {
                if (++ticks > 2) throw new Error('waited with a live giant in range');
                first.totalHealth = 111;
                first.health = ticks === 1 ? 10 : 0;
                if (ticks === 2) equipped = remaining;
                if (ticks === 1) {
                    drops.push(
                        { ...arrows, tile: new Tile(2572, 9892), distance: 4, ops: ['Take'] },
                        { ...arrows, tile: first.tile, distance: first.distance, ops: ['Take'] }
                    );
                }
            }
        }),
        stubProps(Input, {
            interactNpc: index => {
                actions.push('attack ' + index);
                if (index !== 1) bot.died = true;
                return true;
            },
            takeObj: (x, z) => {
                actions.push('take ' + x + ' at tick ' + ticks);
                drops.splice(drops.findIndex(d => d.tile.x === x), 1);
                here = new Tile(x, z);
                carried = true;
                return true;
            },
            heldOp: () => { equipped += arrows.count; carried = false; return true; }
        })
    ];
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ combatStyle: 'range', ammo, loot: ['Steel arrow'], bankCommonJunk: false });
    try {
        await bot.onStart();
        await bot.registered.find(task => task.constructor.name === 'Fight')!.execute();
        expect(actions).toEqual(['attack 1', 'take 2568 at tick 2', 'return', 'attack 2']);
        expect(bot.kills()).toBe(1);
        expect(equipped).toBe(remaining + arrows.count);
    } finally {
        bot.disposeSubscriptions();
        for (const restore of restores.reverse()) restore();
    }
});

test.each([
    { label: 'rearms a dragon dagger after its first special lands', style: 'melee', weapon: 'Dragon dagger(p)', energy: 250, buttons: [0, 1] },
    { label: 'uses regenerated shortbow energy during the same fight', style: 'range', weapon: 'Magic shortbow', energy: 349, buttons: [1] },
    { label: 'saves shortbow energy with one arrow left', style: 'range', weapon: 'Magic shortbow', energy: 350, arrows: 1, buttons: [] },
    { label: 'disarms a shortbow with one arrow left and fires normally', style: 'range', weapon: 'Magic shortbow', energy: 350, arrows: 1, armed: true, buttons: [0] },
    { label: 'attacks normally with a rune scimitar', style: 'melee', weapon: 'Rune scimitar', energy: 1000, buttons: [] },
    { label: 'respects the special attack toggle', style: 'melee', weapon: 'Dragon dagger(p)', energy: 1000, enabled: false, buttons: [] },
    { label: 'leaves specials alone during magic training', style: 'mage', weapon: 'Dragon dagger(p)', energy: 1000, buttons: [] }
])('$label', async scenario => {
    const { style, weapon, energy, buttons } = scenario;
    const bot = new Fighter();
    const tile = style === 'melee' ? DEFAULT_MELEE_TILE : DEFAULT_SAFESPOT;
    const target = giant(1, tile.x + 1, tile.z);
    let tick = 0;
    let armed = scenario.armed ?? false;
    const clicks: number[] = [];
    const attacks: number[] = [];
    const worn = (slot: number, name: string, count: number) => ({ id: slot, name, count, slot, comId: 1, ops: [] });
    const restores = [
        stubProps(reader, {
            selfSlot: () => 0, chatContinueComId: () => -1, inventorySize: () => 28,
            inventory: () => [worn(0, 'Lobster', 1), worn(1, 'Mind rune', 20), worn(2, 'Air rune', 20)],
            equipment: () => [worn(3, weapon, 1), worn(13, 'Iron arrow', scenario.arrows ?? 10)],
            varp: id => id === 301 ? Number(armed) : id === 300 ? (tick ? 350 : energy) : 0,
            sideTabInterface: () => style === 'range' ? 1764 : 2276,
            npcs: () => [target], groundItems: () => [], toLocal: (x, z) => ({ lx: x, lz: z })
        }),
        stubProps(Game, { ingame: () => true, tile: () => tile }),
        stubProps(Quests, { status: () => 'complete' }),
        stubProps(Skills, { xp: () => 0, level: () => 99, effective: () => 99, hpFraction: () => 1 }),
        stubProps(actions, { ifButton: () => { armed = !armed; clicks.push(tick); return true; } }),
        stubProps(Input, { interactNpc: index => { attacks.push(index); return true; } }),
        stubProps(Execution, {
            delayUntil: async check => check(),
            delayUntilTicks: async check => check(),
            delayTicks: async () => {
                if (++tick === 1) armed = false;
                if (tick === 3) bot.died = true;
            }
        })
    ];
    bot.settings = new SettingsBag({ combatStyle: style, useSpecial: scenario.enabled, bow: weapon });
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        await bot.registered.find(task => task.constructor.name === 'Fight')!.execute();
        expect(clicks).toEqual(buttons);
        expect(attacks).toEqual([target.index]);
    } finally {
        bot.disposeSubscriptions();
        for (const restore of restores.reverse()) restore();
    }
});

test('a ranged fighter at 2568,9892 switches off an unresponsive giant without counting a kill', async () => {
    const bot = new Fighter();
    const attacks: number[] = [];
    const targets = [giant(1, 2568, 9889), giant(2, 2565, 9887)];
    let now = 0;
    const restores = [
        stubProps(reader, {
            selfSlot: () => 0, chatContinueComId: () => -1, inventorySize: () => 28,
            inventory: () => [{ id: 379, name: 'Lobster', count: 1, slot: 0, comId: 1, ops: ['Eat'] }],
            equipment: () => [{ id: 892, name: 'Rune arrow', count: 1996, slot: 13, comId: 1, ops: [] }],
            npcs: () => targets, groundItems: () => []
        }),
        stubProps(Game, { ingame: () => true, tile: () => DEFAULT_SAFESPOT }),
        stubProps(Quests, { status: () => 'complete' }),
        stubProps(Skills, { xp: () => 0, level: () => 99, effective: () => 99, hpFraction: () => 1 }),
        stubProps(performance, { now: () => now }),
        stubProps(Input, { interactNpc: index => {
            attacks.push(index);
            if (index === 2 || attacks.length > 6) bot.died = true;
            return true;
        } }),
        stubProps(Execution, { delayUntil: async check => check(), delayTicks: async () => { now += 600; } })
    ];
    bot.settings = new SettingsBag({ combatStyle: 'range', bow: 'Magic shortbow', ammo: 'Rune arrow', useSpecial: false });
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        await bot.registered.find(task => task.constructor.name === 'Fight')!.execute();
        expect(attacks[0]).toBe(1);
        expect(attacks).toContain(2);
        expect(bot.kills()).toBe(0);
    } finally {
        bot.disposeSubscriptions();
        for (const restore of restores.reverse()) restore();
    }
});
