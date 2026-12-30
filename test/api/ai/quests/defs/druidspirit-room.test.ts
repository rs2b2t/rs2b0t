import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { NS_ID, NS_STAGE, NS_TILE } from '#/bot/api/ai/quests/defs/druidspirit/areas.js';
import { mirrorLeg } from '#/bot/api/ai/quests/defs/druidspirit/camp.js';
import { bloomWithSickle } from '#/bot/api/ai/quests/defs/druidspirit/ghasts.js';
import { decide } from '#/bot/api/ai/quests/defs/druidspirit/index.js';
import { NS_FLAG } from '#/bot/api/ai/quests/defs/druidspirit/journal.js';
import { clearDropGuard, protectFromDrop } from '#/bot/api/ai/quests/engine/dropGuard.js';
import { RoomNotes } from '#/bot/api/ai/quests/engine/room.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { GroundItem } from '#/bot/api/model/GroundItem.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

import { natureSpiritSnapshot } from './druidspirit-snapshot.fixture.js';

const CAMP = { x: 3440, z: 3336, level: 0 };
const GROTTO = { x: 3442, z: 9734, level: 0 };
const CANIFIS = { x: 3512, z: 3480, level: 0 };

const LOBSTER = 379;
const SHRIMPS = 315;
const MEAT_PIE = 2327;
const ROTTEN_FOOD = 2959;
const NAMES: Record<number, string> = { [LOBSTER]: 'Lobster', [SHRIMPS]: 'Shrimps', [MEAT_PIE]: 'Meat pie', [ROTTEN_FOOD]: 'Rotten food' };

type Held = [number, number][];

const GHAST_KIT: Held = [[NS_ID.SICKLE_BLESSED, 1], [NS_ID.POUCH_EMPTY, 1]];

function at(stage: number, freeSlots: number, invIds: Held = [], tile = CAMP, flags: string[] = []): QuestSnapshot {
    return {
        ...natureSpiritSnapshot({ stage, journal: 'inProgress', tile, invIds, flags, wornIds: [NS_ID.GHOSTSPEAK] }),
        freeSlots
    };
}

const named = (step: QuestStep): string => (step.kind === 'custom' ? step.name : step.kind);

/** A pack that loses the item clicked, unless `stuck`; returns the clicks. */
function fakePack(held: Held, free: number, options: { hitpoints?: number; stuck?: boolean } = {}) {
    const pack = held.flatMap(([id, count]) => Array<number>(count).fill(id));
    const size = pack.length + free;
    const clicks: string[] = [];
    spyOn(Inventory, 'items').mockImplementation(() =>
        pack.map((id, slot) => new InvItem({ id, slot, count: 1, name: NAMES[id] ?? `obj ${id}`, ops: ['Eat', 'Drop'], comId: 3214 })));
    spyOn(Inventory, 'free').mockImplementation(() => size - pack.length);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        clicks.push(`${op} ${this.id}`);
        if (!options.stuck) pack.splice(this.slot, 1);
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Skills, 'level').mockReturnValue(50);
    spyOn(Skills, 'effective').mockReturnValue(options.hitpoints ?? 50);
    return clicks;
}

async function run(step: QuestStep): Promise<{ ok: boolean; log: string[] }> {
    if (step.kind !== 'custom') throw new Error(`expected a custom step, got ${step.kind}`);
    const log: string[] = [];
    return { ok: await step.run(line => { log.push(line); }), log };
}

afterEach(() => {
    mock.restore();
    clearDropGuard();
});

