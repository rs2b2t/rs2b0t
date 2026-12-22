import { describe, expect, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { DS_ID, DS_LOC, DS_NPC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { DRAGON_STAGE } from '#/bot/api/ai/quests/defs/dragonslayer/journal.js';
import { decide, onCrandorSurface, sailAgainLeg } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../lib/stubSingletons.js';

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

describe('Elvarg with the secret passage open', () => {
    const lair = { x: 2853, z: 9636, level: 0 };
    const exhausted = snap(DRAGON_STAGE.SAILED_TO_CRANDOR, ['secret-passage'],
        [[995, 1000], [2347, 1], [1542, 1], [1275, 1]], [], {
            tile: lair, freeSlots: 24, wornIds: new Set([1161, 1329, 1121, 1540, 1073]),
            inv: new Map([['coins', 1000], ['hammer', 1], ['maze key', 1], ['rune pickaxe', 1]])
        });

    test('out of food in combat, leaves through the gate and wall before withdrawing food', async () => {
        let tile = lair;
        const steps = [];
        const restore = [
            stubProps(QuestFood, { name: 'Trout' }),
            stubProps(Equipment, { contains: () => true }),
            stubProps(reader, {
                worldTile: () => tile, inCombat: () => true, toLocal: () => ({ lx: 1, lz: 1 }),
                locs: () => [{
                    name: tile.x === 2847 ? 'Gate' : 'Wall', tile, distance: 0, ops: ['Open'], id: 1, typecode: 1
                }]
            }),
            stubProps(Traversal, { walkResilient: async to => { tile = to; return true; } }),
            stubProps(Input, { interactLoc: () => {
                tile = tile.x === 2847 ? DS_LOC.ELVARG_GATE_STAND : DS_LOC.SECRET_WALL_KARAMJA_STAND;
                return true;
            } }),
            stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check() })
        ];
        try {
            for (let i = 0; i < 2; i++) {
                const step = decide({ ...exhausted, tile });
                if (step.kind !== 'custom') throw new Error(step.kind);
                steps.push([await step.run(() => {}), tile.x, tile.z]);
            }
            expect(steps).toEqual([[true, 2846, 9637], [true, 2836, 9599]]);
            expect(decide({ ...exhausted, tile, bank: new Map([['trout', 30]]) }))
                .toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 18 }] });
        } finally {
            restore.reverse().forEach(fn => fn());
        }
    });

    test('does not re-enter from Karamja without food', () => {
        const outside = { ...exhausted, tile: DS_LOC.SECRET_WALL_KARAMJA_STAND };
        expect(decide({ ...outside, bankKnown: false }).kind).toBe('scanBank');
        expect(decide(outside)).toMatchObject({ kind: 'wait', prepareFood: { count: 18 } });
        expect(decide({ ...outside, bank: new Map([['lobster', 12]]) }))
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 12 }] });
    });

    test('a remaining lobster keeps the fight active', () => {
        expect(decide({ ...exhausted, inv: new Map([['lobster', 1]]), invIds: new Map([[379, 1]]) }))
            .toMatchObject({ kind: 'custom', name: 'kill Elvarg' });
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
        const step = decide(snap(SAILED, ['secret-passage'], [], [], { ...ready, inv: new Map([['coins', 5000], ['trout', 18]]) }));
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
