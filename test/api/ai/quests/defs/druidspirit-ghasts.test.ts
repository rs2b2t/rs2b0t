import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { NS_ID, NS_NPC, NS_STAGE, NS_TILE } from '#/bot/api/ai/quests/defs/druidspirit/areas.js';
import { standBeside } from '#/bot/api/ai/quests/defs/druidspirit/camp.js';
import { bloomWithSickle, ghastSupplies, killGhast } from '#/bot/api/ai/quests/defs/druidspirit/ghasts.js';
import { decide } from '#/bot/api/ai/quests/defs/druidspirit/index.js';
import { swampRations } from '#/bot/api/ai/quests/defs/druidspirit/supplies.js';
import type { FightStep, QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { natureSpiritSnapshot } from './druidspirit-snapshot.fixture.js';

const RUNE_SCIMITAR = 1333;
const LOBSTER = 379;
const CANIFIS = { x: 3512, z: 3480, level: 0 };
const quiet = () => {};

function account(level: number, over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        ...natureSpiritSnapshot({
            stage: NS_STAGE.FULL_TRANSFORM, journal: 'inProgress', tile: CANIFIS, wornIds: [NS_ID.GHOSTSPEAK, RUNE_SCIMITAR], invIds: [[NS_ID.SICKLE, 1]]
        }),
        bank: new Map([['lobster', 200]]), bankIds: new Map([[LOBSTER, 200]]),
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer: 18, prayerLevel: 18, ...over
    };
}
const lobsters = (step: QuestStep | null): number => step?.kind === 'withdraw' ? step.items[0]!.qty : 0;
const held = (n: number): Partial<QuestSnapshot> => ({ inv: new Map([['lobster', n]]), invIds: new Map([[NS_ID.SICKLE_BLESSED, 1], [NS_ID.POUCH, 3], [LOBSTER, n]]) });

const foodName = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => {
    QuestFood.name = foodName;
    mock.restore();
});

describe('packing for the ghasts', () => {
    test('a strong account, or one with Protect from Melee, takes nothing', () => {
        expect(ghastSupplies(account(60), NS_STAGE.FULL_TRANSFORM)).toBeNull();
        expect(ghastSupplies(account(20, { prayer: 43, prayerLevel: 43 }), NS_STAGE.FULL_TRANSFORM)).toBeNull();
    });

    test('a weaker one packs at the bank for all three and one more, and for fewer once some are dead', () => {
        const all = lobsters(ghastSupplies(account(25), NS_STAGE.FULL_TRANSFORM));
        const last = lobsters(ghastSupplies(account(25), NS_STAGE.KILLED_GHAST2));
        expect(all).toBeGreaterThan(last);
        expect(last).toBeGreaterThan(0);
        expect(all).toBeLessThanOrEqual(12);
    });

    test('in the swamp it goes back only when its pack loses to the next one', () => {
        const there = { tile: NS_TILE.GHAST_HUNT };
        expect(ghastSupplies(account(25, { ...there, ...held(4) }), NS_STAGE.ADDED_POUCH)).toBeNull();
        expect(lobsters(ghastSupplies(account(25, there), NS_STAGE.ADDED_POUCH))).toBeGreaterThan(0);
    });

    test('Strikes take the place of a sword that would not win', () => {
        const mage = account(5, { magic: 13, wornIds: new Set([NS_ID.GHOSTSPEAK]) });
        expect(ghastSupplies(mage, NS_STAGE.FULL_TRANSFORM)).toMatchObject({ kind: 'buy' });
    });

    test('happens on the way back with the sickle, before it goes to the grotto', () => {
        expect(lobsters(decide(account(25)))).toBeGreaterThan(0);
        expect(decide(account(60))).toMatchObject({ kind: 'custom', name: 'hand over the sickle' });
    });
});

