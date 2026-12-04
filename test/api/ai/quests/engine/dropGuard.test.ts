import { afterEach, expect, test } from 'bun:test';
import { clearDropGuard, dropProtected, guardModules, protectFromDrop } from '#/bot/api/ai/quests/engine/dropGuard.js';
import type { QuestModule } from '#/bot/api/ai/quests/engine/types.js';

const BOMB_PART = 2944;
const OTHER_PART = 2943;

afterEach(() => clearDropGuard());

test('another quest may not drop a guarded item, the owner may', () => {
    protectFromDrop('regicide', [BOMB_PART, OTHER_PART, 0]);
    expect(dropProtected(BOMB_PART)).toBe('regicide');
    expect(dropProtected(BOMB_PART, 'legends')).toBe('regicide');
    expect(dropProtected(BOMB_PART, 'regicide')).toBeNull();
    expect(dropProtected(0)).toBeNull();
});

test('modules guard their keepFromDrop ids, and an empty guard drops anything', () => {
    expect(dropProtected(OTHER_PART, 'legends')).toBeNull();
    const regicide: QuestModule = {
        record: { id: 'regicide', name: 'Regicide', questPoints: 3, requirements: {}, items: [] },
        keepFromDrop: [OTHER_PART],
        decide: () => ({ kind: 'done' })
    };
    guardModules([regicide]);
    expect(dropProtected(OTHER_PART, 'legends')).toBe('regicide');
});
