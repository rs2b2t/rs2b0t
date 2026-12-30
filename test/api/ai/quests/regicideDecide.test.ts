import { afterEach, describe, expect, test } from 'bun:test';

import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import { RG_ITEM, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { decide, regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { RG_FLAG, RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { ARROW_TARGET, COAL_TARGET, FOOD_TARGET, RETURN_KIT, ROPE_TARGET, STILL_FOOD, WOOL_TARGET } from '#/bot/api/ai/quests/defs/regicide/supplies.js';
import { UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { NO_PROGRESS_PARK, ProgressWatchdog, progressSignature } from '#/bot/api/ai/quests/engine/watchdog.js';
import { packFields, runDeposit, slots, type PackSlot } from './deposit-step.fixture.js';

// Why: decide() reads only a snapshot, so the routing table is testable end to end without a client.
type Stack = number | [number, number];
const counts = (stacks: Stack[]): Map<number, number> =>
    new Map(stacks.map(s => (Array.isArray(s) ? s : [s, 1])));

afterEach(() => { QuestLoadout.current = null; });

const ARDOUGNE = { x: 2655, z: 3283, level: 0 };
const ELF_CAMP = { x: 2205, z: 3252, level: 0 };
const PASS = { x: 2450, z: 9716, level: 0 };
const MAIN_CAVERN = { x: 2173, z: 4725, level: 1 };

/** What the module refuses to cross the palisade without. */
const KIT: Stack[] = [
    [RG_ITEM.BALL_OF_WOOL.id, WOOL_TARGET],
    RG_ITEM.PICKAXE.id,
    RG_ITEM.PESTLE.id,
    [RG_ITEM.ROPE.id, ROPE_TARGET],
    RG_ITEM.SHORTBOW.id,
    [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET],
    RG_ITEM.TINDERBOX.id,
    RG_ITEM.SPADE.id,
    [RG_ITEM.SHARK.id, FOOD_TARGET]
];
const WEAPON = 'rune scimitar';

function snapshot(over: Partial<QuestSnapshot> & {
    stage?: number;
    flags?: string[];
    carried?: Stack[];
    banked?: Stack[];
    wornNames?: string[];
} = {}): QuestSnapshot {
    const { stage = RG_STAGE.NOT_STARTED, flags = [], carried = KIT, banked = [], wornNames = [WEAPON], ...rest } = over;
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: counts(carried),
        worn: new Set(wornNames),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        bank: new Map(),
        bankIds: counts(banked),
        bankKnown: true,
        stage,
        progress: { stage, flags: new Set(flags) },
        tile: ELF_CAMP,
        ...rest
    } as QuestSnapshot;
}

const name = (step: QuestStep): string =>
    step.kind === 'custom' ? step.name : step.kind === 'wait' ? `wait: ${step.reason}` : step.kind;

describe('Regicide decide()', () => {
    test('a finished journal is done', () => {
        expect(decide(snapshot({ journal: 'complete' })).kind).toBe('done');
    });

    test('an unread journal waits rather than guessing a stage', () => {
        expect(decide(snapshot({ journal: 'unknown' })).kind).toBe('wait');
    });

    test('the messenger is waited for before anything else', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.NOT_STARTED, tile: ARDOUGNE })))).toContain('messenger');
    });

    test('stage 0 switches to gathering before failed wool purchases at Aemad park the quest', () => {
        const state = snapshot({
            journal: 'notStarted', tile: { x: 2613, z: 3294, level: 0 },
            carried: [[995, 1000]], inv: new Map([['coins', 1000]]), freeSlots: 27,
            bankCoins: 322327, banked: [[995, 322327], 1275, [954, 2], [882, 9], 590, 233, 952],
            wornIds: new Set([1161, 1305, 1127, 1197, 1079]), wornNames: ['dragon longsword']
        });
        const failures = new ProgressWatchdog();
        const signature = progressSignature(state);
        let step = decide(state);
        expect(step).toMatchObject({ kind: 'buy', item: 'Ball of wool', qty: 4, shop: { npc: 'Aemad' } });
        while (step.kind === 'buy' && state.noProgress < NO_PROGRESS_PARK) {
            state.noProgress = failures.noteFailure(signature, signature);
            if (state.noProgress < NO_PROGRESS_PARK) step = decide(state);
        }
        expect(state.noProgress).toBeLessThan(NO_PROGRESS_PARK);
        expect(step).toMatchObject({ kind: 'grabGround', item: 'Shears' });
        expect(decide({ ...state, tile: ARDOUGNE }).kind).toBe('buy');
        expect(decide({ ...state, bankIds: counts([[1759, 4]]) })).toMatchObject({ kind: 'withdraw', items: [{ id: 1759, qty: 4 }] });
    });

    test('keeps gathering after movement resets progress and spins only the missing balls', () => {
        const state = snapshot({
            tile: { x: 3152, z: 3306, level: 0 }, carried: [[1759, 2]], inv: new Map([['ball of wool', 2]])
        });
        expect(decide(state)).toMatchObject({ kind: 'grabGround', item: 'Shears' });
        const atPen = (wool: number) => snapshot({
            tile: { x: 3197, z: 3266, level: 0 }, carried: [[1759, 2], 1735, [1737, wool]],
            inv: new Map([['ball of wool', 2], ['shears', 1], ['wool', wool]])
        });
        expect(name(decide(atPen(1)))).toContain('shear');
        expect(name(decide(atPen(2)))).toContain('spin');
        expect(decide(snapshot({ tile: ARDOUGNE, carried: [[1759, 4], 1735], inv: new Map([['ball of wool', 4], ['shears', 1]]) })))
            .toMatchObject({ kind: 'buy', item: 'Bronze pickaxe' });
    });

    test('a pack short of the kit is stopped on the mainland, not at the palisade', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: [] }));
        expect(step.kind).toBe('wait');
        expect(step.kind === 'wait' && step.reason).toContain('not equipped for Tirannwn');
    });

    test('a kitted pack outside Tirannwn walks the pass', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS })))).toContain('Underground Pass');
    });

    test('stage 2 continues from the main cavern through the voyage exit after eating the last ration', () => {
        const state = snapshot({
            stage: RG_STAGE.SPOKEN_LATHAS, tile: MAIN_CAVERN,
            bankKnown: false, bankCoins: 0, mining: 41, ranged: 40,
            carried: [[78, 12], 857, [1759, 4], 1275, [995, 964], [954, 2], [882, 9], 590, 233, 952],
            wornIds: new Set([87, 1305, 1059, 89]),
            wornNames: ['armadyl pendant', 'dragon longsword', 'leather gloves', 'boots of lightness']
        });
        for (const tile of [state.tile, RG_TILE.IBAN_DOOR, RG_TILE.WELL_ROOM, RG_TILE.VOYAGE_TEMPLE]) {
            expect(decide({ ...state, tile })).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
        }
        expect(name(decide({ ...state, tile: RG_TILE.ISAFDAR_ENTRY }))).toContain('elf scouts');
    });

    test.each([ARDOUGNE, PASS, UP_TILE.AREA2_LANDING])('food is still required on the first trip before the main cavern at %j', tile => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile, carried: KIT.slice(0, -1) }));
        expect(step).toMatchObject({ kind: 'wait', reason: expect.stringContaining('1x food') });
    });

    test('a missing pestle still blocks in the main cavern without food', () => {
        const carried = KIT.slice(0, -1).filter(s => s !== RG_ITEM.PESTLE.id);
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: MAIN_CAVERN, carried }));
        expect(step).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Pestle and mortar') });
    });

    test('tops up mixed crossing rations with the strongest banked fish and accepts them in the pass', () => {
        const state = { stage: RG_STAGE.SPOKEN_LATHAS };
        const carried = [...KIT.slice(0, -1), [379, 4] as Stack];
        expect(decide(snapshot({ ...state, tile: ARDOUGNE, carried, banked: [[373, 50], [391, 2]] })))
            .toMatchObject({ kind: 'withdraw', items: [{ id: 391, qty: 2 }] });
        expect(name(decide(snapshot({ ...state, tile: PASS, carried, bankKnown: false })))).toContain('Underground Pass');
    });

    test('withdraws a banked rune pickaxe over bronze and accepts it at the pass', () => {
        const state = { stage: RG_STAGE.SPOKEN_LATHAS, mining: 41, attack: 1 };
        expect(decide(snapshot({ ...state, tile: ARDOUGNE, banked: [1275] })))
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune pickaxe', id: 1275, qty: 1 }] });
        const carried = KIT.map(item => item === RG_ITEM.PICKAXE.id ? 1275 : item);
        expect(name(decide(snapshot({ ...state, carried, tile: PASS, bankKnown: false })))).toContain('Underground Pass');
    });

    test('crossing the Ardougne gate counts as travel progress before entering the cave', () => {
        expect(regicide.travelArea?.(ARDOUGNE)).toBe('mainland');
        expect(regicide.travelArea?.({ x: 2556, z: 3299, level: 0 })).toBe('westardougne');
        expect(regicide.travelArea?.(PASS)).toBe('area1');
    });

    test('resuming in Edgeville collects the Falador spade and continues to the pass', () => {
        const carried = KIT.filter(item => item !== RG_ITEM.SPADE.id);
        const state = { stage: RG_STAGE.SPOKEN_LATHAS, tile: { x: 3094, z: 3489, level: 0 }, carried };
        const spawn = { x: 2981, z: 3369, level: 0 };
        expect(decide(snapshot({ ...state, bankKnown: false })).kind).toBe('scanBank');
        expect(decide(snapshot(state))).toMatchObject({ kind: 'grabGround', item: 'Spade', anchor: spawn, waitIfMissing: true });
        expect(name(decide(snapshot({ ...state, tile: spawn, carried: [...carried, RG_ITEM.SPADE.id] })))).toContain('Underground Pass');
    });

    test('collects the Ardougne spade before leaving for Tirannwn when the bank is empty', () => {
        const carried = KIT.filter(item => item !== RG_ITEM.SPADE.id);
        const state = { stage: RG_STAGE.SPOKEN_LATHAS, tile: { x: 2577, z: 3293, level: 1 }, carried };
        expect(decide(snapshot(state))).toMatchObject({ kind: 'grabGround', item: 'Spade', anchor: { x: 2574, z: 3331, level: 0 } });
        expect(decide(snapshot({ ...state, banked: [RG_ITEM.SPADE.id] }))).toMatchObject({ kind: 'withdraw', items: [{ id: RG_ITEM.SPADE.id, qty: 1 }] });
    });

    // Why: `upass_bridge` writes no permanent state and its lever only sends the player east, so a finished Underground Pass still owes a fire arrow on every westbound walk, a pack without one crosses nothing.
    const BRIDGE_KIT = [RG_ITEM.SHORTBOW, RG_ITEM.BRONZE_ARROW, RG_ITEM.TINDERBOX, RG_ITEM.SPADE] as const;

    for (const item of BRIDGE_KIT) {
        test(`the palisade waits for the ${item.name.toLowerCase()}`, () => {
            const short = KIT.filter(s => (Array.isArray(s) ? s[0] : s) !== item.id);
            const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: short }));
            expect(step.kind).toBe('wait');
            expect(step.kind === 'wait' && step.reason.toLowerCase()).toContain(item.id === 841 ? 'bow' : item.name.toLowerCase());
        });
    }

    test('a melee weapon is part of what the palisade waits for', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, wornNames: [] }));
        expect(step.kind === 'wait' && step.reason).toContain('melee weapon');
    });

    // Why: the gate is re-asked every cycle and the pass is walked with the pack in hand, so anything keyed on the full float blocks the moment the pass spends some of it, the run parked at the bridge's west foot, across the chasm, on "have 49" of fifty arrows.
    const SPENT: [string, [number, number]][] = [
        ['an arrow on the guide-rope shot', [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET - 1]],
        ['a rope on the rock swing', [RG_ITEM.ROPE.id, 1]],
        ['sharks on the traps', [RG_ITEM.SHARK.id, 1]]
    ];

    test.each(SPENT)('a pack that spent %s still walks on', (_what, left) => {
        const spent: Stack[] = KIT.map(s => ((Array.isArray(s) ? s[0] : s) === left[0] ? left : s));
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: spent })))).toContain(
            'Underground Pass'
        );
    });

    test('a missing combat weapon is drawn without requiring bank armour', () => {
        const step = decide(
            snapshot({
                stage: RG_STAGE.SPOKEN_LATHAS,
                tile: ARDOUGNE,
                carried: [],
                wornNames: [],
                banked: KIT,
                bank: new Map([['rune scimitar', 1], ['rune chainbody', 1], ['rune platelegs', 1], ['rune full helm', 1], ['rune kiteshield', 1]])
            })
        );
        expect(step.kind).toBe('withdraw');
        const drawn = step.kind === 'withdraw' ? step.items.map(i => i.name.toLowerCase()) : [];
        expect(drawn).toEqual(['rune scimitar']);
        expect(drawn).not.toContain(RG_ITEM.SHARK.name.toLowerCase());
    });

    test('the scouts are waited for inside the forest', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS })))).toContain('elf scouts');
    });

    test('the tracker is asked for proof before the pendant exists', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_TRACKER })))).toContain('Lord Iorwerth');
    });

    test('the pendant in the pack sends the player back to the tracker', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_TRACKER, carried: [...KIT, RG_ITEM.PENDANT.id] }));
        expect(name(step)).toContain('tracker');
    });

    test('a journal that records the pendant is enough, even once it has been handed over', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_TRACKER, flags: [RG_FLAG.PENDANT] }));
        expect(name(step)).toContain('tracker');
    });
});

