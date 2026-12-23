import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { paintState } from '#/bot/paint/paintLogic.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Npc } from '#/bot/api/npcs/Npcs.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import { builtins } from '#/bot/scripts/builtins.js';
import { recorder, spills } from '../fixtures/script-paint.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

function script() {
    const meta = builtins.find(script => script.name === 'ArdyMassacre');
    if (!meta) throw new Error('ArdyMassacre missing from the built-in catalog');
    return meta;
}

test('ArdyMassacre exposes the drop table and selects rares, both key halves and clues', () => {
    const schema = script().settingsSchema!;
    expect(schema.loot.options).toEqual(expect.arrayContaining(['Bones', 'Blood rune', 'Herb', 'Steel sword', 'Iron bar', 'Coins']));
    expect(schema.loot.default).toEqual(expect.arrayContaining(['Clue scroll', 'Half of a key', 'Shield left half', 'Dragon spear', 'Rune spear']));
    expect(schema.loot.default).not.toContain('Coins');
    expect(schema.loot.default).not.toContain('Bones');
    expect(schema.solveClues.default).toBe(true);
});

const npc = (name: string, index: number, x: number, z: number): NpcSnapshot => ({
    index, name, id: index, faceEntity: -1, inCombat: false, anim: -1, level: 21, size: 1,
    tile: { x, z, level: 0 }, distance: index, ops: ['Attack'], health: 10, totalHealth: 20
});

test('ArdyMassacre randomly chooses available targets, preferring retaliation and pickpocket victims', async () => {
    const npcs = [npc('Hero', 1, 2660, 3309), npc('Knight of Ardougne', 2, 2669, 3298), npc('Paladin', 3, 2653, 3315),
        { ...npc('Guard', 4, 2661, 3309), chatMessage: "What do you think you're doing?" }, npc('Paladin', 5, 2581, 3299), npc('Man', 6, 2660, 3309),
        { ...npc('Guard', 7, 2661, 3309), inCombat: true, faceEntity: 32770 }];
    spyOn(reader, 'npcs').mockReturnValue(npcs);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2661, 3308));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const bot = new ArdyMassacre();
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        expect(bot.needsBankBeforeTravel()).toBe(true);
        expect(bot.potions.plans.map(plan => plan.potion.skill)).toEqual(['attack', 'strength']);
        const random = spyOn(Math, 'random');
        const choose = (roll: number) => {
            random.mockReturnValue(roll);
            return bot['fight'].findTarget()?.name;
        };
        expect([choose(0), choose(0.5), choose(0.99)]).toEqual(['Hero', 'Knight of Ardougne', 'Paladin']);
        const thief = { index: 3, name: null, tile: { x: 2654, z: 3315, level: 0 }, distance: 7, inCombat: false, combatLevel: 50, faceEntity: 3, anim: 881 };
        spyOn(reader, 'players').mockReturnValue([thief]);
        expect(choose(0)).toBe('Paladin');
        thief.faceEntity = -1;
        expect(choose(0)).toBe('Paladin');
        thief.anim = -1;
        expect(choose(0)).toBe('Hero');
        npcs[2].chatMessage = "What do you think you're doing?";
        expect(choose(0)).toBe('Paladin');
        npcs[2].faceEntity = 32771;
        expect(choose(0)).toBe('Hero');
        npcs[2].faceEntity = -1;
        expect(bot.chooseTarget(npcs.slice(0, 3).map(n => new Npc(n)), n => n.index !== 3)?.name).toBe('Hero');
        npcs[1].inCombat = true;
        npcs[1].faceEntity = 32769;
        expect(choose(0)).toBe('Knight of Ardougne');
        npcs.splice(0, 3);
        expect(choose(0)).toBeUndefined();
        npcs.push(npc('Hero', 8, 2647, 3306), npc('Hero', 9, 2630, 3288));
        expect(bot['fight'].findTarget()?.index).toBe(8);
    } finally { bot.disposeSubscriptions(); }
});

