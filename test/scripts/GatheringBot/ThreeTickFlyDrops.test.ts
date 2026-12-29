import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { resolveFishMethod } from '#/bot/data/fishingMethods.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';

afterEach(() => mock.restore());

function droppable(methodName: string, names: string[]): (string | null)[] {
    const bot = new GatheringBot();
    bot['fishMethod'] = resolveFishMethod(methodName);
    const pack: InvItemSnapshot[] = names.map((name, slot) => ({
        name, slot, id: 1000 + slot, count: 1, comId: 3214, ops: [null, null, null, null, 'Drop']
    }));
    spyOn(reader, 'inventory').mockReturnValue(pack);
    return bot['threeTickDroppable']().map(item => item.name);
}

test('fly 3-tick starts with boots and drops only trout and salmon', () => {
    expect(droppable('Fly fishing — trout/salmon', [
        'Leather boots', 'Raw trout', 'Leather gloves', 'Raw salmon', 'Casket', 'Oyster', 'Seaweed', 'Raw lobster', 'Knife', 'Logs'
    ])).toEqual(['Raw trout', 'Raw salmon']);
});

test('pike 3-tick drops only pike and leaves boots and unrelated raw fish', () => {
    expect(droppable('Bait rod — pike', ['Leather boots', 'Raw pike', 'Raw trout', 'Raw salmon', 'Knife', 'Logs']))
        .toEqual(['Raw pike']);
});

test('lava eel 3-tick drops only lava eel and keeps boots and other junk', () => {
    expect(droppable('Oily rod — lava eel', ['Oyster', 'Raw lava eel', 'Leather gloves', 'Leather boots', 'Knife', 'Logs']))
        .toEqual(['Raw lava eel']);
});
