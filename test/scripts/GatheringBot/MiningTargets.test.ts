import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type LocSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { resolveRockIds } from '#/bot/data/miningRocks.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';
import { FleeCombat, Gather, WaitStickyCombat } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import { profileForSetting } from '#/bot/scripts/GatheringBot/TickManipLogic.js';

afterEach(() => mock.restore());

function rock(x: number, z: number, id = 2096): LocSnapshot {
    return { typecode: 2, id, name: 'Rocks', ops: ['Mine'], tile: new Tile(x, z, 0), distance: 0 };
}

function fixture() {
    const bot = new GatheringBot();
    bot['anchor'] = new Tile(3018, 3590, 0);
    bot['rockIds'] = resolveRockIds(['Coal']);
    const near = rock(3019, 3590);
    const far = rock(3020, 3591);
    const state = {
        here: new Tile(3018, 3590, 0),
        locs: [near, far],
        animating: false,
        used: 0,
        ticks: 0,
        clicks: new Array<WorldTile>(),
        advance: () => { state.animating = false; }
    };
    spyOn(Game, 'tile').mockImplementation(() => state.here);
    spyOn(Game, 'animating').mockImplementation(() => state.animating);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Inventory, 'used').mockImplementation(() => state.used);
    spyOn(Inventory, 'isFull').mockReturnValue(false);
    spyOn(bot, 'hasGear').mockReturnValue(true);
    spyOn(bot, 'log').mockImplementation(() => {});
    spyOn(reader, 'players').mockReturnValue([]);
    spyOn(reader, 'locs').mockImplementation(() => state.locs.map(loc => ({
        ...loc, distance: state.here.distanceTo(loc.tile)
    })));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 3000, lz: z - 3500 }));
    spyOn(Input, 'interactLoc').mockImplementation((x, z) => {
        state.clicks.push(new Tile(x + 3000, z + 3500, 0));
        state.animating = true;
        return true;
    });
    spyOn(Traversal, 'walkTo').mockImplementation(async tile => {
        state.here = Tile.from(tile);
        return true;
    });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async (condition, maxTicks) => {
        for (let i = 0; i < maxTicks; i++) {
            if (condition()) return true;
            state.ticks++;
            state.advance();
        }
        return condition();
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.ticks += ticks; });
    const random = spyOn(Math, 'random').mockReturnValue(0.5);
    return { bot, state, near, far, random, task: new Gather(bot) };
}

