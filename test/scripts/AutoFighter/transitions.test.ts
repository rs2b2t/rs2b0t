import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type NpcSnapshot, type GroundItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { ClueExecutor } from '#/bot/api/ai/clues/ClueExecutor.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { ARDOUGNE_WEST } from '#/bot/api/bank/BankLocations.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Special } from '#/bot/api/combat/Special.js';
import { Input } from '#/bot/input/Input.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import Tile from '#/bot/geometry/Tile.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { COMBAT_CAMPS } from '#/bot/scripts/AccountLeveler/combatCamps.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import AutoFighter from '#/bot/scripts/AutoFighter/AutoFighter.js';

let bot: AutoFighter;
afterEach(() => { bot?.disposeSubscriptions(); mock.restore(); });
const guard = (index = 2): NpcSnapshot => ({ index, faceEntity: -1, inCombat: false, anim: -1, id: 9, name: 'Guard', level: 21, size: 1,
    tile: { x: 3201, z: 3200, level: 0 }, distance: 1, ops: ['Attack'], health: 10, totalHealth: 20 });

function combatScene() {
    const state = { npcs: [guard()], ground: [] as GroundItemSnapshot[], combat: false, now: 10000, event: false, health: 100 };
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue({ x: 3200, z: 3200, level: 0 });
    spyOn(Game, 'inCombat').mockImplementation(() => state.combat);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Skills, 'level').mockReturnValue(100);
    spyOn(Skills, 'effective').mockImplementation(() => state.health);
    spyOn(Skills, 'hpFraction').mockImplementation(() => state.health / 100);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(2);
    spyOn(reader, 'npcs').mockImplementation(() => state.npcs);
    spyOn(reader, 'groundItems').mockImplementation(() => state.ground);
    spyOn(reader, 'inventory').mockReturnValue([]);
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'players').mockReturnValue([]);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    const pending = spyOn(EventSignal, 'pending').mockImplementation(() => state.event);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    spyOn(Reachability, 'walkable').mockReturnValue(true);
    spyOn(Date, 'now').mockImplementation(() => state.now);
    const delays: number[] = [];
    const delay = spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { delays.push(ticks); });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        if (!condition()) state.npcs = [];
        return condition();
    });
    const attack = spyOn(Reach, 'entityOp').mockImplementation(async () => {
        state.combat = true;
        state.npcs[0].health = 0;
        state.ground = [{ id: 995, name: 'Coins', count: 10, ops: ['Take'], tile: guard().tile, distance: 1 }];
        return 'done';
    });
    return { state, attack, delay, delays, pending };
}

async function scenario(useSpecial = false, combatStyle = 'melee') {
    const { state, attack, delay, delays } = combatScene();
    bot = new AutoFighter();
    bot.bindLog(() => {});
    if (combatStyle === 'range') bot.bindFinish(() => {});
    bot.settings = new SettingsBag({ target: 'Guard', loot: ['Coins'], foodWithdraw: 0, solveClues: false, useSpecial, combatStyle, ammoWithdraw: 300 });
    await bot.onStart();
    const fight = bot['tasks'].find(task => task.constructor.name === 'Fight')!;
    const loot = bot['tasks'].find(task => task.constructor.name === 'LootDrops')!;
    return { state, fight, loot, delays, delay, attack };
}

test('an occupied target is visible in the diagnostics while the fighter waits', async () => {
    const { state, fight } = await scenario();
    state.npcs[0].faceEntity = 32770;
    expect(fight.validate()).toBe(false);
    expect(bot.stallDetails()).toContain('waiting for Guard');
    expect(bot.stallDetails()).toContain('targets another player');
    state.npcs = [];
    expect(bot.stallDetails()).toContain('no matching NPC loaded');
});

test.each([true, false])('a skipped attack records whether it was dispatched (%p)', async dispatched => {
    const { fight, attack, state } = await scenario();
    attack.mockRestore();
    spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    spyOn(Npc.prototype, 'interact').mockReturnValue(dispatched);
    await fight.execute();
    expect(fight.validate()).toBe(false);
    expect(bot.stallDetails()).toContain('temporarily skipped');
    expect(bot.stallDetails()).toContain(dispatched ? 'attack unconfirmed' : 'attack dispatch failed');
    state.now += 31000;
    expect(fight.validate()).toBe(true);
});

