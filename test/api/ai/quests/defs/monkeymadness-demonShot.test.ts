import { describe, expect, test } from 'bun:test';

import {
    armLines, armWanted, bestArm, comesOff, couldWin, demonDoses, killTicks, lowestLevels, repriced, shotsPaid, type DemonArm
} from '#/bot/api/ai/quests/defs/monkeymadness/demonShot.js';
import { dosePoints } from '#/bot/api/ai/quests/defs/monkeymadness/kit.js';

const MAGIC_SHORTBOW = 861;
const YEW_SHORTBOW = 857;
const YEW_LONGBOW = 855;
const MAPLE_SHORTBOW = 853;
const WILLOW_LONGBOW = 847;
const RUNE_ARROW = 892;
const ADAMANT_ARROW = 890;
const STEEL_ARROW = 886;
const STAFF_OF_FIRE = 1387;
const FIRE = 554;
const AIR = 556;
const DEATH = 560;
const LAW = 563;
const RUNES = Array.from({ length: 13 }, (_, i) => 554 + i);
const PLATEBODY = 1127;
const KITESHIELD = 1201;
const DRAGONHIDE = 2503;
const SPLITBARK = 3387;
const GLORY = 1712;

const NOTHING = new Set<number>();
const levels = (ranged: number, magic = 1, attack = 1) => ({ ranged, magic, attack });
/** An endless stock of these items, or exact counts of them. */
const stock = (...ids: number[]) => (id: number): number => ids.includes(id) ? Infinity : 0;
const counts = (items: Record<number, number>) => (id: number): number => items[id] ?? 0;

function arm(ranged: number, magic: number, ...items: number[]): DemonArm {
    const best = bestArm(levels(ranged, magic), NOTHING, stock(...items));
    if (!best) throw new Error(`no arm of ${items.join(', ')} at ${ranged}/${magic}`);
    return best;
}

describe("the Jungle Demon's price", () => {
    test.each([
        { ranged: 75, bow: MAGIC_SHORTBOW, arrow: RUNE_ARROW, maxHit: 15, shots: 84, ticks: 252 },
        { ranged: 75, bow: YEW_SHORTBOW, arrow: RUNE_ARROW, maxHit: 15, shots: 103, ticks: 309 },
        { ranged: 55, bow: YEW_SHORTBOW, arrow: RUNE_ARROW, maxHit: 11, shots: 179, ticks: 537 },
        { ranged: 55, bow: YEW_LONGBOW, arrow: RUNE_ARROW, maxHit: 11, shots: 181, ticks: 905 },
        { ranged: 40, bow: YEW_SHORTBOW, arrow: RUNE_ARROW, maxHit: 8, shots: 313, ticks: 939 },
        { ranged: 40, bow: MAPLE_SHORTBOW, arrow: ADAMANT_ARROW, maxHit: 7, shots: 426, ticks: 1278 }
    ])('at Ranged $ranged, bow $bow and arrow $arrow: $shots arrows in $ticks ticks', ({ ranged, bow, arrow, maxHit, shots, ticks }) => {
        const priced = arm(ranged, 1, bow, arrow);
        expect(priced).toMatchObject({ wield: bow, arrow, maxHit, shots });
        expect(killTicks(priced)).toBe(ticks);
    });

    test('a spell is priced by its max hit, a cast every 5 ticks', () => {
        const blast = arm(1, 75, STAFF_OF_FIRE, AIR, DEATH);
        expect(blast).toMatchObject({ name: 'Fire Blast (Staff of fire)', maxHit: 16, every: 5, shots: 283 });
        expect([...blast.cost]).toEqual([[DEATH, 1], [AIR, 4]]);
    });

    test('what does not bring it down in time is no way to fight it', () => {
        expect(bestArm(levels(20), NOTHING, stock(WILLOW_LONGBOW, STEEL_ARROW))).toBeNull();
        // Why: the strikes are what the old plan cast, and 8 a hit at Magic 99 still takes longer than the demon stands.
        const strikes = RUNES.filter(rune => rune !== DEATH && rune !== 562 && rune !== 565);
        expect(bestArm(levels(1, 99, 99), NOTHING, stock(STAFF_OF_FIRE, ...strikes))).toBeNull();
    });

    test('an arrow above the bow is not counted on', () => {
        expect(bestArm(levels(70), NOTHING, stock(MAPLE_SHORTBOW, RUNE_ARROW))).toBeNull();
        expect(bestArm(levels(39), NOTHING, stock(YEW_SHORTBOW, RUNE_ARROW))).toBeNull();
    });

    test('gear that helps the shot is counted, metal still on costs it', () => {
        const bare = arm(55, 1, YEW_SHORTBOW, RUNE_ARROW);
        const hide = bestArm(levels(55), new Set([DRAGONHIDE]), stock(YEW_SHORTBOW, RUNE_ARROW))!;
        expect(hide.shots).toBeLessThan(bare.shots);
        expect(repriced(bare, new Set([PLATEBODY])).shots).toBeGreaterThan(bare.shots);
        expect(repriced(bare, new Set([YEW_SHORTBOW, GLORY])).shots).toBe(bare.shots);
    });
});