describe('Regicide bomb chain', () => {
    const atStage = (carried: Stack[]): QuestStep =>
        decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, carried: [...KIT, ...carried] }));

    test('the cloth is woven first, while the wool is still in the pack', () => {
        expect(name(atStage([]))).toContain('weave');
    });

    // Why: the pot is taken while the loom is still in sight, because the elf camp is four crossings from the swamp and eight from the palisade, going back for it is the forest crossed twice over.
    test('the pot is taken while the pack is still in the elf camp', () => {
        expect(name(atStage([RG_ITEM.CLOTH.id]))).toContain('pot');
    });

    test('the barrel comes next, off the same floor', () => {
        expect(name(atStage([RG_ITEM.CLOTH.id, RG_ITEM.POT.id]))).toContain('empty barrel');
    });

    test('a barrel in hand is filled rather than a second one fetched', () => {
        expect(name(atStage([RG_ITEM.CLOTH.id, RG_ITEM.POT.id, RG_ITEM.BARREL.id]))).toContain('coal-tar');
    });

    const FOREST_KIT: Stack[] = [RG_ITEM.CLOTH.id, RG_ITEM.POT.id, RG_ITEM.BARREL_TAR.id];

    test('a barrel already full of tar is not refilled', () => {
        expect(name(atStage(FOREST_KIT))).toContain('rabbit');
    });

    test('the sulphur is broken off once the rabbit is caught', () => {
        expect(name(atStage([...FOREST_KIT, RG_ITEM.RAW_RABBIT.id]))).toContain('sulphur');
    });

    test('a lump of sulphur is ground rather than a second one taken', () => {
        expect(name(atStage([...FOREST_KIT, RG_ITEM.RAW_RABBIT.id, RG_ITEM.SULPHUR.id]))).toContain('grind');
    });

    // Why: the quarry is past the palisade, so from inside the forest the limestone is a crossing before it is a rock. A `mineRock` emitted from the elf camp anchors a plain walk, which answers "no path to (2323,3269): unreachable" and mines nothing.
    test('limestone is a crossing while the pack is still in the forest', () => {
        const step = atStage([...FOREST_KIT, RG_ITEM.RAW_RABBIT.id, RG_ITEM.SULPHUR_DUST.id]);
        expect(name(step)).toContain('Arandar quarry');
    });

    test('limestone is a rock once the quarry is in reach', () => {
        const step = decide(snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2,
            carried: [...KIT, ...FOREST_KIT, RG_ITEM.RAW_RABBIT.id, RG_ITEM.SULPHUR_DUST.id],
            tile: { x: 2323, z: 3266, level: 0 }
        }));
        expect(step.kind).toBe('mineRock');
        expect(step.kind === 'mineRock' && step.rock).toBe('Limestone');
    });

    test('a full pack leaves through the palisade', () => {
        const step = atStage([
            ...FOREST_KIT,
            RG_ITEM.RAW_RABBIT.id,
            RG_ITEM.SULPHUR_DUST.id,
            RG_ITEM.LIMESTONE.id
        ]);
        expect(name(step)).toContain('Arandar');
    });

    // Why: the mainland half is keyed on the same pack, so the same snapshot with a mainland tile has to pick up where the forest left off.
    const onMainland = (carried: Stack[]): QuestStep =>
        decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE, carried: [...KIT, ...carried] }));

    const CARRIED_OUT: Stack[] = [RG_ITEM.CLOTH.id, RG_ITEM.POT.id, RG_ITEM.BARREL_TAR.id, RG_ITEM.SULPHUR_DUST.id];

    test('the raw rabbit is cooked before anything else on the mainland', () => {
        expect(name(onMainland([...CARRIED_OUT, RG_ITEM.RAW_RABBIT.id, RG_ITEM.LIMESTONE.id]))).toContain('cook');
    });

    test('the limestone is burned at a furnace the forest does not have', () => {
        const step = onMainland([...CARRIED_OUT, RG_ITEM.COOKED_RABBIT.id, RG_ITEM.LIMESTONE.id]);
        expect(name(step)).toContain('burn the limestone');
    });

    test('stage 11 checks the bank at the furnace when the pack has no limestone or quicklime', () => {
        const state = snapshot({
            stage: 11, tile: { x: 2601, z: 3309, level: 0 }, bankKnown: false, noProgress: 8,
            carried: [861, 1619, 3208, [995, 881], 3224, 3230, 1931, 3220, 1275, [954, 2], [882, 9], 590, 233, 952],
            wornIds: new Set([87, 1305, 1135, 1099, 1065, 89]), wornNames: ['dragon longsword']
        });
        expect(decide(state)).toMatchObject({ kind: 'scanBank', bank: RG_TILE.ARDOUGNE_BANK });
    });

    test.each([3211, 3213, 3214])('recovers banked ingredient %i before making another crossing', id => {
        const step = decide(snapshot({
            stage: 11, tile: ARDOUGNE, carried: [...CARRIED_OUT, 3228, 233], banked: [id]
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id, qty: 1 }] });
    });

    test('stage 11 withdraws and equips a banked weapon before re-entering the pass', () => {
        const state = snapshot({
            stage: 11, tile: ARDOUGNE, wornNames: [], freeSlots: 5, mining: 31, ranged: 5,
            carried: [1783, [995, 854], [1759, 4], 1271, [954, 3], [882, 10], 590, 233, 845, 952, [379, 8]],
            banked: [1305, 1127, [379, 28]], bank: new Map([['dragon longsword', 1], ['rune platebody', 1], ['lobster', 28]])
        });
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Dragon longsword', qty: 1 }] });
        expect(name(decide({ ...state, tile: PASS }))).toContain('melee weapon');
        const drawn = { ...state, bank: new Map([['rune platebody', 1], ['lobster', 28]]), bankIds: counts([1127, [379, 28]]) };
        expect(name(decide({
            ...drawn, inv: new Map([['dragon longsword', 1]]), invIds: new Map(state.invIds).set(1305, 1), freeSlots: 4
        }))).toBe('wear dragon longsword');
        expect(name(decide({ ...drawn, worn: new Set(['dragon longsword']), wornIds: new Set([1305]) }))).toContain('Underground Pass');
    });

    test('stage 11 banks spare items before buying the first bronze arrow stack with a full pack', () => {
        const state = snapshot({
            stage: 11, tile: { x: 2616, z: 3295, level: 0 }, mining: 41, ranged: 5, freeSlots: 0, noProgress: 8,
            carried: [[995, 430], 1275, 843, 3224, 1931, 3220, 1621, 3230, 405, [1971, 2], [1917, 4], 590, 233, 952, [385, 7], [954, 3]],
            inv: new Map([['coins', 430]]), bankCoins: 195821, banked: [[884, 3147], [886, 170], [385, 110]],
            wornIds: new Set([1305]), wornNames: ['dragon longsword']
        });
        const step = decide(state);
        expect(step).toMatchObject({ kind: 'deposit', bank: RG_TILE.ARDOUGNE_BANK });
        if (step.kind !== 'deposit') throw new Error(step.kind);
        const invIds = new Map([...state.invIds ?? []].filter(([id]) => step.keepIds?.includes(id)));
        expect([...invIds.keys()]).toEqual([995, 1275, 843, 3224, 1931, 3220, 3230, 590, 233, 952, 385, 954]);
        const cleared = { ...state, tile: ARDOUGNE, invIds, freeSlots: 8, noProgress: 0 };
        expect(decide(cleared)).toMatchObject({ kind: 'buy', item: 'Bronze arrow', qty: 10, shop: { npc: 'Aemad' } });
    });

    test('stage 11 resumes gathering before optional purchases at Aemad park the quest', () => {
        const state = snapshot({
            stage: 11, tile: { x: 2615, z: 3294, level: 0 }, mining: 41, ranged: 5,
            carried: [[995, 295], 1275, 843, 3224, 1931, 3220, 405, 3230, [954, 2], [882, 9], 590, 233, 952, [385, 7]],
            inv: new Map([['coins', 295]]), bankCoins: 199699, banked: [[995, 199699], [385, 505]],
            wornIds: new Set([1305]), wornNames: ['dragon longsword']
        });
        const failures = new ProgressWatchdog();
        const signature = progressSignature(state);
        let step = decide(state);
        while (step.kind === 'buy' && state.noProgress < NO_PROGRESS_PARK) {
            state.noProgress = failures.noteFailure(signature, signature);
            if (state.noProgress < NO_PROGRESS_PARK) step = decide(state);
        }
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 385, qty: 1 }] });
        const restocked = { ...state, tile: ARDOUGNE, noProgress: 0, invIds: new Map(state.invIds).set(385, 8) };
        expect(name(decide(restocked))).toContain('Underground Pass');
    });

    test.each([
        { stage: RG_STAGE.SPOKEN_IORWERTH2, food: 0 },
        { stage: RG_STAGE.SPOKEN_IORWERTH2, food: 4 },
        { stage: RG_STAGE.SPOKEN_LATHAS, food: 5 }
    ])('stage $stage still retries a stalled top-up with $food rations', ({ stage, food }) => {
        const state = snapshot({
            stage, tile: ARDOUGNE, noProgress: NO_PROGRESS_PARK - 1,
            carried: [...KIT, [385, food]], banked: [[385, 349]]
        });
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ id: 385, qty: FOOD_TARGET - food }] });
    });

    test('stage 11 can spend the last bronze arrow crossing the bridge', () => {
        const state = snapshot({
            stage: 11, tile: UP_TILE.BRIDGE_WEST, mining: 41, ranged: 5,
            carried: [[995, 318], 1275, 843, 3224, 1931, 3220, 1621, 3230, 405, [385, 8], 590, 233, 952, [954, 2], [1917, 2]],
            bankCoins: 196605, banked: [[884, 3147], [886, 170]], wornIds: new Set([1305]), wornNames: ['dragon longsword']
        });
        expect(decide({ ...state, tile: UP_TILE.GUIDEROPE_SHOT })).toMatchObject({
            kind: 'wait', reason: expect.stringContaining('Bronze arrow')
        });
        for (const tile of [state.tile, UP_TILE.GRID_APPROACH, UP_TILE.GRID_PIT, UP_TILE.AREA2_LANDING, MAIN_CAVERN]) {
            expect(decide({ ...state, tile })).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
        }
        const invIds = new Map(state.invIds);
        invIds.delete(RG_ITEM.ROPE.id);
        expect(decide({ ...state, invIds })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Rope') });
    });

    test('stage 11 resumes gathering after spending the last ration on the way to the well', () => {
        const state = snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2, tile: UP_TILE.AREA2_LANDING, mining: 41, ranged: 5,
            carried: [1275, 843, 3224, 1931, 3220, 3230, 590, 233, 952, 405, [1623, 2], [1917, 2], 954, [995, 850], [882, 7]],
            wornIds: new Set([1305]), wornNames: ['dragon longsword'], banked: [[1891, 469]]
        });
        expect(decide({ ...state, tile: UP_TILE.WELL })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('1x food') });
        for (const tile of [state.tile, UP_TILE.UNICORN_TUNNEL_RETURN, UP_TILE.TEMPLE_DOOR]) {
            expect(decide({ ...state, tile })).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
        }
        const invIds = new Map(state.invIds);
        invIds.delete(RG_ITEM.PESTLE.id);
        expect(decide({ ...state, invIds })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Pestle and mortar') });
    });

    test('stage 11 still stocks enough rope to spend one and meet the pass minimum', () => {
        const state = snapshot({ stage: 11, tile: ARDOUGNE, carried: [...KIT, [954, 1]], noProgress: 7 });
        expect(decide(state)).toMatchObject({ kind: 'buy', item: 'Rope', qty: 2 });
        expect(decide({ ...state, bankIds: counts([954]) })).toMatchObject({ kind: 'withdraw', items: [{ id: 954, qty: 1 }] });
    });

    test('with no banked limestone, resumes gathering through the pass without replacing woven wool', () => {
        const state = snapshot({
            stage: 11, tile: ARDOUGNE,
            carried: [861, 3224, 1931, 3220, 1265, [954, 3], [882, 10], 590, 233, 952, [385, 8]]
        });
        expect(name(decide(state))).toContain('Underground Pass');
        expect(name(decide({ ...state, tile: PASS }))).toContain('Underground Pass');
        expect(name(decide({ ...state, tile: ELF_CAMP }))).toContain('rabbit');
    });

    test('recovering quicklime alone still leaves the rabbit and sulphur to gather before the coal run', () => {
        const carried: Stack[] = [...KIT, 3224, 3220, 3214];
        const state = snapshot({ stage: 11, tile: ARDOUGNE, carried });
        expect(name(decide(state))).toContain('Underground Pass');
        expect(decide({ ...state, bankIds: counts([3228]) })).toMatchObject({ kind: 'withdraw', items: [{ id: 3228 }] });
        const withRabbit = { ...state, invIds: counts([...carried, 3228]) };
        expect(name(decide(withRabbit))).toContain('Underground Pass');
        expect(decide({ ...withRabbit, bankIds: counts([3215]) })).toMatchObject({ kind: 'withdraw', items: [{ id: 3215 }] });
    });

    test('the quicklime is ground into the pot carried out of the forest', () => {
        const step = onMainland([...CARRIED_OUT, RG_ITEM.COOKED_RABBIT.id, RG_ITEM.QUICKLIME.id]);
        expect(name(step)).toContain('grind the quicklime');
    });

    // Why: the pass kit is seven slots and coal does not stack, so the bank trip comes first, a pack still holding the spade, the ropes, the bow and the arrows runs out of room at four coal and swings at a full inventory for the rest of the leg.
    test('the pass kit is banked before the coal is mined', () => {
        const step = onMainland([...CARRIED_OUT, RG_ITEM.COOKED_RABBIT.id, RG_ITEM.QUICKLIME_DUST.id]);
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keepIds).not.toContain(RG_ITEM.SPADE.id);
        expect(step.kind === 'deposit' && step.keepIds).toContain(RG_ITEM.BARREL_TAR.id);
    });

    // Why: the pack shaped to the coal run, the chain, the two tools and a short food float. Anything else and the plan sends it to the bank first.
    test('coal is sourced once the pack is shaped for it', () => {
        const shaped: Stack[] = [
            RG_ITEM.BARREL_TAR.id, RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id,
            RG_ITEM.POT.id, RG_ITEM.COOKED_RABBIT.id, RG_ITEM.PICKAXE.id, RG_ITEM.PESTLE.id,
            [RG_ITEM.SHARK.id, STILL_FOOD]
        ];
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE, carried: shaped }));
        expect(step.kind).toBe('mineRock');
        expect(step.kind === 'mineRock' && step.rock).toBe('Coal');
    });

    test('a pack with coal distils', () => {
        const step = onMainland([...CARRIED_OUT, RG_ITEM.COOKED_RABBIT.id, RG_ITEM.QUICKLIME_DUST.id, [RG_ITEM.COAL.id, 20]]);
        expect(name(step)).toContain('distil');
    });

    test('naphtha is mixed with the powders', () => {
        const step = onMainland([RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id, RG_ITEM.BARREL_NAPHTHA.id, RG_ITEM.COOKED_RABBIT.id]);
        expect(name(step)).toContain('mix');
    });

    test('a half-mixed barrel is still the mixing step', () => {
        const step = onMainland([RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.MIX_QUICKLIME.id, RG_ITEM.COOKED_RABBIT.id]);
        expect(name(step)).toContain('mix');
    });

    test('a sealed barrel takes the fuse', () => {
        expect(name(onMainland([RG_ITEM.CLOTH.id, RG_ITEM.BARREL_LID.id, RG_ITEM.COOKED_RABBIT.id]))).toContain('fuse');
    });

    // Why: the recipe is still in the pack at this point, the wool, the pickaxe and the pestle, and none of it crosses. The bomb waits for a bank trip rather than carrying nine dead slots into the pass.
    test('a fused bomb beside the spent recipe is shaped before it crosses', () => {
        expect(onMainland([RG_ITEM.BARREL_FUSED.id, RG_ITEM.COOKED_RABBIT.id]).kind).toBe('deposit');
    });

    // Why: `regicide_cross_over3` clears the given-rabbit bit inside mapsquare 34_49, which the walk to the catapult crosses, so the guard is fed after arriving, and never before setting out.
    test('the guard is fed after the bomb is back in the forest', () => {
        expect(name(atStage([RG_ITEM.BARREL_FUSED.id, RG_ITEM.COOKED_RABBIT.id]))).toContain('catapult guard');
    });

    test('with the rabbit handed over, the catapult fires', () => {
        expect(name(atStage([RG_ITEM.BARREL_FUSED.id]))).toContain('fire the barrel bomb');
    });
});

