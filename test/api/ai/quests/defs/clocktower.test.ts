import { customName } from '../../../../lib/questSteps.js';
import { describe, expect, test } from 'bun:test';

import { COG_OBJ, COG_STAGE, clocktower, decide, parseClockTowerJournal } from '#/bot/api/ai/quests/defs/clocktower.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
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

describe('Clock Tower supplies', () => {
    const LOBSTER = 379;
    const CAKE = 1891;
    const SHARK = 385;
    const TOWER = { x: 2569, z: 3249, level: 0 };
    const low = (options: SnapshotOptions = {}, bankIds: [number, number][] = [[LOBSTER, 50]]): QuestSnapshot =>
        ({ ...snap(options), hitpoints: 12, tile: TOWER, bankIds: new Map(bankIds) });

    test('an account the ogres could kill takes food before it speaks to Kojo', () => {
        const step = decide(low({ journal: 'notStarted' }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0]).toEqual({ id: LOBSTER, name: 'Lobster', qty: 8 });
        expect(decide({ ...low({ journal: 'notStarted' }), hitpoints: 21 }).kind).toBe('talk');
    });

    test('it takes the food it can eat before the next hit kills it, not the largest', () => {
        const step = decide(low({ journal: 'notStarted' }, [[LOBSTER, 50], [CAKE, 50]]));

        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Cake');
        const strong = decide({ ...low({ journal: 'notStarted' }, [[LOBSTER, 50], [CAKE, 50]]), hitpoints: 20 });
        expect(strong.kind === 'withdraw' && strong.items[0].name).toBe('Lobster');
        const large = decide(low({ journal: 'notStarted' }, [[SHARK, 50], [LOBSTER, 50]]));
        expect(large.kind === 'withdraw' && large.items[0].name).toBe('Lobster');
    });

    test('it goes without when the bank has no food, and fills up what it carries only at the start', () => {
        expect(decide(low({ journal: 'notStarted' }, [])).kind).toBe('talk');
        const step = decide(low({ journal: 'notStarted', invIds: [CAKE] }));
        expect(step.kind === 'withdraw' && step.items[0].qty).toBe(7);
        expect(customName(decide(low({ placed: ['black'], invIds: [CAKE] })))).toBe('fetch the red cog');
    });

    test('it draws again above ground while the red cog is still to fetch, and never climbs out for it', () => {
        expect(decide(low({ placed: ['black'] })).kind).toBe('withdraw');
        expect(customName(decide({ ...low({ placed: ['black'] }), tile: { x: 2600, z: 9630, level: 0 } }))).toBe('fetch the red cog');
        expect(customName(decide(low({ placed: ['black', 'red'] })))).toBe('fetch the blue cog');
    });

    test('takes a banked bucket along from the bank the quest starts at', () => {
        const step = decide(snap({ journal: 'notStarted', bank: ['Bucket'] }));

        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Bucket');
        expect(decide(snap({ journal: 'notStarted', bank: ['Bucket'], inv: ['Bucket'] })).kind).toBe('talk');
    });
});

describe('Clock Tower module', () => {
    test('asks preparation for no food and lets nothing pull the account off its route', () => {
        expect(questFoodRequest(clocktower, 'Lobster')).toBeUndefined();
        expect(clocktower.sustain?.foods).toContain('Cake');
        expect(clocktower.autoRetaliate).toBe(false);
    });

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