async function barbarianScene() {
    const { state, attack, pending } = combatScene();
    const camp = COMBAT_CAMPS.find(c => c.id === 'barbarian-women')!;
    spyOn(Game, 'tile').mockReturnValue(new Tile(camp.x, camp.z));
    state.npcs = [{ ...guard(), id: 17, name: camp.target, distance: 2, tile: { x: 3079, z: 3421, level: 0 } }];
    bot = new AutoFighter();
    bot.bindLog(() => {});
    bot.settings = new SettingsBag({ target: camp.target, food: 'Trout', panicHp: 15, solveClues: false });
    await bot.onStart();
    attack.mockRestore();
    const click = spyOn(Input, 'interactNpc').mockReturnValue(true);
    return { state, camp, fight: bot['fight'], click, pending };
}

test.each(['Eat food', 'Panic retreat'])('an unconfirmed attack yields to %s before timing out', async task => {
    const { state, fight, click } = await barbarianScene();
    spyOn(Skills, 'level').mockReturnValue(20);
    spyOn(Skills, 'hpFraction').mockImplementation(() => state.health / 20);
    state.health = task === 'Eat food' ? 15 : 4;
    if (task === 'Eat food') spyOn(reader, 'inventory').mockReturnValue([{ id: 333, name: 'Trout', count: 1, slot: 0, comId: 3214, ops: ['Eat'] }]);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        state.health -= 2;
        expect(condition()).toBe(true);
        return true;
    });
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(click).toHaveBeenCalledTimes(1);
    expect(bot.stallDetails()).not.toContain('attack unconfirmed');
    expect(bot['tasks'].find(t => t.label === task)!.validate()).toBe(true);
    state.health = 20;
    expect(fight.validate()).toBe(true);
});

test.each(['before dispatch', 'during confirmation'])('a strange plant evade %s releases the attack without skipping the target', async timing => {
    const { state, camp, fight, click, pending } = await barbarianScene();
    pending.mockRestore();
    spyOn(reader, 'takingDamage').mockReturnValue(true);
    const evade = () => {
        state.npcs.push({ ...guard(3), id: 408, name: 'Strange plant', faceEntity: 32769, tile: new Tile(camp.x + 1, camp.z) });
        expect(RandomEvents.detect()).toEqual({ kind: 'evade', name: 'strange plant' });
        RandomEvents.handling = true;
    };
    let yielded = false;
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        if (timing === 'during confirmation') evade();
        yielded = condition();
        return yielded;
    });
    try {
        expect(fight.validate()).toBe(true);
        if (timing === 'before dispatch') evade();
        await fight.execute();
        expect(click).toHaveBeenCalledTimes(timing === 'before dispatch' ? 0 : 1);
        expect(bot.stallDetails()).not.toContain('attack unconfirmed');
        if (timing === 'during confirmation') expect(yielded).toBe(true);
    } finally {
        RandomEvents.handling = false;
    }
    state.npcs.pop();
    expect(fight.validate()).toBe(true);
});

test('a confirmed kill releases available loot without waiting for the lingering combat indicator', async () => {
    const { state, fight, loot, delays } = await scenario();
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(state.combat).toBe(true);
    expect(loot.validate()).toBe(true);
    expect(delays).toEqual([]);
});

test('a living replacement attacker prevents looting after the previous kill', async () => {
    const { state, fight, loot } = await scenario();
    await fight.execute();
    state.npcs = [{ ...guard(3), faceEntity: 32769, inCombat: true }];
    expect(loot.validate()).toBe(false);
});

test('the next idle target can be attacked after a confirmed kill with no selected loot', async () => {
    const { state, fight, loot } = await scenario();
    await fight.execute();
    state.ground = [];
    state.npcs = [guard(3)];
    expect(loot.validate()).toBe(false);
    expect(fight.validate()).toBe(true);
});

test.each([0, 6600])('a lingering combat bar and facing an idle replacement do not delay Attack after %i ms', async waitForSpawn => {
    const { state, fight, attack } = await scenario();
    await fight.execute();
    state.ground = [];
    state.now += waitForSpawn;
    state.npcs = [guard(3)];
    spyOn(reader, 'selfFaceEntity').mockReturnValue(3);
    attack.mockRestore();
    const click = spyOn(Input, 'interactNpc').mockImplementation(() => {
        state.npcs[0].health = 0;
        return true;
    });
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(click.mock.calls.map(([index]) => index)).toEqual([3]);
});