describe('Miner target lifecycle', () => {
    test('Dwarven coal resumes after the flee hold even if the idle King Scorpion still faces Miner', async () => {
        const { bot, state, task } = fixture();
        bot['locationSetting'] = 'Dwarven Mine';
        bot['anchor'] = new Tile(3021, 9800);
        bot['leash'] = 64;
        bot.loopCadence = { kind: 'frame' };
        bot['add'](new WaitStickyCombat(bot), new FleeCombat(bot), task);
        state.here = new Tile(3037, 9775);
        const coal = rock(3050, 9775);
        state.locs = [coal];
        const pack = [453, 333, 333, 333, 333, 453, 453, 453, 453];
        spyOn(reader, 'inventory').mockImplementation(() => pack.map((id, slot) => ({
            id, slot, name: id === 453 ? 'Coal' : 'Trout', count: 1, comId: 3214, ops: []
        })));
        const scorpion = {
            index: 1, id: 144, name: 'King Scorpion', level: 32, size: 1, anim: -1,
            tile: new Tile(3036, 9775), distance: 1, ops: ['Attack'],
            faceEntity: PLAYER_FACE_BASE + 7, health: 30, totalHealth: 30, inCombat: false
        };
        spyOn(reader, 'selfSlot').mockReturnValue(7);
        spyOn(reader, 'npcs').mockReturnValue([scorpion]);
        spyOn(Game, 'sceneReady').mockReturnValue(true);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        spyOn(Game, 'tick').mockImplementation(() => state.ticks);
        spyOn(Date, 'now').mockImplementation(() => 1000000 + 600 * state.ticks);
        const combat = spyOn(Game, 'inCombat').mockReturnValue(true);
        state.advance = () => {
            combat.mockReturnValue(false);
            scorpion.tile = new Tile(3044, 9775);
            scorpion.distance = 5;
        };
        const leveler = new AccountLeveler();
        leveler['phase'] = 'train';
        leveler['activity'].child = bot;
        leveler['session'].start({
            id: 'mine-coal-dwarven-mine', label: 'mine coal at Dwarven Mine', script: 'Miner', objective: 'economy',
            settings: { location: 'Dwarven Mine', rocks: ['Coal'] }, needs: [], output: { item: 'Coal', count: 1000 }
        }, Date.now());
        await leveler.loop();
        expect(state.here).toEqual(new Tile(3049, 9775));
        expect(bot.stallDetails()).toContain('fleeing King Scorpion');
        state.ticks = 19;
        await leveler.loop();
        expect(state.clicks).toEqual([]);

        state.ticks = 20;
        combat.mockReturnValue(true);
        expect(bot.shouldSuppressCampReentry()).toBe(true);
        combat.mockReturnValue(false);
        scorpion.inCombat = true;
        expect(bot.shouldSuppressCampReentry()).toBe(true);
        scorpion.inCombat = false;
        state.advance = () => {
            coal.id = 450;
            pack.push(453);
        };
        await leveler.loop();
        state.ticks = 302;
        await leveler.loop();
        expect(leveler['lastFailure']).toBeUndefined();
        expect(state.clicks).toEqual([coal.tile]);
    });

    test('power iron ignores a saved cadence and switches rocks without a post-roll wait', async () => {
        const { bot, state, near, far, task } = fixture();
        bot['powerMode'] = true;
        bot['rockIds'] = resolveRockIds(['Iron']);
        bot['tickManip'] = profileForSetting('mine', '4t iron');
        near.id = 2092;
        far.id = 2093;
        spyOn(Game, 'tick').mockImplementation(() => state.ticks);
        state.advance = () => {
            near.id = 450;
            state.used = 1;
        };

        await task.execute();

        expect(state.ticks).toBe(1);
        state.advance = () => {
            far.id = 450;
            state.used = 2;
        };
        await task.execute();

        expect(state.clicks).toEqual([near.tile, far.tile]);
        expect(state.ticks).toBe(2);
    });

    for (const gotOre of [true, false]) {
        test(`leaves a depleted rock on the next tick while hit animations continue (ore=${gotOre})`, async () => {
            const { state, near, far, task } = fixture();
            state.advance = () => {
                near.id = 450;
                if (gotOre) state.used = 1;
            };

            await task.execute();

            expect(state.ticks).toBe(1);
            expect(state.clicks).toEqual([near.tile]);
            state.advance = () => { far.id = 452; };

            await task.execute();

            expect(state.clicks).toEqual([near.tile, far.tile]);
            expect(state.ticks).toBe(2);
        });
    }

    test('clicks its first rock even during a skeleton hit animation', async () => {
        const { state, near, task } = fixture();
        state.animating = true;
        state.advance = () => { near.id = 450; };

        await task.execute();

        expect(state.clicks).toEqual([near.tile]);
        expect(state.ticks).toBe(1);
    });

    test('keeps mining a live rock instead of switching when another rock depletes', async () => {
        const { state, near, far, task } = fixture();
        state.advance = () => {
            if (state.ticks === 1) far.id = 450;
            if (state.ticks === 3) near.id = 452;
        };

        await task.execute();

        expect(state.clicks).toEqual([near.tile]);
        expect(state.ticks).toBe(3);
    });

    test('a rock depleted before our mining animation starts is eligible as soon as it respawns', async () => {
        const { state, near, task } = fixture();
        spyOn(Input, 'interactLoc').mockImplementation((x, z) => {
            state.clicks.push(new Tile(x + 3000, z + 3500, 0));
            return true;
        });
        state.advance = () => { near.id = 450; };

        await task.execute();

        expect(state.ticks).toBe(1);
        near.id = 2096;
        await task.execute();
        expect(state.clicks).toEqual([near.tile, near.tile]);
    });
});

