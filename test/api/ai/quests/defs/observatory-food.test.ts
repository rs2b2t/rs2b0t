import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { OBS_ID, OBS_STAGE, OBS_TILE } from '#/bot/api/ai/quests/defs/observatory/areas.js';
import { observatory } from '#/bot/api/ai/quests/defs/observatory/index.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { FOOD_REDRAW_KIT } from '#/bot/api/ai/quests/engine/provisioning.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const READY = { [OBS_ID.PLANK]: 3, [OBS_ID.BRONZE_BAR]: 1, [OBS_ID.MOLTEN_GLASS]: 1 };

function snap(o: { level?: number; food?: number; inv?: Record<number, number>; tile?: QuestSnapshot['tile']; stage?: number } = {}): QuestSnapshot {
    return {
        journal: 'inProgress',
        stage: o.stage ?? OBS_STAGE.STARTED,
        inv: new Map(o.food ? [['lobster', o.food]] : []),
        invIds: new Map(Object.entries(o.inv ?? READY).map(([id, n]) => [Number(id), n])),
        worn: new Set(),
        noProgress: 0,
        bankCoins: 0,
        bank: new Map(),
        bankIds: new Map(),
        bankKnown: true,
        freeSlots: 20,
        combatLevel: o.level ?? 20,
        tile: o.tile ?? OBS_TILE.FURNACE
    };
}

/** The step the engine runs once the float was drawn, with 100 of the food in the bank. */
function next(at: QuestSnapshot): QuestStep {
    QuestFood.name = 'Lobster';
    const free = spyOn(Inventory, 'items').mockReturnValue([]);
    restores.push(() => free.mockRestore());
    const engine = new QuestEngine({ foodItem: () => 'Lobster', log: () => {} } as unknown as QuestHost);
    engine['bankKnown'] = true;
    engine['lastBankCounts'] = new Map([['lobster', 100]]);
    engine['foodDrawn'].add('itgronigen');
    return engine['engineDraw'](observatory, 'itgronigen', at, observatory.decide(at));
}

const MOULD = { kind: 'custom', name: 'fetch the lens mould' };

describe('food for the goblin guard', () => {
    const before = QuestFood.name;
    afterEach(() => { QuestFood.name = before; });

    test('a low account that ate its food on the errands draws it again at the furnace', () => {
        expect(next(snap({ food: 1 }))).toMatchObject({ kind: 'withdraw', kit: FOOD_REDRAW_KIT, items: [{ name: 'Lobster', qty: 7 }] });
    });

    test('an account above the guard\'s level goes straight on', () => {
        expect(next(snap({ level: 43, food: 0 }))).toMatchObject(MOULD);
    });

    test('half the food is enough', () => {
        expect(next(snap({ food: 4 }))).toMatchObject(MOULD);
    });

    test('nobody walks back from the reception for it', () => {
        expect(next(snap({ tile: OBS_TILE.PROFESSOR }))).toMatchObject(MOULD);
    });

    test('an errand still open comes first', () => {
        expect(next(snap({ inv: { [OBS_ID.PLANK]: 3, [OBS_ID.MOLTEN_GLASS]: 1 } }))).not.toMatchObject({ kit: FOOD_REDRAW_KIT });
    });
});
