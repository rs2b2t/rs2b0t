import { describe, expect, test } from 'bun:test';

import { MM_FLAG, MM_OBJ, MM_STAGE, MM_TILE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { demonPost, hiddenAt, peekFrom, visitOdds } from '#/bot/api/ai/quests/defs/monkeymadness/cornerFight.js';
import { cornerArm } from '#/bot/api/ai/quests/defs/monkeymadness/demonShot.js';
import { decideMonkeyMadness } from '#/bot/api/ai/quests/defs/monkeymadness/index.js';
import { Pocket, RAVINE_WAY, bestFood, biteNow, eatLine, healing, pocketLost, ravineLeast, ravineStep, slotHeal, turnBackAt } from '#/bot/api/ai/quests/defs/monkeymadness/noPrayer.js';
import { archersAt, clickAhead, coverOf, planQuietWay } from '#/bot/api/ai/quests/defs/monkeymadness/quietWay.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import Tile from '#/bot/geometry/Tile.js';

const LOBSTER = 379;
const SHARK = 385;
const TROUT = 333;
const CAKE = 1891;
const GOLD_BAR = 2357;
const DENTURES = 4006;
const ENCHANTED_BAR = 4007;
const MOULD = 4020;
const AMULET = 4021;
const TALISMAN = 4023;
const GREEGREE = 4031;
const SIGIL = 4035;
const BONES = 3183;
const LAW = 563;
const AIR = 556;
const FIRE = 554;
const MIND = 558;
const CHAOS = 562;
const PLATEBODY = 1127;
const STACKS = [LAW, AIR, FIRE, MIND, CHAOS];
const CAST = { [LAW]: 1, [AIR]: 3, [FIRE]: 1 };
const BANK: Record<number, number> = { [LAW]: 10, [AIR]: 300, [FIRE]: 400, [MIND]: 200, [LOBSTER]: 200, [GOLD_BAR]: 2 };

function snap(over: Omit<Partial<QuestSnapshot>, 'bank'> & { stage: number; pack?: Record<number, number>; bank?: Record<number, number>; flags?: string[] }): QuestSnapshot {
    const { stage, pack = {}, bank = BANK, flags = [], ...rest } = over;
    const toMap = (counts: Record<number, number>): Map<number, number> => new Map(Object.entries(counts).map(([id, n]) => [Number(id), n]));
    const used = Object.entries(pack).reduce((sum, [id, n]) => sum + (STACKS.includes(Number(id)) ? 1 : n), 0);
    return {
        journal: 'inProgress', inv: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0, bankKnown: true,
        invIds: toMap(pack), bankIds: toMap(bank), freeSlots: 28 - used, tile: { x: 3185, z: 3440, level: 0 },
        magic: 25, prayerLevel: 1, hitpoints: 32, defence: 1, ranged: 1, attack: 1, progress: { stage, flags: new Set(flags) }, ...rest
    };
}

function drawn(step: QuestStep): Record<number, number> {
    if (step.kind !== 'withdraw') throw new Error(`no withdrawal: ${JSON.stringify(step)}`);
    return Object.fromEntries(step.items.map(item => [item.id!, item.qty]));
}

describe('an account without protection prayers', () => {
    test('is refused by Hitpoints 32 and Magic 25 alone', () => {
        const start = (over: Omit<Partial<QuestSnapshot>, 'bank'>): QuestStep => decideMonkeyMadness(snap({ stage: 0, journal: 'notStarted', ...over }));
        expect(start({}).kind).not.toBe('wait');
        expect(start({ hitpoints: 31 })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Hitpoints 32') });
        expect(start({ magic: 24 })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Magic 25') });
    });

    test('with Prayer 37 keeps the prayed levels', () => {
        const start = decideMonkeyMadness(snap({ stage: 0, journal: 'notStarted', prayerLevel: 37 }));
        expect(start).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Hitpoints 45') });
    });

    test('leaves the bank with 220 hitpoints of healing, the cast home and no potion', () => {
        const kit = drawn(decideMonkeyMadness(snap({ stage: MM_STAGE.GARKOR, bank: { ...BANK, 2434: 10, 2552: 1 } })));
        expect(kit).toMatchObject({ [GOLD_BAR]: 1, [LAW]: 1, [AIR]: 3, [FIRE]: 1, [LOBSTER]: 22 });
        expect(kit[2434] ?? kit[2552]).toBeUndefined();
    });

    test('says what its food heals when that is too little, and which rune it lacks', () => {
        expect(decideMonkeyMadness(snap({ stage: MM_STAGE.GARKOR, bank: { ...BANK, [LOBSTER]: 5, [TROUT]: 50 } }))).toMatchObject({
            kind: 'wait', reason: expect.stringContaining('heals 220 hitpoints')
        });
        expect(decideMonkeyMadness(snap({ stage: MM_STAGE.GARKOR, bank: { ...BANK, [LAW]: 0 } }))).toMatchObject({ kind: 'wait', reason: expect.stringContaining('1 Law rune') });
    });

    test('banks the worse food for the better', () => {
        const step = decideMonkeyMadness(snap({ stage: MM_STAGE.GARKOR, pack: { ...CAST, [GOLD_BAR]: 1, [TROUT]: 22 } }));
        expect(step).toMatchObject({ kind: 'deposit', caps: [{ id: TROUT, qty: 0 }] });
    });

    test('takes its armour off for the trip', () => {
        const step = decideMonkeyMadness(snap({ stage: MM_STAGE.GARKOR, wornIds: new Set([PLATEBODY]) }));
        expect(step).toMatchObject({ kind: 'custom', name: 'Monkey Madness: the worn armour off' });
    });

    test.each([
        { what: 'by Zooknock, in the fight', prayer: 1, at: MM_TILE.zooknock, worn: false, name: 'Monkey Madness: home with the greegree' },
        { what: 'at the beach', prayer: 1, at: new Tile(2802, 2707, 0), worn: false, name: 'Monkey Madness: Garkor sees the disguise' },
        { what: 'already a monkey', prayer: 1, at: MM_TILE.zooknock, worn: true, name: 'Monkey Madness: Garkor sees the disguise' },
        { what: 'with a protection prayer', prayer: 43, at: MM_TILE.zooknock, worn: false, name: 'Monkey Madness: Garkor sees the disguise' },
    ])('puts the greegree on away from the skeletons: $what', ({ prayer, at, worn, name }) => {
        const disguise: Record<number, number> = { [MM_OBJ.AMULET]: 1, [MM_OBJ.GREEGREE]: 1 };
        const step = decideMonkeyMadness(snap({
            stage: MM_STAGE.DISGUISE, tile: at, prayerLevel: prayer, bankKnown: false,
            pack: { ...CAST, [LOBSTER]: 6, ...(worn ? {} : disguise) }, wornIds: new Set(worn ? [MM_OBJ.AMULET, MM_OBJ.GREEGREE] : [])
        }));
        expect(step).toMatchObject({ kind: 'custom', name });
    });

    const HOME = 'Monkey Madness: home for fresh food';

    test('goes home from the village before the trap dungeon, and from the beach under the healing the way in needs', () => {
        const parts = { [GOLD_BAR]: 1, [DENTURES]: 1, [MOULD]: 1 };
        const at = (tile: Tile, food: number, pack: Record<number, number> = parts): QuestStep =>
            decideMonkeyMadness(snap({ stage: MM_STAGE.ZOOKNOCK, tile, bankKnown: false, pack: { ...CAST, ...pack, [LOBSTER]: food } }));
        expect(at(MM_TILE.garkor, 20)).toMatchObject({ name: HOME });
        expect(at(MM_TILE.atollLumdo, 20)).toMatchObject({ name: 'Monkey Madness: Zooknock (first)' });
        expect(at(MM_TILE.atollLumdo, 14)).toMatchObject({ name: HOME });
        expect(at(MM_TILE.zooknock, 3)).toMatchObject({ name: 'Monkey Madness: Zooknock (first)' });
        expect(at(MM_TILE.garkor, 10, { [GOLD_BAR]: 1 })).toMatchObject({ name: 'Monkey Madness: the denture crate' });
        // Why: with no rune for the spell the bridge is the only way left, as it is with prayer.
        expect(decideMonkeyMadness(snap({ stage: MM_STAGE.ZOOKNOCK, tile: MM_TILE.garkor, bankKnown: false, pack: { ...parts, [LOBSTER]: 20 } }))).toMatchObject({ name: 'Monkey Madness: Zooknock (first)' });
    });

    test('goes home from Zooknock with the bar for the temple', () => {
        const step = decideMonkeyMadness(snap({ stage: MM_STAGE.ITEMS, tile: MM_TILE.zooknock, bankKnown: false, pack: { ...CAST, [ENCHANTED_BAR]: 1, [MOULD]: 1, [LOBSTER]: 10 } }));
        expect(step).toMatchObject({ name: HOME });
    });

    test("fetches the child's talisman before the bones", () => {
        const items = (pack: Record<number, number>, bank = BANK): QuestStep => decideMonkeyMadness(snap({ stage: MM_STAGE.ITEMS, flags: [MM_FLAG.AMULET_DONE], pack: { [AMULET]: 1, ...pack }, bank }));
        expect(drawn(items({}))).toMatchObject({ [LOBSTER]: 22 });
        expect(drawn(items({ [TALISMAN]: 1 }, { ...BANK, [BONES]: 1 }))).toEqual({ [BONES]: 1 });
    });

    test('as a monkey takes the kit it always took', () => {
        const step = decideMonkeyMadness(snap({ stage: MM_STAGE.DISGUISE, pack: { [AMULET]: 1, [GREEGREE]: 1 } }));
        expect(drawn(step)[LOBSTER]).toBe(18);
    });

    test('eats for the jungle before the shipyard', () => {
        expect(drawn(decideMonkeyMadness(snap({ stage: MM_STAGE.SHIPYARD, pack: { 4004: 1 } })))).toEqual({ [LOBSTER]: 8 });
    });

    test('goes to the demon with a spell and 25 casts of it at the least', () => {
        const demon = (bank: Record<number, number>): QuestStep => decideMonkeyMadness(snap({ stage: MM_STAGE.DEMON, pack: { [SIGIL]: 1 }, bank }));
        const kit = drawn(demon(BANK));
        expect(kit).toMatchObject({ [MIND]: 90, [FIRE]: 271, [AIR]: 183, [LAW]: 1 });
        expect(kit[LOBSTER]).toBeGreaterThan(9);
        expect(demon({ ...BANK, [MIND]: 24 })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('25 casts') });
        expect(demon({ ...BANK, [LOBSTER]: 5 })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('heals 110') });
    });
});

describe('food counted in hitpoints', () => {
    const count = (counts: Record<number, number>) => (id: number): number => counts[id] ?? 0;

    test('counts a cake as its three bites and no more than the eater can use of a shark', () => {
        expect(slotHeal('Cake', 32)).toBe(12);
        expect(slotHeal('Shark', 32)).toBe(12);
        expect(slotHeal('Shark', 60)).toBe(20);
        expect(healing(count({ [LOBSTER]: 2, [CAKE]: 1 }), 32)).toBe(36);
    });

    test('picks the best first', () => {
        expect([...bestFood(count({ [TROUT]: 9, [LOBSTER]: 3, [SHARK]: 2 }), 6, 60)]).toEqual([[SHARK, 2], [LOBSTER, 3], [TROUT, 1]]);
    });

    test('bites what fits, and at the line whatever there is', () => {
        const foods = [{ heal: 12 }, { heal: 7 }, { heal: 20 }];
        expect(biteNow(foods, 20, 32, 14)?.heal).toBe(12);
        expect(biteNow(foods, 26, 32, 14)).toBeNull();
        expect(biteNow([{ heal: 20 }], 14, 32, 14)?.heal).toBe(20);
        expect(biteNow(foods, 32, 32, 40)).toBeNull();
    });

    test('eats earlier the more archers see it, and as a monkey only when low', () => {
        const village = MM_TILE.garkor;
        expect([0, 1, 2, 3, 6].map(n => eatLine(village, 32, false, n))).toEqual([10, 14, 18, 24, 24]);
        expect(eatLine(village, 32, true, 6)).toBe(10);
        expect(eatLine(MM_TILE.templeTrapStand, 32, false, 0)).toBe(22);
    });

    test('turns back later near the end of the trap dungeon and sooner in the jail', () => {
        const at = (x: number, z: number): number => turnBackAt(new Tile(x, z, 0));
        expect([at(2763, 9103), at(2740, 9098), at(2702, 9145), at(2744, 9146), at(2774, 9144), at(2798, 9138)]).toEqual([40, 40, 40, 30, 20, 12]);
        expect([at(2771, 2793), at(2765, 2782), at(2801, 9169), at(2807, 9201)]).toEqual([100, 40, 20, 40]);
        expect(ravineLeast(true)).toBeGreaterThanOrEqual(at(2771, 2793));
    });
});

describe('the ravine without a prayer', () => {
    test.each([
        { what: 'fit, out of sight: into it', at: 0, here: 0, arrow: 0, hp: 32, to: 1 },
        { what: 'hurt, out of sight: it eats first', at: 0, here: 0, arrow: 0, hp: 20, to: 0 },
        { what: 'three quarters are enough', at: 0, here: 0, arrow: 0, hp: 24, to: 1 },
        { what: 'arrows coming: it stays', at: 1, here: 60_000, arrow: 500, hp: 30, to: 1 },
        { what: 'no arrow for a minute: one further', at: 1, here: 60_000, arrow: 60_000, hp: 30, to: 2 },
        { what: 'just come: it stays', at: 1, here: 1000, arrow: 60_000, hp: 30, to: 1 },
        { what: 'under a third: back to cover', at: 2, here: 60_000, arrow: 500, hp: 10, to: 0 },
        { what: 'the last tile', at: 2, here: 60_000, arrow: 60_000, hp: 30, to: RAVINE_WAY.length - 1 }
    ])('$what', ({ at, here, arrow, hp, to }) => {
        expect(ravineStep(at, here, arrow, hp, 32)).toBe(to);
    });
});

/** A repeatable random source. */
function rolls(seed: number): (n: number) => number {
    return n => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return Math.floor(seed / 0x7fffffff * n);
    };
}

