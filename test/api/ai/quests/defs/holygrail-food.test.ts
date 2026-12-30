import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { GRAIL_TILE } from '#/bot/api/ai/quests/defs/holygrail/areas.js';
import { GRAIL_STAGE, holygrail } from '#/bot/api/ai/quests/defs/holygrail/index.js';
import { FOOD_REDRAW_KIT } from '#/bot/api/ai/quests/engine/provisioning.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { nameCounts } from '../../../../lib/questSteps.js';

const GOBLIN_VILLAGE = { x: GRAIL_TILE.SACKS_STAND.x, z: GRAIL_TILE.SACKS_STAND.z, level: 0 };
const LOBSTER = 'Lobster';

interface Options {
    stage?: number;
    inv?: string[];
    combat?: number;
    tile?: { x: number; z: number; level: number };
}

function snap(options: Options = {}): QuestSnapshot {
    const stage = options.stage ?? GRAIL_STAGE.GIVEN_WHISTLE;
    return {
        journal: 'inProgress', inv: nameCounts(options.inv ?? ['Magic whistle']), worn: new Set(['excalibur']), noProgress: 0, bankCoins: 0,
        stage, progress: { stage, flags: new Set() }, bank: nameCounts([]), bankKnown: true,
        tile: options.tile ?? GOBLIN_VILLAGE, freeSlots: 20, combatLevel: options.combat ?? 30
    };
}

const wants = (options: Options = {}): boolean => holygrail.foodAgain?.(snap(options)) ?? false;
const lobsters = (n: number): string[] => ['Magic whistle', ...Array.from({ length: n }, () => LOBSTER)];

const chosen = QuestFood.name;
afterEach(() => { QuestFood.name = chosen; });

describe('Holy Grail: food for the second way past the Poison Scorpions', () => {
    test('is drawn between the Goblin Village and the ship when the first crossing ate it', () => {
        QuestFood.name = LOBSTER;
        const engine = new QuestEngine({ foodItem: () => LOBSTER, log: () => {} } as unknown as QuestHost);
        engine['bankKnown'] = true;
        engine['lastBankCounts'] = new Map([['lobster', 500]]);
        engine['foodDrawn'].add('grail');
        const pack = spyOn(Inventory, 'items').mockReturnValue([]);
        const walk: QuestStep = { kind: 'custom', name: 'blow the whistle', run: async () => true };

        expect(engine['engineDraw'](holygrail, 'grail', snap(), walk))
            .toMatchObject({ kind: 'withdraw', kit: FOOD_REDRAW_KIT, items: [{ name: LOBSTER, qty: 8 }] });
        pack.mockRestore();
    });

    test('is not fetched while half of it is still there', () => {
        QuestFood.name = LOBSTER;
        expect(wants({ inv: lobsters(3) })).toBe(true);
        expect(wants({ inv: lobsters(4) })).toBe(false);
    });

    test('is not fetched by an account the scorpions leave alone', () => {
        expect(wants({ combat: 40 })).toBe(true);
        expect(wants({ combat: 41 })).toBe(false);
    });

    test('never sends the account back over the sea, out of the realm or home with the Grail', () => {
        expect(wants({ tile: { x: 2760, z: 3180, level: 0 } })).toBe(false);
        expect(wants({ tile: { x: 2650, z: 4700, level: 0 } })).toBe(false);
        expect(wants({ inv: ['Holy grail'] })).toBe(false);
        expect(wants({ stage: GRAIL_STAGE.FINDING_PERCIVAL })).toBe(false);
    });
});