test('despawn during attack confirmation releases the next target on the same update', async () => {
    const { state, fight, attack } = await scenario();
    attack.mockRestore();
    const click = spyOn(Input, 'interactNpc').mockImplementation(index => {
        state.npcs = index === 2 ? [guard(3)] : [];
        state.combat = true;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        expect(condition()).toBe(true);
        return true;
    });
    for (let kill = 0; kill < 2; kill++) {
        expect(fight.validate()).toBe(true);
        await fight.execute();
    }
    expect(click.mock.calls.map(([index]) => index)).toEqual([2, 3]);
    expect(bot['kills']).toBe(2);
});

async function rangedGuard(arrows: number) {
    const { state, attack } = await scenario(false, 'range');
    bot.noteSupplyEmpty(true);
    state.npcs[0].health = 0;
    return { state, attack, ...rangedGear(arrows) };
}

function rangedGear(arrows: number) {
    const quiver = { id: 882, name: 'Bronze arrow', slot: 13, count: arrows, comId: 1, ops: [] };
    const pack = [{ ...quiver, slot: 0, count: 30, comId: 3214, ops: ['Wield'] }];
    spyOn(reader, 'equipment').mockReturnValue([quiver]);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Game, 'combatMode').mockReturnValue(1);
    const wield = spyOn(Input, 'heldOp').mockImplementation(() => {
        quiver.count += pack.pop()!.count;
        return true;
    });
    return { wield, quiver };
}

test.each([4, 5])('Ardougne herb runs reserve three lobsters for the walk back (started with %i)', async count => {
    const { state, attack } = combatScene();
    const leveler = new AccountLeveler();
    leveler.bindLog(() => {});
    bot = new AutoFighter();
    const travel = new Tile(2553, 3405);
    const plan = {
        id: 'ardougne-moss-giants', label: 'Moss giant at ardougne moss giants', objective: 'herblore', script: 'AutoFighter',
        travel, combat: true, food: 'Lobster', output: { item: '#199', count: 14 }, needs: [{ item: 'Lobster', count: 24, carry: 12 }],
        settings: { target: 'Moss giant', spot: 'Custom coordinates', coordinates: travel, food: 'Lobster', foodWithdraw: 12, solveClues: false }
    };
    const pack = Array.from({ length: count }, (_, slot) => ({ id: 379, name: 'Lobster', slot, count: 1, comId: 3214, ops: ['Eat'] }));
    state.health = 21;
    state.npcs = [{ ...guard(), id: 112, name: 'Moss giant', tile: new Tile(2554, 3405) }];
    spyOn(Game, 'tile').mockReturnValue(travel);
    spyOn(Game, 'hasCombatStyle').mockReturnValue(true);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Skills, 'level').mockReturnValue(35);
    spyOn(Skills, 'hpFraction').mockImplementation(() => state.health / 35);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(InvItem.prototype, 'interact').mockImplementation(op => {
        if (op !== 'Eat') return false;
        pack.shift();
        state.health += 12;
        return true;
    });
    try {
        leveler['session'].start(plan, state.now);
        leveler['phase'] = 'train';
        await leveler['activity'].start({ name: plan.script, description: '', create: () => bot }, plan.settings);
        await leveler.loop();
        expect(pack).toHaveLength(count - 1);
        expect(attack).toHaveBeenCalledTimes(count === 4 ? 0 : 1);
        if (count === 4) {
            await leveler.loop();
            expect(String(leveler['phase'])).toBe('bank');
            expect(leveler['retry']).toBe(plan);
        }
    } finally { leveler.onStop(); }
});