describe('Regicide endgame', () => {
    test('the deed is reported to Iorwerth before leaving', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.KILLED_TYRAS })))).toContain('Lord Iorwerth');
    });

    test('the letter is carried out through the palisade', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.REPORTED_IORWERTH })))).toContain('Arandar');
    });

    test('on the mainland the Ardougne road is walked for Arianwyn', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.REPORTED_IORWERTH, tile: ARDOUGNE })))).toContain('Arianwyn');
    });

    test('once Arianwyn has spoken, the letter goes to King Lathas', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_ARIANWYN, tile: ARDOUGNE })))).toContain('King Lathas');
    });
});

// Why: the bomb is built, so the recipe is spent. The wool is cloth and the limestone is dust. A second crossing that redraws the full kit puts nine dead slots beside a barrel bomb that has to fit as well.
describe('the walk back through the pass', () => {
    const CROSSINGS = [RG_ITEM.SPADE, RG_ITEM.ROPE, RG_ITEM.SHORTBOW, RG_ITEM.BRONZE_ARROW, RG_ITEM.TINDERBOX, RG_ITEM.SHARK];
    const RECIPE = [RG_ITEM.BALL_OF_WOOL, RG_ITEM.PICKAXE, RG_ITEM.PESTLE];

    test('the return kit keeps every crossing', () => {
        for (const item of CROSSINGS) {
            expect(RETURN_KIT.some(supply => supply.item.id === item.id)).toBe(true);
        }
    });

    test('the return kit drops the recipe', () => {
        for (const item of RECIPE) {
            expect(RETURN_KIT.some(supply => supply.item.id === item.id)).toBe(false);
        }
    });

    test('a bomb in the pack is not sent back for wool', () => {
        const step = decide(snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2,
            tile: ARDOUGNE,
            carried: [RG_ITEM.BARREL_FUSED.id, RG_ITEM.SPADE.id, [RG_ITEM.ROPE.id, ROPE_TARGET],
                RG_ITEM.SHORTBOW.id, [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET], RG_ITEM.TINDERBOX.id,
                [RG_ITEM.SHARK.id, FOOD_TARGET]]
        }));
        expect(name(step)).toContain('Underground Pass');
    });
});

