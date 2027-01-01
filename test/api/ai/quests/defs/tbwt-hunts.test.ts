import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import * as coverFight from '#/bot/api/ai/quests/coverFight.js';
import { TB_ID, TB_LUBUFU, TB_MAIN, TB_SPEARS, TB_TAMAYU, TB_TIADECHE, TB_TILE, TB_TINSAY } from '#/bot/api/ai/quests/defs/tbwt/areas.js';
import { huntJogre, huntSpear, shootMonkey } from '#/bot/api/ai/quests/defs/tbwt/hunts.js';
import { prepare } from '#/bot/api/ai/quests/defs/tbwt/supplies.js';
import type { FightStep, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { progressFlags, type ProgressOptions } from './tbwt-progress.fixture.js';

const RUNE_SCIMITAR = 1333;
const IRON_SPEAR = TB_SPEARS[0]!.id;
const VILLAGE = { x: 2780, z: 3087, level: 0 };
const quiet = () => {};

const PAST = { lubufu: TB_LUBUFU.COMPLETE, tiadeche: TB_TIADECHE.REQUEST_MANUAL };
/** Tinsay waits for the bones, and the pack holds the marinade's tools. */
const BONES: ProgressOptions = { ...PAST, tamayu: TB_TAMAYU.COMPLETE, tinsay: TB_TINSAY.FETCH_BONES };
/** Tamayu waits for a spear, and the pack holds the poison for one. */
const SPEAR: ProgressOptions = { ...PAST, tamayu: TB_TAMAYU.WATCHED_CUTSCENE, agility: true };

/** An account of this level in the middle of a leg, on the island unless told otherwise. */
function account(level: number, leg: ProgressOptions, { pack = [], ...change }: Partial<QuestSnapshot> & { pack?: [string, number][] } = {}): QuestSnapshot {
    const ids: [number, number][] = [[TB_ID.PESTLE, 1], [TB_ID.TINDERBOX, 1], [TB_ID.RAW_KARAMBWANJI, 1], ...leg === SPEAR ? [[TB_ID.KARAMBWAN_POISON_PASTE, 1] as [number, number]] : []];
    return {
        journal: 'inProgress', stage: TB_MAIN.STARTED, progress: { stage: TB_MAIN.STARTED, flags: progressFlags(leg) }, noProgress: 0,
        inv: new Map([['coins', 500], ['lobster', 1], ...pack]), invIds: new Map(ids), worn: new Set(), wornIds: new Set(),
        bankKnown: true, bank: new Map([['lobster', 200]]), bankIds: new Map(), bankCoins: 100_000, freeSlots: 20, tile: VILLAGE,
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), ranged: 1, magic: 1, prayer: 1, prayerLevel: 1, ...change
    };
}
const armed = { wornIds: new Set([RUNE_SCIMITAR]) };

const configuredFood = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => {
    QuestFood.name = configuredFood;
    mock.restore();
});

describe('packing for the Jogre', () => {
    test('a strong account goes with the weapon it has', () => {
        const banked = account(60, BONES, { bankIds: new Map([[RUNE_SCIMITAR, 1]]), bank: new Map([['rune scimitar', 1]]) });
        expect(prepare(banked)).toMatchObject({ kind: 'withdraw', items: [{ id: RUNE_SCIMITAR }] });
        expect(prepare(account(60, BONES, armed))).toBeNull();
    });

    test('level 40 draws a few lobsters, and none with Protect from Melee to flick', () => {
        const step = prepare(account(40, BONES, armed));
        if (step?.kind !== 'withdraw') throw new Error(step?.kind);
        expect(step.items[0]!.name).toBe('Lobster');
        expect(step.items[0]!.qty).toBeLessThanOrEqual(8);
        expect(prepare(account(20, BONES, { ...armed, prayer: 43, prayerLevel: 43 }))).toBeNull();
    });

    test('a low account buys Strikes for the river bank and needs no armour for it', () => {
        expect(prepare(account(20, BONES, { ...armed, magic: 9 }))).toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 51 });
        const runes: [string, number][] = [['mind rune', 60], ['air rune', 200], ['water rune', 200], ['earth rune', 200]];
        expect(prepare(account(20, BONES, { ...armed, magic: 9, pack: runes }))).toBeNull();
    });
});

