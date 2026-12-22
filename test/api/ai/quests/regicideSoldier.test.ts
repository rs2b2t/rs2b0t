import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_NPC, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import * as pockets from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { killSoldier, SOLDIER, soldierStyle, soldierSupplies } from '#/bot/api/ai/quests/defs/regicide/soldier.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import * as prayer from '#/bot/api/ai/quests/prayer.js';
import * as strikeCombat from '#/bot/api/ai/quests/strikeCombat.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import Tile from '#/bot/geometry/Tile.js';

const LOBSTER = 379;
const RUNE_SCIMITAR = 1333;
const RUNE_ARMOUR = [1113, 1079, 1163, 1201];
const food = QuestFood.name;
const [STAND] = COVERS.tyrasGuard.stands;

beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

/** An account at the quest's bank with its eight lobsters and nothing else to pack. */
function account(level: number, over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stage = over.stage ?? RG_STAGE.SPOKEN_LATHAS;
    return {
        journal: 'inProgress', stage, progress: { stage, flags: new Set() }, noProgress: 0, tile: RG_TILE.ARDOUGNE_BANK,
        inv: new Map([['lobster', 8]]), invIds: new Map([[LOBSTER, 8]]), freeSlots: 7,
        worn: new Set(['Rune scimitar']), wornIds: new Set([RUNE_SCIMITAR]),
        bankKnown: true, bank: new Map([['lobster', 100]]), bankIds: new Map([[LOBSTER, 100]]), bankCoins: 100_000,
        attack: level, strength: level, defence: level, hitpoints: level + 3, magic: 1, prayer: 1, prayerLevel: 1, ...over
    } as QuestSnapshot;
}

const STRIKES: Partial<QuestSnapshot> = { magic: 13, inv: new Map([['mind rune', 94], ['air rune', 188], ['fire rune', 282]]) };
const PRAYS = { prayer: 43, prayerLevel: 43 };
const reason = (step: QuestStep | null): string => (step?.kind === 'wait' ? step.reason : `${step?.kind}`);

describe('what the account packs for the soldier', () => {
    test.each([
        { what: 'Prayer 43 and level 50 with a sword', snap: account(50, PRAYS) },
        { what: 'level 90 in rune armour', snap: account(90, { wornIds: new Set([RUNE_SCIMITAR, ...RUNE_ARMOUR]) }) },
        { what: 'Strikes for two of him', snap: account(30, STRIKES) },
        { what: 'the soldier dead already', snap: account(30, { stage: RG_STAGE.DEFEATED_GUARD }) }
    ])('nothing more with $what', ({ snap }) => {
        expect(soldierSupplies(snap)).toBeNull();
    });

    test('the Strikes for two soldiers from Magic 9, whatever its combat levels', () => {
        const bank = new Map([['mind rune', 1000], ['air rune', 1000], ['water rune', 1000], ['earth rune', 1000], ['fire rune', 1000]]);
        const step = soldierSupplies(account(20, { magic: 9, bank }));
        const mind = step?.kind === 'withdraw' ? step.items.find(({ name }) => name.toLowerCase() === 'mind rune') : undefined;
        expect(mind!.qty).toBeGreaterThanOrEqual(120);
    });

    test('below that it waits and names the level, as he leaves before weaker Strikes kill him', () => {
        expect(reason(soldierSupplies(account(40, { magic: 5 })))).toContain('Strikes from out of its reach win from Magic 9');
        expect(reason(soldierSupplies(account(40, { magic: 5 })))).toContain('Protect from Melee, Prayer 43');
    });

    test('the runes stay in the pack that goes through the pass, and so does the kit when they need room', () => {
        const junk = { inv: STRIKES.inv, invIds: new Map([[558, 94], [556, 188], [554, 282], [LOBSTER, 8], [1521, 14]]), freeSlots: 2 };
        const shed = regicide.decide(account(30, { ...STRIKES, ...junk }));
        expect(shed.kind === 'deposit' && [558, 556, 554].every(id => shed.keepIds?.includes(id))).toBe(true);
        const kit = ['ball of wool', 'pestle and mortar', 'rope', 'spade', 'tinderbox', 'bronze arrow', 'coins', 'lobster'];
        const full = account(30, { magic: 13, freeSlots: 0, inv: new Map([...kit, 'oak logs'].map(name => [name, 1])) });
        const room = soldierSupplies(full);
        expect(room?.kind === 'deposit' && kit.filter(name => !room.keep.includes(name))).toEqual([]);
        expect(room?.kind === 'deposit' && room.keep.includes('oak logs')).toBe(false);
    });

    test('an account that packed no Strikes fights by hand', () => {
        expect(soldierStyle(account(30, STRIKES))).toBe('cast');
        expect(soldierStyle(account(30, { magic: 13 }))).toBe('melee');
        expect(soldierStyle(account(50, { ...STRIKES, ...PRAYS }))).toBe('melee');
    });
});