test('kit ranks owned melee equipment, honours unlocks and chooses the strongest food', async () => {
    const { selectKit } = await import('#/bot/scripts/ArdyMassacre/kit.js');
    const items = ['Rune scimitar', 'Dragon longsword', 'Rune platebody', 'Rune chainbody', 'Rune full helm',
        'Rune platelegs', 'Rune kiteshield', 'Amulet of strength', 'Ring of wealth', 'Climbing boots', 'Shark', 'Lobster'];
    const kit = selectKit(items, 70, 70, ['Lost City', 'Dragon Slayer']);
    expect(kit.food).toBe('Shark');
    expect(kit.gear).toEqual(expect.arrayContaining(['Dragon longsword', 'Rune platebody', 'Rune full helm', 'Rune platelegs',
        'Rune kiteshield', 'Amulet of strength', 'Ring of wealth', 'Climbing boots']));
    expect(selectKit(items, 70, 70, []).gear).toEqual(expect.arrayContaining(['Rune scimitar', 'Rune chainbody']));
    expect(selectKit(items, 40, 30, ['Lost City', 'Dragon Slayer']).gear).not.toContain('Rune platebody');
    expect(selectKit(['Rune scimitar'], 70, 70, []).food).toBeUndefined();
});

test('kit checks the actual quest names for dragon unlocks and includes the Dragonfire shield', async () => {
    const { selectKit } = await import('#/bot/scripts/ArdyMassacre/kit.js');
    const items = ['Dragon battleaxe', 'Rune scimitar', 'Dragon sq shield', 'Dragonfire shield', 'Cape of legends'];
    expect(selectKit(items, 70, 70, ["Hero's Quest", 'Legends Quest']).gear).toEqual(['Dragon battleaxe', 'Dragon sq shield', 'Cape of legends']);
    expect(selectKit(items, 70, 70, []).gear).toEqual(['Rune scimitar', 'Dragonfire shield']);
});

test('ArdyMassacre covers each ArdyThiever spot and excludes the castle side', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const bot = new ArdyMassacre();
    for (const [name, x, z] of [['Knight of Ardougne', 2632, 3306], ['Paladin', 2643, 3311], ['Hero', 2640, 3311]] as const) {
        expect(bot.inCamp(new Npc(npc(name, 1, x, z)))).toBe(true);
        expect(bot.inCamp(new Npc(npc(name, 1, x - 1, z)))).toBe(false);
        expect(bot.inCamp(new Npc(npc(name, 1, 2581, 3299)))).toBe(false);
    }
    expect(bot.inCamp(new Npc(npc('Guard', 32, 2661, 3309)))).toBe(false);
    expect(bot.canLoot(985, new Tile(2631, 3306))).toBe(false);
    expect(bot.canLoot(985, new Tile(2632, 3306))).toBe(true);
    expect((await bot.bankForTrip(new Tile(2642, 3324)))?.name).toBe('Ardougne East');
});

test('paint tracks XP and level ETA and only counts kills with damage', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const bot = new ArdyMassacre();
    const hero = new Npc(npc('Hero', 8, 2647, 3306));
    const xp = spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Skills, 'level').mockReturnValue(1);
    bot['xp'].begin();
    bot['startedAt'] = Date.now() - 120_000;
    bot.beginFight(hero);
    bot.countKill();
    expect(bot['kills']).toBe(0);
    bot.beginFight(hero);
    xp.mockImplementation(skill => skill === 'strength' ? 40 : 0);
    bot.beginFight(hero);
    bot.countKill();
    paintState.reset();
    const { ctx, drawn, boxes } = recorder();
    bot.onPaint(ctx);
    const text = drawn.map(d => d.text).join(' ');
    expect(text).toContain('Kills: 1');
    expect(text).toContain('XP/hr:');
    expect(text).toContain('eta ');
    expect(spills(boxes)).toEqual([]);
});

test('a long approach holds the selected target until combat starts or another player claims it', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const bot = new ArdyMassacre();
    const knight = { ...npc('Knight of Ardougne', 11, 2655, 3286), distance: 20 };
    spyOn(reader, 'npcs').mockReturnValue([knight, npc('Hero', 12, 2661, 3307)]);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2661, 3306));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        const random = spyOn(Math, 'random').mockReturnValue(0.99);
        const fight = bot['fight'];
        expect(fight.validate()).toBe(true);
        random.mockReturnValue(0);
        const attack = spyOn(Reach, 'entityOp').mockImplementation(async opts => {
            expect(opts.find()?.tile().z).toBe(3286);
            expect(opts.expectMs).toBeGreaterThanOrEqual(17_000);
            expect(opts.expect()).toBe(false);
            knight.faceEntity = 32771;
            expect(opts.expect()).toBe(false);
            expect(opts.find()?.tile().z).toBe(3286);
            knight.inCombat = true;
            expect(opts.expect()).toBe(true);
            return 'done';
        });
        await fight.execute();
        expect(attack).toHaveBeenCalledTimes(1);
        expect(bot['kills']).toBe(0);
        expect(fight.findTarget()?.name).toBe('Hero');
    } finally { bot.disposeSubscriptions(); }
});

