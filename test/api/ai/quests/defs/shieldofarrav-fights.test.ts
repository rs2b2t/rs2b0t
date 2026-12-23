import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { SOA_ID } from '#/bot/api/ai/quests/defs/shieldofarrav/areas.js';
import { blackarmStep } from '#/bot/api/ai/quests/defs/shieldofarrav/blackarm.js';
import { JONNY, WEAPONSMASTER } from '#/bot/api/ai/quests/defs/shieldofarrav/fights.js';
import { SOA_STAGE } from '#/bot/api/ai/quests/defs/shieldofarrav/journal.js';
import { phoenixStep } from '#/bot/api/ai/quests/defs/shieldofarrav/phoenix.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import Tile from '#/bot/geometry/Tile.js';

import { arravSnapshot } from './shieldofarrav-snapshot.fixture.js';

const ALLEY = { x: 3208, z: 3391, level: 0 };
const LOBSTER = 379;
const SWORD = 1277;
const RUNES: [name: string, id: number, count: number][] = [['mind rune', 558, 200], ['air rune', 556, 400]];

/** An account in Varrock's alley with a sword on, food and runes in the bank. */
function account(stage: number, level: number, held: [number, number][] = [], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stock: [string, number, number][] = [['lobster', LOBSTER, 100], ...RUNES];
    return {
        ...arravSnapshot(ALLEY, stage, [], held, stock.map(([, id, count]) => [id, count])),
        bank: new Map(stock.map(([name, , count]) => [name, count])), worn: new Set(['bronze sword']), wornIds: new Set([SWORD]),
        attack: level, strength: level, defence: level, hitpoints: Math.max(10, level + 3), magic: 1, prayer: 1, prayerLevel: 1, ...over
    };
}
const drawn = (step: QuestStep): unknown => step.kind === 'withdraw' && step.items.map(({ name, qty }) => [name, qty]);

describe('the fights for the shield', () => {
    const food = QuestFood.name;
    beforeEach(() => { QuestFood.name = 'Lobster'; });
    afterEach(() => {
        QuestFood.name = food;
        mock.restore();
    });

    const store = (level: number, over: Partial<QuestSnapshot> = {}) => blackarmStep(account(SOA_STAGE.KATRINE_TASK, level, [[SOA_ID.STORE_KEY, 1]], over));
    const inn = (level: number, over: Partial<QuestSnapshot> = {}) => phoenixStep(account(SOA_STAGE.KILL_JONNY, level, [], over));

    test('the Weaponsmaster is packed for before the store: by hand on food, or with Strikes and food', () => {
        expect(store(30)).toMatchObject({ kind: 'custom', name: 'steal two crossbows from the weapon store' });
        expect(drawn(store(10))).toEqual([['Lobster', 13]]);
        expect(drawn(store(3))).toMatchObject([['Mind rune', expect.any(Number)], ['Air rune', expect.any(Number)]]);
    });

    test('the pack for him keeps the store key', () => {
        const step = store(3, { inv: new Map([['key', 1], ['bones', 27]]), freeSlots: 0 });
        expect(step.kind === 'deposit' && step.keep).toContain('key');
    });

    test('only a new account packs for Jonny, and his report is taken in the step that kills him', async () => {
        expect(drawn(inn(1))).toEqual([['Lobster', 3]]);
        const step = inn(10);
        expect(step).toMatchObject({ kind: 'custom', name: 'kill Jonny the beard for the report' });
        spyOn(Inventory, 'countById').mockReturnValue(0);
        spyOn(openFight, 'dropOf').mockReturnValue(null as never);
        const fight = spyOn(openFight, 'runOpenFight').mockResolvedValue(true);
        const take = spyOn(openFight, 'takeDrop').mockResolvedValue(true);
        expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
        expect(fight.mock.calls.map(([foe, style]) => [foe === JONNY, style])).toEqual([[true, 'melee']]);
        expect(take.mock.calls[0]![0]).toBe(SOA_ID.REPORT);
    });

    test('an unarmed account that beats him anyway does not go for its weapon', () => {
        expect(inn(30, { worn: new Set(), wornIds: new Set(), bankIds: new Map([[SWORD, 1]]) }).kind).toBe('custom');
        expect(drawn(inn(1, { worn: new Set(), wornIds: new Set(), bankIds: new Map([[SWORD, 1], [LOBSTER, 100]]) }))).toEqual([['Bronze sword', 1]]);
    });

    test('a raid whose fight is lost takes no crossbow, and one that casts says so to the fight', async () => {
        const upstairs = new Tile(3251, 3384, 1);
        spyOn(Game, 'tile').mockReturnValue(upstairs);
        spyOn(Inventory, 'countById').mockReturnValue(0);
        spyOn(reader, 'npcs').mockReturnValue([{
            id: 643, index: 1, name: 'Weaponsmaster', tile: { x: 3247, z: 3384, level: 1 }, distance: 4, level: 23, size: 1,
            ops: ['Attack'], anim: -1, inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
        }] as never);
        const fight = spyOn(openFight, 'runOpenFight').mockResolvedValue(false);
        const packed = store(3, {
            inv: new Map([['lobster', 20], ...RUNES.map(([name, , count]) => [name, count] as [string, number])]),
            invIds: new Map([[SOA_ID.STORE_KEY, 1], [LOBSTER, 20], ...RUNES.map(([, id, count]) => [id, count] as [number, number])])
        });
        expect(packed.kind === 'custom' && await packed.run(() => {})).toBe(false);
        expect(fight.mock.calls.map(([foe, style]) => [foe === WEAPONSMASTER, style])).toEqual([[true, 'cast']]);
    });
});