// Why: coal accumulates in the pack, so the room the plan asks for is what is left to mine. Asking for the full float once half of it is already held parks a leg that is one swing from finishing.
describe('room for the coal', () => {
    const CHAIN: Stack[] = [
        RG_ITEM.BARREL_TAR.id, RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id,
        RG_ITEM.POT.id, RG_ITEM.PICKAXE.id, RG_ITEM.PESTLE.id, [RG_ITEM.SHARK.id, STILL_FOOD]
    ];

    test('a pack part way through the coal keeps mining', () => {
        const step = decide(snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2,
            tile: ARDOUGNE,
            carried: [...CHAIN, [RG_ITEM.COAL.id, 6]],
            freeSlots: 11
        }));
        expect(step.kind).toBe('mineRock');
    });

    test('a pack with the float already mined moves on to the still', () => {
        const step = decide(snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2,
            tile: ARDOUGNE,
            carried: [...CHAIN, [RG_ITEM.COAL.id, COAL_TARGET]],
            freeSlots: 5
        }));
        expect(name(step)).toContain('distil');
    });
});

// Why: the still leaves coal and a full food float in the pack, and `sourceKit` only ever adds, so the walk back crossed with no room and `make_clotharrow` answered "You don't have space to do that." at the bridge, an hour from the nearest bank.
describe('shaping the pack for the walk back', () => {
    const returnPack: Stack[] = [3219, [954, 2], [882, 9], 3228, 590, 952, 861];
    const withoutFood = (carried = returnPack) => snapshot({
        stage: RG_STAGE.SPOKEN_IORWERTH2, tile: UP_TILE.AREA2_LANDING,
        carried, wornIds: new Set([1305]), wornNames: ['dragon longsword'], banked: [[1891, 1004]]
    });

    test.each([UP_TILE.AREA2_LANDING, UP_TILE.UNICORN_TUNNEL_RETURN, UP_TILE.TEMPLE_DOOR])(
        'stage 11 continues with the bomb after spending the last ration past the well at %j', tile => {
            expect(decide({ ...withoutFood(), tile })).toMatchObject({ kind: 'custom', name: expect.stringContaining('Underground Pass') });
        }
    );

    test.each([PASS, UP_TILE.WELL])('the return crossing still needs food before descending the well at %j', tile => {
        expect(decide({ ...withoutFood(), tile })).toMatchObject({ kind: 'wait', reason: expect.stringContaining('1x food') });
    });

    test('the return crossing still needs a spade at the second cavern landing', () => {
        const state = withoutFood(returnPack.filter(item => item !== RG_ITEM.SPADE.id));
        expect(decide(state)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Spade') });
    });

    const LEFTOVERS: Stack[] = [
        RG_ITEM.BARREL_FUSED.id, RG_ITEM.SPADE.id, [RG_ITEM.ROPE.id, ROPE_TARGET], RG_ITEM.SHORTBOW.id,
        [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET], RG_ITEM.TINDERBOX.id, [RG_ITEM.SHARK.id, FOOD_TARGET],
        [RG_ITEM.COAL.id, 5], RG_ITEM.PICKAXE.id, RG_ITEM.PESTLE.id
    ];

    test('the leftover coal and tools are banked before crossing', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE, carried: LEFTOVERS, freeSlots: 0 }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keepIds).not.toContain(RG_ITEM.COAL.id);
        expect(step.kind === 'deposit' && step.keepIds).toContain(RG_ITEM.BARREL_FUSED.id);
    });

    test('a shaped pack with room for the fire arrow crosses', () => {
        const shaped: Stack[] = [
            RG_ITEM.BARREL_FUSED.id, RG_ITEM.SPADE.id, [RG_ITEM.ROPE.id, ROPE_TARGET], RG_ITEM.SHORTBOW.id,
            [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET], RG_ITEM.TINDERBOX.id, [RG_ITEM.SHARK.id, FOOD_TARGET]
        ];
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE, carried: shaped }));
        expect(name(step)).toContain('Underground Pass');
    });
});