test('each camp covers only its assigned spawns and target type', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const posts = script().settingsSchema!.station;
    expect(posts.default).toBe('Roam');
    const spawns = [
        ...[[2652, 3318], [2653, 3300], [2669, 3298], [2671, 3313]].map(([x, z]) => npc('Knight of Ardougne', 2, x, z)),
        npc('Hero', 3, 2647, 3306), npc('Hero', 4, 2667, 3316), npc('Paladin', 5, 2653, 3315), npc('Paladin', 6, 2657, 3307),
        ...[[2651, 3307], [2659, 3309], [2660, 3309], [2661, 3309], [2663, 3301], [2665, 3300], [2664, 3318]]
            .map(([x, z], i) => npc('Guard', 20 + i, x, z))
    ].map(snap => new Npc(snap));
    const covered = new Set<Npc>();
    spyOn(Game, 'tile').mockReturnValue(new Tile(2661, 3308));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    expect(posts.options).toHaveLength(13);
    for (const station of posts.options!.slice(1)) {
        const bot = new ArdyMassacre();
        bot.bindLog(() => {});
        bot.settings = new SettingsBag({ station });
        try {
            await bot.onStart();
            const anchor = bot.recoveryAnchor()!;
            const spawn = spawns.find(n => n.tile().distanceTo(anchor) === 0)!;
            expect(spawn).toBeDefined();
            expect(bot.grindTargets()).toEqual([spawn.name!.toLowerCase()]);
            expect(bot.inCamp(new Npc(npc(spawn.name === 'Guard' ? 'Hero' : 'Guard', 32, anchor.x, anchor.z)))).toBe(false);
            expect(bot.inCamp(new Npc(npc(spawn.name!, 5, anchor.x + 4, anchor.z)))).toBe(true);
            expect(bot.inCamp(new Npc(npc(spawn.name!, 5, anchor.x + 5, anchor.z)))).toBe(false);
            expect(bot.returnWhenIdle(anchor)).toBe(false);
            expect(bot.returnWhenIdle(new Tile(anchor.x + 2, anchor.z))).toBe(true);
            expect(bot.canLoot(985, new Tile(anchor.x + 8, anchor.z))).toBe(false);
            for (const n of spawns) {
                const expected = n === spawn || (station === 'Central Guard' && n.name === 'Guard' && n.tile().z === 3309)
                    || (station === 'South Guard' && n.name === 'Guard' && n.tile().x === 2665);
                expect(bot.inCamp(n)).toBe(expected);
                if (bot.inCamp(n)) {
                    expect(covered.has(n)).toBe(false);
                    covered.add(n);
                }
            }
        } finally { bot.disposeSubscriptions(); }
    }
    expect(covered.size).toBe(15);
});

test('banking from the Rogues purse wall climbs out before choosing a surface bank', async () => {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { default: AutoFighter } = await import('#/bot/scripts/AutoFighter/AutoFighter.js');
    const jungle = await import('#/bot/api/ai/quests/defs/junglepotion.js');
    const bot = new ArdyMassacre();
    const wall = new Tile(2850, 9476);
    const surface = new Tile(2823, 3119);
    const leave = spyOn(jungle, 'leavePothole').mockResolvedValue(false);
    const bank = spyOn(AutoFighter.prototype, 'bankForTrip').mockResolvedValue(null);
    await bot.bankForTrip(wall);
    expect(bank).not.toHaveBeenCalled();
    leave.mockResolvedValue(true);
    spyOn(Game, 'tile').mockReturnValue(surface);
    await bot.bankForTrip(wall);
    expect(bank).toHaveBeenCalledWith(surface);
});

