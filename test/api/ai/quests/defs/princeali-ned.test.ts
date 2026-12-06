import { describe, expect, test } from 'bun:test';

import { PA_ITEM } from '#/bot/api/ai/quests/defs/princeali/areas.js';
import { makeBlondWig } from '#/bot/api/ai/quests/defs/princeali/disguise.js';
import { sourceRopes } from '#/bot/api/ai/quests/defs/princeali/jailbreak.js';
import { PRINCE_STAGE } from '#/bot/api/ai/quests/defs/princeali/journal.js';
import { NED_VOYAGE_WAIT_MS, isNedVoyageMenu, nedOnVoyage } from '#/bot/api/ai/quests/defs/princeali/supplies.js';

import { snap } from './princeali-snapshot.fixture.js';

const I = PA_ITEM;

describe("Ned hired for Dragon Slayer's voyage", () => {
    test('his voyage menu is told apart from the rope and wool talk', () => {
        expect(isNedVoyageMenu(['So are you going to take me to Crandor Island now then?', 'So are you still up to sailing this ship?'])).toBe(true);
        expect(isNedVoyageMenu(['Ned, could you make other things from wool?', 'Yes, I would like some rope.', "No thanks, Ned. I don't need any."])).toBe(false);
        // After the voyage his menu offers Crandor again next to the rope, and that one still sells rope.
        expect(isNedVoyageMenu(['Can you take me to Crandor again?', 'Yes, I would like some rope.', "No thanks Ned, I don't need any."])).toBe(false);
    });

    test('he is left alone for the wait, then asked again', () => {
        const seen = 1_000_000;
        expect(nedOnVoyage(null, seen, 'inProgress')).toBe(false);
        expect(nedOnVoyage(seen, seen + 60_000, 'inProgress')).toBe(true);
        expect(nedOnVoyage(seen, seen + 60_000, 'unknown')).toBe(true);
        expect(nedOnVoyage(seen, seen + NED_VOYAGE_WAIT_MS, 'inProgress')).toBe(false);
    });

    test('a finished Dragon Slayer frees him at once', () => {
        expect(nedOnVoyage(1000, 2000, 'complete')).toBe(false);
    });

    test('a banked plain wig is withdrawn rather than asking Ned for one', () => {
        const step = makeBlondWig(snap([[I.YELLOW_DYE.id, 1]], [[I.PLAIN_WIG.id, 1]]));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: I.PLAIN_WIG.id, qty: 1 }] });
    });

    test('a banked rope is withdrawn rather than asking Ned for one', () => {
        const step = sourceRopes(snap([], [[I.ROPE.id, 3]], { stage: PRINCE_STAGE.SPOKEN_OSMAN }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: I.ROPE.id, qty: 2 }] });
    });
});
