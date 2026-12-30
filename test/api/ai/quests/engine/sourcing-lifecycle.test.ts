import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { FIGHT_PURSE } from '#/bot/api/ai/quests/engine/fightStash.js';
import type { QuestPreparationRequest } from '#/bot/api/ai/quests/engine/preparationTypes.js';
import { fightStep, prepareItem } from '#/bot/api/ai/quests/engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { itemIds } from '#/bot/data/itemName.js';
import Tile from '#/bot/geometry/Tile.js';
import { COINS, FIRST, SECOND, engineWorld, work, type EngineWorld } from './engine-world.fixture.js';

const HAMMER = itemIds('Hammer')[0]!;
const GHOSTSPEAK = itemIds('Ghostspeak amulet')[0]!;
const LUMBRIDGE_SHOP = { npc: 'Shop keeper', anchor: new Tile(3212, 3247, 0) };
const BUY_HAMMER: QuestStep = { kind: 'buy', item: 'Hammer', qty: 1, shop: LUMBRIDGE_SHOP, estGp: 5 };

let world: EngineWorld;
beforeEach(() => { world = engineWorld(); });
afterEach(() => world.restore());

const needsHammer = (step: QuestStep) => (snap: QuestSnapshot): QuestStep => snap.invIds?.has(HAMMER) ? work('hammer in hand') : step;
const placesAsked = (): (string | undefined)[] => [...new Set(world.state.ran.filter(key => key.startsWith('buy|')).map(key => key.split('|')[3]))];

describe('a source that fails', () => {
    test('gives way to the next one instead of being asked until the quest parks', async () => {
        world.state.pack.set(COINS, 500);
        world.state.decide[FIRST] = needsHammer(BUY_HAMMER);
        world.state.refuses = step => step.kind === 'buy' && step.shop.npc !== 'Arhein';
        await world.ticks(16, 60_000);
        expect(placesAsked()).toEqual(['Shop keeper', 'Shantay', 'Arhein']);
        expect(world.state.ran.at(-1)).toBe('custom|hammer in hand');
        expect(world.state.log).toContain("  no Hammer from Shop keeper's shop at (3212,3247): another source is next");
        expect(world.state.log.filter(line => line.includes('recovery'))).toEqual([]);
    });

    test('is waited for once where another account may have taken it', async () => {
        world.state.decide[FIRST] = () => ({ kind: 'grabGround', item: 'Bucket', anchor: new Tile(3225, 3294, 0) });
        world.state.refuses = step => step.kind === 'grabGround' && step.anchor.x === 3225;
        await world.ticks(6);
        expect(world.state.awaited).toEqual(['Bucket']);
        expect(world.state.pack.get(itemIds('Bucket')[0]!)).toBeGreaterThan(0);
    });

    test('says what was tried once none is left, and lets the next quest run', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.pack.set(COINS, 500);
        world.state.decide[FIRST] = needsHammer(BUY_HAMMER);
        world.state.refuses = step => step.kind === 'buy' || step.kind === 'grabGround';
        await world.ticks(60);
        expect(world.row(FIRST)?.reasons[0]).toMatch(/^cannot get 1 Hammer: tried Shop keeper's shop at \(3212,3247\), .*the spawn at \(2684,3318\)/);
        expect(world.state.ran).toContain('custom|second');
    });
});

describe('the preparation of the host', () => {
    let asked: QuestPreparationRequest[];

    function host(answer: () => Promise<'ready' | 'working'>): void {
        asked = [];
        world.host.prepare = request => { asked.push(request); return answer(); };
        world.state.bank.set(COINS, 5000);
        world.state.decide[FIRST] = needsHammer(prepareItem('Hammer'));
    }

    test('that fails at an item leaves it to the shops', async () => {
        host(async () => { throw new Error('No unattended source for Hammer'); });
        await world.ticks(20);
        expect(asked).toHaveLength(1);
        expect(world.state.ran.at(-1)).toBe('custom|hammer in hand');
        expect(world.state.log.some(line => line.includes('No unattended source for Hammer; looking for another source'))).toBe(true);
    });

    test('that says it is ready without the item is not asked again', async () => {
        host(async () => 'ready');
        await world.ticks(20);
        expect(asked).toHaveLength(1);
        expect(world.state.ran.at(-1)).toBe('custom|hammer in hand');
    });

    test('that brings the item is followed by its withdrawal', async () => {
        host(async () => { world.state.bank.set(HAMMER, 1); return 'ready'; });
        await world.ticks(20);
        expect(world.state.ran.filter(key => key.startsWith('buy|'))).toEqual([]);
        expect(world.state.ran.at(-1)).toBe('custom|hammer in hand');
    });

    test('that cannot train a level sets the quest aside with the reason, not the script', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.level = 20;
        host(async () => { throw new Error('No unattended training for Mining 30'); });
        world.state.decide[FIRST] = () => ({ kind: 'wait', reason: 'needs Mining 30', prepareSkills: [{ skill: 'mining', level: 30 }] });
        await world.ticks(10);
        expect(world.row(FIRST)?.reasons[0]).toBe('No unattended training for Mining 30');
        expect(world.state.running).toBe(SECOND);
        expect(world.state.finished).toEqual([]);
    });
});

test('coins and one-of-a-kind items a fight does not need are banked before it, and drawn again after', async () => {
    let won = false;
    world.state.pack.set(COINS, 5000).set(GHOSTSPEAK, 1);
    world.state.bankOpen = true;
    const carried: (number | undefined)[][] = [];
    const seen = (): void => { carried.push([world.state.pack.get(COINS), world.state.pack.get(GHOSTSPEAK)]); };
    world.state.decide[FIRST] = () => won ? work('walk home', () => { seen(); return true; }) : fightStep('kill the count', async () => { seen(); won = true; return true; });
    await world.ticks(6);
    expect(carried[0]).toEqual([FIGHT_PURSE, undefined]);
    expect(carried.at(-1)).toEqual([5000, 1]);
});
