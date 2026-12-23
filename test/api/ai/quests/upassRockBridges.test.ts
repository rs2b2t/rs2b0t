import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { chainFrom } from '#/bot/api/ai/quests/defs/upass/cross.js';
import { UP_LOC } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { OVER_BRIDGES, TO_RAILINGS, outstandingCrossing, takeNextCrossing, toRailings } from '#/bot/api/ai/quests/defs/upass/railings.js';
import { UPASS_CROSSINGS } from '#/bot/api/ai/quests/defs/upass/route.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

afterEach(() => { mock.restore(); GameMessages.reset(); });

const LEDGE_SOUTH = '9422597';
const LOOSE_RAILINGS = '9592589';
const UNICORN_TUNNEL = '9402589';

/** The areas of the route table a tile takes part in, as the area it is walked in. */
const areaOf = (tile: Tile): string | undefined =>
    UPASS_CROSSINGS.flatMap(edge => [[edge.stand, edge.from], [edge.lands, edge.to]] as const).find(([at]) => at.equals(tile))?.[1];

/** Every crossing the walker takes from one area to another. */
function chain(from: string, goal: string, stage: number, picks: boolean): number[] {
    const locs: number[] = [];
    for (let at = from; at !== goal && locs.length < 20;) {
        const edge = chainFrom(at, goal, stage, picks);
        if (!edge) return [];
        locs.push(edge.loc);
        at = edge.to;
    }
    return locs;
}

describe('the way to the loose railings', () => {
    test.each([
        { thieving: 50, chain: TO_RAILINGS, what: 'the railings from Thieving 50' },
        { thieving: 49, chain: OVER_BRIDGES, what: 'the rock bridges below it' }
    ])('takes $what', ({ thieving, chain }) => {
        spyOn(Skills, 'effective').mockReturnValue(thieving);
        expect(toRailings()).toBe(chain);
    });

    test('has no lock on the bridges that a level could refuse', () => {
        expect(OVER_BRIDGES.map(step => step.loc)).not.toContain(UP_LOC.RAILINGS_HARD);
        expect(OVER_BRIDGES.at(-1)).toBe(TO_RAILINGS.at(-1));
    });

    test('names every rock bridge as the route table has it', () => {
        const bridges = OVER_BRIDGES.filter(step => step.loc === UP_LOC.ROCK_BRIDGE);
        expect(bridges).toHaveLength(6);
        for (const { at, stand, lands, op } of bridges) {
            expect(UPASS_CROSSINGS.some(edge => edge.loc === UP_LOC.ROCK_BRIDGE && edge.op === op
                && edge.at.equals(at) && edge.stand.equals(stand) && edge.lands.equals(lands))).toBe(true);
        }
    });
});

// Why: a fall is set down two tiles off the bridge, and the packed map puts those tiles in these areas.
test.each([
    { area: LEDGE_SOUTH, next: 'the first rock bridge', what: 'the ledge, or a fall from one of the first three bridges' },
    { area: '94d25a2', next: 'the second rock bridge', what: 'the first bridge' },
    { area: '954259f', next: 'the third rock bridge', what: 'the second bridge, or a fall from the fourth' },
    { area: '94d2593', next: 'the fourth rock bridge', what: 'the third bridge' },
    { area: '96025a0', next: 'the last rock bridge', what: 'the fourth bridge' },
    { area: '96625a2', next: 'the rock bridge back from a fall', what: 'a fall from the last bridge' },
    { area: '9642594', next: 'the pipe into the loose railings', what: 'the last bridge' }
])('after $what comes $next', ({ area, next }) => {
    spyOn(Reachability, 'canReach').mockImplementation(tile => areaOf(tile as Tile) === area);
    expect(outstandingCrossing(OVER_BRIDGES)?.what).toBe(next);
});

describe('the walker of the later legs', () => {
    test.each([
        { goal: LOOSE_RAILINGS, stage: UP_STAGE.ENTERED_SECOND_AREA, what: 'the loose railings' },
        { goal: UNICORN_TUNNEL, stage: UP_STAGE.COMPLETE, what: 'the unicorn tunnel, as Regicide does' }
    ])('goes round the railings to $what', ({ goal, stage }) => {
        const { RAILINGS_HARD, ROCK_BRIDGE, PIPE_AREA2 } = UP_LOC;
        expect(chain(LEDGE_SOUTH, goal, stage, true)).toEqual([RAILINGS_HARD, RAILINGS_HARD, PIPE_AREA2]);
        expect(chain(LEDGE_SOUTH, goal, stage, false)).toEqual([...Array<number>(5).fill(ROCK_BRIDGE), PIPE_AREA2]);
    });
});

test.each([
    { roll: '...and make it.', ticks: 2, crossed: true, what: 'a crossing settles' },
    { roll: '...and fall off it.', ticks: 5, crossed: false, what: 'a fall is waited out' }
])('$what for $ticks ticks', async ({ roll, ticks, crossed }) => {
    const step = OVER_BRIDGES.find(({ what }) => what === 'the first rock bridge')!;
    let tile = step.stand;
    let waited = 0;
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Reachability, 'canReach').mockImplementation(to => step.stand.equals(to as Tile));
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => tile.equals(to)
        ? { ok: true, waypoints: [to], cost: 0, expanded: 0, hops: [] }
        : { ok: false, reason: 'unreachable', expanded: 0 });
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2368, lz: z - 9600 }));
    spyOn(reader, 'locs').mockReturnValue([{
        id: step.loc, typecode: step.loc << 14, name: 'Stone bridge', ops: ['Cross'], tile: step.at, distance: 1
    }]);
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        GameMessages.record('You start to cross the rock bridge...');
        GameMessages.record(roll);
        tile = crossed ? step.lands : new Tile(2380, 9632);
        return true;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { waited += n; });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    expect(await takeNextCrossing(() => {}, [step])).toBe(crossed);
    expect(waited).toBe(ticks);
});
