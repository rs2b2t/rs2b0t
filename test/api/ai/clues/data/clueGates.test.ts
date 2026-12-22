import { describe, expect, test } from 'bun:test';

import { CLUE_GATES, clueGate } from '#/bot/api/ai/clues/data/clueGates.js';
import { CLUE_DB } from '#/bot/api/ai/clues/data/cluedb.js';
import { TALK_ANCHORS } from '#/bot/api/ai/clues/data/talkAnchors.js';
import { missingClueRequirements, questSnapshot } from '#/bot/api/ai/clues/requirements.js';
import type { QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { fullMapFinder, hasCollisionPack } from '../../../../lib/navCollision.js';

const always = (status: QuestStatus) => (): QuestStatus => status;

/** The three Isafdar / elf-camp clues, all gated on Regicide. */
const TIRANNWN = [3560, 3562, 3564];

describe('clueGate', () => {
    test.skipIf(!hasCollisionPack)('2805 preparation matches the Brimhaven ropeswing route at Agility 9 and 10', () => {
        const finder = fullMapFinder();
        const from = { x: 2613, z: 3095, level: 0 };
        const policy = { useTeleports: true, distanceBeforeTeleport: 40 };
        const items = { Spade: 1, Sextant: 1, Watch: 1, Chart: 1, Coins: 1000 };
        for (const agility of [9, 10]) {
            const state = { ...emptyWorldStateData(), items, skills: { agility } };
            const path = finder.findPath(from, CLUE_DB[2805].coord!, { state, policy });
            if (agility === 9) {
                expect(path).toMatchObject({ ok: false, reason: 'unreachable' });
            } else {
                expect(path.ok && path.waypoints.some(p => p.transport?.locName === 'Ropeswing')).toBe(true);
                expect(path.ok && path.waypoints.at(-1)).toMatchObject({ x: 2697, z: 3207, level: 0 });
            }
            const missing = missingClueRequirements(2805, { levels: state.skills, quests: {} });
            expect(missing.skills).toEqual(path.ok ? {} : { agility: 10 });
        }
    }, 15_000);

    test('the Baxtorian raft opens as soon as Waterfall Quest starts', () => {
        expect(clueGate(2811, always('notStarted'))).toContain('Waterfall Quest');
        expect(clueGate(2811, always('unknown'))).toContain('Waterfall Quest');
        expect(clueGate(2811, always('inProgress'))).toBeNull();
        expect(clueGate(2811, always('complete'))).toBeNull();
    });

    test.skipIf(!hasCollisionPack)('2811 agrees with the route from the reported tile with Rope held', () => {
        const finder = fullMapFinder();
        const from = { x: 2560, z: 3407, level: 0 };
        const state = { ...emptyWorldStateData(), items: { Rope: 1, Spade: 1, Sextant: 1, Watch: 1, Chart: 1 } };
        for (const [progress, journal] of [['not_started', 'notStarted'], ['started', 'inProgress']] as const) {
            state.quests['Waterfall Quest'] = progress;
            const path = finder.findPath(from, CLUE_DB[2811].coord!, { state });
            expect(path.ok).toBe(progress === 'started');
            expect(clueGate(2811, always(journal)) === null).toBe(path.ok);
        }
    }, 15_000);

    test('clue preparation accepts a started Waterfall Quest and still requires completed Regicide', () => {
        const state = { levels: {}, ...questSnapshot([
            { name: 'Waterfall Quest', status: 'inProgress' }, { name: 'Regicide', status: 'inProgress' }
        ]) };
        expect(missingClueRequirements(2811, { levels: {}, quests: {} }).quests).toEqual(['Waterfall Quest']);
        expect(missingClueRequirements(2811, state).quests).toEqual([]);
        expect(missingClueRequirements(3564, state).quests).toEqual(['Regicide']);
    });

    test.skipIf(!hasCollisionPack).each([
        [3582, 2654, 3282, 3443, 3515],
        [3584, 2619, 3332, 3430, 3388]
    ])('%i requires Priest in Peril to reach the dig from Ardougne', (id, x, z, digX, digZ) => {
        const finder = fullMapFinder();
        const from = { x, z, level: 0 };
        const state = { ...emptyWorldStateData(), freeSlots: 7, items: { Spade: 1, Sextant: 1, Watch: 1, Chart: 1, Coins: 1000 } };
        for (const [progress, journal] of [['not_started', 'notStarted'], ['started', 'inProgress'], ['complete', 'complete']] as const) {
            state.quests['Priest in Peril'] = progress;
            const path = finder.findPath(from, CLUE_DB[id].coord!, { state });
            if (progress === 'complete') {
                expect(path.ok && path.waypoints.at(-1)).toMatchObject({ x: digX, z: digZ, level: 0 });
            } else {
                expect(path).toMatchObject({ ok: false, reason: 'unreachable' });
            }
            expect(clueGate(id, always(journal)) === null).toBe(path.ok);
        }
    }, 15_000);

    test.skipIf(!hasCollisionPack)('3615 matches the walking route to Roavar across the Salve barrier', () => {
        const finder = fullMapFinder();
        const from = { x: 2613, z: 3091, level: 0 };
        const state = emptyWorldStateData();
        const policy = { useTeleports: false, distanceBeforeTeleport: 0 };
        for (const [progress, journal] of [['not_started', 'notStarted'], ['started', 'inProgress'], ['complete', 'complete']] as const) {
            state.quests['Priest in Peril'] = progress;
            const path = finder.findPath(from, TALK_ANCHORS[3615], { state, policy });
            if (progress === 'complete') {
                expect(path.ok && path.waypoints.at(-1)).toMatchObject({ x: 3493, z: 3471, level: 0 });
            } else {
                expect(path).toMatchObject({ ok: false, reason: 'unreachable' });
            }
            expect(clueGate(3615, always(journal)) === null).toBe(path.ok);
        }
    }, 15_000);

    test('an ungated clue is open whatever the journal says', () => {
        expect(clueGate(2677, always('notStarted'))).toBeNull();
    });

    test('a Tirannwn clue is open once Regicide reads complete', () => {
        for (const id of TIRANNWN) {
            expect(clueGate(id, always('complete')), `clue ${id}`).toBeNull();
        }
    });

    test('a Tirannwn clue is blocked while Regicide is unfinished', () => {
        for (const id of TIRANNWN) {
            expect(clueGate(id, always('notStarted')), `clue ${id}`).toContain('Regicide');
            expect(clueGate(id, always('inProgress')), `clue ${id}`).toContain('Regicide');
        }
    });

    // Why: `unknown` is the quest tab not loaded yet, not a finished quest, so it must not open the gate.
    test('an unloaded quest tab keeps the gate shut', () => {
        expect(clueGate(3564, always('unknown'))).toContain('Regicide');
    });

    test('the block names the quest and the observed status', () => {
        expect(clueGate(3564, always('inProgress'))).toBe(
            'Lord Iorwerth is in the elf camp (Regicide reads inProgress)'
        );
    });

    test('every gate asks about the quest it names', () => {
        const asked: string[] = [];
        for (const id of Object.keys(CLUE_GATES).map(Number)) {
            clueGate(id, name => {
                asked.push(name);
                return 'complete';
            });
        }
        expect(asked.length).toBe(Object.keys(CLUE_GATES).length);
        expect(asked).toEqual(Object.values(CLUE_GATES).map(g => g.quest));
    });
});
