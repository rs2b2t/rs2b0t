import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { SettingsBag } from '#/bot/runtime/Settings.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';
import { BankCatch, Gather } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';

let running: GatheringBot;
afterEach(() => {
    running.onStop();
    running.disposeSubscriptions();
    mock.restore();
});

const sharks = 'Harpoon — sharks';
const fly = 'Fly fishing — trout/salmon';
const pike = 'Bait rod — pike';
const lava = 'Oily rod — lava eel';

const METHODS: Record<string, { ops: (string | null)[]; gear: string[]; fish: string }> = {
    [fly]: { ops: ['Lure', null, 'Bait'], gear: ['Fly fishing rod', 'Feather'], fish: 'Raw trout' },
    [pike]: { ops: ['Bait', null, 'Lure'], gear: ['Fishing rod', 'Fishing bait'], fish: 'Raw pike' },
    [lava]: { ops: ['Bait', null, 'Lure'], gear: ['Oily fishing rod', 'Fishing bait'], fish: 'Raw lava eel' },
    [sharks]: { ops: ['Net', null, 'Harpoon'], gear: ['Harpoon'], fish: 'Raw shark' },
    'Harpoon — tuna/swordfish': { ops: ['Cage', null, 'Harpoon'], gear: ['Harpoon'], fish: 'Raw tuna' },
    'Small net — shrimp/anchovy': { ops: ['Net', null, 'Bait'], gear: ['Small fishing net'], fish: 'Raw shrimps' }
};

async function fisher(fishMethod: string, bank: boolean, threeTickFly = true) {
    const bot = new GatheringBot();
    running = bot;
    const tile = new Tile(2809, 3434);
    const { ops, gear, fish } = METHODS[fishMethod];
    const spot = { index: 17, id: 313, name: 'Fishing spot', tile, ops: [...ops], distance: 1, size: 1,
        anim: -1, level: 0, health: 0, totalHealth: 0, faceEntity: -1, inCombat: false };
    const pack = [...gear, 'Knife', 'Logs', fish].map((name, slot) => ({
        id: 100 + slot, slot, name, count: 1, comId: 3214, ops: [null, null, null, null, 'Drop']
    }));
    let tick = 0;
    let onTick = () => {};
    let anim = { seq: -1, cycle: 0, serial: 0 };
    spyOn(BotHost, 'addTickListener').mockImplementation(callback => { onTick = callback; return () => {}; });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition());
    spyOn(Game, 'tile').mockReturnValue(tile.translate(-1, 0));
    spyOn(Game, 'ingame').mockReturnValue(true);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'npcs').mockReturnValue([spot]);
    spyOn(reader, 'selfAnimState').mockImplementation(() => anim);
    const knife = spyOn(Input, 'useItemOnItem').mockReturnValue(true);
    const make = spyOn(actions, 'ifButton').mockReturnValue(true);
    const click = spyOn(Input, 'interactNpc').mockReturnValue(true);
    const drop = spyOn(Input, 'heldOp').mockReturnValue(true);
    bot.settings = new SettingsBag({ fishMethod, bank, location: 'Use Start Position', threeTickFly, purgePackOnStart: false });
    await bot.onStart();
    bot.setFishingTickTarget(17);
    function advance(seq?: number) {
        tick++;
        if (seq !== undefined) anim = { seq, cycle: 0, serial: tick };
        onTick();
    }
    return { bot, pack, spot, advance, knife, make, click, drop };
}

test.each([
    { name: fly, anchor: 623, delay: 0, op: 1 },
    { name: pike, anchor: 623, delay: 0, op: 1 },
    { name: lava, anchor: 622, delay: 3, op: 1 }
])('startup enables 3-tick for $name and sends a batch after one roll', async ({ name, anchor, delay, op }) => {
    const { bot, advance, knife, make, click } = await fisher(name, true);
    expect(bot.tickManipProfile().method).toBe('three-tick-fly');
    expect(bot.threeTickFishingMode()).toBe(true);
    advance(anchor);
    for (let i = 0; i < delay; i++) advance();
    expect(knife).toHaveBeenCalledTimes(1);
    expect(make.mock.calls).toEqual([[8889]]);
    expect(click.mock.calls).toEqual([[17, op]]);
});

