import { describe, expect, test } from 'bun:test';
import { QUESTS } from '#/bot/api/ai/quests/data/quests.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import type { QuestModule } from '#/bot/api/ai/quests/engine/types.js';
import { DP_FLAG, DP_STAGE } from '#/bot/api/ai/quests/defs/deathplateau/journal.js';

const moduleFor = (id: string, extra: Partial<QuestModule> = {}): QuestModule => ({
    record: QUESTS.find(record => record.id === id)!, decide: () => ({ kind: 'done' }), ...extra
});
const stock = (items: [string, number][]) => new Map(items);

describe('quest preparation policy', () => {
    test('resumed Death Plateau prepares the undelivered bread and trout', () => {
        const progress = { stage: DP_STAGE.UNLOCKED_DOOR, flags: new Set([DP_FLAG.GIVEN_CERT]) };
        const request = questPreparationRequest(moduleFor('death'), null, 'inProgress', stock([['spiked boots', 1]]), undefined, progress);
        expect(request?.items).toEqual([{ item: 'Bread', count: 10 }, { item: 'Trout', count: 10 }]);
        expect(questPreparationRequest(moduleFor('death'), null, 'inProgress', new Map(), undefined, progress)?.items)
            .toContainEqual({ item: 'Iron bar', count: 1 });
    });

    test.each([DP_FLAG.SUPPLIES, DP_FLAG.GOT_MAP, DP_FLAG.SCOUTED])('Death Plateau does not replace delivery items after %s', flag => {
        const progress = { stage: DP_STAGE.UNLOCKED_DOOR, flags: new Set([flag]) };
        expect(questPreparationRequest(moduleFor('death'), null, 'inProgress', new Map(), undefined, progress)?.items).toBeUndefined();
    });

    test('does not acquire supplies for unknown or completed quests', () => {
        expect(questPreparationRequest(moduleFor('upass'), 'Trout', 'unknown')).toBeNull();
        expect(questPreparationRequest(moduleFor('upass'), 'Trout', 'complete')).toBeNull();
    });

    test('does not impose combat food on peaceful quests without a food policy', () => {
        expect(questPreparationRequest(moduleFor('cook'), 'Lobster', 'notStarted')?.food).toBeUndefined();
        expect(questPreparationRequest(moduleFor('sheep'), 'Lobster', 'notStarted')?.food).toBeUndefined();
    });

    test('leaves food acquisition to modules that gather their own travel food', () => {
        const sustain = { foods: ['Cake'], eatBelowHp: 1 };
        expect(questPreparationRequest(moduleFor('waterfall', { sustain }), 'Lobster', 'notStarted')?.food).toBeUndefined();
        expect(questPreparationRequest(moduleFor('desertrescue', { sustain }), null, 'notStarted')?.food).toBeUndefined();
    });

    test('prepares ordinary required goods while leaving unique quest keys to their stages', () => {
        const module = moduleFor('cook');
        module.record = { ...module.record, items: [
            { name: 'Hammer', qty: 1, kind: 'mustHave' },
            { name: 'Ghostspeak amulet', qty: 1, kind: 'mustHave' }
        ] };
        expect(questPreparationRequest(module, null, 'notStarted')?.items).toEqual([{ item: 'Hammer', count: 1 }]);
        expect(questPreparationRequest(module, null, 'inProgress')?.items).toBeUndefined();
    });

    test.each(['upass', 'regicide', 'ikov', 'legends', 'eadgar', 'tbwt', 'itwatchtower', 'desertrescue', 'hero', 'elemental_workshop', 'blackarmgang'])(
        '%s selects the strongest food that can fill its trip', id => {
            const module = moduleFor(id, { food: 8 });
            const bank = stock([['manta ray', 1], ['shark', 40], ['lobster', 900]]);
            expect(questPreparationRequest(module, 'Lobster', 'notStarted', bank)?.food?.item).toBe('Shark');
            bank.set('manta ray', 30);
            expect(questPreparationRequest(module, 'Lobster', 'notStarted', bank)?.food?.item).toBe('Manta ray');
        }
    );

    test('keeps the redberry pie for Thurgo and gathers the shortfall of a stocked fish', () => {
        const bank = stock([['redberry pie', 10], ['swordfish', 5]]);
        expect(questPreparationRequest(moduleFor('squire'), 'Redberry pie', 'notStarted', bank)?.food).toEqual({ item: 'Swordfish', count: 8 });
    });

    test('prepares ten bronze arrows for the Underground Pass bridge', () => {
        expect(questPreparationRequest(moduleFor('upass'), 'Lobster', 'notStarted')?.items)
            .toContainEqual({ item: 'Bronze arrow', count: 10 });
    });

    test('Underground Pass can buy the bucket only after budgeting for the ropes and missing bow', () => {
        const bank = stock([['coins', 224], ['tinderbox', 1], ['bronze arrow', 10]]);
        const items = () => questPreparationRequest(moduleFor('upass'), null, 'notStarted', bank)?.items;
        expect(items()).toContainEqual({ item: 'Bucket', count: 1 });
        bank.set('coins', 225);
        expect(items()).not.toContainEqual({ item: 'Bucket', count: 1 });
    });

    test('a mixed Underground Pass kit covers the trip without acquiring more fish', () => {
        const bank = stock([['shark', 3], ['swordfish', 5]]);
        const request = questPreparationRequest(moduleFor('upass'), 'Lobster', 'inProgress', bank);
        expect(request?.food).toEqual({ item: 'Shark', count: 3 });
        expect(request?.items).toContainEqual({ item: 'Swordfish', count: 5 });
    });

    test('keeps the original crossing foods as acquisition defaults for an empty bank', () => {
        expect(questPreparationRequest(moduleFor('upass'), 'Trout', 'notStarted')?.food).toEqual({ item: 'Lobster', count: 8 });
        expect(questPreparationRequest(moduleFor('regicide'), 'Trout', 'notStarted')?.food).toEqual({ item: 'Shark', count: 8 });
    });

    test('does not gather spent ingredients or source-only skills when resuming', () => {
        const request = questPreparationRequest(moduleFor('regicide'), 'Trout', 'inProgress');
        expect(request?.items).toBeUndefined();
        expect(request?.skills).not.toContainEqual({ skill: 'mining', level: 30 });
        expect(request?.food).toEqual({ item: 'Shark', count: 8 });
    });

    test('banked iron bars avoid training the Knight sword sourcing skills', () => {
        const empty = questPreparationRequest(moduleFor('squire'), null, 'notStarted');
        const supplied = questPreparationRequest(moduleFor('squire'), null, 'notStarted', stock([['iron bar', 2]]));
        expect(empty?.skills).toContainEqual({ skill: 'mining', level: 15 });
        expect(empty?.skills).toContainEqual({ skill: 'smithing', level: 15 });
        expect(supplied?.skills).toContainEqual({ skill: 'mining', level: 10 });
        expect(supplied?.skills?.some(req => req.skill === 'smithing')).toBe(false);
    });

    test('raw fish skip catching skill requirements while still requiring cooking', () => {
        const supplied = stock([['raw swordfish', 1], ['bass', 1], ['tuna', 1], ['salmon', 1], ['shrimps', 1]]);
        const request = questPreparationRequest(moduleFor('crest'), 'Tuna', 'notStarted', supplied);
        expect(request?.skills?.some(req => req.skill === 'fishing')).toBe(false);
        expect(request?.skills).toContainEqual({ skill: 'cooking', level: 45 });
        expect(request?.food?.item).not.toBe('Tuna');
    });

    test('banked bow intermediates avoid unnecessary woodcutting and crafting training', () => {
        const request = questPreparationRequest(moduleFor('ikov'), 'Trout', 'notStarted', stock([['yew logs', 1], ['bow string', 1]]));
        expect(request?.skills).toContainEqual({ skill: 'fletching', level: 65 });
        expect(request?.skills?.some(req => req.skill === 'woodcutting' || req.skill === 'crafting')).toBe(false);
        expect(questPreparationRequest(moduleFor('ikov'), 'Trout', 'notStarted', stock([['yew shortbow', 1]]))?.skills)
            .toEqual([{ skill: 'thieving', level: 42 }, { skill: 'ranged', level: 40 }]);
    });

    test('uses a banked magic shortbow and only trains the Ranged level needed to wield it', () => {
        const names = stock([['magic shortbow', 1]]);
        const request = (ids: number[]) => questPreparationRequest(moduleFor('ikov'), null, 'notStarted', names,
            new Map(ids.map(id => [id, 1])))?.skills;
        expect(request([861])).toEqual([{ skill: 'thieving', level: 42 }, { skill: 'ranged', level: 50 }]);
        expect(request([861, 855])).toEqual([{ skill: 'thieving', level: 42 }, { skill: 'ranged', level: 40 }]);
        expect(request([72])).toContainEqual({ skill: 'fletching', level: 65 });
        for (const [stage, ranged] of [[30, 50], [40, 40]]) {
            const resumed = questPreparationRequest(moduleFor('ikov'), null, 'inProgress', names, new Map([[861, 1]]),
                { stage, flags: new Set() });
            expect(resumed?.skills).toContainEqual({ skill: 'ranged', level: ranged });
        }
    });

    test('distinguishes unstrung and strung bows with the same display name', () => {
        const names = stock([['yew shortbow', 1], ['bow string', 1]]);
        const unfinished = questPreparationRequest(moduleFor('ikov'), null, 'notStarted', names, new Map([[68, 1]]));
        expect(unfinished?.skills).toContainEqual({ skill: 'fletching', level: 65 });
        expect(unfinished?.skills?.some(req => req.skill === 'woodcutting')).toBe(false);
        const ready = questPreparationRequest(moduleFor('ikov'), null, 'notStarted', names, new Map([[857, 1]]));
        expect(ready?.skills?.some(req => req.skill === 'fletching')).toBe(false);
    });

    test('banked steel bars avoid mining training for Dragon Slayer nails', () => {
        const request = questPreparationRequest(moduleFor('dragon'), null, 'notStarted', stock([['steel bar', 6], ['unfired bowl', 1]]));
        expect(request?.skills).toContainEqual({ skill: 'smithing', level: 34 });
        expect(request?.skills?.some(req => req.skill === 'mining' || req.skill === 'crafting')).toBe(false);
    });

    test('preserves explicit optional prayer strategy while preparing declared protection elsewhere', () => {
        const pray = { protect: 'melee' as const, potions: 2 };
        expect(questPreparationRequest(moduleFor('troll', { pray: { ...pray, optional: true } }), 'Trout', 'notStarted')?.skills?.some(req => req.skill === 'prayer')).toBe(false);
        expect(questPreparationRequest(moduleFor('ball', { pray }), 'Trout', 'notStarted')?.skills)
            .toContainEqual({ skill: 'prayer', level: 43 });
    });

    test('requests ordinary bank-only tools without trying to acquire unique quest items', () => {
        const request = questPreparationRequest(moduleFor('elemental_workshop'), 'Trout', 'notStarted');
        expect(request?.items).toContainEqual({ item: 'Hammer', count: 1 });
        expect(request?.items).toContainEqual({ item: 'Thread', count: 1 });
        expect(request?.items?.some(item => item.item === 'Battered key')).toBe(false);
    });

    test('prepares the lava eel chain only through its outstanding steps', () => {
        const missing = questPreparationRequest(moduleFor('hero'), null, 'notStarted');
        expect(missing?.skills).toContainEqual({ skill: 'fishing', level: 53 });
        expect(missing?.skills).toContainEqual({ skill: 'herblore', level: 25 });
        const raw = questPreparationRequest(moduleFor('hero'), null, 'notStarted', stock([['raw lava eel', 1], ['ice gloves', 1]]));
        expect(raw?.skills).toEqual([{ skill: 'cooking', level: 53 }]);
        const rod = questPreparationRequest(moduleFor('hero'), null, 'notStarted', stock([['oily fishing rod', 1]]));
        expect(rod?.skills?.some(req => req.skill === 'herblore')).toBe(false);
    });
});

