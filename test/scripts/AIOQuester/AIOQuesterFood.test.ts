import { Game } from '#/bot/api/game/Game.js';
import { stubProps } from '../../lib/stubSingletons.js';
import { expect, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { waterfall } from '#/bot/api/ai/quests/defs/waterfall.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';

test('Waterfall draws stocked food after the coin withdrawal instead of training for the fallback', () => {
    const original = QuestFood.name;
    try {
        const bot = new AIOQuester();
        const engine = new QuestEngine(bot);
        bot['engine'] = engine;
        engine['lastBankCounts'] = new Map([['trout', 1]]);
        bot.noteState([], 'waterfall', 'checking quest requirements', 0, 0);
        expect(QuestFood.name).toBe('Lobster');
        const bank = new Map<string, number>([['cake', 675], ['chocolate slice', 118], ['shrimps', 24], ['coins', 2245538],
            ['rope', 1], ['air rune', 16549], ['earth rune', 1077], ['water rune', 1000]]);
        engine['lastBankCounts'] = bank;
        bot.noteState([], 'waterfall', 'withdraw Coins', 0, 0);
        expect(questPreparationRequest(waterfall, bot.foodItem(), 'notStarted', bank)?.food).toBeUndefined();
        const step = waterfall.decide({
            journal: 'notStarted', stage: 0, tile: { x: 3092, z: 3244, level: 0 }, noProgress: 0,
            inv: new Map([['coins', 500]]), invIds: new Map([[995, 500]]), worn: new Set(), freeSlots: 27,
            bankKnown: true, bankCoins: 2245538, bank,
            bankIds: new Map([[1891, 675], [1901, 118], [315, 24], [995, 2245538], [954, 1], [556, 16549], [557, 1077], [555, 1000]])
        });
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1901, name: 'Chocolate slice', qty: 8 }] });
    } finally {
        QuestFood.name = original;
    }
});

test('quest food overrides reach the module and the sustain policy together', () => {
    const original = QuestFood.name;
    try {
        const bot = new AIOQuester();
        bot.noteState([], 'regicide', 'preparing', 0, 0);
        expect(bot.foodItem()).toBe('Shark');
        expect(QuestFood.name).toBe('Shark');
        expect(bot.sustainPolicy().foods).toContain('shark');
        bot.noteState([], 'upass', 'preparing', 0, 0);
        expect(bot.foodItem()).toBe('Lobster');
        expect(QuestFood.name).toBe('Lobster');
    } finally {
        QuestFood.name = original;
    }
});

test('Heroes Quest uses the stocked sharks throughout the trip', () => {
    const original = QuestFood.name;
    const items = Inventory.items;
    const fish = (id: number, name: string, slot: number) => new InvItem({ id, slot, name, count: 1, comId: 3214, ops: ['Eat'] });
    try {
        const pack = Array.from({ length: 8 }, (_, slot) => fish(385, 'Shark', slot));
        Inventory.items = () => pack;
        const bot = new AIOQuester();
        bot.noteState([], 'hero', 'resuming', 0, 0);
        expect(QuestFood.name).toBe('Shark');
        pack.splice(1);
        expect(bot.foodItem()).toBe('Shark');
        expect(bot.sustainPolicy().foods).toContain('shark');
    } finally {
        QuestFood.name = original;
        Inventory.items = items;
    }
});

test('Death Plateau reserves ten of the configured delivery food for Tenzing', () => {
    const originalFood = QuestFood.name;
    const countById = Inventory.countById;
    try {
        const bot = new AIOQuester();
        bot.noteState([], 'death', 'collecting supplies', 0, 0);
        for (const [name, id] of [['Trout', 333], ['Bread', 2309]] as const) {
            bot.foodItem = () => name;
            Inventory.countById = item => item === id ? 10 : 0;
            expect(bot.sustainPolicy().foods).not.toContain(name.toLowerCase());
            Inventory.countById = item => item === id ? 11 : 0;
            expect(bot.sustainPolicy().foods).toContain(name.toLowerCase());
        }
    } finally {
        Inventory.countById = countById;
        QuestFood.name = originalFood;
    }
});

function food(
    name: string,
    onInteract: (action: string) => void
): InvItem {
    return {
        name,
        actions: () => ['Eat'],
        interact: async (action: string) => {
            onInteract(action);
            return true;
        }
    } as unknown as InvItem;
}

test('AIOQuester reselects the fitting mixed-pack food at execution time', async () => {
    const original = {
        items: Inventory.items,
        effective: Skills.effective,
        level: Skills.level,
        delayUntil: Execution.delayUntil
    };
    let hp = 6;
    let inventory: InvItem[] = [];
    const interactions: string[] = [];
    const lobster = food('Lobster', action => interactions.push(`Lobster:${action}`));
    const cake = food('Cake', action => {
        interactions.push(`Cake:${action}`);
        hp = 10;
    });

    try {
        Inventory.items = () => inventory;
        Skills.effective = name => name === 'hitpoints' ? hp : 0;
        Skills.level = name => name === 'hitpoints' ? 10 : 0;
        Execution.delayUntil = async cond => cond();

        const bot = new AIOQuester();
        bot.sustainPolicy = () => ({ foods: ['lobster'] });
        inventory = [lobster, cake];

        expect(bot.shouldEat()).toBe(true);
        await bot.eatOnce();

        expect(interactions).toEqual(['Cake:Eat']);
    } finally {
        Inventory.items = original.items;
        Skills.effective = original.effective;
        Skills.level = original.level;
        Execution.delayUntil = original.delayUntil;
    }
});

test('AIOQuester does not consume a stale selection after inventory changes', async () => {
    const original = {
        items: Inventory.items,
        effective: Skills.effective,
        level: Skills.level,
        delayUntil: Execution.delayUntil
    };
    let inventory: InvItem[] = [];
    const interactions: string[] = [];
    const lobster = food('Lobster', action => interactions.push(`Lobster:${action}`));
    const cake = food('Cake', action => interactions.push(`Cake:${action}`));

    try {
        Inventory.items = () => inventory;
        Skills.effective = name => name === 'hitpoints' ? 6 : 0;
        Skills.level = name => name === 'hitpoints' ? 10 : 0;
        Execution.delayUntil = async cond => cond();

        const bot = new AIOQuester();
        bot.sustainPolicy = () => ({ foods: ['lobster'] });
        inventory = [lobster, cake];

        expect(bot.shouldEat()).toBe(true);
        inventory = [lobster];
        await bot.eatOnce();

        expect(interactions).toEqual([]);
    } finally {
        Inventory.items = original.items;
        Skills.effective = original.effective;
        Skills.level = original.level;
        Execution.delayUntil = original.delayUntil;
    }
});

test('quest evidence retains health changes before the respawn', () => {
    const bot = new AIOQuester();
    bot['runningId'] = 'regicide';
    let hp = 35;
    const restores = [
        stubProps(Game, { tile: () => ({ x: 2200, z: 3200, level: 0 }), inCombat: () => true }),
        stubProps(Skills, { effective: () => hp }),
        stubProps(Inventory, { items: () => [] })
    ];
    try {
        bot['observeHealth'](1);
        bot['observeHealth'](2);
        hp = 7;
        bot['observeHealth'](3);
        bot['died'] = true;
        hp = 35;
        bot['observeHealth'](4);
        expect(bot.failureEvidence().health).toMatchObject([
            { tick: 1, hp: 35, food: 0 }, { tick: 3, hp: 7, combat: true, tile: { x: 2200, z: 3200 } }
        ]);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});