for (const [station, name, ticks] of [
    ['Northwest Knight', 'Knight of Ardougne', 100],
    ['Market Paladin', 'Paladin', 200],
    ['North Guard', 'Guard', 200],
    ['West Hero', 'Hero', 200]
] as const) {
    test(station + ' searches once after two idle respawns and returns to its post', async () => {
        const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
        const { DirectNavigator } = await import('#/bot/event/webwalk/DirectNavigator.js');
        const bot = new ArdyMassacre();
        bot.bindLog(() => {});
        bot.settings = new SettingsBag({ station });
        const tile = spyOn(Game, 'tile').mockReturnValue(new Tile(2661, 3308));
        const tick = spyOn(Game, 'tick').mockReturnValue(0);
        spyOn(Game, 'ingame').mockReturnValue(true);
        spyOn(Game, 'inCombat').mockReturnValue(false);
        spyOn(Skills, 'xp').mockReturnValue(0);
        spyOn(Sustain, 'set').mockImplementation(() => {});
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        const walk = spyOn(DirectNavigator, 'walk').mockReturnValue(true);
        const empty = spyOn(bot, 'waitingForTarget').mockReturnValue(true);
        try {
            await bot.onStart();
            bot.needsKit = false;
            const home = bot.recoveryAnchor()!;
            tile.mockReturnValue(home);
            const displaced = new Npc(npc(name, 7, home.x + 7, home.z));
            const idle = async (from: number, to: number) => {
                for (let t = from; t <= to; t++) {
                    tick.mockReturnValue(t);
                    await bot['watchSpawn']();
                }
            };
            await idle(0, ticks - 1);
            expect(walk).not.toHaveBeenCalled();
            expect(bot.inCamp(displaced)).toBe(false);
            bot.beginFight(new Npc(npc(name, 9, home.x, home.z)));
            bot.countKill();
            await idle(ticks, 2 * ticks - 1);
            expect(walk).not.toHaveBeenCalled();
            await idle(2 * ticks, 2 * ticks + 2);
            expect(walk).toHaveBeenCalledTimes(1);
            const step = walk.mock.calls[0][0];
            expect(home.distanceTo(step)).toBeLessThanOrEqual(7);
            expect(bot.returnWhenIdle(step)).toBe(false);
            expect(bot.inCamp(displaced)).toBe(true);
            expect(bot.inCamp(new Npc(npc(name === 'Guard' ? 'Paladin' : 'Guard', 1, home.x, home.z)))).toBe(false);
            expect(bot.inCamp(new Npc(npc(name, 2, 2581, 3299)))).toBe(false);
            if (name === 'Paladin') expect(bot.inCamp(new Npc(npc(name, 3, 2653, 3315)))).toBe(false);
            tick.mockReturnValue(2 * ticks + 20);
            expect(bot.inCamp(displaced)).toBe(false);
            expect(bot.returnWhenIdle(step)).toBe(true);
            empty.mockReturnValue(false);
            await idle(3 * ticks, 4 * ticks);
            expect(walk).toHaveBeenCalledTimes(1);
            expect(bot.inCamp(displaced)).toBe(true);
            bot.activeTaskName = 'Fight';
            bot.beginFight(displaced);
            tick.mockReturnValue(5 * ticks);
            expect(bot.inCamp(displaced)).toBe(true);
            expect(bot.inCamp(new Npc(npc(name, 8, home.x + 7, home.z)))).toBe(false);
            bot.countKill();
            expect(bot.inCamp(displaced)).toBe(false);
            expect(bot.returnWhenIdle(step)).toBe(true);
        } finally { bot.disposeSubscriptions(); }
    });
}

async function campFixture(station = 'West Hero') {
    const { default: ArdyMassacre } = await import('#/bot/scripts/ArdyMassacre/ArdyMassacre.js');
    const { Inventory } = await import('#/bot/api/inventory/Inventory.js');
    const bot = new ArdyMassacre();
    bot.settings = new SettingsBag({ station, spellPull: true });
    bot.bindLog(() => {});
    const hero = { ...npc('Hero', 3, 2650, 3306), distance: 3 };
    spyOn(reader, 'npcs').mockReturnValue([hero, npc('Paladin', 4, 2647, 3307)]);
    spyOn(reader, 'selfSlot').mockReturnValue(1);
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'players').mockReturnValue([]);
    spyOn(Game, 'tile').mockReturnValue(new Tile(2647, 3306));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Skills, 'hpFraction').mockReturnValue(1);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Sustain, 'set').mockImplementation(() => {});
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    spyOn(Reachability, 'lineOfSight').mockReturnValue(true);
    spyOn(Inventory, 'count').mockReturnValue(100);
    const cast = spyOn(Game, 'castOnNpc').mockResolvedValue(true);
    const melee = spyOn(Npc.prototype, 'interact').mockReturnValue(true);
    const reach = spyOn(Reach, 'entityOp').mockResolvedValue('retry');
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    await bot.onStart();
    bot.needsKit = false;
    return { bot, fight: bot['fight'], hero, cast, melee, reach };
}