// Why: nothing in the content deletes the King's message, the messenger's `inv_add` is the only site that touches its count, and King Lathas reads `%regicide_quest` rather than the pack. It would otherwise ride the pass twice and the coal run as a dead slot. Iorwerth's letter is the opposite: Lathas takes that one, so it stays.
describe('the King\'s message is a prop the quest never reclaims', () => {
    const CHAIN: Stack[] = [
        RG_ITEM.BARREL_TAR.id, RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id,
        RG_ITEM.POT.id, RG_ITEM.PICKAXE.id, RG_ITEM.PESTLE.id, [RG_ITEM.SHARK.id, STILL_FOOD]
    ];

    test('the coal run banks it', () => {
        const step = decide(snapshot({
            stage: RG_STAGE.SPOKEN_IORWERTH2,
            tile: ARDOUGNE,
            carried: [...CHAIN, RG_ITEM.SUMMONS.id]
        }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keepIds).not.toContain(RG_ITEM.SUMMONS.id);
    });

    test('the walk back keeps Iorwerth\'s letter, which Lathas does take', () => {
        const shaped: Stack[] = [
            RG_ITEM.BARREL_FUSED.id, RG_ITEM.MESSAGE.id, RG_ITEM.SPADE.id, [RG_ITEM.ROPE.id, ROPE_TARGET],
            RG_ITEM.SHORTBOW.id, [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET], RG_ITEM.TINDERBOX.id,
            [RG_ITEM.SHARK.id, FOOD_TARGET]
        ];
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE, carried: shaped }));
        expect(name(step)).toContain('Underground Pass');
    });
});

