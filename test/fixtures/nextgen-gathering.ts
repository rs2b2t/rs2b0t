import assert from 'node:assert/strict';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Game } from '#/bot/api/game/Game.js';
import { FISHING_LOCATIONS } from '#/bot/data/fishingLocations.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { WOODCUTTING_LOCATIONS } from '#/bot/data/woodcuttingLocations.js';
import Tile from '#/bot/geometry/Tile.js';
import { producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory } from '#/bot/scripts/AccountLeveler/planner.js';
import { Gather } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';

const nextgen = process.env.RS2B0T_TARGET === 'nextgen';
const here = { x: 3092, z: 3242, level: 0 };
const wizard = {
    id: 174, index: 8, anim: -1, name: 'Dark wizard', level: 7, size: 1, tile: { x: 3086, z: 3237, level: 0 },
    distance: 6, ops: [null, 'Attack'], inCombat: false, health: 0, totalHealth: 0, faceEntity: 32769
};
let tick = 100;
let fighting = false;
reader.selfSlot = () => 1;
reader.players = () => [];
reader.npcs = () => [wizard];
Game.tile = () => here;
Game.inCombat = () => fighting;
Game.tick = () => tick;
const bot = new GatheringBot();
const draynor = FISHING_LOCATIONS.find(location => location.name === 'Draynor Village')!;
bot['locationSetting'] = draynor.name;
bot['location'] = draynor;
bot['anchor'] = draynor.spot;
bot['leash'] = 64;
bot['targetType'] = 'npc';
bot['target'] = 'Fishing spot';
bot['fishing'] = true;
const gather = new Gather(bot);
assert.equal(gather.validate(), !nextgen);
if (nextgen) assert.match(bot.stallDetails(), /waiting to return/);
assert.equal(bot.shouldSuppressCampReentry(), nextgen);
tick += 12;
assert.equal(bot.shouldSuppressCampReentry(), false);
assert.equal(gather.validate(), true);
wizard.index++;
assert.equal(bot.shouldSuppressCampReentry(), nextgen);
tick += 12;
assert.equal(bot.shouldSuppressCampReentry(), false);
fighting = true;
assert.equal(bot.shouldSuppressCampReentry(), true);
fighting = false;
wizard.inCombat = true;
tick += 12;
assert.equal(bot.shouldSuppressCampReentry(), true);
wizard.inCombat = false;
wizard.faceEntity = -1;
assert.equal(bot.shouldSuppressCampReentry(), false);
wizard.faceEntity = 32769;
assert.equal(bot.shouldSuppressCampReentry(), nextgen);

wizard.faceEntity = -1;
bot.noteCombatFlee(20);
tick += 11;
assert.equal(bot.shouldSuppressCampReentry(), true);
tick += 10;
assert.equal(bot.shouldSuppressCampReentry(), false);

function shrimp(attack: number) {
    return producer({
        levels: { attack, strength: 1, defence: 1, prayer: 1, magic: 1, ranged: 1, hitpoints: 10, fishing: 1 },
        stock: { 'small fishing net': 1 }, bankReady: true, quests: {}, target: 45, wilderness: false, now: 1000
    }, 'ranged', { item: 'Raw shrimps', count: 28 }, emptyMemory(), () => 0)!;
}

assert.equal(shrimp(37).settings.location, 'Draynor Village');
assert.equal(shrimp(36).settings.location, nextgen ? 'Al Kharid' : 'Draynor Village');
const plan = shrimp(1);
assert.equal(plan.settings.location, nextgen ? 'Al Kharid' : 'Draynor Village');
assert.equal(plan.travel?.x, nextgen ? 3269 : 3093);
assert.equal(plan.travel?.z, nextgen ? 3167 : 3243);
assert.equal(plan.needs.some(need => need.item === 'Coins'), false);
assert.equal(plan.output?.count, 28);
const camp = FISHING_LOCATIONS.find(location => location.name === 'Al Kharid');
assert.equal(!!camp, nextgen);
if (camp) {
    assert.ok(camp.spot.distanceTo(new Tile(3267, 3148, 0)) <= camp.campRadius!);
    assert.ok(camp.spot.distanceTo(new Tile(3276, 3141, 0)) > camp.campRadius!);
    assert.ok(camp.sweep?.every(stop => camp.spot.distanceTo(stop) <= camp.campRadius!));
}

const wood = producer({
    levels: { woodcutting: 1, hitpoints: 10, attack: 1 }, stock: { 'bronze axe': 1 }, bankReady: true,
    quests: {}, target: 45, wilderness: false, now: 1000
}, 'woodcutting', { item: 'Logs', count: 1000 }, emptyMemory(), () => 0)!;
assert.equal(wood.settings.location, nextgen ? 'North Draynor (trees)' : 'Draynor (trees)');
if (nextgen) {
    const grove = WOODCUTTING_LOCATIONS.find(site => site.name === wood.settings.location)!;
    assert.ok(grove.spot.distanceTo(new Tile(3085, 3243, 0)) > grove.campRadius!);
    assert.ok(grove.spot.distanceTo(new Tile(3084, 3269, 0)) <= grove.campRadius!);
    const cutter = new GatheringBot();
    cutter['target'] = 'Tree';
    cutter.log = () => {};
    const task = new Gather(cutter);
    const tiles = [new Tile(3113, 3252, 0), new Tile(3101, 3252, 0)];
    Game.tile = () => new Tile(3108, 3256, 0);
    reader.locs = () => tiles.map(tile => ({ tile, id: 1276, name: 'Tree', ops: ['Chop down'], typecode: 2, distance: tile.distanceTo(Game.tile()!) }));
    cutter['anchor'] = new Tile(3098, 3242, 0);
    cutter['leash'] = 64;
    cutter['action'] = 'Chop down';
    const attempts: number[] = [];
    Traversal.walkTo = async tile => { attempts.push(tile.x); return false; };
    await task['executeMine']();
    await task['executeMine']();
    assert.deepEqual(attempts, [3113, 3101]);
    tick += 100;
    assert.equal(cutter.usable('3113,3252'), true);
}
