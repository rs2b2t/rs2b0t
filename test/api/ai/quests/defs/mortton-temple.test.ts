import { describe, expect, test } from 'bun:test';

import { SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { templeStayEnd } from '#/bot/api/ai/quests/defs/mortton/temple.js';

describe('mortton temple stay', () => {
    test('goes on inside the town while there is food or no hurt', () => {
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, false, 0)).toBeNull();
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, true, 3)).toBeNull();
    });

    test('ends hurt with nothing left to eat', () => {
        expect(templeStayEnd(SM_TILE.TEMPLE_INSIDE, true, 0)).toBe('hurt with no food left');
    });

    test('ends outside the town instead of walking back in', () => {
        expect(templeStayEnd({ x: 3222, z: 3218, level: 0 }, false, 5)).toBe("outside Mort'ton");
        expect(templeStayEnd(null, false, 5)).toBe("outside Mort'ton");
    });
});
