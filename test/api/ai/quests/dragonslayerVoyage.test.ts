import { describe, expect, test } from 'bun:test';

import { DS_ID, DS_NPC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { DRAGON_STAGE } from '#/bot/api/ai/quests/defs/dragonslayer/journal.js';
import { decide, onCrandorSurface, sailAgainLeg } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const DRAYNOR = { x: DS_NPC.NED.x, z: DS_NPC.NED.z, level: 0 };

const snap = (
    stage: number,
    flags: string[],
    invIds: [number, number][] = [],
    bankIds: [number, number][] = [],
    extra: Partial<QuestSnapshot> = {}
): QuestSnapshot => ({
    journal: 'inProgress',
    inv: new Map(),
    invIds: new Map(invIds),
    worn: new Set(),
    wornIds: new Set(),
    noProgress: 0,
    bankCoins: 0,
    bank: new Map(),
    bankIds: new Map(bankIds),
    bankKnown: true,
    stage,
    progress: { stage, flags: new Set(flags) },
    tile: DRAYNOR,
    ...extra
});

const withdrawn = (step: QuestStep): number[] => (step.kind === 'withdraw' ? step.items.map(i => i.id ?? -1) : []);

describe("Crandor's surface box", () => {
    test('covers the north shore an account stood on', () => {
        for (const t of [{ x: 2827, z: 3301 }, { x: 2842, z: 3308 }, { x: 2834, z: 3305 }, { x: 2851, z: 3235 }]) {
            expect(onCrandorSurface(t)).toBe(true);
        }
    });

    test('still leaves out the docks and the Karamja side of the wall', () => {
        for (const t of [{ x: 3047, z: 3207 }, { x: 2836, z: 9599 }, { x: 2946, z: 3368 }]) {
            expect(onCrandorSurface(t)).toBe(false);
        }
    });
});

describe('a map lost after the pieces were joined', () => {
    const REPAIRED = DRAGON_STAGE.REPAIRED_SHIP;

    test('with no map anywhere, Ned is not asked and the maze key comes out of the bank', () => {
        const step = decide(snap(REPAIRED, ['ship-repaired'], [], [[DS_ID.MAZE_KEY, 1]]));
        expect(step.kind).not.toBe('talk');
        expect(withdrawn(step)).toEqual([DS_ID.MAZE_KEY]);
    });

    test('with no key either, Oziach hands over another', () => {
        const step = decide(snap(REPAIRED, ['ship-repaired']));
        expect(step.kind === 'custom' && step.name).toContain('Oziach');
    });

    test('banked pieces are drawn before any leg is run again', () => {
        const step = decide(snap(REPAIRED, ['ship-repaired'], [], [[DS_ID.MAP_MELZAR, 1], [DS_ID.MAP_ORACLE, 1]]));
        expect(withdrawn(step).sort()).toEqual([DS_ID.MAP_MELZAR, DS_ID.MAP_ORACLE].sort());
    });

    test('all three pieces held are joined', () => {
        const step = decide(snap(REPAIRED, ['ship-repaired'], [[DS_ID.MAP_MELZAR, 1], [DS_ID.MAP_ORACLE, 1], [DS_ID.MAP_WORMBRAIN, 1]]));
        expect(step.kind === 'custom' && step.name).toBe('join the map pieces');
    });

    test('a banked map is still withdrawn, and a held one is shown to Ned', () => {
        expect(withdrawn(decide(snap(REPAIRED, ['ship-repaired'], [], [[DS_ID.MAP, 1]])))).toEqual([DS_ID.MAP]);
        const step = decide(snap(REPAIRED, ['ship-repaired'], [[DS_ID.MAP, 1]]));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Ned');
    });
});

describe('stage 9 off Crandor with the secret wall shut', () => {
    const SAILED = DRAGON_STAGE.SAILED_TO_CRANDOR;
    const ready = { wornIds: new Set<number>([DS_ID.SHIELD]) };

    test('hires Ned again instead of walking to the shut Karamja wall', () => {
        const step = decide(snap(SAILED, ['ned-hired'], [], [], ready));
        expect(step.kind === 'custom' && step.name).toContain('hire Ned again');
    });

    test('with the passage found, the old route through the wall stands', () => {
        const step = decide(snap(SAILED, ['secret-passage'], [], [], { ...ready, inv: new Map([['coins', 5000]]) }));
        expect(step.kind === 'custom' && step.name).toBe('kill Elvarg');
    });

    describe('sailAgainLeg', () => {
        const HOLED_HOLD = { x: 3047, z: 9640, level: 1 };
        const MENDED_HOLD = { x: 3047, z: 9640, level: 2 };
        const NED_DECK = { x: 3046, z: 9640, level: 3 };
        const DECK = { x: 3047, z: 3207, level: 1 };

        test('ashore: Ned first, then the hull kit, then the patch, then his deck', () => {
            expect(sailAgainLeg(DRAYNOR, false, false, false)).toBe('rehire');
            expect(sailAgainLeg(DRAYNOR, false, false, true)).toBe('hull');
            expect(sailAgainLeg(DRAYNOR, false, true, true)).toBe('patch');
            expect(sailAgainLeg(DRAYNOR, true, false, true)).toBe('ned-deck');
        });

        test('aboard: the open hull is patched with the kit, else the bot goes ashore for it', () => {
            expect(sailAgainLeg(HOLED_HOLD, false, true, true)).toBe('patch');
            expect(sailAgainLeg(HOLED_HOLD, false, false, true)).toBe('ashore');
            expect(sailAgainLeg(DECK, false, true, false)).toBe('patch');
        });

        test('aboard with the hull mended: down to Ned once he is hired, else ashore to hire him', () => {
            expect(sailAgainLeg(MENDED_HOLD, true, false, true)).toBe('ned-deck');
            expect(sailAgainLeg(DECK, true, false, true)).toBe('ned-deck');
            expect(sailAgainLeg(MENDED_HOLD, true, false, false)).toBe('ashore');
        });

        test("on Ned's deck the voyage starts", () => {
            expect(sailAgainLeg(NED_DECK, true, false, true)).toBe('sail');
        });
    });
});