describe('Regicide bow choices', () => {
    const withoutBow = KIT.filter(s => (Array.isArray(s) ? s[0] : s) !== 841);
    const bows = [841, 839, 843, 845, 849, 847, 853, 851, 857, 855, 861, 859, 2883];

    test.each(bows)('accepts bow %i in the pack on the first crossing', id => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: [...withoutBow, id] }));
        expect(name(step)).toContain('Underground Pass');
    });

    test.each(bows)('keeps bow %i when shedding junk before departure', id => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE, carried: [...withoutBow, id, 592], freeSlots: 1 }));
        expect(step.kind).toBe('deposit');
        if (step.kind === 'deposit') {
            expect(step.keepIds).toContain(id);
            expect(step.keepIds).not.toContain(592);
        }
    });

    test('an equipped magic longbow satisfies the crossing kit', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: withoutBow, wornIds: new Set([859]) }));
        expect(name(step)).toContain('Underground Pass');
    });

    test('withdraws a banked oak longbow instead of buying a plain shortbow', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE, carried: withoutBow, banked: [845] }));
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items).toEqual([{ id: 845, name: 'Oak longbow', qty: 1 }]);
    });

    test.each([837, 842])('rejects crossbows and noted bows (%i)', id => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried: [...withoutBow, id] }));
        expect(step.kind).toBe('wait');
        if (step.kind === 'wait') expect(step.reason.toLowerCase()).toContain('bow');
    });

    test('keeps the chosen bow for the return crossing without withdrawing a spare shortbow', () => {
        const carried = RETURN_KIT.filter(s => s.item.id !== 841).map(s => [s.item.id, s.qty] as [number, number]);
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE,
            carried: [...carried, 857, RG_ITEM.BARREL_FUSED.id, RG_ITEM.COOKED_RABBIT.id], banked: [841] }));
        expect(name(step)).toContain('Underground Pass');
    });

    test('retrieves the banked bow after the coal run for the return crossing', () => {
        const carried = RETURN_KIT.filter(s => s.item.id !== 841).map(s => [s.item.id, s.qty] as [number, number]);
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_IORWERTH2, tile: ARDOUGNE,
            carried: [...carried, RG_ITEM.BARREL_FUSED.id, RG_ITEM.COOKED_RABBIT.id], banked: [861] }));
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items).toEqual([{ id: 861, name: 'Magic shortbow', qty: 1 }]);
    });
});


