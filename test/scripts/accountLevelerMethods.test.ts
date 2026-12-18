import { expect, test } from 'bun:test';
import { methodFor, producer } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

const snapshot = (level = 40): LevelerSnapshot => ({ levels: Object.fromEntries(enabledSkills.map(s => [s, level])), stock: { coins: 100000 }, bankReady: true, quests: { 'Druidic Ritual': true, 'Rune Mysteries Quest': true }, target: 40, wilderness: true, now: 1 });
const method = (s: LevelerSnapshot, skill: string) => methodFor(s, skill, emptyMemory(), () => 0)!;
const supply = (s: LevelerSnapshot, item: string) => producer(s, 'smithing', { item, count: 28 }, emptyMemory(), () => 0)!;

test('mining stays on copper/tin through 29 then uses iron at 30', () => {
    const s = snapshot();
    for (const level of [1, 15, 29, 30, 40]) {
        s.levels.mining = level;
        expect(method(s, 'mining').settings.rocks).toEqual([level < 30 ? 'Copper' : 'Iron']);
    }
    s.levels.mining = 29; s.stock['copper ore'] = 28;
    expect(method(s, 'mining').settings.rocks).toEqual(['Tin']);
});

test('woodcutting progresses at 15 and 30 but log dependencies retain their tree type', () => {
    const s = snapshot();
    for (const [level, tree] of [[1, 'Tree'], [14, 'Tree'], [15, 'Oak'], [29, 'Oak'], [30, 'Willow'], [40, 'Willow']] as const) {
        s.levels.woodcutting = level;
        expect(method(s, 'woodcutting').settings.treeName).toBe(tree);
    }
    expect(supply(s, 'Logs').settings.treeName).toBe('Tree');
    expect(supply(s, 'Oak logs').settings.treeName).toBe('Oak');
    expect(supply(s, 'Tin ore').settings.rocks).toEqual(['Tin']);
});

test('firemaking and fletching recipes advance only when their material can be sourced', () => {
    const s = snapshot();
    expect(method(s, 'firemaking').settings.logType).toBe('Willow logs');
    expect(method(s, 'fletching').settings.material).toBe('Willow logs');
    s.levels.woodcutting = 1;
    expect(method(s, 'firemaking').settings.logType).toBe('Logs');
    expect(method(s, 'fletching').settings.material).toBe('Logs');
    s.stock['oak logs'] = 28;
    expect(method(s, 'fletching').settings.material).toBe('Oak logs');
});

test('fletching chooses shafts, shortbows, then longbows at their actual recipe levels', () => {
    const s = snapshot();
    for (const [level, wood, product] of [[1, 'Logs', 'Arrow shafts'], [5, 'Logs', 'Short bow'], [10, 'Logs', 'Long bow'], [20, 'Oak logs', 'Short bow'], [25, 'Oak logs', 'Long bow'], [35, 'Willow logs', 'Short bow'], [40, 'Willow logs', 'Long bow']] as const) {
        s.levels.fletching = level;
        expect(method(s, 'fletching').settings).toMatchObject({ material: wood, product });
    }
});

test('fishing can fall back to a net below 40 but never stays on nets after 40 for training', () => {
    const s = snapshot(); s.levels.fishing = 25; s.stock = { 'small fishing net': 1, coins: 200 };
    expect(method(s, 'fishing').settings.fishMethod).toBe('Small net — shrimp/anchovy');
    s.levels.fishing = 40;
    Object.assign(s.stock, { 'fly fishing rod': 1, feather: 200 });
    expect(method(s, 'fishing').settings.fishMethod).toBe('Fly fishing — trout/salmon');
});

test('Fishing 76 prefers sharks with an empty food bank and falls back to lobsters without a harpoon', () => {
    const s = snapshot(76);
    s.stock = { coins: 200, 'lobster pot': 1, harpoon: 1 };
    expect(method(s, 'fishing').settings.fishMethod).toBe('Harpoon — sharks');
    delete s.stock.harpoon;
    expect(method(s, 'fishing').settings.fishMethod).toBe('Lobster cage — lobster');
});

test('high-level cooking prefers lobster when it can source several raw fish', () => {
    const s = snapshot(76);
    s.levels.cooking = 45;
    expect(method(s, 'cooking').settings.fish).toBe('Raw lobster');
});

test('higher cooking uses banked salmon and can supply lobster without Karamja ferries', () => {
    const s = snapshot(); s.stock['raw salmon'] = 28; s.stock.shrimps = 24;
    expect(method(s, 'cooking').settings.fish).toBe('Raw salmon');
    expect(supply(s, 'Raw lobster').settings).toMatchObject({ fishMethod: 'Lobster cage — lobster', location: 'Catherby' });
    s.levels.cooking = 1;
    expect(method(s, 'cooking').settings.fish).toBe('Raw shrimps');
});

test('method milestones let the controller replan when the next useful method unlocks', () => {
    const s = snapshot(1);
    expect(method(s, 'woodcutting').prerequisiteLevels).toEqual({ woodcutting: 15 });
    expect(method(s, 'mining').prerequisiteLevels).toEqual({ mining: 6 });
    expect(method(s, 'fletching').prerequisiteLevels).toEqual({ fletching: 5 });
});

test('thieving replans when warrior women unlock at 25', () => {
    const s = snapshot(); s.levels.thieving = 24;
    expect(method(s, 'thieving').prerequisiteLevels).toEqual({ thieving: 25 });
});