test('Southwest Knight still finds a displaced contested knight with gaps between spawn checks', async () => {
    const { DirectNavigator } = await import('#/bot/event/webwalk/DirectNavigator.js');
    const { bot, fight, melee } = await campFixture('Southwest Knight');
    try {
        const tick = spyOn(Game, 'tick');
        spyOn(Game, 'tile').mockReturnValue(new Tile(2653, 3300));
        spyOn(reader, 'npcs').mockReturnValue([{ ...npc('Knight of Ardougne', 3553, 2650, 3287), distance: 13, faceEntity: 32770 }]);
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        const walk = spyOn(DirectNavigator, 'walk').mockReturnValue(true);
        const contest = bot['tasks'].find(t => t.label === 'Contest spawn')!;
        for (let t = 0; t <= 110; t++) {
            if (t % 50 >= 48) continue;
            tick.mockReturnValue(t);
            if (await contest.validate()) {
                expect(t).toBeGreaterThan(100);
                await contest.execute();
                break;
            }
            expect(fight.findTarget()).toBeNull();
            await bot['watchSpawn']();
            if (t < 100) expect(walk).not.toHaveBeenCalled();
        }
        expect(melee).toHaveBeenCalledWith('Attack');
        expect(bot['contested']?.index).toBe(3553);
    } finally { bot.disposeSubscriptions(); }
});

test('Southwest Knight searches instead of retrying a claimed spawn until the watchdog restarts', async () => {
    const { DirectNavigator } = await import('#/bot/event/webwalk/DirectNavigator.js');
    const { ScriptContext } = await import('#/bot/runtime/ScriptContext.js');
    const { Supervisor } = await import('#/bot/runtime/Supervisor.js');
    const { StallGuard } = await import('#/bot/runtime/StallGuard.js');
    const { RandomEvents } = await import('#/bot/runtime/randomevents/RandomEvents.js');
    const { bot, fight, melee } = await campFixture('Southwest Knight');
    let here = new Tile(2653, 3299);
    const claimed = { ...npc('Knight of Ardougne', 3553, 2652, 3299), distance: 1, inCombat: true, faceEntity: 32770 };
    const npcs = spyOn(reader, 'npcs').mockReturnValue([claimed]);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(3553);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    spyOn(Reachability, 'canReach').mockReturnValue(true);
    const walk = spyOn(DirectNavigator, 'walk').mockImplementation(step => {
        here = Tile.from(step);
        claimed.distance = here.distanceTo(claimed.tile);
        return true;
    });
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const contest = bot['tasks'].find(t => t.label === 'Contest spawn')!;
    let tick = 0;
    let alternative: number | undefined;
    spyOn(Game, 'tick').mockImplementation(() => tick);
    const realNow = performance.now;
    performance.now = () => 1_000_000 + tick * 600;
    const ctx = new ScriptContext();
    Supervisor.resetProgress();
    try {
        for (; tick <= 1001; tick++) {
            const recovery = Supervisor.intercept(ctx, bot);
            if (recovery) {
                await recovery.run();
                break;
            }
            if (await contest.validate()) await contest.execute();
            else await bot['watchSpawn']();
            if (tick === 101) {
                npcs.mockReturnValue([claimed, { ...npc('Knight of Ardougne', 7, 2660, 3300), distance: 1 }]);
                if (!await contest.validate()) alternative = fight.findTarget()?.index;
                npcs.mockReturnValue([claimed]);
            }
        }
        expect(restart.mock.calls).toEqual([]);
        expect(alternative).toBe(7);
        expect(walk.mock.calls.length).toBeGreaterThan(1);
        expect(melee.mock.calls.length).toBeGreaterThan(100);
    } finally {
        performance.now = realNow;
        Supervisor.resetProgress();
        bot.disposeSubscriptions();
    }
});

