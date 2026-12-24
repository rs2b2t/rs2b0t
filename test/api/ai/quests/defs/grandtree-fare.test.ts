import { customName } from '../../../../lib/questSteps.js';
import { describe, expect, test } from 'bun:test';

import { GT_STAGE, GT_TILE } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { KARAMJA_FARE, decide, karamjaFare } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { charlieGone, heardOut } from '#/bot/api/ai/quests/defs/grandtree/legs.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const STRONGHOLD = { x: 2466, z: 3497, level: 0 };
const KARAMJA = { x: 2999, z: 3043, level: 0 };

function released(coins: number, bankCoins: number, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress',
        inv: new Map(coins > 0 ? [['coins', coins]] : []),
        worn: new Set(),
        noProgress: 0,
        bankCoins,
        stage: GT_STAGE.RELEASED_PRISON,
        bank: new Map(),
        bankKnown: true,
        tile: STRONGHOLD,
        freeSlots: 20,
        ...extra
    };
}

describe('The Grand Tree fare home from Karamja', () => {
    test('a pack holding the fare flies', () => {
        expect(karamjaFare(released(KARAMJA_FARE, 0))).toBeNull();
        expect(customName(decide(released(KARAMJA_FARE, 0)))).toBe('take the glider to Karamja');
    });

    test('a short pack draws 60 coins before the ride', () => {
        const step = decide(released(0, 5000));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0]).toEqual({ name: 'Coins', qty: 60 });
    });

    test('a few coins held are topped up to the draw, and a thin bank gives what it has', () => {
        const topUp = karamjaFare(released(10, 5000));
        expect(topUp?.kind === 'withdraw' && topUp.items[0]?.qty).toBe(50);

        const thin = karamjaFare(released(0, KARAMJA_FARE));
        expect(thin?.kind === 'withdraw' && thin.items[0]?.qty).toBe(KARAMJA_FARE);
    });

    test('no fare in the pack or the bank waits with the reason instead of flying', () => {
        const step = decide(released(5, 20));

        expect(step.kind).toBe('wait');
        expect(step.kind === 'wait' && step.reason).toContain(`${KARAMJA_FARE}-coin ship`);
    });

    test('an unread bank is read before deciding the fare', () => {
        expect(decide(released(0, 0, { bankKnown: false })).kind).toBe('scanBank');
    });

    test('a full pack with no coins makes a slot for them first', () => {
        expect(decide(released(0, 5000, { freeSlots: 0 })).kind).toBe('deposit');
    });

    test('an account already on Karamja goes to the foreman whatever its purse', () => {
        expect(customName(decide(released(0, 0, { tile: KARAMJA })))).toBe('get the lumber order from the foreman');
    });
});

describe('The Grand Tree Charlie respawn', () => {
    const jail = GT_TILE.charlie;

    test('by the jail with Charlie gone brings him back', () => {
        expect(charlieGone({ x: jail.x + 1, z: jail.z, level: jail.level }, false)).toBe(true);
    });

    test('Charlie in view, another floor, or far from the jail does not', () => {
        expect(charlieGone({ x: jail.x + 1, z: jail.z, level: jail.level }, true)).toBe(false);
        expect(charlieGone({ x: jail.x, z: jail.z, level: 0 }, false)).toBe(false);
        expect(charlieGone({ x: jail.x + 20, z: jail.z, level: jail.level }, false)).toBe(false);
        expect(charlieGone(null, false)).toBe(false);
    });
});

describe('The Grand Tree jail', () => {
    test("the King's silence after he opens the cell is not the end of his talk", () => {
        let at = 0;
        let outside = false;
        let talking = true;
        const done = heardOut(() => outside, () => talking, () => at);
        const run = (out: boolean, talk: boolean, ticks: number): void => {
            outside = out;
            talking = talk;
            for (let i = 0; i < ticks; i++) {
                expect(done()).toBe(false);
                at += 600;
            }
        };
        run(false, true, 20); // Glough, the ladder, Charlie, the King at the cell
        run(true, false, 5); // out of the cell: three ticks, and two for the way to the client and back
        run(true, true, 10); // what sets the stage
        talking = false;
        expect(done()).toBe(false);
        at += 5_000;
        expect(done()).toBe(true);
    });
});
