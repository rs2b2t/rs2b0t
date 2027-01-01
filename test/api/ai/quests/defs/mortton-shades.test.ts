import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { SM_ID, SM_NPC_ID, SM_STAGE, SM_TILE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { huntShade, shadesOwed, shadeSupplies } from '#/bot/api/ai/quests/defs/mortton/shades.js';
import { lightAltar } from '#/bot/api/ai/quests/defs/mortton/temple.js';
import type { FightStep, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';

const RUNE_SCIMITAR = 1333;
const LOBSTER = 379;
const quiet = () => {};
const HUNT = SM_STAGE.KILL_SHADES;

function account(level: number, change: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: HUNT, noProgress: 0, inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set([RUNE_SCIMITAR]),
        bankKnown: true, bank: new Map([['lobster', 200]]), bankIds: new Map(), bankCoins: 100_000, freeSlots: 20, tile: SM_TILE.VARROCK_BANK,
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer: 1, prayerLevel: 1, ...change
    };
}
const town = { tile: SM_TILE.TOWN };
const lobsters = (step: ReturnType<typeof shadeSupplies>): number => step?.kind === 'withdraw' ? step.items[0]!.qty : 0;

const configuredFood = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => {
    QuestFood.name = configuredFood;
    mock.restore();
});

describe('the shades still to kill', () => {
    const remains = (n: number) => account(50, { invIds: new Map([[SM_ID.REMAINS, n]]) });

    test('are five for Razmire less those whose remains are in the pack', () => {
        expect(shadesOwed(remains(0), SM_STAGE.NOT_STARTED)).toBe(5);
        expect(shadesOwed(remains(2), SM_STAGE.KILLED_2)).toBe(3);
        expect(shadesOwed(remains(4), SM_STAGE.KILLED_5)).toBe(1);
        expect(shadesOwed(remains(5), SM_STAGE.KILLED_5)).toBe(0);
    });

    test('are none for the temple, and one for a pyre that has lost its remains', () => {
        expect(shadesOwed(remains(0), SM_STAGE.REBUILD_TEMPLE)).toBe(0);
        expect(shadesOwed(remains(0), SM_STAGE.CREATED_PYRE_LOGS)).toBe(1);
        expect(shadesOwed(remains(1), SM_STAGE.CREATED_PYRE_LOGS)).toBe(0);
        expect(shadesOwed(remains(0), SM_STAGE.LIT_PYRE)).toBe(0);
    });
});

describe('packing for them', () => {
    test('a strong account, or one with Protect from Melee, goes without more food', () => {
        expect(shadeSupplies(account(70), HUNT)).toBeNull();
        expect(shadeSupplies(account(20, { prayer: 43, prayerLevel: 43 }), HUNT)).toBeNull();
    });

    test('a weaker one packs for a row of them at the bank and leaves room for the serum', () => {
        const row = lobsters(shadeSupplies(account(30), HUNT));
        expect(row).toBeGreaterThan(8);
        expect(lobsters(shadeSupplies(account(30), SM_STAGE.READ_DIARY))).toBeLessThanOrEqual(14);
    });

    test('in the town it goes back only when its pack loses to the next one', () => {
        const packed = (n: number) => account(30, { ...town, inv: new Map([['lobster', n]]), invIds: new Map([[LOBSTER, n]]) });
        expect(shadeSupplies(packed(5), HUNT)).toBeNull();
        expect(lobsters(shadeSupplies(packed(1), HUNT))).toBeGreaterThan(0);
    });

    test('Strikes take the place of a sword that would not win', () => {
        const mage = account(10, { magic: 13, wornIds: new Set() });
        expect(shadeSupplies(mage, HUNT)).toMatchObject({ kind: 'buy' });
        const runes = new Map([['mind rune', 200], ['air rune', 400], ['fire rune', 600]]);
        expect(shadeSupplies({ ...mage, inv: runes }, HUNT)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }] });
    });
});

const npc = (id: number, index: number, distance: number, faceEntity = -1): NpcSnapshot => ({
    id, index, name: 'Loar Shadow', tile: new Tile(SM_TILE.TOWN.x + distance, SM_TILE.TOWN.z, 0), distance, level: 40, size: 1,
    anim: -1, ops: [null, 'Attack'], inCombat: false, health: 0, totalHealth: 0, faceEntity
} as unknown as NpcSnapshot);

