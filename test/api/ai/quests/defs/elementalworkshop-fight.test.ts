import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import * as coverFight from '#/bot/api/ai/quests/coverFight.js';
import { EW_ITEM, ROCK, ROCK_STAND } from '#/bot/api/ai/quests/defs/elementalworkshop/areas.js';
import { decide, EW_FLAG, EW_STAGE } from '#/bot/api/ai/quests/defs/elementalworkshop/index.js';
import { rockStyle, rockSupplies } from '#/bot/api/ai/quests/defs/elementalworkshop/rockElemental.js';
import { mineElementalOre } from '#/bot/api/ai/quests/defs/elementalworkshop/workshop.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import * as strikeCombat from '#/bot/api/ai/quests/strikeCombat.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const SEERS = { x: 2725, z: 3491, level: 0 };
const WORKSHOP = { x: 2716, z: 9888, level: 0 };
const BRONZE_PICK = 1265;
const RUNE_SCIMITAR = 1333;
const MINE = 'mine Elemental ore from the Earth elemental';

/** An account with the machines running and everything but the ore. */
function account(level: number, change: Partial<QuestSnapshot> & { pack?: [string, number][] } = {}): QuestSnapshot {
    const { pack = [], ...rest } = change;
    return {
        journal: 'inProgress', stage: EW_STAGE.ENTERED, noProgress: 0, bankKnown: true, bank: new Map(), bankIds: new Map(), bankCoins: 0,
        progress: { stage: EW_STAGE.ENTERED, flags: new Set([EW_FLAG.WATER, EW_FLAG.BELLOWS, EW_FLAG.FURNACE]) },
        inv: new Map([...nameCounts(['Bronze pickaxe', 'Hammer', 'Battered book']), ['coal', 4], ...pack]),
        invIds: new Map([[BRONZE_PICK, 1], [EW_ITEM.HAMMER.id, 1], [EW_ITEM.BATTERED_BOOK.id, 1], [EW_ITEM.BATTERED_KEY.id, 1], [EW_ITEM.COAL.id, 4]]),
        worn: new Set(), wornIds: new Set(),
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), mining: 20, magic: 1, prayer: 1, prayerLevel: 1,
        tile: SEERS, freeSlots: 18, ...rest
    };
}

const RUNES: [string, number][] = [['mind rune', 100], ['air rune', 200], ['fire rune', 300]];

let undo: (() => void)[] = [];
const configuredFood = QuestFood.name;
beforeEach(() => { QuestFood.name = 'Lobster'; });
afterEach(() => {
    for (const restore of undo) restore();
    undo = [];
    QuestFood.name = configuredFood;
});