test.each([sharks, 'Harpoon — tuna/swordfish'])('%s uses the harpoon every three ticks and banks a full catch', async method => {
    const { bot, pack, advance, knife, make, click, drop } = await fisher(method, true);
    expect(bot.gearKeepNamesList()).toEqual(expect.arrayContaining(['Harpoon', 'Knife', 'Logs']));
    advance(623);
    expect(click).not.toHaveBeenCalled();
    advance(618);
    advance(1248);
    expect(click).toHaveBeenCalledTimes(1);
    advance();
    expect(click.mock.calls).toEqual([[17, 3], [17, 3]]);
    advance(618);
    expect(click).toHaveBeenCalledTimes(3);
    expect(knife).toHaveBeenCalledTimes(2);
    expect(make.mock.calls).toEqual([[8889], [8889]]);
    while (pack.length < 28) pack.push({ ...pack[3], slot: pack.length });
    advance(1248);
    advance();
    advance(618);
    expect(new BankCatch(bot).validate()).toBe(true);
    expect(knife).toHaveBeenCalledTimes(2);
    expect(click).toHaveBeenCalledTimes(3);
    expect(drop).not.toHaveBeenCalled();
});

test('missed landing retries Harpoon and a changed spot cancels the batch', async () => {
    const { advance, click, spot, knife } = await fisher(sharks, true);
    advance(618);
    advance();
    advance();
    expect(click.mock.calls).toEqual([[17, 3], [17, 3]]);
    spot.ops[0] = 'Cage';
    advance(618);
    expect(knife).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(2);
});

test.each([true, false])('fly fishing respects bank=%s and clears its schedule between trips', async bank => {
    const { bot, advance, drop, click } = await fisher(fly, bank);
    advance(623);
    advance(623);
    bot.setFishingTickTarget(null);
    bot.setFishingTickTarget(17);
    advance();
    advance();
    expect(click.mock.calls).toEqual([[17, 1]]);
    expect(drop).toHaveBeenCalledTimes(bank ? 0 : 1);
});

test('power fishing drops only the catch before harpooning', async () => {
    const { advance, drop, click } = await fisher(sharks, false);
    advance(618);
    expect(drop.mock.calls).toEqual([[103, 3, 3214, 5]]);
    expect(click.mock.calls).toEqual([[17, 3]]);
});

test('a saved knife toggle does not activate for nets', async () => {
    const { bot } = await fisher('Small net — shrimp/anchovy', true);
    expect(bot.fishingGearPieces().map(piece => piece.name)).toEqual(['Small fishing net']);
});

test('a spot hop during fletching waits out the longer first harpoon delay', async () => {
    const { bot, advance, spot, click, knife } = await fisher(sharks, true);
    advance(618);
    advance(1248);
    spot.index = 23;
    advance();
    bot.setFishingTickTarget(23);
    advance(618);
    advance(1248);
    advance();
    advance();
    expect(knife).toHaveBeenCalledTimes(2);
    expect(click.mock.calls).toEqual([[17, 3], [23, 3], [23, 3], [23, 3]]);
    advance(618);
    advance(1248);
    advance();
    advance(618);
    expect(bot.threeTickDebug().batches).toEqual([1, 4, 8, 11]);
});

test('a fresh harpoon roll on the landing tick immediately starts the next cycle', async () => {
    const { bot, advance } = await fisher('Harpoon — tuna/swordfish', false);
    advance(618);
    advance(618);
    advance(1248);
    advance();
    advance(618);
    expect(bot.threeTickDebug().batches).toEqual([1, 2, 5]);
});

test('a lost fletching animation cannot leave the controller waiting on a stale harpoon', async () => {
    const { advance, knife, click } = await fisher(sharks, true);
    advance(618);
    advance();
    advance();
    advance();
    expect(click).toHaveBeenCalledTimes(3);
    advance();
    expect(knife).toHaveBeenCalledTimes(2);
});

test.each([true, false])('an ignored Harpoon click retries at the new spot without a shoreline sweep (3-tick %s)', async fast => {
    const { bot, click, pack, spot } = await fisher(sharks, true, fast);
    let tick = 0;
    const attempts: number[] = [];
    spyOn(Game, 'animating').mockReturnValue(false);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    click.mockImplementation(() => {
        attempts.push(tick);
        if (tick >= 4) pack.push({ ...pack[3], slot: pack.length });
        return true;
    });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async (done, limit) => {
        for (let i = 0; i < limit && !done(); i++) tick++;
        return done();
    });
    await new Gather(bot).execute();
    expect(attempts).toEqual([0, 4]);
    expect(bot.usable(`${spot.tile.x},${spot.tile.z}`)).toBe(true);
});

test('an ignored cast never retries on a spot that changed from sharks to swordfish', async () => {
    const { bot, spot, click } = await fisher(sharks, true);
    spyOn(Game, 'animating').mockReturnValue(false);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async done => {
        spot.ops[0] = 'Cage';
        return done();
    });
    await new Gather(bot).execute();
    expect(click.mock.calls).toEqual([[17, 3]]);
});

test('normal harpooning lets the server follow a moving spot while the cast animation is paused', async () => {
    const { bot, spot, click } = await fisher(sharks, true, false);
    spyOn(Game, 'animating').mockReturnValue(false);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(spot.index);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    await new Gather(bot).execute();
    expect(click).not.toHaveBeenCalled();
});