describe('the hunt', () => {
    let fought: FightStep[];
    let held: number[];
    let floor: boolean;

    beforeEach(() => {
        fought = [];
        held = [];
        floor = false;
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(Game, 'tile').mockReturnValue(SM_TILE.TOWN);
        spyOn(reader, 'selfSlot').mockReturnValue(7);
        spyOn(Inventory, 'items').mockImplementation(() => held.map((id, slot) => new InvItem({ id, name: `${id}`, slot, count: 1, ops: [], comId: 3214 })));
        spyOn(reader, 'groundItems').mockImplementation(() => floor ? [{ id: SM_ID.REMAINS, name: 'Loar remains', count: 1, tile: SM_TILE.TOWN, distance: 1, ops: ['Take'] }] : []);
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { floor = false; held.push(SM_ID.REMAINS); return true; });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => { fought.push(step); floor = true; return true; });
    });

    test('takes on the shade that is on the account before a nearer shadow, and takes its remains', async () => {
        held = [SM_ID.REMAINS];
        spyOn(reader, 'npcs').mockReturnValue([npc(SM_NPC_ID.SHADOW, 1, 2), npc(SM_NPC_ID.SHADE, 2, 4, PLAYER_FACE_BASE + 7)]);
        expect(await huntShade(account(50, town))(quiet)).toBe(true);
        expect(fought).toMatchObject([{ npcId: SM_NPC_ID.SHADE, pray: 'melee' }]);
        expect(held).toEqual([SM_ID.REMAINS, SM_ID.REMAINS]);
    });

    test('looks by the temple when the streets are empty, and nowhere else', async () => {
        let here: Tile = SM_TILE.RAZMIRE;
        let out = true;
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => { here = Tile.from(dest); return true; });
        spyOn(reader, 'npcs').mockImplementation(() => out && here.equals(SM_TILE.TEMPLE_DOOR) ? [npc(SM_NPC_ID.SHADOW, 1, 2)] : []);
        expect(await huntShade(account(50, town))(quiet)).toBe(true);
        expect(fought).toMatchObject([{ npcId: SM_NPC_ID.SHADOW }]);
        expect(walk.mock.calls.map(([dest]) => dest)).toEqual([SM_TILE.TOWN, SM_TILE.TEMPLE_DOOR]);

        out = false;
        expect(await huntShade(account(50, town))(quiet)).toBe(false);
        expect(fought).toHaveLength(1);
        expect(walk).toHaveBeenCalledTimes(4);
    });

    test('takes remains off the floor before another fight', async () => {
        floor = true;
        expect(await huntShade(account(50, town))(quiet)).toBe(true);
        expect(fought).toEqual([]);
        expect(held).toEqual([SM_ID.REMAINS]);
    });

    test('throws Strikes where the pack wins with them alone', async () => {
        spyOn(reader, 'npcs').mockReturnValue([npc(SM_NPC_ID.SHADE, 2, 4, PLAYER_FACE_BASE + 7)]);
        const inv = new Map([['mind rune', 200], ['air rune', 400], ['fire rune', 600], ['lobster', 12]]);
        expect(await huntShade(account(10, { ...town, magic: 13, wornIds: new Set(), inv }))(quiet)).toBe(true);
        expect(fought).toMatchObject([{ npcId: SM_NPC_ID.SHADE, strikes: true }]);
    });
});

describe('the work at the temple', () => {
    test('stops for a bite when two hits of a shade would kill', async () => {
        const eaten: number[] = [];
        let tick = 0;
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Game, 'tile').mockReturnValue(SM_TILE.TEMPLE_INSIDE);
        spyOn(Game, 'tick').mockImplementation(() => ++tick);
        spyOn(reader, 'varp').mockReturnValue(0);
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
        spyOn(Skills, 'level').mockReturnValue(14);
        spyOn(Skills, 'effective').mockReturnValue(7);
        spyOn(Inventory, 'countById').mockReturnValue(1);
        spyOn(Inventory, 'items').mockReturnValue([new InvItem({ id: LOBSTER, name: 'Lobster', slot: 0, count: 1, ops: ['Eat'], comId: 3214 })]);
        spyOn(InvItem.prototype, 'interact').mockImplementation(async function (this: InvItem) { eaten.push(this.id); return true; });
        const lit = { where: () => lit, action: () => lit, within: () => lit, nearest: () => eaten.length > 0 ? {} : null };
        spyOn(Locs, 'query').mockReturnValue(lit as unknown as ReturnType<typeof Locs.query>);
        expect(await lightAltar(quiet)).toBe(true);
        expect(eaten).toEqual([LOBSTER]);
    });
});