test('the leveler resumes attacking a Brimhaven pirate after a shot drops the quiver below 75', async () => {
    const { state, attack, delay } = combatScene();
    const { quiver, wield } = rangedGear(75);
    const leveler = new AccountLeveler();
    leveler.bindLog(() => {});
    bot = new AutoFighter();
    const plan = {
        id: 'brimhaven-pirates', label: 'Pirate at brimhaven pirates', objective: 'ranged', script: 'AutoFighter', combat: true,
        settings: { target: 'Pirate', spot: 'Custom coordinates', coordinates: new Tile(2795, 3163), leashRadius: 12,
            combatStyle: 'range', ammo: 'Bronze arrow', ammoWithdraw: 300, foodWithdraw: 0, solveClues: false },
        needs: [{ item: 'Bronze arrow', count: 300, minimum: 1, equip: true }]
    };
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Game, 'tile').mockReturnValue({ x: 2804, z: 3164, level: 0 });
    const pirate = { ...guard(), id: 183, name: 'Pirate', tile: { x: 2803, z: 3164, level: 0 } };
    state.npcs = [pirate];
    attack.mockImplementation(async () => {
        if (!state.combat) quiver.count--;
        state.combat = true;
        pirate.inCombat = true;
        pirate.faceEntity = 32769;
        return 'done';
    });
    const resume = spyOn(Input, 'interactNpc').mockReturnValue(true);
    delay.mockImplementation(async () => { pirate.health = 0; });
    const tick = BotHost.tickCount;
    try {
        leveler['session'].start(plan, state.now);
        leveler['phase'] = 'train';
        await leveler['activity'].start({ name: plan.script, description: '', create: () => bot }, plan.settings);
        const deadline = state.now + 181000;
        while (state.now < deadline && pirate.health > 0 && leveler['phase'] === 'train') {
            await leveler.loop();
            state.now += 600;
            BotHost.tickCount++;
        }
        expect(leveler['lastFailure']).toBeUndefined();
        expect(wield).toHaveBeenCalledTimes(1);
        expect(quiver.count).toBe(104);
        expect(resume.mock.calls.map(([index]) => index)).toEqual([pirate.index]);
        expect(bot['kills']).toBe(1);
    } finally {
        BotHost.tickCount = tick;
        leveler.onStop();
    }
});

test('a partial quiver takes recovered arrows while waiting for the next Guard', async () => {
    const { state, attack, wield, quiver } = await rangedGuard(21);
    await bot.loop();
    expect(wield.mock.calls).toEqual([[882, 0, 3214, 1]]);
    expect(quiver.count).toBe(51);
    expect(attack).not.toHaveBeenCalled();
    state.npcs = [guard(3)];
    await bot.loop();
    expect(bot['kills']).toBe(1);
});

test.each([false, true])('a failed top-up lets the next Guard fight proceed (dispatched: %p)', async sent => {
    const { state, wield } = await rangedGuard(21);
    wield.mockReturnValue(sent);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    await bot.loop();
    state.now += 600;
    state.npcs = [guard(3)];
    await bot.loop();
    expect(wield).toHaveBeenCalledTimes(1);
    expect(bot['kills']).toBe(1);
});

test('a quiver at the refill threshold leaves recovered arrows in the pack', async () => {
    const { wield } = await rangedGuard(75);
    await bot.loop();
    expect(wield).not.toHaveBeenCalled();
});

test('a dead NPC still on screen cannot be selected for another attack', async () => {
    const { state, fight } = await scenario();
    state.npcs[0].health = 0;
    expect(fight.validate()).toBe(false);
});

test('combat without a confirmed kill still blocks loot', async () => {
    const { state, loot } = await scenario();
    state.combat = true;
    state.ground = [{ id: 995, name: 'Coins', count: 10, ops: ['Take'], tile: guard().tile, distance: 1 }];
    expect(loot.validate()).toBe(false);
});

test('visible loot releases a dying NPC without waiting for its model to disappear', async () => {
    const { state, fight, loot } = await scenario();
    const wait = spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
        expect(condition()).toBe(true);
        return true;
    });
    wait.mockClear();
    await fight.execute();
    expect(state.npcs[0].health).toBe(0);
    expect(wait).not.toHaveBeenCalled();
    expect(loot.validate()).toBe(true);
});

test('another player targeting us preserves the combat gate after a kill', async () => {
    const { fight, loot } = await scenario();
    await fight.execute();
    spyOn(reader, 'players').mockReturnValue([{ index: 4, name: 'Attacker', inCombat: true, tile: { x: 3201, z: 3200, level: 0 }, distance: 1, combatLevel: 100, faceEntity: 32769 }]);
    expect(loot.validate()).toBe(false);
});