/** One way down the trapdoor by the server's rules: two guards of up to 14 every fourth tick, a climb of four ticks, three zombies of up to 7 twice below. */
function pocketRun(roll: (n: number) => number, maxHp: number, food: number, heal: number): boolean {
    const pocket = new Pocket();
    const next = [2 + roll(2), 2 + roll(3)];
    let hp = maxHp;
    let openAt = 0;
    let gone = 0;
    let owed = 0;
    let struck = false;
    for (let tick = 1; tick < 400; tick++) {
        const act = pocket.next({ tick, hp, maxHp, struck, open: openAt > 0 && tick >= openAt, food: food > 0 });
        struck = false;
        const now = tick + 1;
        if (!gone) {
            if (act.bite) {
                hp = Math.min(hp + heal, maxHp);
                food--;
            }
            if (act.click === 'Open') openAt = now + 1;
            if (act.click === 'Climb-down') gone = now + 4;
        }
        for (let guard = 0; guard < 2; guard++) {
            if (now < next[guard]!) continue;
            next[guard] = now + 4;
            const hit = roll(100) < 91 ? roll(15) : 0;
            owed += hit;
            struck ||= hit > 0 && !gone;
        }
        if (now === gone) {
            for (let zombie = 0; zombie < 3; zombie++) for (let at = 1 + roll(2); at <= 5; at += 4) if (roll(100) < 84) owed += roll(8);
        }
        if (!gone || now === gone) {
            hp -= owed;
            owed = 0;
        }
        if (hp <= 0) return false;
        if (now === gone) return true;
    }
    return false;
}