describe('what the Earth elemental of the rock takes', () => {
    test('a strong account only puts its weapon on', () => {
        const banked = account(60, { bankIds: new Map([[RUNE_SCIMITAR, 1]]), bank: new Map([['rune scimitar', 1], ['lobster', 50]]) });
        expect(rockSupplies(banked)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune scimitar', qty: 1 }] });
        expect(rockSupplies({ ...banked, wornIds: new Set([RUNE_SCIMITAR]) })).toBeNull();
    });

    test('level 20 takes a few bites, and none with Protect from Melee', () => {
        const step = rockSupplies(account(20, { bank: new Map([['lobster', 50]]) }));
        if (step?.kind !== 'withdraw') throw new Error(step?.kind);
        expect(step.items[0]!.qty).toBeLessThanOrEqual(8);
        const praying = account(20, { prayer: 43, prayerLevel: 43 });
        expect(rockSupplies(praying)).toBeNull();
        expect(rockStyle(praying)).toBe('melee');
    });

    test('a new account shoots it from past its leash within the time it stays', () => {
        const mage = account(1, { magic: 13 });
        const step = rockSupplies({ ...mage, bank: new Map([['mind rune', 500], ['air rune', 500], ['fire rune', 500]]) });
        if (step?.kind !== 'withdraw') throw new Error(step?.kind);
        expect(step.items.find(item => item.name.toLowerCase() === 'mind rune')!.qty).toBeLessThan(80);
        const packed = account(1, { magic: 13, pack: RUNES });
        expect(rockSupplies(packed)).toBeNull();
        expect(rockStyle(packed)).toBe('cast');
    });

    test('Magic too low to finish it in that time is told the level that does', () => {
        const step = rockSupplies(account(1));
        if (step?.kind !== 'wait') throw new Error(step?.kind);
        expect(step.reason).toMatch(/Strikes from out of its reach win from Magic \d+/);
    });
});

describe('the way to it', () => {
    test('the workshop is left for what the fight takes, and entered with it', () => {
        expect(customName(decide(account(1, { magic: 13, tile: WORKSHOP })))).toBe('leave workshop to pack for the Earth elemental');
        expect(customName(decide(account(1, { magic: 13, pack: RUNES })))).toBe('enter the Elemental Workshop');
        expect(customName(decide(account(1, { magic: 13, tile: WORKSHOP, pack: RUNES })))).toBe(MINE);
    });

    test('a blade in the pack is put on where the account stands', () => {
        const armed = account(60, { tile: WORKSHOP });
        armed.invIds = new Map([...armed.invIds!, [RUNE_SCIMITAR, 1]]);
        expect(decide(armed)).toMatchObject({ kind: 'equip', item: 'Rune scimitar' });
    });

    test('runes for the fight are not banked as junk', () => {
        const step = decide(account(1, { magic: 13, freeSlots: 2, pack: [...RUNES, ['bones', 3]] }));
        if (step.kind !== 'deposit') throw new Error(step.kind);
        expect(step.keep).toContain('mind rune');
        expect(step.keep).not.toContain('bones');
    });
});

describe('the leg at the rock', () => {
    const done: string[] = [];
    let foe = false;
    let ore = false;

    beforeEach(() => {
        done.length = 0;
        foe = false;
        ore = false;
        undo.push(stubProps(Game, { tile: () => ROCK_STAND }));
        undo.push(stubProps(Execution, { delayUntil: async check => check(), delayTicks: async () => {} }));
        undo.push(stubProps(Inventory, { isFull: () => false }));
        const rocks = [new Tile(2706, 9904, 0), ROCK].map(tile => ({ tile: () => tile, interact: async () => { done.push(`mine ${tile.x},${tile.z}`); foe = true; return true; } }));
        let shown = rocks;
        const query = { name: () => query, action: () => query, where: (keep: (rock: typeof rocks[number]) => boolean) => { shown = rocks.filter(keep); return query; }, nearest: () => shown[0] ?? null };
        undo.push(stubProps(Locs, { query: () => query } as never));
        for (const spy of [
            spyOn(coverFight, 'followFoe').mockImplementation(() => () => foe ? {} as never : null),
            spyOn(strikeCombat, 'readyStrikes').mockImplementation(async () => { done.push('ready'); return true; }),
            spyOn(openFight, 'runOpenFight').mockImplementation(async (_fight, style) => { done.push(style); foe = false; ore = true; return true; }),
            spyOn(openFight, 'dropOf').mockImplementation(() => ore ? {} as never : null),
            spyOn(openFight, 'takeDrop').mockImplementation(async () => { done.push('take'); return ore; })
        ]) undo.push(() => spy.mockRestore());
    });

    test('mines the rock whose ground is known, fights what comes and takes the ore', async () => {
        expect(await mineElementalOre('melee', () => {})).toBe(true);
        expect(done).toEqual([`mine ${ROCK.x},${ROCK.z}`, 'melee', 'take']);
    });

    test('a caster makes ready before it wakes the elemental', async () => {
        expect(await mineElementalOre('cast', () => {})).toBe(true);
        expect(done).toEqual(['ready', `mine ${ROCK.x},${ROCK.z}`, 'cast', 'take']);
    });

    test('one still there is fought on without another swing at the rock', async () => {
        foe = true;
        expect(await mineElementalOre('melee', () => {})).toBe(true);
        expect(done).toEqual(['melee', 'take']);
    });

    test('ore on the floor is taken without a fight', async () => {
        ore = true;
        expect(await mineElementalOre('melee', () => {})).toBe(true);
        expect(done).toEqual(['take']);
    });
});