describe('Miner target choice', () => {
    test('can choose a nearby alternative below 2%, then chooses nearest at the boundary', async () => {
        const { state, near, far, random, task } = fixture();
        random.mockReturnValueOnce(0.0199).mockReturnValueOnce(0.99).mockReturnValueOnce(0.02).mockReturnValue(0.99);

        expect(task.validate()).toBe(true);
        await task.execute();
        expect(task.validate()).toBe(true);
        await task.execute();

        expect(state.clicks).toEqual([far.tile, near.tile]);
    });

    test('a variety roll stays within three tiles even with iron available across the Dwarven Mine', async () => {
        const { bot, state, random, task } = fixture();
        spyOn(Game, 'inCombat').mockReturnValue(false);
        bot['anchor'] = new Tile(3021, 9800, 0);
        state.here = bot.getAnchor();
        bot['rockIds'] = resolveRockIds(['Iron']);
        const nearest = rock(3022, 9800, 2092);
        const nearby = rock(3024, 9800, 2093);
        const distant = rock(3032, 9800, 2092);
        state.locs = [nearest, nearby, distant];
        random.mockReturnValueOnce(0).mockReturnValue(0.99);
        await task.execute();
        expect(state.clicks).toEqual([nearby.tile]);

        state.here = bot['anchor'];
        state.locs = [nearest, distant];
        random.mockReturnValueOnce(0);
        await task.execute();
        expect(state.clicks.at(-1)).toEqual(nearest.tile);
    });

    test('random selection excludes depleted, wrong-ore, gas, rejected and out-of-camp rocks', async () => {
        const { bot, state, near, far, random, task } = fixture();
        bot.reject('3021,3590');
        bot.cooldown('3022,3590');
        state.locs = [near, far, rock(3019, 3589, 450), rock(3019, 3591, 2092),
            rock(3019, 3592, 2125), rock(3021, 3590), rock(3022, 3590), rock(3050, 3590)];
        random.mockReturnValueOnce(0).mockReturnValue(0.99);

        await task.execute();

        expect(state.clicks).toEqual([far.tile]);
    });

    test('keeps a randomly selected rock through the approach walk', async () => {
        const { state, near, far, random, task } = fixture();
        far.tile = new Tile(3021, 3590, 0);
        random.mockReturnValueOnce(0).mockReturnValueOnce(0.99).mockReturnValue(0.5);
        spyOn(Traversal, 'walkTo').mockImplementation(async () => {
            state.here = new Tile(3023, 3590, 0);
            near.tile = new Tile(3023, 3591, 0);
            return true;
        });

        await task.execute();

        expect(state.clicks).toEqual([far.tile]);
    });

    test('does not click a randomly selected rock that depletes during the walk', async () => {
        const { state, near, far, random, task } = fixture();
        far.tile = new Tile(3021, 3590, 0);
        random.mockReturnValueOnce(0).mockReturnValueOnce(0.99).mockReturnValue(0.5);
        spyOn(Traversal, 'walkTo').mockImplementation(async () => {
            state.here = new Tile(3023, 3590, 0);
            far.id = 450;
            near.tile = new Tile(3023, 3591, 0);
            return true;
        });

        await task.execute();

        expect(state.clicks).toEqual([]);
        expect(state.ticks).toBe(0);
        await task.execute();
        expect(state.clicks).toEqual([near.tile]);
    });

    test('keeps a timed reclick target while walking without an animation', async () => {
        const { bot, state, near, far, random, task } = fixture();
        bot['tickManip'] = { ...bot.tickManipProfile(), method: 'iron-cadence', timedReclick: true };
        spyOn(bot, 'gatherCycleTicks').mockReturnValue(1);
        spyOn(Game, 'tick').mockImplementation(() => state.ticks);
        far.tile = new Tile(3021, 3590, 0);
        state.locs = [near, rock(3020, 3590), far];
        random.mockReturnValueOnce(0.5).mockReturnValueOnce(0).mockReturnValueOnce(0.99).mockReturnValue(0.5);
        spyOn(Input, 'interactLoc').mockImplementation((x, z) => {
            const tile = new Tile(x + 3000, z + 3500, 0);
            state.clicks.push(tile);
            state.animating = state.here.distanceTo(tile) <= 2;
            return true;
        });
        state.advance = () => {
            if (state.ticks === 1) {
                near.id = 450;
                state.used = 1;
            }
            if (state.ticks >= 3) state.animating = false;
        };

        await task.execute();
        await task.execute();

        expect(state.clicks).toEqual([near.tile, far.tile, far.tile]);
    });
});

describe('Miner tier preference', () => {
    test('picks the best-tier rock before the nearest lower tier', async () => {
        const { bot, state, near, far, random, task } = fixture();
        bot['rockIds'] = resolveRockIds(['Coal', 'Iron']);
        near.id = 2092; // iron, closer
        random.mockReturnValue(0.5);

        await task.execute();

        expect(state.clicks).toEqual([far.tile]);
    });

    test('picks the nearest rock within the best tier', async () => {
        const { bot, state, near, far, random, task } = fixture();
        bot['rockIds'] = resolveRockIds(['Coal', 'Iron']);
        near.id = 2092; // iron, closest
        const nearCoal = rock(3019, 3590, 2096);
        state.locs = [far, nearCoal, near];
        random.mockReturnValue(0.5);

        await task.execute();

        expect(state.clicks).toEqual([nearCoal.tile]);
    });
});

test('mining diagnostics distinguish depleted rocks from idle mining', () => {
    const { bot, state } = fixture();
    expect(bot.stallDetails()).toContain('mineable=2');
    state.locs = [rock(3019, 3590, 99999)];
    expect(bot.stallDetails()).toContain('mineable=0');
});
