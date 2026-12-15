import { describe, expect, test } from 'bun:test';

import { inHouse, SM_HOUSE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';

describe('mortton villager houses', () => {
    test('each inside tile and spawn is on its own floor', () => {
        expect(inHouse(SM_HOUSE.RAZMIRE, SM_HOUSE.RAZMIRE.inside)).toBe(true);
        expect(inHouse(SM_HOUSE.RAZMIRE, SM_TILE.RAZMIRE)).toBe(true);
        expect(inHouse(SM_HOUSE.ULSQUIRE, SM_HOUSE.ULSQUIRE.inside)).toBe(true);
        expect(inHouse(SM_HOUSE.ULSQUIRE, SM_TILE.ULSQUIRE)).toBe(true);
    });

    test('the tiles outside each door and wall are not', () => {
        // Razmire's door is on the north edge of 3488,3294; Ulsquire's on the east edge of 3494,3289.
        expect(inHouse(SM_HOUSE.RAZMIRE, { x: 3488, z: 3294, level: 0 })).toBe(false);
        expect(inHouse(SM_HOUSE.RAZMIRE, { x: 3489, z: 3294, level: 0 })).toBe(false);
        expect(inHouse(SM_HOUSE.RAZMIRE, { x: 3491, z: 3296, level: 0 })).toBe(false);
        expect(inHouse(SM_HOUSE.ULSQUIRE, { x: 3494, z: 3289, level: 0 })).toBe(false);
        expect(inHouse(SM_HOUSE.ULSQUIRE, { x: 3496, z: 3292, level: 0 })).toBe(false);
    });

    test('an upper floor is not the house', () => {
        expect(inHouse(SM_HOUSE.RAZMIRE, { x: 3488, z: 3295, level: 1 })).toBe(false);
    });
});

describe('mortton sink stand', () => {
    test('the vial is used from inside the house, north of the sink, off the tile the open door walls', () => {
        expect(inHouse(SM_HOUSE.ULSQUIRE, SM_TILE.SINK)).toBe(true);
        expect({ x: SM_TILE.SINK.x, z: SM_TILE.SINK.z }).toEqual({ x: 3496, z: 3289 });
        expect(SM_TILE.SINK.x).not.toBe(SM_HOUSE.ULSQUIRE.inside.x);
    });
});
