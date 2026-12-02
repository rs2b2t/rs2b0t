import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import { recoveryPlan } from '#/bot/scripts/AccountLeveler/thievingRecovery.js';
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
    const s = { levels: Object.fromEntries(enabledSkills.map(skill => [skill, 30])), stock: { coins: 99999 }, bankStock: { coins: 99999 },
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
    { level: 1, target: 'Man' }, { level: 10, target: 'Farmer' }, { level: 25, target: 'Warrior woman' },
    { level: 40, target: 'Guard' }, { level: 55, target: 'Knight of Ardougne' }, { level: 80, target: 'Knight of Ardougne' }
])(
    'watchdog recovery starts ArdyThiever on the level $level target $target', async ({ level, target }) => {
        const { bot, start } = setup(level);
        RecoveryHints.pendingRecovery = true;
        try {
            await bot.onStart();
            await bot.loop();
            expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: 'ArdyThiever' }), expect.objectContaining({ thieveTarget: target, solveClues: false }));
        } finally { bot.onStop(); bot.disposeSubscriptions(); }
    }
);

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

test('knight recovery starts at the Ardougne market with an empty food bank', () => {
    const { s } = setup(55);
    const plan = recoveryPlan({ ...s, stock: {} }, 0);
    expect(plan).toMatchObject({ script: 'ArdyThiever', needs: [], settings: { thieveTarget: 'Knight of Ardougne' },
        travel: { x: 2661, z: 3306, level: 0 } });
});

test('low bank starts a refill immediately and the saved refill continues above 100k after reconnect', async () => {
    const first = setup(55);
    first.seed({ objective: 'smithing' });
    first.s.stock.coins = 200000;
    try {
        await first.bot.onStart();
        await first.bot.loop();
        expect(first.start).toHaveBeenCalled();
        expect(first.saved().thievingRecovery?.resume).toBe('smithing');
    } finally { first.bot.onStop(); first.bot.disposeSubscriptions(); }
    mock.restore();
    const { bot, s, seed, start, saved } = setup(55);
    seed(first.saved());
    s.bankStock.coins = s.stock.coins = 500000;
    try {
        await bot.onStart();
        await bot.loop();
        expect(start).toHaveBeenCalled();
        s.stock.coins = 1000000;
        await bot.loop();
        expect(bot['phase']).toBe('bank');
        spyOn(bot['supplies'], 'deposit').mockImplementation(async () => { s.stock.coins = s.bankStock.coins; });
        const priorStarts = start.mock.calls.length;
        await bot.loop();
        expect(start).toHaveBeenCalledTimes(priorStarts);
        expect(saved().thievingRecovery).toBeTruthy();
        s.stock.coins = s.bankStock.coins = 1000000;
        bot['enactDecision'] = mock(async () => {});
        await bot.loop();
        expect(saved().thievingRecovery).toBeFalsy();
        expect(saved().objective).toBe('smithing');
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('legacy knight earnings are discarded and the original objective resumes on a funded bank', async () => {
    const { bot, s, seed, start, saved } = setup(55);
    seed({ objective: 'thieving', thievingRecovery: { coins: 137750, resume: 'smithing' } });
    s.bankStock.coins = s.stock.coins = 2343357;
    bot['enactDecision'] = mock(async () => {});
    try {
        await bot.onStart();
        await bot.loop();
        expect(saved().thievingRecovery).toBeFalsy();
        expect(saved().objective).toBe('smithing');
        expect(start).not.toHaveBeenCalled();
    } finally { bot.onStop(); bot.disposeSubscriptions(); }
});

test('an activity that observes a low bank returns to refill and preserves its objective', async () => {
    const { bot, s, saved } = setup(55);
    spyOn(Bank, 'ready').mockReturnValue(true);
    s.stock.coins = 250000;
    const plan = { id: 'test-logs', script: 'Woodcutter', label: 'Chop logs', objective: 'woodcutting', settings: {}, needs: [] };
    bot['session'].start(plan, s.now, () => 0);
    bot['phase'] = 'train';
    await bot.loop();
    expect(saved().thievingRecovery?.resume).toBe('woodcutting');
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