describe("the trapdoor's stand", () => {
    test('opens it first, and goes down on nearly full hitpoints with no blow due', () => {
        const pocket = new Pocket();
        const saw = { tick: 100, hp: 32, maxHp: 32, struck: false, open: false, food: true };
        expect(pocket.next(saw)).toEqual({ bite: false, click: 'Open' });
        expect(pocket.next({ ...saw, tick: 101, open: true })).toEqual({ bite: false, click: null });
        expect(pocket.next({ ...saw, tick: 102, open: true, hp: 27, struck: true })).toEqual({ bite: true, click: null });
        expect(pocket.next({ ...saw, tick: 105, open: true })).toEqual({ bite: false, click: null });
        expect(pocket.next({ ...saw, tick: 106, open: true })).toEqual({ bite: false, click: 'Climb-down' });
    });

    test('goes down with what is left once the food is gone', () => {
        expect(new Pocket().next({ tick: 9, hp: 8, maxHp: 32, struck: true, open: true, food: false }).click).toBe('Climb-down');
    });

    test.each([
        { what: 'food left: it eats on', hp: 10, food: 12, lost: false },
        { what: 'no food, fit for the climb', hp: 37, food: 0, lost: false },
        { what: 'no food, hurt: off by teleport', hp: 22, food: 0, lost: true },
    ])('is given up only hurt and without food: $what', ({ hp, food, lost }) => {
        expect(pocketLost(hp, 40, food)).toBe(lost);
    });

    test.each([{ maxHp: 32, most: 0.45 }, { maxHp: 36, most: 0.3 }, { maxHp: 40, most: 0.2 }, { maxHp: 45, most: 0.1 }])('costs $maxHp hitpoints with lobsters at most $most of the descents', ({ maxHp, most }) => {
        const roll = rolls(24);
        let dead = 0;
        for (let run = 0; run < 4000; run++) if (!pocketRun(roll, maxHp, 15, 12)) dead++;
        expect(dead / 4000).toBeLessThan(most);
    });
});