test('a full respawn without a spawn check resets the Southwest Knight wait', async () => {
    const { DirectNavigator } = await import('#/bot/event/webwalk/DirectNavigator.js');
    const { bot } = await campFixture('Southwest Knight');
    try {
        const tick = spyOn(Game, 'tick');
        spyOn(Game, 'tile').mockReturnValue(bot.recoveryAnchor()!);
        spyOn(reader, 'npcs').mockReturnValue([]);
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        const walk = spyOn(DirectNavigator, 'walk').mockReturnValue(true);
        for (let t = 0; t <= 230; t++) {
            if (t > 80 && t < 130) continue;
            tick.mockReturnValue(t);
            await bot['watchSpawn']();
            if (t === 229) expect(walk).not.toHaveBeenCalled();
        }
        expect(walk).toHaveBeenCalledTimes(1);
    } finally { bot.disposeSubscriptions(); }
});

test('a church round trip to the same East Knight tile counts as watchdog progress', async () => {
    const { Prayer } = await import('#/bot/api/prayer/Prayer.js');
    const { Traversal } = await import('#/bot/api/walking/Traversal.js');
    const { Scheduler } = await import('#/bot/runtime/Scheduler.js');
    const { ScriptContext } = await import('#/bot/runtime/ScriptContext.js');
    const { Supervisor } = await import('#/bot/runtime/Supervisor.js');
    const { StallGuard } = await import('#/bot/runtime/StallGuard.js');
    const { RandomEvents } = await import('#/bot/runtime/randomevents/RandomEvents.js');
    const { bot, fight } = await campFixture('East Knight');
    const here = new Tile(2670, 3312);
    const tile = spyOn(reader, 'worldTile').mockReturnValue(here);
    spyOn(Game, 'tile').mockImplementation(() => reader.worldTile());
    spyOn(reader, 'npcs').mockReturnValue([{ ...npc('Knight of Ardougne', 3574, 2674, 3322), distance: 10 }]);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    spyOn(RandomEvents, 'detect').mockReturnValue(null);
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const points = spyOn(Prayer, 'points').mockReturnValue(1);
    spyOn(Prayer, 'max').mockReturnValue(58);
    const previous = Scheduler.active;
    const realNow = performance.now;
    let now = 1_000_000;
    performance.now = () => now;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    Supervisor.resetProgress();
    try {
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            now += 6 * 60_000;
            tile.mockReturnValue(dest.x === 2617 ? dest : here);
            return true;
        });
        spyOn(Reach, 'locOp').mockImplementation(async () => {
            points.mockReturnValue(58);
            return 'done';
        });
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        const [recharge] = bot['beforeCombat']();
        expect(recharge.validate()).toBe(true);
        await recharge.execute();
        expect(recharge.validate()).toBe(false);
        expect(fight.findTarget()).toBeNull();
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls).toEqual([]);
        const tick = spyOn(Game, 'tick');
        for (let t = 0; t <= 100; t++) {
            tick.mockReturnValue(t);
            await bot['watchSpawn']();
        }
        expect(fight.findTarget()?.index).toBe(3574);
        now += 11 * 60_000;
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        performance.now = realNow;
        Scheduler.active = previous;
        Supervisor.resetProgress();
        bot.disposeSubscriptions();
    }
});

test('campers go straight to melee even with runes and the old spell setting', async () => {
    const { bot, fight, cast, reach } = await campFixture();
    try {
        await fight.execute();
        expect(cast).not.toHaveBeenCalled();
        expect(reach).toHaveBeenCalledTimes(1);
        expect(reach.mock.calls[0][0].op).toBe('Attack');
        expect(script().settingsSchema).not.toHaveProperty('spellPull');
        expect(bot).not.toHaveProperty('restockPullRunes');
    } finally { bot.disposeSubscriptions(); }
});

test('returning from Varrock to a Guard post excludes the deep Wilderness lever route', async () => {
    const { Traversal } = await import('#/bot/api/walking/Traversal.js');
    const { bot } = await campFixture('South Guard');
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    try {
        spyOn(Game, 'tile').mockReturnValue(new Tile(3253, 3425));
        await bot['tasks'].find(task => task.label === 'Return to anchor')!.execute();
        expect(walk.mock.calls[0][1]?.avoidZones).toContainEqual({ minX: 2944, maxX: 3391, minZ: 3520, maxZ: 6399 });
    } finally { bot.disposeSubscriptions(); }
});

