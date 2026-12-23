import { customName } from '../../../../lib/questSteps.js';
import { describe, expect, test } from 'bun:test';

import { COG_OBJ, COG_STAGE, clocktower, decide, parseClockTowerJournal } from '#/bot/api/ai/quests/defs/clocktower.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { progressSnapshot, type ProgressSnapshotOptions } from './progress-snapshot.fixture.js';

const NOT_STARTED =
    '@dbl@I can start this quest by talking to @dre@Brother Kojo@dbl@ at the|@dre@Clock Tower@dbl@ which is located @dre@South@dbl@ of @dre@Ardougne|';

const PREAMBLE =
    '@str@I spoke to Brother Kojo at the Clock Tower South of|@str@Argougne and agreed to help him repair the clock.|' +
    '@dbl@To repair the clock I need to find the four coloured cogs|and place them on the four correctly coloured spindles.|';

const UNPLACED: Record<string, string> = {
    blue: "@dbl@I haven't placed the @dre@Blue Cog@dbl@ on its @dre@spindle@dbl@ yet|",
    black: "@dbl@I haven't placed the @dre@Black Cog@dbl@ on its @dre@spindle@dbl@ yet|",
    white: "@dbl@I haven't placed the @dre@White Cog@dbl@ on its @dre@spindle@dbl@ yet|",
    red: "@dbl@I haven't placed the @dre@Red Cog@dbl@ on its @dre@spindle@dbl@ yet"
};

const PLACED: Record<string, string> = {
    blue: '@str@I have successfully placed the Blue Cog on its spindle|',
    black: '@str@I have successfully placed the Black Cog on its spindle|',
    white: '@str@I have successfully placed the White Cog on its spindle|',
    red: '@str@I have successfully placed the Red Cog on its spindle'
};

function inProgress(placed: string[]): string {
    const order = ['blue', 'black', 'white', 'red'];
    return PREAMBLE + order.map(c => (placed.includes(c) ? PLACED[c] : UNPLACED[c])).join('');
}

const ALL_PLACED =
    '@str@I spoke to Brother Kojo at the Clock Tower South of|@str@Argougne and agreed to help him repair the clock.|' +
    '@str@I have placed all four cogs successfully on the spindles.|' +
    '@dbl@I should speak to @dre@Brother Kojo@dbl@ and claim my @dre@reward';

const COMPLETE =
    '@str@I spoke to Brother Kojo at the Clock Tower South of|@str@Argougne and agreed to help him repair the clock.|' +
    '@str@I have placed all four cogs successfully on the spindles.|' +
    '@str@Brother Kojo was grateful for all my help and rewarded me.||@red@QUEST COMPLETE!';

interface SnapshotOptions extends ProgressSnapshotOptions {
    placed?: string[];
}

function snap(options: SnapshotOptions = {}): QuestSnapshot {
    return progressSnapshot(options, () => ({
        stage: options.stage ?? COG_STAGE.STARTED,
        flags: new Set((options.placed ?? []).map(c => `placed-${c}`))
    }));
}

describe('Clock Tower journal parsing', () => {
    test('reads the not-started page as stage 0 with no cogs placed', () => {
        const progress = parseClockTowerJournal(NOT_STARTED);

        expect(progress?.stage).toBe(COG_STAGE.NOT_STARTED);
        expect([...(progress?.flags ?? [])]).toEqual([]);
    });

    test('reads a started page with nothing placed as stage 1 and no flags', () => {
        const progress = parseClockTowerJournal(inProgress([]));

        expect(progress?.stage).toBe(COG_STAGE.STARTED);
        expect([...(progress?.flags ?? [])]).toEqual([]);
    });

    test('flags only the cogs the page reports as placed', () => {
        const progress = parseClockTowerJournal(inProgress(['blue', 'red']));

        expect(progress?.stage).toBe(COG_STAGE.STARTED);
        expect(progress?.flags.has('placed-blue')).toBe(true);
        expect(progress?.flags.has('placed-red')).toBe(true);
        expect(progress?.flags.has('placed-black')).toBe(false);
        expect(progress?.flags.has('placed-white')).toBe(false);
    });

    test('treats the reward page as all four placed, since it drops the per-cog lines', () => {
        const progress = parseClockTowerJournal(ALL_PLACED);

        expect(progress?.stage).toBe(COG_STAGE.ALL_PLACED);
        expect([...(progress?.flags ?? [])].sort()).toEqual(['placed-black', 'placed-blue', 'placed-red', 'placed-white']);
    });

    test('reads the finished page as complete', () => {
        expect(parseClockTowerJournal(COMPLETE)?.stage).toBe(COG_STAGE.COMPLETE);
    });

    test('returns undefined for a page it cannot place', () => {
        expect(parseClockTowerJournal('some other quest entirely')).toBeUndefined();
    });
});