describe('the quiet way', () => {
    const open = (): boolean => true;
    // Why: one archer sees the columns 3 to 5 up to row 8, so the way round over the top costs less than the straight one.
    const shots = (x: number, z: number): number => (x >= 3 && x <= 5 && z <= 8 ? 1 : 0);
    const never = (): boolean => false;

    test('goes round what an archer sees', () => {
        const way = planQuietWay(new Tile(0, 5, 0), new Tile(8, 5, 0), open, shots, (_, z) => z < 0)!;
        expect(way[0]).toEqual(new Tile(0, 5, 0));
        expect(way[way.length - 1]).toEqual(new Tile(8, 5, 0));
        expect(way.every(t => archersAt(shots, t) === 0)).toBe(true);
        expect(way.every((t, i) => i === 0 || t.distanceTo(way[i - 1]!) === 1)).toBe(true);
    });

    test('goes through it where nothing else is open, and eats before', () => {
        const way = planQuietWay(new Tile(0, 5, 0), new Tile(8, 5, 0), open, shots, (_, z) => z !== 5)!;
        expect(way).toHaveLength(9);
        expect(coverOf(way, shots)).toBe(2);
        expect(coverOf(way, () => 0)).toBe(8);
        expect(planQuietWay(new Tile(0, 5, 0), new Tile(8, 5, 0), never, shots, never)).toBeNull();
    });

    test('is clicked only as far as it is a shortest way itself', () => {
        const way = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [2, 3], [2, 4]].map(([x, z]) => new Tile(x!, z!, 0));
        expect(clickAhead(way, 0, 8)).toBe(2);
        expect(clickAhead(way, 2, 3)).toBe(5);
        expect(clickAhead(way, 6, 8)).toBe(6);
    });
});

