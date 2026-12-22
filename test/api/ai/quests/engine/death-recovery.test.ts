import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import type { DeathPile } from '#/bot/api/ai/quests/engine/deathPile.js';
import { RETRY_WAITS_MS } from '#/bot/api/ai/quests/engine/setAside.js';
import { COINS, FIRST, SECOND, engineWorld, type EngineWorld } from './engine-world.fixture.js';

const MINUTE = 60_000;
const RUNE_SCIMITAR = 1333;
const RUNE_FULL_HELM = 1163;
const LOBSTER = 379;
const DEATH_TILE = { x: 3110, z: 3330, level: 0 };

let world: EngineWorld;
const food = runemysteries.food;
beforeEach(() => { world = engineWorld(); });
afterEach(() => { world.restore(); runemysteries.food = food; });

/** The account wakes up with nothing, a moment after it lay dead with a purse and a scimitar. */
async function die(over: Partial<DeathPile> = {}): Promise<void> {
    world.state.pile = {
        tile: DEATH_TILE, at: world.state.now, pack: [{ id: COINS, name: 'Coins', count: 900 }],
        worn: [{ id: RUNE_SCIMITAR, name: 'Rune scimitar', count: 1 }], ...over
    };
    world.state.pack.clear();
    world.state.worn.clear();
    world.state.death = true;
    await world.ticks(1);
}

const logged = (text: string): boolean => world.state.log.some(line => line.includes(text));

describe('the first death at a stage', () => {
    test('sends the account back for what it dropped, the dearest first', async () => {
        await world.ticks(1);
        await die();
        expect(world.state.fetched).toEqual([[RUNE_SCIMITAR, COINS]]);
        expect(world.state.running).toBe(FIRST);
    });

    test('leaves the pile where going back would be a second death, and says why', async () => {
        await world.ticks(1);
        world.state.pilePath = 400;
        await die();
        expect(world.state.fetched).toEqual([]);
        expect(logged('leaving what was dropped at (3110,3330): 400 tiles are too far')).toBe(true);
    });

    test('puts the lost weapon back on from the bank before the quest goes on', async () => {
        world.state.pilePath = null;
        world.state.bank.set(RUNE_SCIMITAR, 1);
        await world.ticks(1);
        await die();
        world.state.ran.length = 0;
        await world.ticks(8);
        const gear = [`withdraw|${RUNE_SCIMITAR}x1`, 'equip|Rune scimitar', 'custom|first'].map(key => world.state.ran.indexOf(key));
        expect(gear).toEqual([...gear].sort((a, b) => a - b));
        expect(gear[0]).toBeGreaterThanOrEqual(0);
        expect(world.state.worn).toEqual(new Set([RUNE_SCIMITAR]));
    });
});

test('the second death at a stage is followed by more food and armour in every slot', async () => {
    runemysteries.food = 8;
    world.host.foodItem = () => 'Lobster';
    world.state.pilePath = null;
    world.state.bank.set(LOBSTER, 100).set(RUNE_SCIMITAR, 5).set(RUNE_FULL_HELM, 1);
    await world.ticks(1);
    await die();
    await world.ticks(12);
    expect(world.state.pack.get(LOBSTER)).toBe(8);
    expect(world.state.worn).toEqual(new Set([RUNE_SCIMITAR]));
    await die();
    await world.ticks(12);
    expect(world.state.pack.get(LOBSTER)).toBe(12);
    expect(world.state.worn).toEqual(new Set([RUNE_SCIMITAR, RUNE_FULL_HELM]));
    expect(world.state.fetched).toEqual([]);
});

describe('the third death at a stage', () => {
    async function dieThrice(): Promise<void> {
        world.state.picked = [FIRST, SECOND];
        world.state.pilePath = null;
        await world.ticks(1);
        for (let i = 0; i < 3; i++) await die();
    }

    test('puts the quest aside for the longest wait, and the next one runs', async () => {
        await dieThrice();
        const longest = Math.max(...RETRY_WAITS_MS);
        expect(world.engine['asides'].retryAt(FIRST)! - world.state.now).toBeGreaterThan(longest - MINUTE);
        await world.ticks(2);
        expect(world.state.running).toBe(SECOND);
        expect(world.row(FIRST)?.reasons.join(' ')).toContain('3 deaths');
    });

    test('leaves it one more try, which one more death ends for the session', async () => {
        await dieThrice();
        world.state.picked = [FIRST];
        await world.ticks(50, MINUTE);
        expect(world.state.running).toBe(FIRST);
        await die();
        await world.ticks(3);
        expect(world.engine['asides'].retryAt(FIRST)).toBeNull();
        expect(world.state.finished[0]).toContain('queue drained');
    });
});

test('deaths before a new stage do not count at it', async () => {
    world.state.pilePath = null;
    await world.ticks(1);
    await die();
    await die();
    world.state.stage = 4;
    await world.ticks(1);
    await die();
    expect(world.engine['deathCounts'].get(FIRST)).toBe(1);
    expect(world.engine['blocked'].has(FIRST)).toBe(false);
});