test('a new fight closes the post-kill exception before another attack', async () => {
    const { state, fight, loot } = await scenario();
    await fight.execute();
    state.npcs = [guard(3)];
    bot.beginFight();
    expect(loot.validate()).toBe(false);
});

test('a kill during potion sipping still releases loot on the next task pass', async () => {
    const { state, fight, loot, attack } = await scenario();
    attack.mockImplementation(async () => { state.combat = true; return 'done'; });
    spyOn(bot, 'sipPotions').mockImplementation(async () => {
        state.npcs[0].health = 0;
        state.ground = [{ id: 995, name: 'Coins', count: 10, ops: ['Take'], tile: guard().tile, distance: 1 }];
        return true;
    });
    await fight.execute();
    expect(loot.validate()).toBe(true);
    expect(loot.validate()).toBe(true);
    expect(bot['kills']).toBe(1);
});

test('a kill after yielding to eat still releases loot once the target disappears', async () => {
    const { state, fight, loot, attack } = await scenario();
    attack.mockImplementation(async () => { state.combat = true; state.health = 10; return 'done'; });
    await fight.execute();
    state.health = 100;
    state.npcs = [];
    state.ground = [{ id: 995, name: 'Coins', count: 10, ops: ['Take'], tile: guard().tile, distance: 1 }];
    expect(loot.validate()).toBe(true);
});

test('auto-retaliation kills release loot even when the attack task did not start the fight', async () => {
    const { state, loot } = await scenario();
    state.combat = true;
    state.npcs[0].faceEntity = 32769;
    state.npcs[0].inCombat = true;
    expect(loot.validate()).toBe(false);
    state.npcs[0].health = 0;
    state.ground = [{ id: 995, name: 'Coins', count: 10, ops: ['Take'], tile: guard().tile, distance: 1 }];
    expect(loot.validate()).toBe(true);
    expect(bot['kills']).toBe(1);
});

test('the lingering combat flag cannot suppress the actual attack on the next target', async () => {
    const { Input } = await import('#/bot/input/Input.js');
    const { state, fight, attack, delay } = await scenario();
    await fight.execute();
    state.npcs = [guard(3)];
    state.ground = [];
    attack.mockRestore();
    const clicks: number[] = [];
    spyOn(Input, 'interactNpc').mockImplementation(index => {
        clicks.push(index);
        state.npcs[0].faceEntity = 32769;
        state.npcs[0].inCombat = true;
        state.event = true;
        return true;
    });
    delay.mockImplementation(async () => { state.event = true; });
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(clicks).toEqual([3]);
});

test('a dead target with no visible drop releases the next living target immediately', async () => {
    const { state, fight, attack } = await scenario();
    attack.mockImplementation(async () => { state.combat = true; state.npcs[0].health = 0; return 'done'; });
    const wait = spyOn(Execution, 'delayUntil').mockResolvedValue(false);
    wait.mockClear();
    await fight.execute();
    expect(wait).not.toHaveBeenCalled();
    state.npcs.push(guard(3));
    expect(fight.validate()).toBe(true);
});

test('a one-hit kill finishes attack confirmation even when the NPC never retaliates', async () => {
    const { Input } = await import('#/bot/input/Input.js');
    const { state, fight, attack, delays } = await scenario();
    attack.mockRestore();
    spyOn(Input, 'interactNpc').mockImplementation(() => {
        state.combat = true;
        state.npcs[0].health = 0;
        state.npcs[0].inCombat = true;
        return true;
    });
    await fight.execute();
    expect(bot['kills']).toBe(1);
    expect(delays).toEqual([]);
});

test('the task runner schedules the next decision on the next frame after a kill', async () => {
    await scenario();
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Game, 'hasCombatStyle').mockReturnValue(true);
    expect(await bot.loop()).toBe(0);
    expect(bot['kills']).toBe(1);
});

test('stall recovery sends Attack even when the NPC is already attacking us', async () => {
    const { Input } = await import('#/bot/input/Input.js');
    const { state, fight, attack, delay } = await scenario();
    bot.resumeAttack = false;
    state.combat = true;
    state.npcs[0].faceEntity = 32769;
    state.npcs[0].inCombat = true;
    state.now += 121_000;
    attack.mockRestore();
    const clicks: number[] = [];
    spyOn(Input, 'interactNpc').mockImplementation(index => { clicks.push(index); return true; });
    delay.mockImplementation(async () => { state.event = true; });
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(clicks).toEqual([2]);
});

