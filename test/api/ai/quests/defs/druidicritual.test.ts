import { customName, nameCounts } from '../../../../lib/questSteps.js';
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import Tile from '#/bot/geometry/Tile.js';
import {
    decide,
    druidicritual,
    druidicRitualArea,
    DRUIDIC_RITUAL_STAGE,
    parseDruidicRitualJournal
} from '#/bot/api/ai/quests/defs/druidicritual.js';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const MAINLAND: WorldTile = { x: 3220, z: 3220, level: 0 };
const DUNGEON: WorldTile = { x: 2888, z: 9831, level: 0 };
const ENTRANA_DUNGEON: WorldTile = { x: 2822, z: 9774, level: 0 };

const RAW = ['Raw bear meat', 'Raw rat meat', 'Raw chicken', 'Raw beef'];
const ENCHANTED = ['Enchanted bear', 'Enchanted rat', 'Enchanted chicken', 'Enchanted beef'];

interface SnapshotOptions {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    inv?: string[];
    bank?: string[];
    bankKnown?: boolean;
    tile?: WorldTile | null;
    freeSlots?: number;
}

function snap(options: SnapshotOptions = {}): QuestSnapshot {
    return {
        journal: options.journal ?? 'inProgress',
        inv: nameCounts(options.inv ?? []),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage: options.stage ?? DRUIDIC_RITUAL_STAGE.SPOKEN_TO_SANFEW,
        bank: nameCounts(options.bank ?? []),
        bankKnown: options.bankKnown ?? true,
        tile: options.tile === undefined ? MAINLAND : options.tile,
        freeSlots: options.freeSlots ?? 28 - (options.inv?.length ?? 0)
    };
}

describe('Druidic Ritual journal stage parsing', () => {
    test.each([
        ['@dbl@I can start this quest by speaking to @dre@Kaqemeex', 0],
        ['I told Kaqemeex I would help them prepare their ceremony.|@dbl@I should speak to @dre@Sanfew', 1],
        ['@dre@Sanfew@dbl@ told me for the ritual they would need me to place raw meats in the Cauldron of Thunder', 2],
        ['The ceremony required various meats being placed in the Cauldron of Thunder. I did this and gave them to Sanfew.|I should speak to Kaqemeex again and claim my reward', 3],
        ['@red@QUEST COMPLETE!', 4]
    ])('maps rendered journal text to exact stage %i', (text, stage) => {
        expect(parseDruidicRitualJournal(text as string)).toBe(stage);
    });

    test('matches the newest entry when the journal retains earlier history', () => {
        const history = 'I told Kaqemeex I would help. Sanfew told me for the ritual what was needed. I did this and gave them to Sanfew.';
        expect(parseDruidicRitualJournal(history)).toBe(DRUIDIC_RITUAL_STAGE.GIVEN_INGREDIENTS);
    });

    test('does not guess from an unrecognized or loading journal', () => {
        expect(parseDruidicRitualJournal(['Druidic Ritual', 'Loading…'])).toBeUndefined();
    });
});

describe('Druidic Ritual stage routing', () => {
    test('recognizes mainland, dungeon, and a missing player tile', () => {
        expect(druidicRitualArea(MAINLAND)).toBe('mainland');
        expect(druidicRitualArea(DUNGEON)).toBe('dungeon');
        expect(druidicRitualArea(ENTRANA_DUNGEON)).toBe('mainland');
        expect(druidicRitualArea(null)).toBe('unknown');
    });

    test('starts with Kaqemeex using both exact choices', () => {
        const step = decide(snap({ stage: 0 }));
        expect(step.kind).toBe('talk');
        if (step.kind === 'talk') {
            expect(step.stop.npc).toBe('Kaqemeex');
            expect(step.stop.prefer).toEqual(["I'm in search of a quest.", 'Ok, I will try and help.']);
        }
    });

    test('continues stage 1 with upstairs Sanfew using both exact choices', () => {
        const step = decide(snap({ stage: 1 }));
        expect(step.kind).toBe('talk');
        if (step.kind === 'talk') {
            expect(step.stop.npc).toBe('Sanfew');
            expect(step.stop.anchor.level).toBe(1);
            expect(step.stop.prefer).toEqual(["I've been sent to help purify the Varrock stone circle.", "Ok, I'll do that then."]);
        }
    });

    test('returns to Kaqemeex at stage 3 and finishes at stage 4', () => {
        const reward = decide(snap({ stage: 3, inv: [] }));
        expect(reward.kind === 'talk' && reward.stop.npc).toBe('Kaqemeex');
        expect(decide(snap({ stage: 4 })).kind).toBe('done');
        expect(decide(snap({ stage: 0, journal: 'complete' })).kind).toBe('done');
    });

    test('waits safely for unknown journal or unavailable stage state', () => {
        expect(decide(snap({ journal: 'unknown' })).kind).toBe('wait');
        const unavailable = snap();
        unavailable.stage = undefined;
        expect(decide(unavailable)).toEqual({ kind: 'wait', reason: 'Druidic Ritual stage unavailable' });
    });
});