describe('the fight', () => {
    const FOREST = { stage: RG_STAGE.SPOKEN_TRACKER2 };
    let tile: Tile;
    let hp: number;
    let out: { id: number; tile: Tile; onMe: boolean } | null;
    /** The guard the walk to the old camp sets down. */
    let posted: typeof out;
    let events: string[];
    const crossing = new Loc({ id: 3998, name: 'Dense forest', tile: { x: 2187, z: 3169, level: 0 }, distance: 2, ops: ['Enter'], layer: 2, width: 3, length: 2 } as never);

    beforeEach(() => {
        tile = RG_TILE.TRACKER;
        hp = 1;
        out = null;
        posted = null;
        events = [];
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(reader, 'inventory').mockReturnValue([]);
        spyOn(reader, 'selfSlot').mockReturnValue(7);
        spyOn(reader, 'locs').mockImplementation(() => (tile.equals(RG_TILE.CAMP_ENTRANCE) ? [crossing.snap] : []) as never);
        spyOn(reader, 'npcs').mockImplementation(() => (out ? [{
            id: out.id, index: 1, name: 'Tyras guard', anim: -1, level: 0, size: 1, tile: out.tile, distance: out.tile.distanceTo(tile),
            ops: ['Attack'], inCombat: false, health: 110, totalHealth: 110, faceEntity: out.onMe ? 32768 + 7 : -1
        }] : []) as never);
        spyOn(Skills, 'hpFraction').mockImplementation(() => hp);
        spyOn(Inventory, 'count').mockReturnValue(0);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(prayer, 'underProtection').mockImplementation(async (_kind, leg) => leg());
        spyOn(strikeCombat, 'readyStrikes').mockImplementation(async () => { events.push('ready to cast'); return true; });
        spyOn(Loc.prototype, 'interact').mockImplementation(async op => {
            events.push(`${op} the wood`);
            out = { id: RG_NPC.CAMP_GUARD, tile, onMe: false };
            return true;
        });
        spyOn(pockets, 'travelTirannwn').mockImplementation(async dest => {
            events.push(`walk to ${dest.x},${dest.z}`);
            tile = dest;
            if (dest.equals(RG_TILE.OLD_CAMP_WEST)) out ??= posted;
            return true;
        });
        spyOn(openFight, 'fightByHand').mockImplementation(async (_plan, id) => { events.push(`by hand ${id}`); return true; });
        spyOn(openFight, 'runOpenFight').mockImplementation(async (_fight, style) => { events.push(style); return true; });
    });
    test('a caster has the camp\'s guard step out and shoots him, and leaves his line unread', async () => {
        expect(await killSoldier(account(30, { ...STRIKES, ...FOREST }))(() => {})).toBe(true);
        expect(events).toEqual(['ready to cast', 'walk to 2188,3171', 'Enter the wood', 'cast']);
        expect(prayer.underProtection).toHaveBeenCalledWith('melee', expect.anything());
        expect(SOLDIER.cover?.stands[0]).toEqual(new Tile(2188, 3181, 0));
    });

    test('a guard who is out already is not called again', async () => {
        tile = STAND;
        out = { id: RG_NPC.CAMP_GUARD, tile: RG_TILE.CAMP_ENTRANCE, onMe: false };
        hp = 0.2;
        expect(await killSoldier(account(30, { ...STRIKES, ...FOREST }))(() => {})).toBe(true);
        expect(events).toEqual(['ready to cast', 'cast']);
    });

    test('by hand the one posted at the old camp is fought where he turns up', async () => {
        posted = { id: RG_NPC.OLD_CAMP_GUARD, tile: new Tile(2228, 3146, 0), onMe: true };
        expect(await killSoldier(account(50, { ...PRAYS, ...FOREST }))(() => {})).toBe(true);
        expect(events).toEqual(['walk to 2231,3149', `by hand ${RG_NPC.OLD_CAMP_GUARD}`]);
    });

    test('by hand the one at the crossing stands in for him once he has been and gone', async () => {
        expect(await killSoldier(account(50, { ...PRAYS, ...FOREST }))(() => {})).toBe(true);
        expect(events).toEqual(['walk to 2231,3149', 'walk to 2188,3171', 'Enter the wood', `by hand ${RG_NPC.CAMP_GUARD}`]);
    });

    test.each([
        { id: RG_NPC.OLD_CAMP_GUARD, start: RG_TILE.OLD_CAMP_WEST, spawn: new Tile(2228, 3146, 0) },
        { id: RG_NPC.CAMP_GUARD, start: RG_TILE.CAMP_ENTRANCE, spawn: RG_TILE.CAMP_ENTRANCE }
    ])('breaks contact with guard $id in his pocket when hurt and out of food, then stays out on retry', async ({ id, start, spawn }) => {
        tile = start;
        hp = 0.35;
        out = { id, tile: start, onMe: true };
        const go = killSoldier(account(50, { ...PRAYS, ...FOREST }));
        expect(await go(() => {})).toBe(false);
        expect(events).toHaveLength(1);
        expect(pockets.pocketAt(tile)).toBe(pockets.pocketAt(start));
        // Why: he lets go of an account more than his range of 7 and his reach of 2 from where he was set down, and that is up to a tile off.
        expect(spawn.distanceTo(tile)).toBeGreaterThan(7 + 2 + (id === RG_NPC.OLD_CAMP_GUARD ? 1 : 0));
        out.onMe = false;
        expect(await go(() => {})).toBe(false);
        expect(events).toHaveLength(1);
    });

    test('a caster does not hit back, and nobody does while the guard is to be left alone', () => {
        const retaliates = (snap: QuestSnapshot) => (regicide.autoRetaliate as (snap: QuestSnapshot) => boolean)({ ...snap, tile: RG_TILE.OLD_CAMP_WEST });
        expect(retaliates(account(30, { ...STRIKES, ...FOREST }))).toBe(false);
        expect(retaliates(account(50, { ...PRAYS, ...FOREST }))).toBe(true);
        expect(retaliates(account(30, { ...STRIKES, stage: RG_STAGE.DEFEATED_GUARD }))).toBe(true);
        hp = 0.35;
        expect(retaliates(account(50, { ...PRAYS, ...FOREST }))).toBe(false);
    });
});