test('magic upgrades spells and provisions every rune while respecting the shopping budget', () => {
    const s = snapshot(); s.stock.coins = 1000000;
    for (const [level, spell] of [[1, 'Wind Strike'], [5, 'Water Strike'], [13, 'Fire Strike'], [17, 'Wind Bolt'], [35, 'Fire Bolt']] as const) {
        s.levels.magic = level;
        const plan = method(s, 'magic');
        expect(plan.settings.spell).toBe(spell);
        expect(plan.needs.some(n => n.item === (level >= 17 ? 'Chaos rune' : 'Mind rune'))).toBe(true);
    }
    s.stock = { coins: 0, 'staff of air': 1, 'mind rune': 200, shrimps: 24 };
    expect(method(s, 'magic').settings.spell).toBe('Wind Strike');
});

test('crafting uses eligible gems, then jewellery, then hard leather as materials run out', () => {
    const s = snapshot(34);
    s.stock = { coins: 500, shark: 100, 'uncut ruby': 4, 'uncut diamond': 12, emerald: 2, 'gold bar': 6 };
    const cut = method(s, 'crafting');
    expect(cut.script).toBe('GemCutter');
    expect(cut.settings.gems).toEqual(['Ruby']);
    expect(cut.needs).toContainEqual({ item: 'Chisel', count: 1, carry: 1 });
    delete s.stock['uncut ruby'];
    const jewel = method(s, 'crafting');
    expect(jewel.script).toBe('JiveCrafting');
    expect(jewel.settings.product).toBe('Emerald amulet');
    expect(jewel.travel).toMatchObject({ x: 3269, z: 3167 });
    expect(jewel.needs.map(n => n.item)).toEqual(['Amulet mould', 'Gold bar', 'Emerald', 'Coins']);
    delete s.stock.emerald;
    expect(method(s, 'crafting').settings.product).toBe('Gold amulet');
    delete s.stock['gold bar'];
    expect(method(s, 'crafting').settings.leatherType).toBe('Hard leather');
});

test('flax training stops at the hardleather unlock even without hides in the bank', () => {
    const s = snapshot(27);
    expect(method(s, 'crafting')).toMatchObject({ script: 'FlaxAIO', prerequisiteLevels: { crafting: 28 } });
    s.levels.crafting = 28;
    expect(method(s, 'crafting').settings.leatherType).toBe('Hard leather');
    s.stock.leather = 26;
    expect(method(s, 'crafting').settings.leatherType).toBe('Leather');
});

test('crafting skips unavailable tools and uses banked hides at the hardleather unlock', () => {
    const s = snapshot(28);
    s.stock = { coins: 200, 'cowhide': 52, 'uncut sapphire': 3, 'gold bar': 2 };
    expect(method(s, 'crafting').settings.leatherType).toBe('Hard leather');
    s.levels.crafting = 27;
    expect(method(s, 'crafting').settings.leatherType).toBe('Leather');
    s.stock['ring mould'] = 1;
    expect(method(s, 'crafting').settings.product).toBe('Gold ring');
});

test('banked supplies unlock better smithing, crafting and herblore recipes', () => {
    const s = snapshot(); s.stock['iron bar'] = 28; s.stock.leather = 26;
    s.stock['ranarr weed'] = 14; s.stock['snape grass'] = 14;
    expect(method(s, 'smithing').settings).toMatchObject({ bar: 'Iron', product: 'Platebody' });
    expect(method(s, 'crafting').script).toBe('LeatherCrafter');
    expect(method(s, 'herblore').settings).toMatchObject({ herb: 'Ranarr weed', secondary: 'Snape grass' });
    s.stock['snape grass'] = 0;
    expect(method(s, 'herblore').settings.herb).toBe('Guam leaf');
});

test('thieving advances to Ardougne farmers at level 10 without banked food', () => {
    const s = snapshot(); s.levels.thieving = 9;
    expect(method(s, 'thieving').settings.thieveTarget).toBe('Man');
    s.levels.thieving = 10;
    expect(method(s, 'thieving').settings).toMatchObject({ thieveTarget: 'Farmer' });
});

test('unavailable fly supplies fall back to shrimp for cooking and combat food', () => {
    const s = snapshot(); s.levels.fishing = 30; s.levels.cooking = 25;
    s.unavailableItems = ['feather']; s.stock['small fishing net'] = 1;
    expect(method(s, 'cooking').settings.fish).toBe('Raw shrimps');
    expect(method(s, 'attack').food).toBe('Shrimps');
    s.stock['raw salmon'] = 28;
    expect(method(s, 'cooking').settings.fish).toBe('Raw salmon');
});

test('ranged bow upgrades leave enough money for a full ammo loadout', () => {
    const s = snapshot(); s.levels.ranged = 30; s.stock = { coins: 2300, shrimps: 24 };
    const plan = method(s, 'ranged');
    expect(plan.needs.find(n => n.item.endsWith('bow'))?.item).toBe('Shortbow');
});

test('owning high-level food does not permit cooking replacements below the recipe level', () => {
    const s = snapshot(); s.levels.cooking = 1; s.stock.lobster = 24;
    expect(method(s, 'attack').food).toBe('Lobster');
    expect(supply(s, 'Lobster')).toBeNull();
    s.levels.cooking = 40;
    expect(supply(s, 'Lobster').script).toBe('CookBot');
});