test('ongoing retaliation XP prevents a false stall recovery', async () => {
    const { state, fight } = await scenario();
    bot.resumeAttack = false;
    state.combat = true;
    state.npcs[0].faceEntity = 32769;
    state.npcs[0].inCombat = true;
    state.now += 121_000;
    spyOn(Skills, 'xp').mockReturnValue(20);
    expect(fight.validate()).toBe(false);
});

test.each([true, false])('after two kills the next aggressor gets Attack immediately (first click accepted: %s)', async accepted => {
    const { state, fight, attack, delay } = await scenario();
    for (const index of [2, 3]) {
        state.npcs = [guard(index)];
        expect(fight.validate()).toBe(true);
        await fight.execute();
        state.ground = [];
    }
    state.npcs = [{ ...guard(4), faceEntity: 32769, inCombat: true }];
    attack.mockRestore();
    const started = state.now;
    const clicks: number[] = [];
    spyOn(Input, 'interactNpc').mockImplementation(index => {
        expect(index).toBe(4);
        clicks.push(state.now - started);
        if (accepted || clicks.length === 2) spyOn(reader, 'selfFaceEntity').mockReturnValue(index);
        return true;
    });
    delay.mockImplementation(async () => {
        state.now += 600;
        if (state.now - started >= 3000) state.event = true;
    });
    await fight.execute();
    expect(clicks).toEqual(accepted ? [0] : [0, 600]);
    expect(fight.validate()).toBe(false);
});

test('a fresh run takes over an existing fight without waiting for stall recovery', async () => {
    const { Input } = await import('#/bot/input/Input.js');
    const { state, fight, attack, delay } = await scenario();
    state.combat = true;
    state.npcs[0].faceEntity = 32769;
    state.npcs[0].inCombat = true;
    attack.mockRestore();
    const clicks: number[] = [];
    spyOn(Input, 'interactNpc').mockImplementation(index => { clicks.push(index); return true; });
    delay.mockImplementation(async () => { state.event = true; });
    expect(fight.validate()).toBe(true);
    await fight.execute();
    expect(clicks).toEqual([2]);
    state.event = false;
    expect(fight.validate()).toBe(false);
});

test.each([true, false])('attacks the next aggressive NPC immediately with a Dragon longsword (already armed: %s)', async alreadyArmed => {
    const { state, fight, attack, delay } = await scenario(true);
    await fight.execute();
    state.ground = [];
    state.npcs = [{ ...guard(3), faceEntity: 32769, inCombat: true }];
    attack.mockRestore();
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Game, 'hasCombatStyle').mockReturnValue(true);
    spyOn(Special, 'wielded').mockReturnValue('Dragon longsword');
    spyOn(Special, 'energy').mockReturnValue(300);
    let armed = alreadyArmed;
    spyOn(Special, 'armed').mockImplementation(() => armed);
    const actions: string[] = [];
    spyOn(Special, 'arm').mockImplementation(async () => { actions.push('arm'); armed = true; return true; });
    spyOn(Input, 'interactNpc').mockImplementation(index => { actions.push('attack ' + index); return true; });
    delay.mockImplementation(async () => { state.event = true; });
    await bot.loop();
    expect(actions).toEqual(alreadyArmed ? ['attack 3'] : ['attack 3', 'arm']);
});

test('a kill during special confirmation hands the armed attack to the next aggressor', async () => {
    const { state, fight, attack } = await scenario(true);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Game, 'hasCombatStyle').mockReturnValue(true);
    spyOn(Special, 'wielded').mockReturnValue('Dragon longsword');
    spyOn(Special, 'energy').mockReturnValue(250);
    let armed = false;
    spyOn(Special, 'armed').mockImplementation(() => armed);
    const arm = spyOn(Special, 'arm').mockImplementation(async () => {
        armed = true;
        state.npcs = [{ ...guard(3), faceEntity: 32769, inCombat: true }];
        return true;
    });
    attack.mockImplementation(async () => {
        state.combat = true;
        state.npcs[0].faceEntity = 32769;
        state.npcs[0].inCombat = true;
        return 'done';
    });
    await fight.execute();
    expect(bot['kills']).toBe(1);
    attack.mockRestore();
    const click = spyOn(Input, 'interactNpc').mockImplementation(() => { state.event = true; return true; });
    await bot.loop();
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.calls[0][0]).toBe(3);
    expect(arm).toHaveBeenCalledTimes(1);
});

