import { customName } from '../../../../lib/questSteps.js';
import { afterEach, describe, expect, test } from 'bun:test';
import {
    decide,
    onJailRockTile,
    TOURIST_TRAP_STAGE,
    touristTrapArea,
    touristTrapRescueHoldsRun
} from '#/bot/api/ai/quests/defs/touristtrap.js';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

const tile = (x: number, z: number, level = 0): WorldTile => ({ x, z, level });

const MAINLAND = tile(3200, 3200);
const SHANTAY_NORTH = tile(3304, 3120);
const CART_DROP = tile(3258, 3029);
const BEDABIN = tile(3171, 3025);
const MINE_LOWER = tile(3303, 9415);
const CAMP_SURFACE = tile(3280, 3020);

type CountEntry = readonly [name: string, count: number];

function counts(entries: readonly CountEntry[] = []): Map<string, number> {
    return new Map(entries.map(([name, count]) => [name.toLowerCase(), count]));
}

function snap(stage: number, at: WorldTile, inv: readonly CountEntry[], bank: readonly CountEntry[] = [], bankKnown = true): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: counts([['Trout', 8], ['Kebab', 8], ['Coins', 200], ...inv]),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 0,
        stage,
        bank: counts(bank),
        bankKnown,
        tile: at,
        freeSlots: 8
    };
}

afterEach(() => {
    QuestFood.name = 'Trout';
});

describe('Tourist Trap rescue leg holds the run', () => {
    const never = (): boolean => false;
    const always = (): boolean => true;

    test('Ana in the pack holds it anywhere south of the pass, from the cart drop to Irena', () => {
        for (const at of [CART_DROP, BEDABIN, MINE_LOWER, CAMP_SURFACE, tile(3303, 3113)]) {
            expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.REWARD, always, touristTrapArea(at))).toBe(true);
        }
    });

    test('the collapsed rescue stage holds it while Ana sits in the deep cart, the lower barrels or on the lift', () => {
        for (const at of [MINE_LOWER, tile(3318, 9430), CAMP_SURFACE, CART_DROP]) {
            expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.RESCUE, never, touristTrapArea(at))).toBe(true);
        }
    });

    test('north of the pass, before the rescue, after Irena, or with the stage unread and no barrel, it lets go', () => {
        expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.RESCUE, always, touristTrapArea(MAINLAND))).toBe(false);
        expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.RESCUE, always, touristTrapArea(SHANTAY_NORTH))).toBe(false);
        expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.USED_MINE_CART, never, touristTrapArea(MINE_LOWER))).toBe(false);
        expect(touristTrapRescueHoldsRun(TOURIST_TRAP_STAGE.REWARD, never, touristTrapArea(CART_DROP))).toBe(false);
        expect(touristTrapRescueHoldsRun(undefined, never, touristTrapArea(MINE_LOWER))).toBe(false);
    });

    test('Ana held in the Bedabin camp walks to Irena, never north through the pass', () => {
        expect(customName(decide(snap(TOURIST_TRAP_STAGE.RESCUE, BEDABIN, [['Ana in a barrel', 1]])))).toBe('return Ana to Irena');
    });
});

describe('Tourist Trap surface jail rocks', () => {
    const rocks = [tile(3280, 3038), tile(3278, 3039), tile(3276, 3040), tile(3274, 3039)];

    test("each rock's own tile is the jail's ground, so the way on is the next rock, not the camp gate", () => {
        for (const at of rocks) {
            expect(onJailRockTile(at)).toBe(true);
            expect(touristTrapArea(at)).toBe('surfaceJail');
            expect(customName(decide(snap(TOURIST_TRAP_STAGE.ENTERED_CAMP, at, [['Metal key', 1]])))).toBe(
                'escape the surface jail through the rocks'
            );
        }
    });

    test('a landing, the camp yard and an upper-floor tile are not rock tiles', () => {
        expect(onJailRockTile(tile(3275, 3040))).toBe(false);
        expect(onJailRockTile(tile(3280, 3038, 1))).toBe(false);
        expect(onJailRockTile(null)).toBe(false);
        expect(touristTrapArea(tile(3290, 3030))).toBe('campSurface');
    });
});

describe('Tourist Trap Metal key before the crossing south', () => {
    const plansLeg: CountEntry[] = [['Technical plans', 1], ['Bronze bar', 1], ['Feather', 10], ['Hammer', 1], ['Shantay pass', 1]];

    test('a banked Metal key is drawn before crossing once the captain is dead', () => {
        const step = decide(snap(TOURIST_TRAP_STAGE.RETRIEVED_PLANS, MAINLAND, plansLeg, [['Metal key', 1]]));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Metal key', qty: 1 }] });
    });

    test('an unread bank is read first, and with no key banked the crossing goes ahead', () => {
        expect(decide(snap(TOURIST_TRAP_STAGE.RETRIEVED_PLANS, MAINLAND, plansLeg, [], false)).kind).toBe('scanBank');
        expect(customName(decide(snap(TOURIST_TRAP_STAGE.RETRIEVED_PLANS, MAINLAND, plansLeg)))).toBe('cross the Shantay Pass');
        expect(customName(decide(snap(TOURIST_TRAP_STAGE.RETRIEVED_PLANS, MAINLAND, [...plansLeg, ['Metal key', 1]], [['Metal key', 1]])))).toBe(
            'cross the Shantay Pass'
        );
    });
});