describe('the arm the account takes', () => {
    test('is the one that kills soonest of those held whole', () => {
        const pack = { [YEW_SHORTBOW]: 1, [MAGIC_SHORTBOW]: 1, [RUNE_ARROW]: 84 };
        expect(bestArm(levels(75), NOTHING, counts(pack))).toMatchObject({ wield: MAGIC_SHORTBOW });
        expect(bestArm(levels(75), NOTHING, counts({ ...pack, [RUNE_ARROW]: 83 }))).toBeNull();
        expect(bestArm(levels(75, 75), NOTHING, counts({ ...pack, [RUNE_ARROW]: 83, [DEATH]: 400, [AIR]: 2000, [FIRE]: 2000 })))
            .toMatchObject({ spell: 'Fire Blast' });
    });

    test('never counts on the runes of the teleport out', () => {
        const fire = arm(1, 75, STAFF_OF_FIRE, AIR, DEATH);
        const pack = { [STAFF_OF_FIRE]: 1, [DEATH]: 283, [AIR]: 283 * 4 };
        expect(bestArm(levels(1, 75), NOTHING, counts(pack))).toBeNull();
        expect(bestArm(levels(1, 75), NOTHING, counts({ ...pack, [AIR]: 283 * 4 + 3 }))).toMatchObject({ name: fire.name });
        expect(shotsPaid(fire, counts({ [DEATH]: 10, [AIR]: 11 }))).toBe(2);
        expect(shotsPaid(fire, counts({ [DEATH]: 10, [AIR]: 2 }))).toBe(0);
    });

    test('comes with a quarter more shots than priced, and the teleport, as far as they go', () => {
        const bow = arm(75, 1, MAGIC_SHORTBOW, RUNE_ARROW);
        const lines = (owned: number) => Object.fromEntries(armLines(bow, counts({ [RUNE_ARROW]: owned })).map(({ id, qty }) => [id, qty]));
        expect(lines(5000)).toEqual({ [MAGIC_SHORTBOW]: 1, [RUNE_ARROW]: 110, [LAW]: 1, [AIR]: 3, [FIRE]: 1 });
        expect(lines(90)).toMatchObject({ [RUNE_ARROW]: 90 });
        const fire = arm(1, 75, STAFF_OF_FIRE, AIR, DEATH);
        const cast = Object.fromEntries(armLines(fire, () => 100_000).map(({ id, qty }) => [id, qty]));
        expect(cast).toEqual({ [STAFF_OF_FIRE]: 1, [DEATH]: 360, [AIR]: 360 * 4 + 3, [LAW]: 1, [FIRE]: 1 });
    });

    test('takes the shield and what costs it accuracy off, not what helps, nor the amulet the sigil replaces', () => {
        const worn = new Set([PLATEBODY, KITESHIELD, DRAGONHIDE, SPLITBARK, GLORY]);
        expect(comesOff(arm(75, 1, MAGIC_SHORTBOW, RUNE_ARROW), worn)).toEqual([PLATEBODY, KITESHIELD, SPLITBARK]);
        expect(comesOff(arm(1, 75, STAFF_OF_FIRE, AIR, DEATH), worn)).toEqual([PLATEBODY, KITESHIELD, DRAGONHIDE]);
    });

    test('is asked for by name when nothing owned will do', () => {
        expect(armWanted(levels(75, 40), NOTHING)).toBe('a Magic shortbow and 84 Rune arrows');
        expect(armWanted(levels(1, 60), NOTHING)).toBe('');
        expect(armWanted(levels(1, 75), NOTHING)).toBe('the runes for 238 casts of Fire Wave (Staff of fire)');
    });

    test('exists at all only from some level of Ranged or Magic on', () => {
        const { ranged, magic } = lowestLevels();
        expect(ranged).toBeLessThanOrEqual(40);
        expect(magic).toBeGreaterThan(50);
        expect(couldWin(levels(ranged))).toBe(true);
        expect(couldWin(levels(ranged - 1))).toBe(false);
        expect(couldWin(levels(1, magic))).toBe(true);
        expect(couldWin(levels(1, magic - 1))).toBe(false);
    });
});

// Why: the renewed prayer cost no point over a kill of 932 ticks, so a point every 20 is for ticks that come late.
test('the doses follow the kill, with a potion to spare', () => {
    expect(demonDoses(43, 252)).toBe(4);
    expect(demonDoses(43, 537)).toBe(4);
    expect(demonDoses(43, 1415)).toBe(7);
    expect(demonDoses(37, 600)).toBe(5);
    expect(demonDoses(70, 1500)).toBe(5);
    expect(demonDoses(99, 252)).toBe(4);
});

test('a kill of 400 ticks is paid for with the spare potion, even with the prayer held plainly', () => {
    expect(43 + demonDoses(43, 400) * dosePoints(43)).toBeGreaterThanOrEqual((400 + 60) / 5);
});