describe('Clock Tower decide', () => {
    test('waits while the quest list is still loading', () => {
        expect(decide(snap({ journal: 'unknown' }))).toEqual({ kind: 'wait', reason: 'quest journal not loaded' });
    });

    test('is done once the quest list turns green', () => {
        expect(decide(snap({ journal: 'complete' })).kind).toBe('done');
    });

    test('opens with Brother Kojo when the quest has not started', () => {
        const step = decide(snap({ journal: 'notStarted' }));

        expect(step.kind).toBe('talk');
        expect(step.kind === 'talk' && step.stop.npc).toBe('Brother Kojo');
    });

    test('waits rather than guessing when the journal stage is unavailable', () => {
        expect(decide(snap({ progress: undefined })).kind).toBe('wait');
    });

    describe('food past the ogres', () => {
        const LOBSTER = 379;
        const YARD = { x: 2569, z: 3249, level: 0 };
        const CELLAR = { x: 2572, z: 9642, level: 0 };
        const small = (options: SnapshotOptions = {}, over: Partial<QuestSnapshot> = {}): QuestSnapshot =>
            ({ ...snap(options), hitpoints: 10, tile: YARD, bankIds: new Map([[LOBSTER, 20]]), ...over });

        test('a new account takes rations before the talk, or before the cogs when it started without', () => {
            const rations = { kind: 'withdraw', items: [{ id: LOBSTER, name: 'Lobster', qty: 8 }] };
            expect(decide(small({ journal: 'notStarted' }))).toMatchObject(rations);
            expect(decide(small())).toMatchObject(rations);
        });

        test.each([
            { over: { hitpoints: 20 }, placed: ['black'], leg: 'red', what: 'a larger bar' },
            { over: { invIds: new Map([[LOBSTER, 3]]) }, placed: ['black'], leg: 'red', what: 'enough in the pack' },
            { over: { tile: CELLAR }, placed: ['black'], leg: 'red', what: 'the ladder behind it' },
            { over: { bankIds: new Map() }, placed: ['black'], leg: 'red', what: 'no food in the bank' },
            { over: {}, placed: ['black', 'red'], leg: 'blue', what: 'the ogres behind it' }
        ])('no trip to the bank with $what', ({ over, placed, leg }) => {
            expect(customName(decide(small({ placed }, over)))).toBe(`fetch the ${leg} cog`);
        });

        test('and none with a cog in hand', () => {
            const step = decide(small({ invIds: [COG_OBJ.black], inv: ['Cog'] }));
            expect(customName(step)).toBe('place the black cog');
        });
    });

    test('returns to Kojo for the reward once all four are placed', () => {
        const step = decide(snap({ placed: ['blue', 'black', 'white', 'red'] }));

        expect(step.kind).toBe('talk');
        expect(step.kind === 'talk' && step.stop.npc).toBe('Brother Kojo');
    });

    test('places the cog it is carrying before fetching another', () => {
        const step = decide(snap({ invIds: [COG_OBJ.red], inv: ['Cog', 'Bucket of water'] }));

        expect(customName(step)).toBe('place the red cog');
    });

    test('tells the four cogs apart by object id rather than by their shared name', () => {
        const step = decide(snap({ invIds: [COG_OBJ.white], inv: ['Cog', 'Bucket of water'] }));

        expect(customName(step)).toBe('place the white cog');
    });

    test('fills a bucket before the black cog leg, since the cog is too hot to lift', () => {
        const step = decide(snap({ inv: ['Bucket'] }));

        expect(step).toEqual({
            kind: 'useOn',
            item: 'Bucket',
            targetKind: 'loc',
            target: 'Well',
            anchor: expect.anything(),
            product: 'Bucket of water'
        });
    });

    test('fetches a bucket from the ground when the bank has been read and holds none', () => {
        const step = decide(snap({}));

        expect(step.kind).toBe('grabGround');
        expect(step.kind === 'grabGround' && step.item).toBe('Bucket');
    });

    test('takes the banked bucket rather than the single ground spawn', () => {
        const step = decide(snap({ bank: ['Bucket'] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Bucket');
    });

    test('reads the bank before believing it has no bucket', () => {
        expect(decide(snap({ bankKnown: false })).kind).toBe('scanBank');
    });

    test('fetches the black cog once the water is carried', () => {
        expect(customName(decide(snap({ inv: ['Bucket of water'] })))).toBe('fetch the black cog');
    });

    test('needs no bucket once the black cog is placed', () => {
        expect(customName(decide(snap({ placed: ['black'] })))).toBe('fetch the red cog');
    });

    test('leaves the white cog last, since its leg has to poison the rats first', () => {
        expect(customName(decide(snap({ placed: ['black', 'red', 'blue'] })))).toBe('fetch the white cog');
    });

    test('stops rather than looping when it holds a cog whose spindle is already filled', () => {
        const step = decide(snap({ placed: ['red'], invIds: [COG_OBJ.red], inv: ['Cog'] }));

        expect(step.kind).toBe('wait');
    });
});

describe('Clock Tower module', () => {
    test('leaves the bucket off the record, so a resume past the black cog fetches no water', () => {
        expect(clocktower.record.items).toEqual([]);
    });

    test('keeps every cog and the poison off the deposit list', () => {
        for (const tool of ['cog', 'rat poison', 'bucket', 'bucket of water']) {
            expect(clocktower.tools).toContain(tool);
        }
    });

    test('hops name the cellar ladder alone, since a sealed room is nearer than it from most of the dungeon', () => {
        const stands = (clocktower.hops ?? []).map(h => `${h.stand.x},${h.stand.z}`);

        expect(stands.sort()).toEqual(['2566,3243', '2566,9643']);
    });
});