describe('Druidic Ritual item recovery', () => {
    test('checks an unknown bank before sourcing any absent meat', () => {
        const step = decide(snap({ bankKnown: false }));
        expect(step.kind).toBe('scanBank');
        expect(step.kind === 'scanBank' && step.bank).toBeDefined();
    });

    test('prefers banked enchanted forms and otherwise withdraws raw forms', () => {
        const step = decide(
            snap({
                inv: ['Raw bear meat'],
                bank: ['Enchanted rat', 'Raw chicken', 'Enchanted beef']
            })
        );
        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items).toEqual([
            { name: 'Raw chicken', qty: 1 },
            { name: 'Enchanted beef', qty: 1 },
            { name: 'Enchanted rat', qty: 1 }
        ]);
    });

    test.each([
        ['Enchanted bear', 'Raw bear meat'],
        ['Enchanted rat', 'Raw rat meat'],
        ['Enchanted chicken', 'Raw chicken'],
        ['Enchanted beef', 'Raw beef']
    ])('%s satisfies its species without reacquiring %s', (enchanted, raw) => {
        const others = ENCHANTED.filter(name => name !== enchanted);
        const step = decide(snap({ inv: [enchanted, ...others] }));
        expect(step.kind).toBe('talk');
        expect(step.kind === 'talk' && step.stop.npc).toBe('Sanfew');
        expect(JSON.stringify(step)).not.toContain(raw);
    });

    test.each([
        ['Bear', 'Raw bear meat'],
        ['Giant rat', 'Raw rat meat'],
        ['Chicken', 'Raw chicken'],
        ['Cow', 'Raw beef']
    ])('hunts %s when %s is absent from both inventory and bank', (npc, raw) => {
        const index = RAW.indexOf(raw);
        const held = ENCHANTED.filter((_, i) => i !== index);
        const step = decide(snap({ inv: held }));
        expect(customName(step)).toBe(`hunt ${npc} for ${raw}`);
    });

    test('cleans a full dirty pack before a withdrawal or hunt', () => {
        const dirty = [...RAW.slice(0, 3), ...Array(25).fill('Bones')] as string[];
        const step = decide(snap({ inv: dirty, bank: ['Enchanted beef'], freeSlots: 0 }));
        expect(step.kind).toBe('deposit');
        if (step.kind === 'deposit') {
            expect(step.exactKeep).toBe(true);
            expect(step.keep).toContain('raw beef');
            expect(step.keep).toContain('enchanted beef');
        }
    });

    test('banks duplicate quest forms instead of parking when only they fill the pack', () => {
        const full = Array(28).fill('Raw bear meat') as string[];
        const step = decide(snap({ inv: full, freeSlots: 0 }));
        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).toEqual([]);
        expect(step.kind === 'deposit' && step.exactKeep).toBe(true);
    });
});

describe('Druidic Ritual cauldron and restart states', () => {
    test('enters the dungeon and dips one exact raw form at a time', () => {
        const step = decide(snap({ inv: RAW }));
        expect(customName(step)).toBe('dip Raw bear meat in the Cauldron of Thunder');
    });

    test('continues from a partial enchanted/raw state inside the dungeon', () => {
        const step = decide(
            snap({
                inv: ['Enchanted bear', 'Raw rat meat', 'Enchanted chicken', 'Raw beef'],
                tile: DUNGEON
            })
        );
        expect(customName(step)).toBe('dip Raw beef in the Cauldron of Thunder');
    });

    test('leaves the dungeon before consulting the bank for a missing species', () => {
        const step = decide(
            snap({
                inv: ['Enchanted bear', 'Raw rat meat', 'Raw chicken'],
                bank: ['Raw beef'],
                tile: DUNGEON
            })
        );
        expect(customName(step)).toBe('leave the dungeon to recover missing ritual meat');
    });

    test('hands in only when all four enchanted meats are simultaneously held', () => {
        const completeSet = decide(snap({ inv: ENCHANTED, tile: DUNGEON }));
        expect(completeSet.kind === 'talk' && completeSet.stop.npc).toBe('Sanfew');

        const split = decide(snap({ inv: ENCHANTED.slice(0, 3), bank: [ENCHANTED[3]] }));
        expect(split.kind === 'withdraw' && split.items).toEqual([{ name: 'Enchanted beef', qty: 1 }]);
    });

    test('a lost enchanted item is naturally reacquired as its raw counterpart', () => {
        const step = decide(snap({ inv: ENCHANTED.slice(0, 3) }));
        expect(customName(step)).toBe('hunt Cow for Raw beef');
    });
});