describe('packing for the spear hunt', () => {
    test('at the bank it packs for ten Hobgoblins, on the island for the next one', () => {
        const at = (tile: { x: number; z: number; level: number }) => prepare(account(30, SPEAR, { ...armed, tile, pack: [['lobster', 3]] }));
        expect(at(VILLAGE)).toBeNull();
        const step = at(TB_TILE.ARDOUGNE_BANK);
        if (step?.kind !== 'withdraw') throw new Error(step?.kind);
        expect(step.items).toMatchObject([{ name: 'Lobster' }]);
        expect(step.items[0]!.qty).toBeGreaterThan(3);
    });

    test('a spear in the bank ends the hunt before it starts', () => {
        const step = prepare(account(30, SPEAR, { ...armed, bankIds: new Map([[IRON_SPEAR, 1]]), bank: new Map([['iron spear', 1]]) }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: IRON_SPEAR }] });
    });
});

describe('the hunts', () => {
    const way: string[] = [];
    let fought: FightStep[];
    let floor: number | null;
    let held: number[];
    /** What the nth foe leaves. */
    let leaves: (kill: number) => number | null;

    beforeEach(() => {
        way.length = 0;
        fought = [];
        floor = null;
        held = [];
        leaves = () => null;
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { way.push(`to ${tile.x},${tile.z}`); return true; });
        spyOn(Inventory, 'items').mockImplementation(() => held.map((id, slot) => new InvItem({ id, name: `${id}`, slot, count: 1, ops: [], comId: 3214 })));
        spyOn(reader, 'groundItems').mockImplementation(() => floor === null ? [] : [{ id: floor, name: `${floor}`, count: 1, tile: new Tile(2916, 3055, 0), distance: 3, ops: ['Take'] }]);
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { way.push(`took ${floor}`); held.push(floor!); floor = null; return true; });
        spyOn(coverFight, 'fightFromCover').mockImplementation(async ({ cover, stop }) => {
            way.push(`shot from ${cover.stands[0]!.x},${cover.stands[0]!.z}`);
            floor = leaves(1);
            return !stop!();
        });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => {
            fought.push(step);
            floor = leaves(fought.length);
            return true;
        });
    });

    test('a Jogre by hand, its bones carried to the river bank to be burnt', async () => {
        leaves = () => TB_ID.JOGRE_BONES;
        expect(await huntJogre(account(60, BONES, armed))(quiet)).toBe(true);
        expect(fought).toMatchObject([{ npc: 'Jogre', npcId: 113, pray: 'melee' }]);
        expect(way).toEqual(['to 2916,3053', `took ${TB_ID.JOGRE_BONES}`, 'to 2909,3059']);
    });

    test('a Jogre from the river bank for an account it would beat', async () => {
        leaves = () => TB_ID.JOGRE_BONES;
        const mage = account(20, BONES, { magic: 9, pack: [['mind rune', 60], ['air rune', 200], ['earth rune', 200]] });
        expect(await huntJogre(mage)(quiet)).toBe(true);
        expect(way).toEqual(['shot from 2909,3059', `took ${TB_ID.JOGRE_BONES}`, 'to 2909,3059']);
        expect(fought).toEqual([]);
    });

    test('Hobgoblins one after the other until a spear falls', async () => {
        leaves = kill => kill === 3 ? IRON_SPEAR : null;
        expect(await huntSpear(account(60, SPEAR, armed))(quiet)).toBe(true);
        expect(fought.map(step => step.npcId)).toEqual([122, 122, 122]);
        expect(held).toEqual([IRON_SPEAR]);
    });

    test('no more of them than the pack beats, so the next look can bank for food', async () => {
        expect(await huntSpear(account(20, SPEAR, { ...armed, pack: [['lobster', 7]] }))(quiet)).toBe(true);
        expect(fought.length).toBeGreaterThan(1);
        expect(fought.length).toBeLessThan(10);
    });

    test('a monkey with the bow, or with Strikes where there is none', async () => {
        leaves = () => TB_ID.MONKEY_CORPSE;
        expect(await shootMonkey(false)(quiet)).toBe(true);
        held = [];
        expect(await shootMonkey(true)(quiet)).toBe(true);
        expect(fought.map(({ npcId, strikes }) => [npcId, strikes])).toEqual([[132, false], [132, true]]);
    });
});