const falador = { id: 'falador-south-guards', target: 'Guard', travel: new Tile(3006, 3322), x: 3006, z: 3321 };
test.each([
    ...['empty', 'respawn', 'fighting', 'short wait'].map(mode => ({ ...falador, mode })),
    { mode: 'skipped', id: 'khazard-west-troopers', target: 'Khazard trooper', travel: new Tile(2512, 3237), x: 2509, z: 3234 },
    { mode: 'skipped', id: 'wilderness-skeletons', target: 'Skeleton', travel: new Tile(3106, 3548), x: 3099, z: 3558 },
    { mode: 'skipped', id: 'edgeville-guards', target: 'Guard', travel: new Tile(3112, 3515), x: 3113, z: 3515 },
    { mode: 'skipped', id: 'varrock-west-guards', target: 'Guard', travel: new Tile(3175, 3427), x: 3172, z: 3429 },
    { mode: 'empty', id: 'crandor-moss-giants', target: 'Moss giant', travel: new Tile(2831, 3244), x: 2832, z: 3243 }
])('the leveler checks $id before switching camps ($mode)', async ({ id, target, travel, x, z, mode }) => {
    const { state, attack } = combatScene();
    const ranged = id === falador.id;
    if (ranged) rangedGear(33);
    const leveler = new AccountLeveler();
    leveler.bindLog(() => {});
    bot = new AutoFighter();
    bot.bindLog(message => leveler['setDetail'](`[AutoFighter] ${message}`));
    bot.bindFinish(() => {});
    const leashRadius = COMBAT_CAMPS.find(camp => camp.id === id)?.leashRadius ?? 12;
    const plan = { id, label: `${target} at ${id.replaceAll('-', ' ')}`, objective: ranged ? 'ranged' : 'attack', script: 'AutoFighter',
        travel, combat: true, settings: { target, coordinates: travel, leashRadius, combatStyle: ranged ? 'range' : 'melee' }, needs: [] };
    const tile = { x, z, level: 0 };
    bot.settings = new SettingsBag({ ...plan.settings, spot: 'Custom coordinates', foodWithdraw: 0, solveClues: false });
    await bot.onStart();
    bot.noteSupplyEmpty(true);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue([]);
    state.npcs = [{ ...guard(3149), name: target, health: mode === 'respawn' || mode === 'skipped' ? 10 : 0, tile: { ...tile, x: x + 1 } }];
    state.combat = mode === 'fighting';
    leveler['snapshot'] = () => ({
        levels: { attack: 60, strength: 60, ranged: 60, defence: 60, hitpoints: 60, prayer: 50 }, stock: { coins: 100000 },
        quests: { 'Dragon Slayer': true }, target: 70, wilderness: true, now: state.now, bankReady: false
    });
    const walk = spyOn(leveler['supplies'], 'walk').mockResolvedValue(true);
    spyOn(leveler['supplies'], 'held').mockImplementation(name => name === 'Coins' ? 200 : 0);
    spyOn(ScriptRegistry, 'get').mockReturnValue({ name: 'AutoFighter', description: '', create: () => new AutoFighter() });
    spyOn(leveler['activity'], 'start').mockResolvedValue();
    const tick = BotHost.tickCount;
    try {
        leveler['session'].start(plan, state.now);
        leveler['phase'] = 'train';
        leveler['activity'].child = bot;
        leveler['observe']();
        if (mode === 'skipped') {
            spyOn(Game, 'hasCombatStyle').mockReturnValue(true);
            attack.mockResolvedValue('retry');
            const start = state.now;
            while (state.now - start < 181000 && leveler['phase'] === 'train' && leveler['session'].plan === plan) {
                state.now += 600;
                BotHost.tickCount++;
                await leveler.loop();
            }
            expect(leveler['lastFailure']).toBeUndefined();
            expect(attack.mock.calls.length).toBeGreaterThan(1);
            expect(state.now - start).toBeGreaterThan(90000);
            expect(state.now - start).toBeLessThanOrEqual(120000);
        } else {
            state.now += mode === 'short wait' ? 31000 : 120000;
            await leveler.loop();
            expect(leveler['lastFailure']).toBeUndefined();
        }
        if (id === 'wilderness-skeletons') {
            expect(walk).not.toHaveBeenCalled();
            expect(String(leveler['phase'])).toBe('bank');
            expect(leveler['session'].memory.cooldowns[id]).toBeGreaterThan(state.now);
        } else if (mode === 'empty' || mode === 'skipped') {
            expect(walk).toHaveBeenCalledTimes(1);
            expect(leveler['session'].plan?.id).not.toBe(plan.id);
            expect(leveler['session'].plan?.settings.target).toBe(target);
            expect(leveler['session'].memory.cooldowns[plan.id]).toBeGreaterThan(state.now);
        } else {
            expect(walk).not.toHaveBeenCalled();
            expect(leveler['session'].plan).toBe(plan);
            if (mode === 'respawn') expect(attack).toHaveBeenCalled();
        }
    } finally {
        BotHost.tickCount = tick;
        leveler.onStop();
    }
});

