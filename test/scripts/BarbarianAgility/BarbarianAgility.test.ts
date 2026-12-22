import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import * as barcrawl from '#/bot/api/ai/quests/barcrawl/RunBarcrawl.js';
import { COURSE_OUT_OF_FOOD } from '#/bot/api/bot/AgilityCourseBot.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Input } from '#/bot/input/Input.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import BarbarianAgility from '#/bot/scripts/BarbarianAgility/BarbarianAgility.js';
import { LAP, reachableStep } from '#/bot/scripts/BarbarianAgility/BarbarianAgilityLogic.js';

const bots: BarbarianAgility[] = [];
afterEach(() => {
    for (const bot of bots.splice(0)) bot.disposeSubscriptions();
    mock.restore();
});

const steps = LAP.map(obstacle => obstacle.step);
const OUTSIDE = { x: 2544, z: 3572, level: 0 };

/** An outpost where the character stands before one obstacle and can walk to no other; a click that works takes it to the next. */
function outpost(change: Partial<{ at: number; inside: boolean; works: boolean; level: number; hp: number; food: number }> = {}) {
    const world = { at: 0, inside: true, works: true, level: 40, hp: 40, food: 5, xp: 0, clicked: [] as string[], ...change };
    let tick = 0;
    const here = (): WorldTile => world.inside ? LAP[world.at].start : OUTSIDE;
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'animating').mockReturnValue(false);
    spyOn(Game, 'tick').mockImplementation(() => ++tick);
    spyOn(Game, 'tile').mockImplementation(here);
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'agility' ? world.level : 40);
    spyOn(Skills, 'effective').mockImplementation(() => world.hp);
    spyOn(Skills, 'xp').mockImplementation(() => world.xp);
    spyOn(reader, 'serverTile').mockImplementation(here);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2496, lz: z - 3520 }));
    spyOn(reader, 'inventory').mockImplementation(() => Array.from({ length: world.food }, (_, slot) => ({ id: 379, slot, name: 'Lobster', count: 1, comId: 3214, ops: ['Eat'] })));
    spyOn(reader, 'locs').mockImplementation(() => LAP.map(({ loc, op, tile }, index) => ({ id: 2282, typecode: index, name: loc, ops: [op], tile, distance: 1 })));
    spyOn(Reachability, 'routeProbe').mockImplementation(() => start => world.inside && start === LAP[world.at].start);
    spyOn(Input, 'interactLoc').mockImplementation((_lx, _lz, index) => {
        world.clicked.push(steps[index]);
        if (world.works) {
            world.at = (index + 1) % LAP.length;
            if (steps[index] !== 'ladder') world.xp++;
        }
        return true;
    });
    return world;
}

async function start() {
    const bot = new BarbarianAgility();
    bots.push(bot);
    bot.settings = new SettingsBag({ food: 'Lobster' });
    bot.bindLog(() => {});
    const finished: string[] = [];
    bot.bindFinish(reason => finished.push(reason));
    await bot.onStart();
    return { bot, finished };
}

const standing = (...reached: string[]) => (tile: WorldTile): boolean => LAP.some(({ step, start }) => start === tile && reached.includes(step));

test.each([
    ['a new lap from the clearing by the rope', 0, ['rope swing'], 'rope swing'],
    ['the log again after falling off it', 1, ['log balance'], 'log balance'],
    ['the net again after falling off the ledge', 3, ['obstacle net'], 'obstacle net'],
    ['the ledge when the script starts on its floor', 0, ['balancing ledge'], 'balancing ledge'],
    ['the wall ahead when the script starts between two', 0, ['second wall'], 'second wall']
])('the next obstacle is %s', (_, due, reached, step) => {
    const index = reachableStep(Number(due), standing(...reached as string[]));
    expect(steps[index]).toBe(String(step));
});

test('away from the course there is no next obstacle', () => {
    expect(reachableStep(0, standing())).toBe(-1);
});

test('the rope and the net are clicked from the side the server accepts', () => {
    const side = (step: string, x: number, z: number) => LAP[steps.indexOf(step)].clickFrom?.({ x, z, level: 0 });
    expect(side('rope swing', 2551, 3554)).toBe(true);
    expect(side('rope swing', 2551, 3549)).toBe(false);
    expect(side('obstacle net', 2539, 3545)).toBe(true);
    expect(side('obstacle net', 2537, 3545)).toBe(false);
    for (const { start, clickFrom } of LAP) expect(clickFrom?.(start) ?? true).toBe(true);
});

test('one pass runs a whole lap, every obstacle in the order that pays its bonus', async () => {
    const world = outpost();
    const { bot } = await start();
    await bot.loop();
    expect(world.clicked).toEqual(steps);
    expect(bot['laps']).toBe(1);
    expect(bot.betweenLaps()).toBe(true);
});

test('a start in the middle of the course finishes that lap first', async () => {
    const world = outpost({ at: 3 });
    const { bot } = await start();
    await bot.loop();
    expect(world.clicked).toEqual(steps.slice(3));
    expect(bot.betweenLaps()).toBe(true);
});

test('eight clicks in a row without xp end the script', async () => {
    const world = outpost({ works: false });
    const { bot } = await start();
    for (let miss = 1; miss < 8; miss++) await bot.loop();
    await expect(bot.loop()).rejects.toThrow('no xp in 8 tries');
    expect(world.clicked).toHaveLength(8);
});

test.each([19, 20])('without food a delegated lap starts from half the hitpoints up: %i of 40', async hp => {
    const world = outpost({ food: 0, hp });
    const { bot, finished } = await start();
    await bot.loop();
    expect(world.clicked).toHaveLength(hp < 20 ? 0 : LAP.length);
    expect(finished).toEqual(hp < 20 ? [COURSE_OUT_OF_FOOD] : []);
});

test('the barcrawl opens the gate before the first lap, and three failures end the script', async () => {
    outpost({ inside: false });
    spyOn(barcrawl, 'gateKnownOpen').mockReturnValue(false);
    const crawl = spyOn(barcrawl, 'ensureBarcrawl').mockResolvedValue(true);
    await start();
    expect(crawl).toHaveBeenCalledTimes(1);
    crawl.mockResolvedValue(false);
    await expect(start()).rejects.toThrow('could not get past the outpost gate');
    expect(crawl).toHaveBeenCalledTimes(4);
});

test.each([{ inside: true, open: false }, { inside: false, open: true }])('the guard is not asked by a character that is through or known to be let through: %j', async ({ inside, open }) => {
    outpost({ inside });
    spyOn(barcrawl, 'gateKnownOpen').mockReturnValue(open);
    const crawl = spyOn(barcrawl, 'ensureBarcrawl').mockResolvedValue(true);
    await start();
    expect(crawl).not.toHaveBeenCalled();
});

test('Agility below 35 is refused', async () => {
    outpost({ level: 34 });
    await expect(start()).rejects.toThrow('Agility 35 required');
});
