import { describe, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { WT_ITEM, WT_LOC, WT_TILE, watchtowerArea } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { goradSwing, killGorad, type CampNpc } from '#/bot/api/ai/quests/defs/watchtower/tribes.js';
import * as dialogue from '#/bot/api/ai/quests/exec/primitives.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

const gorad = (onUs = false): CampNpc => ({ index: 5, name: 'Gorad', onUs });
const ogre = (onUs: boolean, index = 9): CampNpc => ({ index, name: 'Ogre', onUs });

describe('goradSwing', () => {
    test('a camp ogre on the account is fought before Gorad, since the camp is single-way', () => {
        expect(goradSwing([gorad(true), ogre(true)], -1, true)).toBe(9);
        expect(goradSwing([gorad(), ogre(false, 8), ogre(true)], 5, true)).toBe(9);
    });

    test('an ogre already being hit is left to the swing in progress', () => {
        expect(goradSwing([gorad(), ogre(true)], 9, true)).toBeNull();
    });

    test('with nothing on the account Gorad is attacked', () => {
        expect(goradSwing([gorad(), ogre(false)], -1, false)).toBe(5);
    });

    test('a fight already running with Gorad is left alone', () => {
        expect(goradSwing([gorad(true), ogre(false)], 5, true)).toBeNull();
    });

    test('no Gorad in the scene means nothing to swing at', () => {
        expect(goradSwing([ogre(false)], -1, false)).toBeNull();
    });
});

test('leaving Gorad on the last bite preserves enough HP for the ladder and bank walk', async () => {
    let tile = { x: 2577, z: 3023, level: 0 };
    const hits: Record<number, number> = { 5989: 7, 5997: 1, 6001: 1, 6005: 3, 6034: 4, 6049: 1, 6057: 1, 6066: 1, 6072: 2 };
    let tick = 5980;
    let hp = 26;
    const pack = [{ id: 385, name: 'Shark', slot: 0, count: 1, comId: 3214, ops: ['Eat'] }];
    const next = () => decide(decisionSnapshot(tile, {
        progress: { stage: 2, flags: new Set(['helped-og', 'spoken-grew', 'helped-toban', 'spoken-og', 'spoken-toban']) },
        bankKnown: false, invIds: new Map(pack.map(item => [item.id, item.count])),
        inv: new Map(pack.map(item => [item.name.toLowerCase(), item.count]))
    }));
    const talk = spyOn(dialogue, 'talkThrough').mockResolvedValue(true);
    const restore = [
        stubProps(Reach, { npcDialog: async () => 'done' }),
        stubProps(reader, {
            worldTile: () => tile, inventorySize: () => 28, inventory: () => pack, npcs: () => [], selfFaceEntity: () => -1,
            locs: () => [{ id: WT_LOC.TOBAN_LADDER_DOWN, typecode: 0, name: 'Ladder', tile: WT_TILE.TOBAN_LADDER, distance: 1, ops: ['Climb-down'] }]
        }),
        stubProps(Game, { tick: () => tick, inCombat: () => true }),
        stubProps(Skills, { effective: () => hp, level: () => 46 }),
        stubProps(Sustain, { hook: async () => { if (pack.shift()) tick++; } }),
        stubProps(EventSignal, { pending: () => tick > 6072 }),
        stubProps(Traversal, { walkResilient: async target => { tile = target; return true; } }),
        stubProps(Loc.prototype, { interact: async () => { hp -= 4; tile = WT_TILE.TOBAN_CAVE; return true; } }),
        stubProps(Banking, { open: async () => { hp -= 1; return hp > 0; } }),
        stubProps(Execution, {
            delayUntil: async done => done(),
            delayTicks: async () => {
                hp -= hits[++tick] ?? 0;
                if (tick === 6072) pack.push({ ...WT_ITEM.OGRE_TOOTH, slot: 0, count: 1, comId: 3214, ops: [] });
            }
        })
    ];
    try {
        const log = () => {};
        const fight = next();
        expect(fight).toMatchObject({ kind: 'custom', name: "knock out one of Gorad's teeth" });
        const won = await executeStep(fight, [], log);
        if (watchtowerArea(tile) === 'tobanCamp') {
            const exit = next();
            expect(exit).toMatchObject({ kind: 'custom', name: "leave Toban's camp" });
            await executeStep(exit, [], log);
        }
        expect(tile).toEqual(WT_TILE.TOBAN_CAVE);
        const bank = next();
        expect(bank.kind).toBe('scanBank');
        const banked = await executeStep(bank, [], log);
        expect({ won, hp, banked }).toEqual({ won: false, hp: 21, banked: true });
    } finally {
        restore.reverse().forEach(reset => reset());
        talk.mockRestore();
    }
});

test('the player eats sharks and survives the camp hits while fighting Gorad', async () => {
    const bot = new AIOQuester();
    bot['runningId'] = 'itwatchtower';
    const tile = { x: 2577, z: 3025, level: 0 };
    const pack = Array.from({ length: 7 }, (_, slot) => ({ id: 385, name: 'Shark', slot, count: 1, comId: 3214, ops: ['Eat'] }));
    const hits: Record<number, number> = { 3393: 6, 3401: 4, 3405: 7, 3421: 3, 3426: 6, 3437: 6, 3445: 2, 3457: 1, 3469: 3, 3477: 1 };
    let tick = 3389;
    let hp = 39;
    let eating = false;
    const advance = () => {
        if (eating) {
            pack.shift();
            hp = Math.min(46, hp + 20);
            eating = false;
        }
        hp -= hits[++tick] ?? 0;
    };
    const talk = spyOn(dialogue, 'talkThrough').mockResolvedValue(true);
    const restore = [
        stubProps(Reach, { npcDialog: async () => 'done' }),
        stubProps(reader, {
            worldTile: () => tile, inventorySize: () => 28, inventory: () => pack, selfFaceEntity: () => 5, selfSlot: () => 0,
            npcs: () => [{
                index: 5, name: 'Gorad', id: 1, anim: -1, level: 68, size: 2, tile: { ...tile, z: 3023 },
                distance: 2, ops: ['Attack'], inCombat: true, health: 40, totalHealth: 80, faceEntity: 32768
            }]
        }),
        stubProps(Game, { tick: () => tick, inCombat: () => true }),
        stubProps(Skills, { effective: () => hp, level: () => 46 }),
        stubProps(Sustain, { hook: () => bot.eatOnce() }),
        stubProps(Input, { heldOp: (id, slot) => {
            eating = id === 385 && slot === pack[0]?.slot;
            return eating;
        } }),
        stubProps(EventSignal, { pending: () => hp <= 0 || tick >= 3477 }),
        stubProps(Execution, {
            delayTicks: async n => { for (let i = 0; i < n; i++) advance(); },
            delayUntilTicks: async (done, n) => {
                for (let i = 0; i < n && !done(); i++) advance();
                return done();
            }
        })
    ];
    try {
        await killGorad(() => {});
        expect(tick).toBe(3477);
        expect({ hp, sharks: pack.length }).toEqual({ hp: 40, sharks: 5 });
    } finally {
        restore.reverse().forEach(reset => reset());
        talk.mockRestore();
    }
});
