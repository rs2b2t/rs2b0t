import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import * as coverFight from '#/bot/api/ai/quests/coverFight.js';
import { CB_ID, CB_STAGE, CB_TILE } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/chompybird/index.js';
import { killWolf, wolvesLeft } from '#/bot/api/ai/quests/defs/chompybird/wolves.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName } from '../../../../lib/questSteps.js';
import { snap, type SnapshotOptions } from './chompybird.fixture.js';

const RUNE_SCIMITAR = 1333;
const RUNE_ARMOUR = [1113, 1079, 1163, 1201];
const TOOLED: [number, number][] = [[CB_ID.KNIFE, 1], [CB_ID.CHISEL, 1]];
const WAITING: [number, number][] = [...TOOLED, [CB_ID.FLIGHTED, 6]];
const BOOTH = CB_TILE.YANILLE_BANK;
const quiet = () => {};

/** Strikes for this many casts at Magic 1. */
const winds = (casts: number): [string, number][] => [['mind rune', casts], ['air rune', casts]];

/** An account of this level that has agreed to make the arrows, at the Yanille bank unless told otherwise. */
function account(level: number, options: SnapshotOptions = {}, change: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        ...snap({ stage: CB_STAGE.STARTED, invIds: TOOLED, bank: [['coins', 2_000_000], ['lobster', 40]], ...options }),
        attack: level, strength: level, defence: level, hitpoints: level + 3, magic: 1, prayer: 1, prayerLevel: 1, tile: BOOTH, ...change
    };
}

let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
});
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

describe('the wolves counted for the arrow tips', () => {
    test('four for a bare pack, fewer for each tip, arrow and bone held, none for a full quiver', () => {
        const left = (...invIds: [number, number][]): number => wolvesLeft(snap({ invIds }));
        expect(left()).toBe(4);
        expect(left([CB_ID.ARROWTIPS, 5])).toBe(3);
        expect(left([CB_ID.ARROW, 6], [CB_ID.WOLF_BONES, 1])).toBe(1);
        expect(left([CB_ID.ARROW, 12])).toBe(0);
    });
});

describe('packing for the wolves', () => {
    test('a low account buys Strikes for all four before it goes south', () => {
        expect(decide(account(20))).toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 509 });
        expect(decide(account(20, {}, { magic: 9 }))).toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 161 });
        expect(decide(account(20, { inv: winds(509) }))).not.toMatchObject({ kind: 'buy' });
    });

    test('in the hills it goes on with the Strikes the first wolf left it', () => {
        const spent = { inv: winds(120), invIds: WAITING };
        expect(decide(account(20, spent))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        expect(customName(decide(account(20, spent, { tile: CB_TILE.ACHEY })))).toBe('kill a wolf for bones');
        expect(decide(account(20, { inv: winds(0), invIds: WAITING }, { tile: CB_TILE.ACHEY }))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
    });

    test('an account that wins by hand puts its kit on and draws food for all four in one trip', () => {
        const armed = account(40, { bankIds: [[RUNE_SCIMITAR, 1]] });
        expect(decide(armed)).toMatchObject({ kind: 'withdraw', items: [{ id: RUNE_SCIMITAR }] });
        const dressed = account(40, { wornIds: [RUNE_SCIMITAR, ...RUNE_ARMOUR], inv: [['trout', 0]] });
        expect(decide(dressed)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 6 }], bank: BOOTH });
    });

    test('food for all four that does not fit goes down to what the pack holds, with slots left for the arrows', () => {
        const step = (freeSlots: number) => decide(account(40, { wornIds: [RUNE_SCIMITAR], inv: [['trout', 0]], freeSlots }));
        expect(step(26)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 17 }] });
        expect(step(20)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 12 }] });
    });

    test('the food drawn for them stays in the pack', () => {
        const packed = account(40, { wornIds: [RUNE_SCIMITAR], inv: [['trout', 0], ['lobster', 17]], freeSlots: 3 });
        expect(customName(decide(packed))).toBe('chop an achey tree');
    });

    test('with Protect from Melee to flick it needs none', () => {
        const praying = account(20, { wornIds: [RUNE_SCIMITAR], invIds: WAITING }, { prayer: 43, prayerLevel: 43 });
        expect(customName(decide(praying))).toBe('kill a wolf for bones');
    });
});

describe('one wolf and its bones', () => {
    const way: string[] = [];
    let bones: Tile | null;
    let held: number;

    beforeEach(() => {
        way.length = 0;
        bones = null;
        held = 0;
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { way.push(`to ${tile.x},${tile.z}`); return true; });
        spyOn(Inventory, 'items').mockImplementation(() => held ? [new InvItem({ id: CB_ID.WOLF_BONES, name: 'Wolf bones', slot: 0, count: held, ops: ['Bury'], comId: 3214 })] : []);
        spyOn(Inventory, 'countById').mockImplementation(id => id === CB_ID.WOLF_BONES ? held : 0);
        spyOn(reader, 'groundItems').mockImplementation(() => bones ? [{ id: CB_ID.WOLF_BONES, name: 'Wolf bones', count: 1, tile: bones, distance: 5, ops: ['Take'] }] : []);
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { way.push('took'); held = 1; bones = null; return true; });
        spyOn(coverFight, 'fightFromCover').mockImplementation(async ({ cover, stop }) => {
            const [stand] = cover.stands;
            way.push(`shot from ${stand!.x},${stand!.z}`);
            bones = new Tile(2606, 2963, 0);
            return !stop!();
        });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => {
            way.push(`fought at ${step.anchor.x},${step.anchor.z}, praying ${step.pray}, back to ${step.retreat?.x},${step.retreat?.z}`);
            bones = new Tile(2606, 2963, 0);
            return true;
        });
    });

    test('shot from the ledge, then fetched', async () => {
        expect(await killWolf('cast', quiet)).toBe(true);
        expect(way).toEqual(['shot from 2612,2948', 'took']);
    });

    test('by hand among the pack, with the ledge to fall back to', async () => {
        expect(await killWolf('melee', quiet)).toBe(true);
        expect(way).toEqual(['to 2607,2962', 'fought at 2607,2962, praying melee, back to 2612,2948', 'took']);
    });

    test('bones already on the floor are taken before another fight', async () => {
        bones = new Tile(2604, 2960, 0);
        expect(await killWolf('cast', quiet)).toBe(true);
        expect(way).toEqual(['took']);
    });

    test('a wolf that got away leaves nothing to fetch', async () => {
        spyOn(coverFight, 'fightFromCover').mockResolvedValue(false);
        expect(await killWolf('cast', quiet)).toBe(false);
        expect(openFight.dropOf(CB_ID.WOLF_BONES)).toBeNull();
        expect(COVERS.feldipWolf.beyond).toBe(true);
    });
});
