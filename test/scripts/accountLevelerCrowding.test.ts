import { expect, test } from 'bun:test';
import { SECONDARY_SOURCES } from '#/bot/data/herbloreSecondarySources.js';
import { MINING_LOCATIONS } from '#/bot/data/miningLocations.js';
import { CrowdWatch, crowdKey, spotCrowded, trainingArea } from '#/bot/scripts/AccountLeveler/crowding.js';
import { flaxPlan } from '#/bot/scripts/AccountLeveler/economyProduction.js';
import { alternateMine, methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills, planNext, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

const spot = { x: 100, z: 100, level: 0 };
const area = { spot, radius: 10, bank: { ...spot, x: 110 } };
const peer = (name: string, x = 101, level = 0) => ({ name, tile: { ...spot, x, level } });

test('requires two individual peers to stay ten seconds, excluding self, other floors and the bank', () => {
    const watch = new CrowdWatch();
    const sample = (second: number) => watch.observe(second * 1000, area, spot, 'Player', [
        peer('PLAYER'), peer('One'), peer(second < 6 ? 'Passerby' : 'Two'), peer('Banker', 110), peer('Upstairs', 101, 1)
    ]);
    for (let second = 0; second < 16; second++) expect(sample(second)).toBe(false);
    expect(sample(16)).toBe(true);
    expect(watch.observe(17000, area, area.bank, 'Player', [peer('One'), peer('Two')])).toBe(false);
    expect(sample(18)).toBe(false);
    expect(sample(40)).toBe(false);
});

test.each([...SECONDARY_SOURCES])('checks for one other player only at ground sources for $name', source => {
    const site = trainingArea({ id: source.id, label: source.name, script: 'HerbloreSecondaries', objective: 'economy',
        settings: { secondary: source.name }, needs: [], travel: source.bank });
    if (source.mode !== 'loot' && source.mode !== 'loot_process') {
        expect(site).toBeUndefined();
        return;
    }
    const anchor = source.anchor!;
    expect(site?.spot).toEqual(anchor);
    const watch = new CrowdWatch();
    const edge = { ...anchor, x: anchor.x + source.searchRadius };
    const occupied = (tile = edge, here = anchor, name: string | null = 'Other') =>
        watch.observe(1000, site!, here, 'Player', [{ name, tile }]);
    expect(occupied(edge, source.bank!)).toBe(false);
    expect(occupied({ ...edge, x: edge.x + 1 })).toBe(false);
    expect(occupied({ ...edge, level: 1 })).toBe(false);
    expect(occupied(anchor, anchor, 'PLAYER')).toBe(false);
    expect(watch.observe(1000, site!, anchor, null, [{ name: null, index: 42, tile: anchor }], 42)).toBe(false);
    expect(occupied()).toBe(true);
    expect(occupied(edge, { ...edge, x: edge.x + 4 })).toBe(true);
    expect(occupied(edge, { ...edge, x: edge.x + 5 })).toBe(false);
    expect(occupied(anchor, anchor, null)).toBe(true);
});

test('the crowd watcher skips fishing', () => {
    expect(trainingArea({ id: 'fish', label: 'Fish', script: 'Fisher', objective: 'fishing', needs: [], settings: { location: 'Catherby' } })).toBeUndefined();
});

test('flax picking and spinning ignore crowds and existing field cooldowns', () => {
    const s: LevelerSnapshot = { levels: { crafting: 20 }, stock: { coins: 1000 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    const memory = emptyMemory();
    memory.cooldowns[crowdKey({ x: 2741, z: 3444 })] = 2000;
    const crafting = methodFor(s, 'crafting', memory, () => 0)!;
    expect(crafting.settings).toMatchObject({ picking: true, spinning: true });
    for (const plan of [crafting, flaxPlan()]) {
        expect(resolveActivity(s, plan, memory, () => 0).kind).toBe('activity');
        expect(trainingArea(plan)).toBeUndefined();
    }
});

test('woodcutting rotates to another available site until its crowd cooldown expires', () => {
    const s: LevelerSnapshot = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 60])), stock: { coins: 500000, shrimps: 30 },
        bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    const memory = emptyMemory();
    const choose = () => methodFor(s, 'woodcutting', memory, () => 0)!;
    const original = choose();
    const first = trainingArea(original)!;
    expect(original.settings.location).toBe('Seers Willows');
    memory.cooldowns[crowdKey(first.spot)] = s.now + 30 * 60000;
    expect(resolveActivity(s, original, memory, () => 0).kind).toBe('blocked');
    const other = choose();
    expect(other.settings.location).toBe('Draynor Willows');
    memory.cooldowns[crowdKey(trainingArea(other)!.spot)] = s.now + 30 * 60000;
    expect(choose()).toBeNull();
    s.now += 30 * 60000;
    expect(choose().id).toBe(original.id);
});

