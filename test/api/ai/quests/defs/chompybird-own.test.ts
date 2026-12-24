import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { CB_ID, CB_STAGE, inBaitZone } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/chompybird/index.js';
import {
    chompyKillNeeded,
    ownToadPresent,
    pickBaitTile,
    pickOwnBird,
    pickOwnCarcass
} from '#/bot/api/ai/quests/defs/chompybird/own.js';
import { FOOD_TARGET, WOLF_FOOD_FLOOR } from '#/bot/api/ai/quests/defs/chompybird/supplies.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';

import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { snap } from './chompybird.fixture.js';

const at = (x: number, z: number) => ({ x, z, level: 0 });
const view = (index: number, x: number, z: number, distance: number) => ({ index, tile: at(x, z), distance });
const named = (s: QuestStep): string => (s.kind === 'custom' ? s.name : s.kind);

describe('the own toad, bird and carcass in a shared clearing', () => {
    const ownToad = at(2635, 2966);

    test('only a toad on the tile this player dropped one on counts as its bait', () => {
        expect(ownToadPresent([at(2638, 2970)], ownToad)).toBe(false);
        expect(ownToadPresent([at(2638, 2970), at(2635, 2966)], ownToad)).toBe(true);
        expect(ownToadPresent([at(2635, 2966)], null)).toBe(false);
    });

    test("the bird is the one near the own toad, never one the game called another player's", () => {
        const birds = [view(1, 2631, 2963, 2), view(2, 2650, 2980, 20), view(3, 2637, 2968, 4)];
        expect(pickOwnBird(birds, ownToad, new Set())?.index).toBe(3);
        expect(pickOwnBird(birds, ownToad, new Set([3]))?.index).toBe(1);
        expect(pickOwnBird([view(2, 2650, 2980, 20)], ownToad, new Set())).toBeNull();
    });

    test('with no own toad known, the nearest bird not refused is tried', () => {
        const birds = [view(1, 2631, 2963, 5), view(2, 2632, 2964, 2)];
        expect(pickOwnBird(birds, null, new Set())?.index).toBe(2);
        expect(pickOwnBird(birds, null, new Set([2]))?.index).toBe(1);
    });

    test('the carcass is the one lying where the own bird was last seen', () => {
        const dead = [view(7, 2640, 2970, 3), view(8, 2634, 2965, 6)];
        expect(pickOwnCarcass(dead, at(2635, 2966))?.index).toBe(8);
        expect(pickOwnCarcass(dead, at(2650, 2990))).toBeNull();
        expect(pickOwnCarcass(dead, null)).toBeNull();
    });

    test('a toad is dropped on a free tile of the clearing', () => {
        const here = at(2635, 2966);
        expect(pickBaitTile(here, [], inBaitZone)).toEqual(here);
        const moved = pickBaitTile(here, [here], inBaitZone);
        expect(moved).not.toBeNull();
        expect(moved && inBaitZone(moved)).toBe(true);
        expect(moved).not.toEqual(here);
        expect(pickBaitTile(at(2631, 2962), [at(2631, 2962)], t => t.x === 2631 && t.z === 2962)).toBeNull();
    });

    test('before the first kill a raw chompy already held is not the kill', () => {
        expect(chompyKillNeeded(CB_STAGE.GOT_BOW)).toBe(true);
        expect(chompyKillNeeded(CB_STAGE.KILLED_CHOMPY)).toBe(false);
        const s = decide(snap({ stage: CB_STAGE.GOT_BOW, invIds: [[CB_ID.BOW, 1], [CB_ID.ARROW, 6], [CB_ID.RAW_CHOMPY, 1], [CB_ID.BELLOWS3, 1]] }));
        expect(named(s)).toBe('shoot and pluck a chompy bird');
    });
});

describe('food before a Feldip wolf', () => {
    // Why: the food is one setting shared by every test file, and the fixture's pack holds Trout.
    const chosenFood = QuestFood.name;
    beforeAll(() => { QuestFood.name = 'Trout'; });
    afterAll(() => { QuestFood.name = chosenFood; });

    const wolfLeg = { stage: CB_STAGE.STARTED, invIds: [[CB_ID.KNIFE, 1], [CB_ID.CHISEL, 1], [CB_ID.FLIGHTED, 6]] as [number, number][], wornIds: [1333] };

    test('a pack under the floor tops its food up from the bank before the wolf', () => {
        const s = decide(snap({ ...wolfLeg, inv: [['trout', WOLF_FOOD_FLOOR - 1]], bank: [['coins', 2_000_000], ['trout', 50]] }));
        expect(s.kind).toBe('withdraw');
        expect(s.kind === 'withdraw' && s.items).toEqual([{ name: 'Trout', qty: FOOD_TARGET - (WOLF_FOOD_FLOOR - 1) }]);
    });

    test('a fed pack fights the wolf', () => {
        expect(named(decide(snap({ ...wolfLeg, bank: [['coins', 2_000_000], ['trout', 50]] })))).toBe('kill a wolf for bones');
    });

    test('a little food and none banked still goes; none at all waits with a reason', () => {
        expect(named(decide(snap({ ...wolfLeg, inv: [['trout', 1]] })))).toBe('kill a wolf for bones');
        const s = decide(snap({ ...wolfLeg, inv: [['trout', 0]] }));
        expect(s.kind).toBe('wait');
        expect(s.kind === 'wait' && s.reason).toContain('Feldip wolves');
    });
});
