import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { cashDecision, cashSaleItem, emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import { dragonArmourTrip as trip } from '#/bot/runtime/WorldSwitch.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import { Game } from '#/bot/api/game/Game.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { RecoveryHints } from '#/bot/runtime/RecoveryHints.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';

afterEach(() => { mock.restore(); RecoveryHints.clear(); });

function setup(level: number) {
    const bot = new AccountLeveler();
    const s: LevelerSnapshot & { bankStock: Record<string, number> } = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 30])), stock: { coins: 99999, knife: 1, 'mithril axe': 1 }, bankStock: { coins: 99999 },
        bankReady: true, quests: {}, supplierOnly: true, seersWorld: false, target: 30, wilderness: false, now: 1000 };
    s.levels.thieving = level;
    bot['snapshot'] = () => s;
    bot.bindLog(() => {});
    let saved = '{}';
    bot['storage'] = () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } });
    spyOn(Game, 'myName').mockReturnValue('test');
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Bank, 'isOpen').mockReturnValue(true);
    spyOn(Bank, 'close').mockResolvedValue(true);
    spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    spyOn(BotHost, 'addFrameListener').mockReturnValue(() => {});
    spyOn(Date, 'now').mockImplementation(() => s.now);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(ScriptRegistry, 'get').mockImplementation(name => ({ name, description: '', create: () => bot }));
    const port = bot['supplies'];
    spyOn(port, 'bank').mockResolvedValue(true);
    spyOn(port, 'deposit').mockResolvedValue();
    spyOn(port, 'equipment').mockReturnValue([]);
    spyOn(port, 'closeBank').mockResolvedValue(true);
    spyOn(port, 'walk').mockResolvedValue(true);
    const start = spyOn(bot['activity'], 'start').mockResolvedValue();
    return { bot, s, start, saved: () => JSON.parse(saved), seed: (value: object) => { saved = JSON.stringify(value); } };
}

test.each([
    { skill: 'mining', level: 70, item: 'Adamantite ore', script: 'Miner' },
    { skill: 'woodcutting', level: 75, item: 'Magic logs', script: 'Woodcutter' }
])('collects the highest accessible resource at $skill $level', ({ skill, level, item, script }) => {
    const { s } = setup(99);
    Object.assign(s.stock, { shark: 12, harpoon: 1, 'rune axe': 1, 'rune pickaxe': 1 });
    s.levels.fishing = 99;
    const memory = emptyMemory();
    for (const item of ["Red spiders' eggs", 'Snape grass']) memory.cooldowns['sell-seers-surplus:' + item.toLowerCase()] = s.now + 60000;
    s.levels[skill] = level;
    expect(cashDecision(s, memory)).toMatchObject({ kind: 'activity', plan: { script, output: { item, count: 1000 } } });
});

test('sells only banked resource lots on W1 and backs off a failed sale', async () => {
    const { s, bot } = setup(55);
    Object.assign(s.bankStock, { 'rune platebody': 1200, 'raw shark': 12000, 'raw lobster': 5000, 'ranarr weed': 999 });
    s.stock['ranarr weed'] = 1000;
    const memory = bot['session'].memory;
    expect(cashSaleItem(s, memory)).toBeUndefined();
    s.bankStock['ranarr weed'] = 2500;
    const visit = spyOn(trip, 'visit').mockReturnValue(true);
    const start = bot['startPlannedActivity'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    s.seersWorld = true;
    spyOn(trip, 'status').mockReturnValue('shopping');
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ script: 'MarketSeller', settings: { supplierOnly: true, item: 'Ranarr weed', quantity: 1000 } }), s);
    memory.cooldowns['sell-seers-surplus:ranarr weed'] = s.now + 60000;
    const home = spyOn(trip, 'returnHome').mockReturnValue(true);
    await bot['selectAndStart']();
    expect(home).toHaveBeenCalledWith(true);
});

test('chooses accessible secondaries over fishing or mining during cash recovery', () => {
    const { s } = setup(55);
    s.levels.mining = s.levels.fishing = 99;
    Object.assign(s.stock, { harpoon: 1, 'rune pickaxe': 1, shark: 12 });
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'HerbloreSecondaries',
        settings: { secondary: 'Snape grass' } } });
});

test('uses equipped herb hunters and collects their rune drops', () => {
    const { s } = setup(55);
    Object.assign(s.stock, { lobster: 70, 'rune scimitar': 1, 'iron scimitar': 1, 'iron chainbody': 1, 'iron platelegs': 1 });
    s.levels.attack = s.levels.defence = s.levels.strength = s.levels.hitpoints = 70;
    s.bankStock['#199'] = 990;
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'AutoFighter',
        output: { item: 'Herb', id: 199, count: 1000 }, settings: { loot: expect.arrayContaining(['Herb', 'Nature rune']) } } });
});

