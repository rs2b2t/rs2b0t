import { afterEach, expect, spyOn, test } from 'bun:test';
import { Bank } from '#/bot/api/bank/Bank.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { renderControl } from '#/bot/panel/paramControls.js';
import { SettingsStore } from '#/bot/runtime/Settings.js';
import GreenDragon, { SETTINGS as green } from '#/bot/scripts/JiveDragons/wildernessHunt.js';
import { SETTINGS as dragons } from '#/bot/scripts/JiveDragons/JiveDragons.js';
import { siteFor } from '#/bot/scripts/JiveDragons/sites.js';
import { food, restoreSafety, safetyScenario, shield } from './JiveDragons/safety.fixture.js';

afterEach(restoreSafety);

for (const [name, schema] of [['GreenDragon', green], ['JiveDragons', dragons]] as const) {
    test(`${name} defaults to best food and preserves saved choices in the dropdown`, () => {
        const def = schema.food!;
        expect(def.options?.[0]).toBe('Best available food');
        expect(def.default).toBe('Best available food');
        const saved = spyOn(SettingsStore, 'saved');
        for (const choice of ['', 'Lobster', 'Curry']) {
            saved.mockReturnValue(choice);
            expect(SettingsStore.resolve(name, { food: def }).food).toBe(choice);
            const control = renderControl(def, choice, () => {}, { disabled: false });
            expect(control.querySelector('select')?.value).toBe(choice);
        }
    });
}

test('restocks combine carried and banked food, then pick again when stock changes', async () => {
    const { bot, state, task } = await safetyScenario('dragons', {
        site: 'heroes-blue', combatStyle: 'melee', weapon: 'Rune scimitar',
        foodWithdraw: 3, usePotions: false, leaveVia: 'walk'
    });
    const trip = task('BankRun');
    state.tile = siteFor('heroes-blue').bank;
    state.worn = [shield(), { ...food('Rune scimitar', 1333), slot: 3 }];
    state.pack = [food('Swordfish', 373), { ...food('Shark', 386), noted: true, count: 500 }];
    state.bank = [food('Shark', 385), food('Swordfish', 373), food('Swordfish', 373), ...Array.from({ length: 4 }, () => food())];
    await trip.execute();
    expect(state.pack.filter(i => i.name === 'Swordfish')).toHaveLength(3);
    state.pack = [];
    state.bank = [food('Swordfish', 373), food('Shark', 385), food('Shark', 385)];
    await trip.execute();
    expect(state.pack.filter(i => i.name === 'Shark')).toHaveLength(2);
    state.hp = 80;
    expect(bot.needEat()).toBe(false);
    state.hp = 79;
    expect(bot.needEat()).toBe(true);
});

test('short stock compares remaining bites and withdraws partial food', async () => {
    const { state, task } = await safetyScenario('dragons', {
        site: 'heroes-blue', combatStyle: 'melee', weapon: 'Rune scimitar',
        foodWithdraw: 5, usePotions: false, leaveVia: 'walk'
    });
    state.tile = siteFor('heroes-blue').bank;
    state.worn = [shield(), { ...food('Rune scimitar', 1333), slot: 3 }];
    state.pack = [];
    state.bank = [food('Shark', 385), food('Pineapple pizza', 2301), food('1/2 pineapple pizza', 2303), food('Swordfish', 373), food('Swordfish', 373)];
    await task('BankRun').execute();
    expect(state.pack.map(i => i.name)).toEqual(['Pineapple pizza', '1/2 pineapple pizza']);
});

test('healing at the booth repacks from the remaining stock', async () => {
    const { state, task, interact } = await safetyScenario('dragons', {
        site: 'heroes-blue', combatStyle: 'melee', weapon: 'Rune scimitar',
        foodWithdraw: 2, usePotions: false, leaveVia: 'walk'
    });
    state.tile = siteFor('heroes-blue').bank;
    state.worn = [shield(), { ...food('Rune scimitar', 1333), slot: 3 }];
    state.pack = [];
    state.bank = [food('Shark', 385), { ...food('Shark', 385), slot: 1 }, food(), food()];
    state.hp = 45;
    interact.mockImplementation(function(this: InvItem, op) {
        if (op !== 'Eat') return false;
        state.pack = state.pack.filter(i => i.id !== this.id || i.slot !== this.slot);
        state.hp += 20;
        return true;
    });
    await task('BankRun').execute();
    expect(state.pack.map(i => i.name)).toEqual(['Lobster', 'Lobster']);
});

test('the Wilderness hunter starts with its carried food and eats the edible slot', async () => {
    const shark = { name: 'Shark', id: 385, count: 1, slot: 1, ops: ['Eat'], comId: 3214 };
    spyOn(reader, 'inventory').mockReturnValue([{ ...shark, id: 386, noted: true, count: 100, slot: 0 }, shark]);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(true);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(Skills, 'level').mockReturnValue(99);
    spyOn(Skills, 'effective').mockReturnValue(60);
    let eaten = -1;
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        if (op === 'Eat') eaten = this.id;
        return true;
    });
    const bot = new GreenDragon();
    bot.bindLog(() => {});
    await bot.onStart();
    const eat = bot['tasks'].find(task => Reflect.get(task, 'name') === 'Eat')!;
    expect(await eat.validate()).toBe(true);
    await eat.execute();
    expect(eaten).toBe(385);
});

test('banking converts the last food certificates into available food', async () => {
    const { state, task } = await safetyScenario('dragons', {
        site: 'heroes-blue', combatStyle: 'melee', weapon: 'Rune scimitar',
        foodWithdraw: 2, usePotions: false, leaveVia: 'walk'
    });
    state.tile = siteFor('heroes-blue').bank;
    state.worn = [shield(), { ...food('Rune scimitar', 1333), slot: 3 }];
    state.pack = [{ ...food('Shark', 386), noted: true, count: 2 }];
    state.bank = [shield()];
    spyOn(Bank, 'depositAllMatching').mockImplementation(async predicate => {
        for (const item of state.pack.filter(i => i.noted && predicate(i.name!, i.id))) {
            state.pack = state.pack.filter(i => i !== item);
            state.bank.push(food('Shark', 385), food('Shark', 385));
        }
    });
    await task('BankRun').execute();
    expect(state.pack.map(i => i.id)).toEqual([385, 385]);
});
