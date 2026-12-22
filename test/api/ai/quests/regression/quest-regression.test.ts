import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import type { QuestModule } from '#/bot/api/ai/quests/engine/types.js';
import { QUEST_STAGES, type StageCase } from './quest-stages.fixture.js';
import { COINS, QuestWorld, idOf, installWorld, type Outcome } from './quest-world.fixture.js';

// Why: each case is a state a death, a restart or an earlier quest leaves an account in.

let restoreWorld = (): void => {};
beforeAll(() => { restoreWorld = installWorld(); });
afterAll(() => restoreWorld());

const JUNK = 'Cowhide';
type SetUp = (world: QuestWorld, module: QuestModule) => QuestWorld;

/** No source is left once every shop, spawn and recipe is out of reach, and then the quest has to say what it lacks. */
const NAMES_THE_LACK = /^cannot get \d+ .+: |^.*\b(?:needs?|required?s?)\b/;

function stockBank(world: QuestWorld, module: QuestModule): QuestWorld {
    for (const item of module.record.items) world.give(world.bank, item.name, item.qty * 2);
    return world.give(world.bank, COINS, 100_000).give(world.bank, 'Lobster', 60).give(world.bank, 'Prayer potion(4)', 5);
}

function newAccount(world: QuestWorld): QuestWorld {
    world.baseLevel = 1;
    return world;
}

function noHost(world: QuestWorld): QuestWorld {
    world.canPrepare = false;
    return world;
}

const CASES: Readonly<Record<string, SetUp>> = {
    'pack lost, bank stocked': stockBank,
    'pack lost, bank stocked and not read yet': (world, module) => {
        world.bankKnown = false;
        return stockBank(world, module);
    },
    'pack lost, the quest items banked': (world, module) => {
        for (const id of module.toolIds ?? []) world.give(world.bank, id);
        return stockBank(world, module);
    },
    'pack and bank empty, some coins': world => world.give(world.bank, COINS, 300),
    'pack and bank empty, no coins': world => world,
    'pack full of junk': (world, module) => stockBank(world, module).give(world.pack, JUNK, 28),
    'only the levels the quest asks for, bank stocked': (world, module) => stockBank(newAccount(world), module),
    'only the levels the quest asks for, pack and bank empty': newAccount,
    'no preparation to lean on, pack and bank empty': world => noHost(newAccount(world))
};

/** Why nothing would come of a run, or null for one that goes on or, with no host to prepare anything, names what it lacks. */
function verdict(world: QuestWorld, { step, problem }: Outcome): string | null {
    if (problem || step?.kind !== 'wait' || !step.blocked) return problem;
    return !world.canPrepare && NAMES_THE_LACK.test(step.reason) ? null : `blocked: ${step.reason}`;
}

function problems(module: QuestModule, setUp: SetUp, journal: 'notStarted' | 'inProgress', stages: readonly (StageCase | undefined)[]): string[] {
    return stages.flatMap(stage => {
        const world = setUp(new QuestWorld(module, journal, stage), module);
        const outcome = world.run();
        const why = verdict(world, outcome);
        const refused = [...world.refused].map(([item, reason]) => `the host cannot get ${item}: ${reason}`);
        return why ? [[`${stage === undefined ? journal : `stage ${String(stage)}`}: ${why}`, ...refused, `[${outcome.trail.slice(-3).join(' > ')}]`].join(' ')] : [];
    });
}

test('every registered quest has its stages listed', () => {
    expect(Object.keys(QUEST_STAGES).sort()).toEqual(QUEST_DEFS.map(def => def.record.id).sort());
});

test('the junk of a full pack is nothing a quest uses', () => {
    expect(QUEST_DEFS.filter(def => def.record.items.some(item => idOf(item.name) === idOf(JUNK))).map(def => def.record.id)).toEqual([]);
});

for (const [name, setUp] of Object.entries(CASES)) {
    describe(name, () => {
        for (const module of QUEST_DEFS) {
            const stages = QUEST_STAGES[module.record.id] ?? [];
            test(`${module.record.id} goes on from every stage`, () => {
                expect(problems(module, setUp, 'inProgress', stages.length > 0 ? stages : [undefined])).toEqual([]);
            });
            test(`${module.record.id} starts`, () => {
                expect(problems(module, setUp, 'notStarted', [undefined])).toEqual([]);
            });
        }
    });
}
