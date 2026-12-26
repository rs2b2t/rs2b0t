import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { defById } from '#/bot/api/ai/quests/defs/index.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { eatAtLine } from '#/bot/api/ai/quests/exec/fight.js';
import { PACKED_FOODS, QUEST_RATIONS } from '#/bot/api/ai/quests/food.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { resolveSustainPolicy } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';

/** The quests whose steps pack a fight or a road with whatever food the bank has. */
const PACKERS = [
    'arthur', 'biohazard', 'blackarmgang', 'blackknight', 'chompybird', 'cog', 'druid', 'druidspirit', 'elemental_workshop', 'elena', 'hazeelcult', 'hero', 'hunt', 'ikov',
    'itwatchtower', 'legends', 'mortton', 'priestperil', 'regicide', 'scorpcatcher', 'tbwt', 'tree', 'troll', 'upass', 'viking'
];

afterEach(() => mock.restore());

test.each(PACKERS.map(id => ({ id })))('the host eats on a walk whatever food $id packs, but for what the quest needs', ({ id }) => {
    const { record, sustain } = defById(id)!;
    const eaten = resolveSustainPolicy('Lobster', sustain).foods;
    const needed = record.items.map(item => item.name.toLowerCase());
    const rations = QUEST_RATIONS.map(name => name.toLowerCase());
    expect(rations.filter(name => !eaten.includes(name))).toEqual(rations.filter(name => needed.includes(name)));
});

test('the loaf for the Beggar is not eaten on the way to him', () => {
    expect(resolveSustainPolicy('Lobster', defById('arthur')!.sustain).foods).not.toContain('bread');
});

test.each([{ id: 'cog' }, { id: 'druidspirit' }, { id: 'elena' }, { id: 'hazeelcult' }])('no food is made for $id before its fights or its roads ask for any', ({ id }) => {
    expect(questFoodRequest(defById(id)!, 'Lobster')).toBeUndefined();
});

test('with no food set and none in the bank Lobster is the one that is made', () => {
    expect(questFoodRequest(defById('hero')!, null)?.item).toBe('Lobster');
    expect(PACKED_FOODS).toHaveLength(QUEST_RATIONS.length);
});

test('at the eat line the strongest bite goes first', async () => {
    const eaten: string[] = [];
    const bite = (id: number, name: string, slot: number) => {
        const item = new InvItem({ id, name, slot, count: 1, comId: 3214, ops: ['Eat'] });
        spyOn(item, 'interact').mockImplementation(async () => { eaten.push(name); return true; });
        return item;
    };
    spyOn(Inventory, 'items').mockReturnValue([bite(2309, 'Bread', 0), bite(379, 'Lobster', 1), bite(333, 'Trout', 2)]);
    spyOn(Skills, 'level').mockReturnValue(20);
    spyOn(Skills, 'effective').mockReturnValue(6);
    expect(await eatAtLine(4)).toBe(true);
    expect(eaten).toEqual(['Lobster']);
});