test.each([['West Hero', 'Hero'], ['Market Paladin', 'Paladin'], ['East Knight', 'Knight of Ardougne']])(
    '%s retries the same contested target every tick until it turns on us', async (station, name) => {
        const { bot, hero, cast, melee, fight } = await campFixture(station);
        try {
            const home = bot.recoveryAnchor()!;
            spyOn(Game, 'tile').mockReturnValue(home);
            const tick = spyOn(Game, 'tick');
            const task = bot['tasks'].find(t => t.label === 'Contest spawn')!;
            Object.assign(hero, { name, tile: home.translate(3, 0), faceEntity: 32770, inCombat: true });
            spyOn(reader, 'npcs').mockReturnValue([hero]);
            melee.mockReturnValue(false);
            expect(fight.findTarget()).toBeNull();
            for (let i = 0; i < 60; i++) {
                tick.mockReturnValue(i);
                if (i === 10) hero.faceEntity = -1;
                if (i === 20) hero.inCombat = false;
                if (i === 30) melee.mockReturnValue(true);
                if (i === 40) Object.assign(hero, { distance: 1, tile: home.translate(1, 0) });
                expect(await task.validate()).toBe(true);
                await task.execute();
            }
            expect(cast).not.toHaveBeenCalled();
            expect(melee).toHaveBeenCalledTimes(60);
            expect(melee.mock.calls.every(([action]) => action === 'Attack')).toBe(true);
            hero.faceEntity = 32769;
            hero.inCombat = true;
            expect(await task.validate()).toBe(false);
            expect(fight.findTarget()?.index).toBe(hero.index);
            expect(bot.resumeAttack).toBe(true);
        } finally { bot.disposeSubscriptions(); }
    }
);

test('a contested attack stays on the lured spawn beyond the search window and releases outside the market', async () => {
    const { bot, hero, melee } = await campFixture();
    try {
        const tick = spyOn(Game, 'tick').mockReturnValue(1);
        const task = bot['tasks'].find(t => t.label === 'Contest spawn')!;
        hero.inCombat = true;
        hero.distance = 6;
        hero.tile.x = 2653;
        bot['searchUntil'] = 10;
        expect(await task.validate()).toBe(true);
        await task.execute();
        tick.mockReturnValue(100);
        expect(await task.validate()).toBe(true);
        await task.execute();
        expect(melee).toHaveBeenCalledTimes(2);
        hero.tile.x = 2581;
        expect(await task.validate()).toBe(false);
        expect(bot.returnWhenIdle(new Tile(2653, 3306))).toBe(true);
    } finally { bot.disposeSubscriptions(); }
});

test('a server refusal during a normal attack starts tick retries even without a health bar', async () => {
    const { bus } = await import('#/bot/api/events/EventBus.js');
    const { bot, hero, melee, fight } = await campFixture();
    try {
        const task = bot['tasks'].find(t => t.label === 'Contest spawn')!;
        bot.activeTaskName = 'Fight';
        bot.beginFight(new Npc(hero));
        bus.emit('chat.message', { type: 0, username: null, text: 'Someone else is fighting that.' });
        expect(fight.findTarget()).toBeNull();
        bot.beginFight();
        bot.activeTaskName = null;
        expect(await task.validate()).toBe(true);
        await task.execute();
        expect(melee).toHaveBeenCalledWith('Attack');
        hero.health = 0;
        expect(await task.validate()).toBe(false);
        expect(bot['kills']).toBe(0);
    } finally { bot.disposeSubscriptions(); }
});

test.each(['West Guard', 'Roam'])('%s keeps ignoring claimed targets', async station => {
    const { bot, hero } = await campFixture(station);
    try {
        const home = bot.recoveryAnchor()!;
        spyOn(Game, 'tile').mockReturnValue(home);
        Object.assign(hero, { name: station === 'Roam' ? 'Hero' : 'Guard', tile: home, faceEntity: 32770, inCombat: true });
        spyOn(reader, 'npcs').mockReturnValue([hero]);
        const task = bot['tasks'].find(t => t.label === 'Contest spawn');
        expect(await task?.validate()).toBeFalsy();
        expect(bot['fight'].findTarget()).toBeNull();
    } finally { bot.disposeSubscriptions(); }
});