test('Tourist Trap prepares eight configured rations before entering the desert', () => {
    expect(questPreparationRequest(moduleFor('desertrescue'), 'Cake', 'notStarted')?.food).toEqual({ item: 'Cake', count: 8 });
});

test('Tourist Trap resumes through its own safe supply routes instead of generic preparation banking', () => {
    expect(questPreparationRequest(moduleFor('desertrescue'), 'Cake', 'inProgress')).toBeNull();
});

test('Tai Bwo Wannai Trio prepares enough three-dose bottles for Tamayu, including on resume', () => {
    for (const status of ['notStarted', 'inProgress'] as const) {
        const request = questPreparationRequest(moduleFor('tbwt'), null, status);
        expect(request?.items).toContainEqual({ item: 'Agility potion(3)', count: 2 });
        expect(request?.items?.some(item => item.item === 'Agility potion(4)')).toBe(false);
    }
    const partial = questPreparationRequest(moduleFor('tbwt'), null, 'inProgress', stock([['agility potion(2)', 1]]));
    expect(partial?.items).toEqual([{ item: 'Agility potion(3)', count: 1 }]);
    const three = questPreparationRequest(moduleFor('tbwt'), null, 'inProgress', stock([['agility potion(3)', 1]]));
    expect(three?.items).toEqual([{ item: 'Agility potion(3)', count: 2 }]);
    const mixed = questPreparationRequest(moduleFor('tbwt'), null, 'inProgress', stock([['agility potion(3)', 1], ['agility potion(1)', 1]]));
    expect(mixed?.items).toBeUndefined();
});

test('Tai Bwo Wannai Trio does not replace potions already delivered to Tamayu', () => {
    for (const progress of [{ stage: 3, flags: new Set(['agility']) }, { stage: 4, flags: new Set<string>() }]) {
        expect(questPreparationRequest(moduleFor('tbwt'), null, 'inProgress', new Map(), undefined, progress)?.items).toBeUndefined();
    }
});

test('Arrav does not send a joined gang member away for combat food during handoffs', () => {
    const quest = moduleFor('blackarmgang');
    const request = (stage: number) => questPreparationRequest(quest, null, 'inProgress', new Map(), undefined, { stage, flags: new Set() });
    for (const stage of [8, 22]) expect(request(stage)?.food?.count).toBe(8);
    for (const stage of [9, 23]) expect(request(stage)?.food).toBeUndefined();
});