describe('the way through the swamp', () => {
    test('a small bar takes a float of food in, and no other', () => {
        expect(lobsters(swampRations(account(20)))).toBe(8);
        expect(lobsters(decide(account(20, { stage: NS_STAGE.STARTED, progress: { stage: NS_STAGE.STARTED, flags: new Set() } })))).toBe(8);
        expect(swampRations(account(40))).toBeNull();
        expect(swampRations(account(20, { tile: NS_TILE.CAMP }))).toBeNull();
        expect(swampRations(account(20, { ...held(3) }))).toBeNull();
    });

    test('an account that comes in by the gate blooms the log beside it and leaves the camp alone', async () => {
        spyOn(Game, 'tile').mockReturnValue(NS_TILE.DREZEL);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(reader, 'locs').mockReturnValue([]);
        await standBeside(quiet);
        expect(walk.mock.calls.map(([tile]) => tile)).toEqual([NS_TILE.GATE_LOG]);
    });

    test.each([
        { what: 'the tree by the stones from the camp', from: NS_TILE.CAMP, stand: NS_TILE.CAMP_PEAR },
        { what: 'the two by the gate from the bank', from: CANIFIS, stand: NS_TILE.GATE_PEARS }
    ])('the sickle grows pears, on $what', async ({ from, stand }) => {
        const pack: number[] = [NS_ID.SICKLE_BLESSED];
        let grown = false;
        let prayer = 18;
        spyOn(Game, 'tile').mockReturnValue(from);
        spyOn(Skills, 'level').mockReturnValue(18);
        spyOn(Skills, 'effective').mockImplementation(() => prayer);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(Inventory, 'items').mockImplementation(() => pack.map((id, slot) => new InvItem({ id, name: `${id}`, slot, count: 1, ops: [], comId: 3214 })));
        spyOn(InvItem.prototype, 'interact').mockImplementation(async () => { grown = true; prayer -= 6; return true; });
        spyOn(reader, 'locs').mockImplementation(() => grown ? [{ id: 3513, name: 'A golden pear bush', tile: stand, distance: 1, ops: ['Pick'], layer: 2, width: 1, length: 1 } as never] : []);
        spyOn(Loc.prototype, 'interact').mockImplementation(async () => { grown = false; pack.push(NS_ID.PEAR); return true; });
        expect(await bloomWithSickle(quiet)).toBe(true);
        expect(walk.mock.calls.map(([tile]) => tile)).toEqual([stand, stand, stand]);
        pack.length = 1;
        expect(await bloomWithSickle(quiet)).toBe(false);
    });
});

const npc = (id: number, index: number, distance: number, faceEntity = -1): NpcSnapshot => ({
    id, index, name: 'Ghast', tile: new Tile(NS_TILE.GHAST_HUNT.x + distance, NS_TILE.GHAST_HUNT.z, 0), distance, level: 30, size: 2,
    anim: -1, ops: id === NS_NPC.GHAST ? [null, 'Attack'] : [], inCombat: false, health: 0, totalHealth: 0, faceEntity
} as unknown as NpcSnapshot);

describe('the hunt', () => {
    let fought: FightStep[];
    let popped: number[];
    let walks: Tile[];
    let scene: NpcSnapshot[];

    beforeEach(() => {
        fought = [];
        popped = [];
        walks = [];
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { walks.push(Tile.from(tile)); return true; });
        spyOn(Game, 'tile').mockReturnValue(NS_TILE.CAMP);
        spyOn(Reachability, 'canReach').mockReturnValue(true);
        spyOn(reader, 'selfSlot').mockReturnValue(7);
        spyOn(reader, 'npcs').mockImplementation(() => scene);
        spyOn(Inventory, 'items').mockReturnValue([new InvItem({ id: NS_ID.POUCH, name: 'Druid pouch', slot: 0, count: 3, ops: ['Fill'], comId: 3214 })]);
        spyOn(InvItem.prototype, 'useOn').mockImplementation(async target => {
            const { index } = target as unknown as { index: number };
            popped.push(index);
            scene = scene.map(one => one.index === index ? npc(NS_NPC.GHAST, index, one.distance) : one);
            return true;
        });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => { fought.push(step); return true; });
    });

    test('spends a charge on the ghast that is on the account before a nearer one, then fights it under a flicked prayer', async () => {
        scene = [npc(NS_NPC.HIDDEN_GHAST, 1, 2), npc(NS_NPC.HIDDEN_GHAST, 2, 5, PLAYER_FACE_BASE + 7)];
        expect(await killGhast(account(50, held(0)))(quiet)).toBe(true);
        expect(popped).toEqual([2]);
        expect(fought).toMatchObject([{ npcId: NS_NPC.GHAST, pray: 'melee', retreat: NS_TILE.STONES }]);
    });

    test('takes one that is visible already and leaves the one another player fights', async () => {
        scene = [npc(NS_NPC.GHAST, 1, 2, PLAYER_FACE_BASE + 9), npc(NS_NPC.GHAST, 2, 6)];
        expect(await killGhast(account(50, held(0)))(quiet)).toBe(true);
        expect(popped).toEqual([]);
        expect(fought).toHaveLength(1);
        scene = [npc(NS_NPC.GHAST, 1, 2, PLAYER_FACE_BASE + 9)];
        expect(await killGhast(account(50, held(0)))(quiet)).toBe(false);
        expect(fought).toHaveLength(1);
    });

    test('goes to the ghasts nearer to where it stands: by the camp, or by the gate for one back from the bank', async () => {
        scene = [];
        expect(await killGhast(account(50, held(0)))(quiet)).toBe(false);
        spyOn(Game, 'tile').mockReturnValue(new Tile(CANIFIS.x, CANIFIS.z, 0));
        expect(await killGhast(account(50, held(0)))(quiet)).toBe(false);
        expect(walks).toEqual([NS_TILE.GHAST_HUNT, NS_TILE.GATE_HUNT]);
    });
});