describe('the Jungle Demon from behind the corner', () => {
    test.each([
        { landing: new Tile(2702, 9173, 1), door: 'the south door', slip: 2713 },
        { landing: new Tile(2729, 9173, 1), door: 'the south door', slip: 2717 },
        { landing: new Tile(2700, 9202, 1), door: 'the north door', slip: 2713 },
        { landing: new Tile(2729, 9200, 1), door: 'the north door', slip: 2717 }
    ])('from $landing goes out by $door and waits unseen', ({ landing, door, slip }) => {
        const post = demonPost(landing);
        expect(post.name).toBe(door);
        expect(post.slip.x).toBe(slip);
        for (const wait of post.waits) expect(hiddenAt(post, wait)).toBe(true);
        expect(hiddenAt(post, post.peek)).toBe(false);
        // Why: the step out and the cast go in one run tick, which is two tiles.
        expect(post.corner.distanceTo(post.step)).toBe(1);
        expect(post.step.distanceTo(post.peek)).toBe(1);
    });

    const cast = (magic: number, runes: Record<number, number>): string | undefined => cornerArm({ ranged: 1, magic, attack: 1 }, new Set(), id => runes[id] ?? 0)?.name;

    test('takes the hardest spell with 25 casts, the teleport kept back', () => {
        const strikes = { [LAW]: 1, [AIR]: 53, [FIRE]: 76, [MIND]: 25 };
        expect(cast(25, strikes)).toBe('Fire Strike');
        expect(cast(25, { ...strikes, [FIRE]: 75 })).toBeUndefined();
        expect(cast(36, { ...strikes, [AIR]: 200, [FIRE]: 400, [CHAOS]: 25 })).toBe('Fire Bolt');
        expect(cast(36, { ...strikes, [AIR]: 200, [FIRE]: 400, [CHAOS]: 24 })).toBe('Fire Strike');
    });

    test('ends it in a visit more often than not', () => {
        const hit = (magic: number): number => cornerArm({ ranged: 1, magic, attack: 1 }, new Set(), () => 9999)!.hit;
        expect(peekFrom(8)).toBe(7);
        expect(visitOdds(hit(25), 8, 60)).toBeGreaterThan(0.75);
        expect(visitOdds(hit(36), 12, 45)).toBeGreaterThan(0.8);
        expect(visitOdds(hit(25), 8, 25)).toBeGreaterThan(0.45);
    });
});