test('nearby training anchors share the cooldown on the same floor', () => {
    const memory = emptyMemory();
    memory.cooldowns[crowdKey(spot)] = 2000;
    expect(spotCrowded({ ...spot, x: 105 }, memory, 1000)).toBe(true);
    expect(spotCrowded({ ...spot, level: 1 }, memory, 1000)).toBe(false);
    expect(spotCrowded({ ...spot, z: 120 }, memory, 1000)).toBe(false);
    expect(spotCrowded(spot, memory, 2000)).toBe(false);
});

test.each([
    { mining: 59, hero: false, wilderness: true, desert: false },
    { mining: 60, hero: true, wilderness: false, desert: true },
    { mining: 60, hero: false, wilderness: false, desert: false }
])('coal rotation respects quest access, Mining level and Wilderness settings: %j', ({ mining, hero, wilderness, desert }) => {
    const s: LevelerSnapshot = { levels: { ...Object.fromEntries(enabledSkills.map(skill => [skill, 70])), mining },
        stock: { coins: 10000, shark: 4, lobster: 60, 'rune pickaxe': 1 }, bankReady: true,
        quests: { "Hero's Quest": hero, 'The Tourist Trap': desert }, target: 70, wilderness, now: 1000 };
    const memory = emptyMemory();
    const first = producer(s, 'economy', { item: 'Coal', count: 2000 }, memory, () => 0)!;
    expect(first.settings.location).toBe(mining >= 60 ? 'Mining Guild' : 'Barbarian Village');
    const visited = new Set<string>();
    let mine: typeof first | null = first;
    while (mine) {
        const location = String(mine.settings.location);
        expect(visited.has(location)).toBe(false);
        visited.add(location);
        expect(mine.output).toEqual({ item: 'Coal', count: 2000 });
        expect(mine.needs).toContainEqual({ item: 'Shark', count: 4, carry: 4 });
        if (location.startsWith('Desert')) expect(mine.settings).toMatchObject({ food: 'Shark', foodWithdraw: 4 });
        if (location.startsWith('Wilderness')) {
            expect(mine.wilderness).toBe(true);
            expect(mine.settings).toMatchObject({ food: 'Shark', foodWithdraw: 4 });
        }
        memory.cooldowns[crowdKey(trainingArea(mine)!.spot)] = 2000;
        mine = alternateMine(s, mine, memory, () => 0);
    }
    expect([...visited].sort()).toEqual(['Barbarian Village', 'Coal Trucks', 'Dwarven Mine', 'Edgeville Dungeon Mine',
        ...(mining >= 60 ? ['Mining Guild'] : []), ...(hero ? ['Heroes Guild'] : []), ...(desert ? ['Desert Mining Camp Surface'] : []),
        ...(wilderness ? ['Wilderness Skeleton Mine', 'Wilderness Hobgoblin Mine'] : [])].sort());
    s.now = 2000;
    expect(producer(s, 'economy', { item: 'Coal', count: 2000 }, memory, () => 0)?.id).toBe(first.id);
});

test('iron leaves the crowded Varrock and Rimmington mines for Al Kharid and packs food for its scorpions', () => {
    const s: LevelerSnapshot = { levels: { mining: 30 }, stock: { lobster: 4 }, bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1000 };
    const memory = emptyMemory();
    const choose = () => producer(s, 'smithing', { item: 'Iron ore', count: 9 }, memory, () => 0)!;
    for (const name of ['Southeast Varrock Mine', 'Rimmington Mine']) {
        const mine = choose();
        expect(mine.settings.location).toBe(name);
        memory.cooldowns[crowdKey(trainingArea(mine)!.spot)] = 2000;
    }
    const next = choose();
    expect(next.settings).toMatchObject({ location: 'Al Kharid Mine', rocks: ['Iron'], food: 'Lobster', foodWithdraw: 4 });
    expect(next.needs).toContainEqual({ item: 'Lobster', count: 4, carry: 4 });
    expect(next.needs.some(need => need.item === 'Coins')).toBe(false);
});