/** An account at Falador's west bank with a sword on, before the first hunt. */
function account(level: number, over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stock: [string, number, number][] = [
        ['lobster', 379, 100], ['mind rune', 558, 500], ['air rune', 556, 500], ['water rune', 555, 500], ['earth rune', 557, 500], ['fire rune', 554, 500]
    ];
    return {
        ...snap({ tile: { x: 2946, z: 3369, level: 0 } }), worn: new Set(['bronze sword']), wornIds: new Set([1277]), invIds: new Map(),
        bank: new Map(stock.map(([name, , count]) => [name, count])), bankIds: new Map(stock.map(([, id, count]) => [id, count])),
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer: 1, prayerLevel: 1, ...over
    };
}
const holding = (names: Record<string, [id: number, count: number]>): Partial<QuestSnapshot> => ({
    inv: new Map(Object.entries(names).map(([name, [, count]]) => [name, count])),
    invIds: new Map(Object.values(names))
});
const FOOD = { lobster: [379, 8] as [number, number] };
const RUNES = { 'mind rune': [558, 200] as [number, number], 'air rune': [556, 400] as [number, number] };

describe('the round for the four meats', () => {
    const food = QuestFood.name;
    beforeEach(() => { QuestFood.name = 'Lobster'; });
    afterEach(() => {
        QuestFood.name = food;
        mock.restore();
    });

    test('a strong account goes straight to the bear', () => {
        expect(customName(decide(account(50)))).toBe('hunt Bear for Raw bear meat');
    });

    test('a small bar draws food first, then packs for the bear by hand or with Strikes', () => {
        const draw = decide(account(20));
        expect(draw.kind === 'withdraw' && draw.items).toEqual([{ id: 379, name: 'Lobster', qty: 8 }]);
        expect(customName(decide(account(20, holding(FOOD))))).toBe('hunt Bear for Raw bear meat');
        const weak = decide(account(3, holding(FOOD)));
        expect(weak.kind === 'withdraw' && weak.items.map(({ name }) => name)).toEqual(['Mind rune', 'Air rune']);
    });

    test('an account that shoots its bear hunts the farm first, which lies on the way to it', () => {
        const packed = (names: Record<string, [number, number]> = {}) => account(3, holding({ ...FOOD, ...RUNES, ...names }));
        expect(customName(decide(packed()))).toBe('hunt Chicken for Raw chicken');
        expect(customName(decide(packed({ 'raw chicken': [2138, 1] })))).toBe('hunt Cow for Raw beef');
        expect(customName(decide(packed({ 'raw chicken': [2138, 1], 'raw beef': [2132, 1] })))).toBe('hunt Bear for Raw bear meat');
    });

    test.each([
        { what: 'by hand', snapshot: () => account(50), shots: 0, hands: 1 },
        { what: 'from cover', snapshot: () => account(3, holding({ ...FOOD, ...RUNES, 'raw chicken': [2138, 1], 'raw beef': [2132, 1] })), shots: 1, hands: 0 }
    ])('the bear is killed $what and its meat taken', async ({ snapshot, shots, hands }) => {
        spyOn(reader, 'groundItems').mockReturnValue([]);
        spyOn(reader, 'npcs').mockReturnValue([{ id: 106, index: 1, name: 'Bear', tile: { x: 2966, z: 3472, level: 0 }, distance: 2, ops: ['Attack'], faceEntity: -1 }] as never);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        const shoot = spyOn(openFight, 'shootHerd').mockResolvedValue(true);
        const fight = spyOn(openFight, 'fightByHand').mockResolvedValue(true);
        const take = spyOn(openFight, 'takeDrop').mockResolvedValue(true);
        const step = decide(snapshot());
        expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
        expect([shoot.mock.calls.length, fight.mock.calls.length]).toEqual([shots, hands]);
        expect(take.mock.calls[0]![0]).toBe(2136);
    });

    test.each([
        { from: 'the farm', tile: { x: 3030, z: 3305, level: 0 }, npc: 87, at: { x: 2997, z: 3193 } },
        { from: 'the bear west of Lumbridge', tile: { x: 3161, z: 3241, level: 0 }, npc: 86, at: { x: 3194, z: 3205 } }
    ])('the rats nearest $from are hunted', async ({ tile, npc, at }) => {
        spyOn(reader, 'groundItems').mockReturnValue([]);
        spyOn(openFight, 'takeDrop').mockResolvedValue(true);
        const fight = spyOn(openFight, 'fightByHand').mockResolvedValue(true);
        const step = decide(account(50, { ...holding({ 'raw bear meat': [2136, 1], 'raw chicken': [2138, 1], 'raw beef': [2132, 1] }), tile }));
        expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
        expect(fight.mock.calls[0]![1]).toBe(npc);
        expect(fight.mock.calls[0]![2].anchor).toMatchObject(at);
    });
});