describe('a slot for what the quest hands over', () => {
    const HANDOVERS: [string, number, Held, string][] = [
        ['the mirror', NS_STAGE.SPOKEN_FILLIMAN, [], 'mirror'],
        ['the journal', NS_STAGE.SHOWN_MIRROR, [[NS_ID.MIRROR, 1]], "Tarlock's journal"],
        ['the scroll', NS_STAGE.GIVEN_JOURNAL, [], 'offer to help'],
        ['the fungus', NS_STAGE.BLESSED, [[NS_ID.SPELL, 1]], 'bloom the swamp for a fungus'],
        ['another scroll', NS_STAGE.CASTED_SPELL, [[NS_ID.SPELL_USED, 1]], 'ask for another bloom scroll'],
        ['the pouch', NS_STAGE.FULL_TRANSFORM, [[NS_ID.SICKLE, 1]], 'hand over the sickle'],
        ['a lost pouch', NS_STAGE.ADDED_POUCH, [[NS_ID.SICKLE_BLESSED, 1]], 'replace the druid pouch']
    ];

    test.each(HANDOVERS)('%s waits for a deposit on a full pack with no food', (_what, stage, held, usual) => {
        expect(decide(at(stage, 0, held))).toMatchObject({ kind: 'deposit', room: 1 });
        expect(named(decide(at(stage, 1, held)))).toBe(usual);
    });

    test('a full pack asks for the slot only until the thing is held', () => {
        const steps = (stage: number, id: number) => [decide(at(stage, 0)), decide(at(stage, 0, [[id, 1]]))].map(named);
        expect(steps(NS_STAGE.SPOKEN_FILLIMAN, NS_ID.MIRROR)).toEqual(['deposit', 'mirror']);
        expect(steps(NS_STAGE.SHOWN_MIRROR, NS_ID.JOURNAL)).toEqual(['deposit', "Tarlock's journal"]);
        expect(steps(NS_STAGE.PICKED_FUNGI, NS_ID.FUNGI)).toEqual(['deposit', 'feed the ritual stones']);
        expect(named(decide(at(NS_STAGE.SPOKEN_FILLIMAN2, 0, [[NS_ID.SPELL_USED, 1]], CAMP, [NS_FLAG.NATURE])))).toBe('feed the ritual stones');
    });

    test('the washing bowl makes way for the mirror it covered', async () => {
        const held: Held = [[NS_ID.BOWL, 1], [LOBSTER, 27]];
        const clicks = fakePack(held, 0);
        expect((await run(decide(at(NS_STAGE.SPOKEN_FILLIMAN, 0, held)))).ok).toBe(true);
        expect(clicks).toEqual([`Drop ${NS_ID.BOWL}`]);
    });

    test('the deposit keeps the quest items and a floor of food', () => {
        const step = decide(at(NS_STAGE.FULL_TRANSFORM, 0, [[NS_ID.SICKLE, 1], [LOBSTER, 20]], CANIFIS));
        expect(step.kind).toBe('deposit');
        if (step.kind !== 'deposit') return;
        for (const kept of ['silver sickle', 'mirror', 'journal', 'druidic spell', 'druid pouch', 'coins']) expect(step.keep).toContain(kept);
        expect(step.keepIds).toContain(LOBSTER);
        expect(step.roomKeep?.foods).toContain(LOBSTER);
        expect(step.reason).toBe('make room for the druid pouch');
    });

    test('a deposit that freed nothing is not asked for again without a reason', () => {
        const held: Held = [[NS_ID.SICKLE, 1], [NS_ID.SILVER_ORE, 27]];
        const [first, again] = [decide(at(NS_STAGE.FULL_TRANSFORM, 0, held)), decide(at(NS_STAGE.FULL_TRANSFORM, 0, held))];
        if (first.kind !== 'deposit' || again.kind !== 'deposit') throw new Error('expected a deposit');
        const notes = new RoomNotes();
        notes.note(first, 0, new Map(held), new Map([['Silver ore', 27]]));
        expect(notes.repeat(again, new Map(held))).toContain('make room for the druid pouch');
        expect(notes.repeat(again, new Map(held))).toContain('27 Silver ore');
    });

    test('a full pack in the grotto drops a pie there, and leaves for the bank when it holds none', async () => {
        const held: Held = [[NS_ID.SICKLE, 1], [MEAT_PIE, 3]];
        const clicks = fakePack(held, 0);
        expect((await run(decide(at(NS_STAGE.FULL_TRANSFORM, 0, held, GROTTO)))).ok).toBe(true);
        expect(clicks).toEqual([`Drop ${MEAT_PIE}`]);
        expect(named(decide(at(NS_STAGE.FULL_TRANSFORM, 0, [[NS_ID.SICKLE, 1]], GROTTO)))).toBe('leave the grotto');
    });
});