describe('Regicide clears its pack before the pass', () => {
    const NAMES = new Map<number, string>(Object.values(RG_ITEM).map(item => [item.id, item.name]));
    const kitSlots: PackSlot[] = KIT.flatMap(stack => {
        const [id, qty] = Array.isArray(stack) ? stack : [stack, 1];
        return id === RG_ITEM.BRONZE_ARROW.id ? [{ id, name: NAMES.get(id)!, count: qty }] : slots(id, NAMES.get(id)!, qty);
    });

    // Why: each one shares part of its name with a food the kit keeps.
    test.each<[string, PackSlot[]]>([
        ['raw lobsters', slots(377, 'Raw lobster', 2)],
        ['burnt lobsters', slots(381, 'Burnt lobster', 2)],
        ['spiked boots', slots(3107, 'Spiked boots', 2)],
        ['noted food', [{ id: 380, name: 'Lobster', count: 40 }, { id: 386, name: 'Shark', count: 12 }]]
    ])('%s are really banked, and the kit and the food stay', async (_, junk) => {
        const pack = [...kitSlots, ...junk];
        const state = (carried: readonly PackSlot[]): QuestSnapshot =>
            snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE, ...packFields(carried) });
        const after = await runDeposit(decide(state(pack)), pack);

        expect(after.ok).toBe(true);
        expect(after.held).toEqual(counts(KIT));
        expect(name(decide(state(after.pack)))).toContain('Underground Pass');
    });
});

