import { describe, expect, test } from 'bun:test';

import { UNGADULU_PREFER } from '#/bot/api/ai/quests/defs/legends/shaman.js';
import { pickPreferred } from '#/bot/api/ai/quests/exec/primitives.js';

describe('talking to Ungadulu through the flames', () => {
    const LEAP = 'Leap out of the flaming octagram.';
    const ATTRACT = "Attract the shaman's attention.";

    // Why: `legends_investigate_fire_wall` asks this only while another player is inside, and leaping costs up to half the hitpoints.
    test('with another player in the ring he is called over, and nobody leaps', () => {
        expect(pickPreferred([LEAP, ATTRACT], UNGADULU_PREFER)).toBe(ATTRACT);
        expect(pickPreferred([LEAP], UNGADULU_PREFER)).toBeNull();
    });

    test('his own menus are answered as before', () => {
        expect(pickPreferred(['How can I extinguish the flames?', 'Who are you?'], UNGADULU_PREFER)).toBe('Who are you?');
        expect(pickPreferred(['How can I extinguish the flames?', 'Where do I get pure water from?'], UNGADULU_PREFER)).toBe('Where do I get pure water from?');
    });
});