test('hunts arrow drops to finish a banked lot without fletching supplies', () => {
    const { s } = setup(55);
    Object.assign(s.stock, { lobster: 70, 'rune scimitar': 1, 'iron chainbody': 1, 'iron platelegs': 1 });
    s.levels.attack = s.levels.defence = s.levels.strength = s.levels.hitpoints = 50;
    s.bankStock['steel arrow'] = 1950;
    expect(cashDecision(s, emptyMemory(), () => 0)).toMatchObject({ plan: { script: 'AutoFighter',
        output: { item: 'Steel arrow', count: 2001 }, settings: { target: 'Guard', loot: expect.arrayContaining(['Steel arrow']) } } });
});

test.each([
    { item: 'Air rune', script: 'RuneCrafter', materials: { 'air talisman': 1, 'rune essence': 500 } },
    { item: 'Rune arrow', script: 'BankFletcher', materials: { 'rune arrowtips': 1001, 'headless arrow': 1001 } }
])('builds and sells a $item lot above the reserve', ({ item, script, materials }) => {
    const { s } = setup(55);
    s.quests['Rune Mysteries Quest'] = true;
    s.levels.fletching = 75;
    const key = item.toLowerCase();
    Object.assign(s.stock, materials);
    s.stock[key] = s.bankStock[key] = 1000;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script, output: { item, count: 2001 } } });
    s.bankStock[key] = 2000;
    expect(cashSaleItem(s, emptyMemory())).toBeUndefined();
    s.seersWorld = true;
    s.bankStock[key]++;
    expect(cashDecision(s, emptyMemory())).toMatchObject({ plan: { script: 'MarketSeller', settings: { item, quantity: 1000 } } });
});

test('a broke account without equipment can collect feathers', () => {
    const { s } = setup(1);
    s.stock = s.bankStock = { coins: 0 };
    expect(cashDecision(s, emptyMemory())).toMatchObject({ kind: 'activity', plan: { output: { item: 'Feather' } } });
});

test.each([100000, 2343357])('a funded account skips cash thieving at %i even after a watchdog restart', async balance => {
    const { bot, s, start } = setup(55);
    s.bankStock.coins = s.stock.coins = balance;
    RecoveryHints.pendingRecovery = true;
    const normalPlan = mock(async () => {});
    bot['enactDecision'] = normalPlan;
    try {
        await bot.onStart();
        await bot.loop();
        s.now += 11 * 60000;
        await bot.loop();
        expect(normalPlan).toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('low bank starts a refill immediately and the saved refill continues above 100k after reconnect', async () => {
    const first = setup(55);
    first.seed({ objective: 'smithing' });
    first.s.stock.coins = 200000;
    first.bot['load']();
    const firstPlan = first.bot['startPlannedActivity'] = mock(async () => {});
    await first.bot['selectAndStart']();
    expect(firstPlan).toHaveBeenCalledWith(expect.objectContaining({ objective: 'economy' }), first.s);
    expect(first.saved().cashRecovery.resume).toBe('smithing');
    mock.restore();
    const { bot, s, seed, saved } = setup(55);
    seed({ objective: 'thieving', thievingRecovery: first.saved().cashRecovery });
    bot['load']();
    s.bankStock.coins = s.stock.coins = 500000;
    const start = bot['startPlannedActivity'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledTimes(1);
    s.stock.coins = 1000000;
    await bot['selectAndStart']();
    expect(start).toHaveBeenCalledTimes(1);
    expect(bot['cashRecovery']?.resume).toBe('smithing');
    s.bankStock.coins = 1000000;
    bot['enactDecision'] = mock(async () => {});
    await bot['selectAndStart']();
    expect(saved().cashRecovery).toBeUndefined();
    expect(saved().objective).toBe('smithing');
});

test('legacy knight earnings are discarded and the original objective resumes on a funded bank', async () => {
    const { bot, s, seed, start, saved } = setup(55);
    seed({ objective: 'thieving', thievingRecovery: { coins: 137750, resume: 'smithing' } });
    s.bankStock.coins = s.stock.coins = 2343357;
    bot['enactDecision'] = mock(async () => {});
    try {
        await bot.onStart();
        await bot.loop();
        expect(saved().cashRecovery).toBeFalsy();
        expect(saved().objective).toBe('smithing');
        expect(start).not.toHaveBeenCalled();
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('an activity that observes a low bank returns to refill and preserves its objective', async () => {
    const { bot, s, saved } = setup(55);
    spyOn(Bank, 'ready').mockReturnValue(true);
    s.stock.coins = 250000;
    const plan = { id: 'test-logs', script: 'Woodcutter', label: 'Chop logs', objective: 'woodcutting', settings: {}, needs: [] };
    bot['session'].start(plan, s.now);
    bot['phase'] = 'train';
    await bot.loop();
    expect(saved().cashRecovery?.resume).toBe('woodcutting');
    expect(String(bot['phase'])).toBe('bank');
});

test('regular thieving finishes at the skill target on a funded account', () => {
    const { bot, s } = setup(29);
    s.stock.coins = s.bankStock.coins = 100000;
    const plan = { id: 'thieve', script: 'ArdyThiever', label: 'Pickpocket Warrior woman', objective: 'thieving', settings: {}, needs: [] };
    expect(bot['reached'](plan, s)).toBe(false);
    s.levels.thieving = s.target;
    expect(bot['reached'](plan, s)).toBe(true);
});
