import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { DS_ITEM, DS_LOC, DS_NPC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { DRAGON_STAGE } from '#/bot/api/ai/quests/defs/dragonslayer/journal.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../lib/stubSingletons.js';

const LAIR = { x: 2850, z: 9637, level: 0 };
const MAX_HP = 50;
let hp: number;
let food: number;
let fights: FightStep[];
let walks: { x: number; z: number }[];
let restore: (() => void)[];

beforeEach(() => {
    hp = MAX_HP;
    food = 0;
    fights = [];
    walks = [];
    const spies = [
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => { fights.push(step); return false; }),
        spyOn(Skills, 'effective').mockImplementation(() => hp),
        spyOn(Skills, 'level').mockReturnValue(MAX_HP),
        spyOn(Equipment, 'contains').mockImplementation(name => name === DS_ITEM.SHIELD)
    ];
    restore = [
        ...spies.map(spy => () => spy.mockRestore()),
        stubProps(reader, {
            worldTile: () => LAIR,
            inventory: () => Array.from({ length: food }, (_, slot) => ({ id: 379, slot, name: 'Lobster', count: 1, ops: ['Eat'], comId: 3214 }))
        }),
        stubProps(Execution, { delayUntil: async check => check() }),
        stubProps(Traversal, { walkResilient: async to => { walks.push({ x: to.x, z: to.z }); return false; } })
    ];
});

afterEach(() => restore.reverse().forEach(fn => fn()));

async function meet(): Promise<void> {
    const step = decide({
        journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(), noProgress: 0, bankCoins: 0,
        bankIds: new Map(), bankKnown: true, tile: LAIR, progress: { stage: DRAGON_STAGE.SAILED_TO_CRANDOR, flags: new Set(['secret-passage']) }
    });
    if (step.kind !== 'custom') throw new Error(`asked for ${step.kind}`);
    await step.run(() => {});
}

test('Elvarg is fought under Protect from Melee, priced with her breath', async () => {
    await meet();
    expect(fights).toMatchObject([{ npc: 'Elvarg', npcId: 742, pray: 'melee', anchor: { x: DS_NPC.ELVARG.x }, foe: { zap: { max: 10, lands: 'sure' } } }]);
    expect(walks).toEqual([]);
});

test('an account out of food and two of her hits from dead goes out for more, and one with food fights on', async () => {
    hp = 20;
    food = 1;
    await meet();
    expect(fights).toHaveLength(1);
    food = 0;
    await meet();
    expect(fights).toHaveLength(1);
    expect(walks).toEqual([{ x: DS_LOC.ELVARG_GATE_INSIDE.x, z: DS_LOC.ELVARG_GATE_INSIDE.z }]);
});