describe('the prison door before the cauldron', () => {
    afterEach(() => mock.restore());

    const at = (id: number, name: string, x: number, op: string) =>
        new Loc({ id, name, tile: { x, z: 9831, level: 0 }, distance: 1, ops: [op], layer: 2, width: 1, length: 1 } as never);

    test('is clicked open past both suits of armour it wakes, and the meat is dipped', async () => {
        let clicks = 0;
        let dipped = false;
        let tile = new Tile(2888, 9831, 0);
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Sustain, 'run').mockResolvedValue(undefined);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(reader, 'locs').mockReturnValue([at(2143, 'Prison door', 2889, 'Open').snap, at(2142, 'Cauldron of Thunder', 2893, 'Look-into').snap]);
        spyOn(reader, 'npcs').mockImplementation(() => Array.from({ length: Math.min(clicks, 2) }, (_, i) => ({
            id: 453, index: i + 1, name: 'Suit of armour', tile: { x: 2887, z: 9832 - 3 * i, level: 0 }, distance: 2, level: 19, size: 1,
            ops: ['Attack'], anim: -1, inCombat: true, health: 0, totalHealth: 0, faceEntity: -1
        })) as never);
        const open = spyOn(Loc.prototype, 'interact').mockImplementation(async () => {
            if (++clicks === 3) tile = new Tile(2889, 9831, 0);
            return true;
        });
        spyOn(DirectNavigator, 'walkTo').mockImplementation(async to => {
            tile = Tile.from(to);
            return true;
        });
        spyOn(Inventory, 'contains').mockImplementation(name => name === 'Raw bear meat');
        spyOn(Inventory, 'count').mockImplementation(name => Number(name === (dipped ? 'Enchanted bear' : 'Raw bear meat')));
        spyOn(Inventory, 'first').mockReturnValue({ useOn: async () => { dipped = true; return true; } } as never);
        const step = decide(snap({ inv: RAW, tile: DUNGEON }));
        expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
        expect(open).toHaveBeenCalledTimes(3);
        expect(dipped).toBe(true);
    });

    test('blows are not answered in the dungeon or on the way to it', () => {
        const answers = druidicritual.autoRetaliate as (at: QuestSnapshot) => boolean;
        expect(answers(snap({ inv: RAW }))).toBe(false);
        expect(answers(snap({ inv: ENCHANTED, tile: DUNGEON }))).toBe(false);
        expect(answers(snap({ inv: RAW.slice(1) }))).toBe(true);
    });
});

describe('Druidic Ritual module wiring', () => {
    test('owns inventory and supplies exact dungeon transport and combat metadata', () => {
        expect(druidicritual.record.id).toBe('druid');
        expect(druidicritual.record.items.map(item => item.name)).toEqual(['Raw bear meat', 'Raw beef', 'Raw chicken', 'Raw rat meat']);
        expect(druidicritual.ownsInventory).toBe(true);
        expect(druidicritual.readStage).toBeDefined();
        expect(druidicritual.hops).toHaveLength(2);
        expect(druidicritual.grind).toEqual(['Bear', 'Giant rat', 'Chicken', 'Cow', 'Suit of armour']);
    });
});
