import { expect, test } from 'bun:test';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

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