describe('room for the harvest', () => {
    test('the pack holds what is still to pick before the bloom', () => {
        expect(decide(at(NS_STAGE.ADDED_POUCH, 2, GHAST_KIT))).toMatchObject({ kind: 'deposit', room: 3, reason: 'make room for the harvest' });
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 3, GHAST_KIT)))).toBe('harvest natures bounty');
        expect(decide(at(NS_STAGE.ADDED_POUCH, 0, [...GHAST_KIT, [NS_ID.PEAR, 1], [NS_ID.STEM, 1]]))).toMatchObject({ kind: 'deposit', room: 1 });
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 1, [...GHAST_KIT, [NS_ID.PEAR, 1], [NS_ID.STEM, 1]])))).toBe('harvest natures bounty');
        // Filling the pouch and hunting take no slot.
        expect(named(decide(at(NS_STAGE.PICKED_SICKLE, 0, [...GHAST_KIT, [NS_ID.FUNGI, 3]])))).toBe('fill the druid pouch');
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 0, [[NS_ID.SICKLE_BLESSED, 1], [NS_ID.POUCH, 6]])))).toBe('kill a ghast');
    });

    test('food makes way in the swamp, and is not banked for it on the road there', () => {
        const held: Held = [...GHAST_KIT, [LOBSTER, 24]];
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 2, held)))).toBe('make room for the harvest');
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 2, held, CANIFIS)))).toBe('harvest natures bounty');
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 1, [...GHAST_KIT, [LOBSTER, 1]])))).toBe('deposit');
    });

    test('what a ghast rotted goes first, then the worst food, and no more than is needed', async () => {
        const held: Held = [[LOBSTER, 5], ...GHAST_KIT, [SHRIMPS, 2], [ROTTEN_FOOD, 1], [NS_ID.JOURNAL, 1], [NS_ID.MIRROR, 1]];
        const clicks = fakePack(held, 0);
        expect((await run(decide(at(NS_STAGE.ADDED_POUCH, 0, held)))).ok).toBe(true);
        expect(clicks).toEqual([`Drop ${ROTTEN_FOOD}`, `Drop ${SHRIMPS}`, `Drop ${SHRIMPS}`]);
    });

    test('a hurt account eats the food instead, except a pie, whose dish keeps the slot', async () => {
        const held: Held = [...GHAST_KIT, [LOBSTER, 2], [MEAT_PIE, 1]];
        const clicks = fakePack(held, 0, { hitpoints: 20 });
        expect((await run(decide(at(NS_STAGE.ADDED_POUCH, 0, held)))).ok).toBe(true);
        expect(clicks).toEqual([`Drop ${MEAT_PIE}`, `Eat ${LOBSTER}`, `Eat ${LOBSTER}`]);
    });

    test('an item another quest guards is left alone', () => {
        protectFromDrop('other', [LOBSTER]);
        expect(named(decide(at(NS_STAGE.ADDED_POUCH, 0, [...GHAST_KIT, [LOBSTER, 20]])))).toBe('deposit');
    });

    test('a drop that does nothing ends the step with what is missing', async () => {
        const held: Held = [...GHAST_KIT, [LOBSTER, 5]];
        const clicks = fakePack(held, 1, { stuck: true });
        const { ok, log } = await run(decide(at(NS_STAGE.ADDED_POUCH, 1, held)));
        expect(ok).toBe(false);
        expect(clicks).toHaveLength(1);
        expect(log).toEqual(['the harvest needs 3 free, 1 here: Drop on Lobster freed no slot']);
    });

    test('food gone since the decision ends the step with what is missing', async () => {
        const step = decide(at(NS_STAGE.ADDED_POUCH, 1, [...GHAST_KIT, [LOBSTER, 5]]));
        fakePack(GHAST_KIT, 1);
        const { ok, log } = await run(step);
        expect(ok).toBe(false);
        expect(log).toEqual(['the harvest needs 3 free, 1 here, and no food is left to eat or drop']);
    });

    test('the mirror is looked for under the bowl on the bench, not under one dropped beside it', async () => {
        const ground = [
            { x: NS_TILE.BOWL.x + 1, z: NS_TILE.BOWL.z, distance: 0 },
            { x: NS_TILE.BOWL.x, z: NS_TILE.BOWL.z, distance: 1 }
        ].map(({ x, z, distance }) => ({ id: NS_ID.BOWL, name: 'Washing bowl', count: 1, ops: ['Take'], tile: { x, z, level: 0 }, distance }));
        spyOn(reader, 'groundItems').mockImplementation(() => ground);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(Game, 'tile').mockReturnValue(CAMP as ReturnType<typeof Game.tile>);
        fakePack([[LOBSTER, 27]], 1);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined as never);
        const taken: number[] = [];
        spyOn(GroundItem.prototype, 'interact').mockImplementation(function (this: GroundItem) { taken.push(this.tile().x); return true; });
        await mirrorLeg(() => {});
        expect(taken).toEqual([NS_TILE.BOWL.x]);
    });

    test('no prayer goes on a bloom whose harvest the pack cannot take', async () => {
        const clicksWith = async (free: number): Promise<string[]> => {
            // Something to bloom beside the account, and nothing in bloom.
            const beside: Record<string, unknown> = { nearest: () => ({}) };
            for (const narrow of ['name', 'within', 'where']) beside[narrow] = () => beside;
            beside.action = () => ({ within: () => ({ nearest: () => null }) });
            spyOn(Locs, 'query').mockReturnValue(beside as unknown as ReturnType<typeof Locs.query>);
            spyOn(Game, 'tile').mockReturnValue(CAMP as ReturnType<typeof Game.tile>);
            spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
            const clicks = fakePack(GHAST_KIT, free);
            await bloomWithSickle(() => {});
            mock.restore();
            return clicks;
        };
        expect(await clicksWith(2)).toEqual([]);
        expect(await clicksWith(3)).toEqual([`Cast Bloom ${NS_ID.SICKLE_BLESSED}`]);
    });
});