test('the Guard dog key fight yields to panic retreat before running out of HP', async () => {
    const { state, delay } = combatScene();
    const tile = new Tile(2624, 3319);
    spyOn(Game, 'tile').mockReturnValue(tile);
    spyOn(reader, 'worldTile').mockReturnValue(tile);
    spyOn(reader, 'countDialogOpen').mockReturnValue(false);
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Bank, 'openNearest').mockResolvedValue(false);
    const { quiver } = rangedGear(16);
    spyOn(reader, 'equipment').mockReturnValue([quiver, { ...quiver, slot: 9, id: 1065, name: 'Dragon vambraces', count: 1 }]);
    spyOn(reader, 'inventory').mockReturnValue([
        { id: 2833, name: 'Clue scroll', slot: 2, count: 1, comId: 3214, ops: ['Read'] },
        { id: 857, name: 'Yew shortbow', slot: 7, count: 1, comId: 3214, ops: ['Wield'] }
    ]);
    state.npcs = [{ ...guard(), name: 'Guard dog', id: 99, tile: new Tile(2625, 3319) }];
    spyOn(Input, 'interactNpc').mockImplementation(() => {
        state.combat = true;
        return true;
    });
    spyOn(Skills, 'level').mockReturnValue(40);
    spyOn(Skills, 'hpFraction').mockImplementation(() => state.health / 40);
    state.health = 8;
    let ticks = 0;
    delay.mockImplementation(async () => {
        state.now += 600;
        if (state.combat && ++ticks % 4 === 0) state.health -= 4;
        if (state.health <= 0) {
            state.combat = false;
            state.event = true;
        }
    });
    bot = new AutoFighter();
    bot.bindLog(() => {});
    bot.bindFinish(() => {});
    bot.settings = new SettingsBag({ target: 'Guard', combatStyle: 'range', solveClues: true, foodWithdraw: 12, panicHp: 15 });
    await bot.onStart();
    spyOn(bot, 'bankForTrip').mockResolvedValue(ARDOUGNE_WEST);
    const clue = bot['solveClue']!;
    clue['bankedThisSolve'] = true;
    clue['triedFoodRestock'] = true;
    try {
        await clue.execute();
        expect(state.health).toBe(4);
        await bot.loop();
        expect(walk.mock.calls.map(([dest]) => dest)).toEqual([tile, ARDOUGNE_WEST.tile]);
        expect(ClueExecutor.current?.clueId).toBe(2833);
        expect(clue.validate()).toBe(true);
    } finally {
        ClueExecutor.resetSession();
    }
});

test('food notes cannot suppress panic retreat or be selected for eating', async () => {
    const { state } = await scenario();
    state.health = 1;
    spyOn(reader, 'inventory').mockReturnValue([{ id: 334, name: 'Trout', count: 500, noted: true, slot: 0, comId: 3214, ops: ['Drop'] }]);
    expect(bot['tasks'].find(task => task.constructor.name === 'PanicRetreat')!.validate()).toBe(true);
});