describe('Regicide keeps chosen armour', () => {
    test.each([{ armour: ['leather body', 'leather chaps', 'coif'] }, { armour: ["monk's robe", 'wizard hat'] }, { armour: [] }])(
        'does not draw metal armour over the worn setup %j', ({ armour }) => {
            const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE,
                wornNames: [WEAPON, ...armour],
                bank: new Map([['rune chainbody', 1], ['rune full helm', 1], ['rune kiteshield', 1]]) }));
            expect(name(step)).toContain('Underground Pass');
        }
    );

    test('does not put packed metal armour on over the chosen outfit', () => {
        const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ELF_CAMP,
            wornNames: [WEAPON, 'leather body'], inv: new Map([['rune chainbody', 1]]) }));
        expect(name(step)).toContain('elf scouts');
    });
});

test.each(['bank', 'pack'])('sources a usable bow when the only bow in the %s needs a higher Ranged level', location => {
    const carried = KIT.filter(s => (Array.isArray(s) ? s[0] : s) !== 841);
    const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE, ranged: 25,
        carried: location === 'pack' ? [...carried, 861] : carried, banked: location === 'bank' ? [861] : [] }));
    expect(step.kind).toBe('buy');
    if (step.kind === 'buy') expect(step.item).toBe('Shortbow');
});

test.each([{ id: 843, level: 5 }, { id: 849, level: 20 }, { id: 853, level: 30 }, { id: 857, level: 40 }, { id: 859, level: 50 }, { id: 2883, level: 30 }])(
    'accepts a bow at its wield level and blocks below it: %j', ({ id, level }) => {
        const carried = [...KIT.filter(s => (Array.isArray(s) ? s[0] : s) !== 841), id];
        expect(name(decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried, ranged: level })))).toContain('Underground Pass');
        expect(decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: PASS, carried, ranged: level - 1 })).kind).toBe('wait');
    }
);


test('a saved loadout does not replace the armour already worn for Regicide', () => {
    QuestLoadout.current = { name: 'melee', worn: { torso: 'Rune chainbody', hat: 'Rune full helm' }, carry: [] };
    const step = decide(snapshot({ stage: RG_STAGE.SPOKEN_LATHAS, tile: ARDOUGNE,
        wornNames: [WEAPON, 'leather body', 'coif'], bank: new Map([['rune chainbody', 1], ['rune full helm', 1]]) }));
    expect(name(step)).toContain('Underground Pass');
});