test('Mining 60 cannot bypass Dwarven iron food requirements through the Mining Guild', () => {
    const s: LevelerSnapshot = { levels: { mining: 60 }, stock: { 'rune pickaxe': 1 }, bankReady: true,
        quests: {}, target: 70, wilderness: false, now: 1000 };
    const memory = emptyMemory();
    const choose = () => methodFor(s, 'mining', memory, () => 0);
    const original = choose()!;
    for (const mine of MINING_LOCATIONS) {
        if (mine.name !== 'Dwarven Mine' && mine.name !== 'Mining Guild') memory.cooldowns[crowdKey(mine.spot)] = 2000;
    }
    expect(choose()).toBeNull();
    expect(alternateMine(s, original, memory, () => 0)).toBeNull();

    s.stock.lobster = 4;
    expect(choose()?.settings).toMatchObject({ location: 'Dwarven Mine', rocks: ['Iron'], food: 'Lobster', foodWithdraw: 4 });
});

test('trout cannot unlock Edgeville Dungeon for a smithing iron order below combat 85', () => {
    const s: LevelerSnapshot = { levels: { mining: 41, attack: 30, strength: 30, defence: 30, hitpoints: 31 },
        stock: { trout: 12, 'rune pickaxe': 1 }, bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000 };
    const memory = emptyMemory();
    const choose = () => producer(s, 'smithing', { item: 'Iron ore', count: 9 }, memory, () => 0);
    const original = choose()!;
    for (const mine of MINING_LOCATIONS) {
        if (mine.name !== 'Edgeville Dungeon Mine' && mine.resources?.includes('iron')) memory.cooldowns[crowdKey(mine.spot)] = 2000;
    }
    expect(choose()).toBeNull();
    expect(alternateMine(s, original, memory, () => 0)).toBeNull();

    s.levels = { mining: 41, attack: 70, strength: 70, defence: 70, prayer: 40, hitpoints: 67 };
    expect(choose()).toBeNull();
    s.levels.hitpoints++;
    expect(choose()).toMatchObject({ id: 'mine-iron-edgeville-dungeon-mine', output: { item: 'Iron ore', count: 1000 } });
});

test('firemaking cuts a bank lot of yews before burning, even with crowded camps or a market offer', () => {
    const s: LevelerSnapshot = {
        levels: { ...Object.fromEntries(enabledSkills.map(skill => [skill, 70])), firemaking: 60 },
        stock: { coins: 500000, lobster: 30, tinderbox: 1, 'rune axe': 1 },
        bankReady: true, quests: {}, target: 70, wilderness: false, now: 1000,
        marketItem: need => need.item === 'Yew logs' ? 1515 : undefined
    };
    const memory = emptyMemory();
    memory.cooldowns[crowdKey({ x: 3087, z: 3470 })] = 5000;
    const choose = () => planNext(s, memory, () => 0);
    expect(choose()).toMatchObject({ queue: [
        { script: 'Woodcutter', settings: { location: 'Seers Yews (cemetery)', bank: true }, output: { item: 'Yew logs', count: 1000 } },
        { script: 'Firemaker', settings: { logType: 'Yew logs' } }
    ] });
    delete s.stock.lobster;
    expect(choose()).toMatchObject({ plan: { script: 'Woodcutter', settings: { location: 'Edgeville Yews' }, output: { count: 1000 } } });
    s.stock['yew logs'] = 1000;
    expect(choose()).toMatchObject({ queue: [{ script: 'Firemaker', settings: { logType: 'Yew logs' } }] });
});

test('the crowd watcher allows suppliers and Prayer trainees to swarm red dragons', () => {
    for (const objective of ['economy', 'prayer'] as const) {
        expect(trainingArea({ id: 'prayer-green-dragons', label: 'Green dragons', script: 'JiveDragons', objective, needs: [], settings: { site: 'wilderness-green' } })?.spot).toEqual({ x: 3096, z: 3814, level: 0 });
        expect(trainingArea({ id: 'prayer-red-dragons', label: 'Red dragons', script: 'JiveDragons', objective, needs: [], settings: { site: 'wilderness-red' } })).toBeUndefined();
    }
});
