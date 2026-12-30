import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import '#/bot/scripts/index.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { AgilityCourseBot, COURSE_OUT_OF_FOOD } from '#/bot/api/bot/AgilityCourseBot.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { agilityPlan, restCourse } from '#/bot/scripts/AccountLeveler/agility.js';
import { crowdKey, trainingArea } from '#/bot/scripts/AccountLeveler/crowding.js';
import { methodFor } from '#/bot/scripts/AccountLeveler/methods.js';
import { emptyMemory, enabledSkills, planNext, resolveActivity } from '#/bot/scripts/AccountLeveler/planner.js';
import { LevelerSession } from '#/bot/scripts/AccountLeveler/session.js';
import type { LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';

afterEach(() => mock.restore());

const NOW = 1_000_000;
const HOUR = 60 * 60_000;

const snapshot = (agility: number, change: Partial<LevelerSnapshot> = {}): LevelerSnapshot => ({
    levels: { ...Object.fromEntries(enabledSkills.map(skill => [skill, 40])), agility },
    questTraining: true, stock: { coins: 5000, lobster: 100 }, quests: {}, bankReady: true, target: 56, wilderness: false, now: NOW, ...change
});
const course = (s: LevelerSnapshot, memory = emptyMemory()) => methodFor(s, 'agility', memory, () => 0)!;

test.each([
    { level: 1, wilderness: false, barcrawlDone: false, script: 'GnomeCourse', until: 15 },
    { level: 34, wilderness: false, barcrawlDone: true, script: 'BrimhavenAgility', until: 35 },
    { level: 35, wilderness: false, barcrawlDone: false, script: 'BarbarianAgility', until: 56 },
    { level: 35, wilderness: false, barcrawlDone: true, script: 'BarbarianAgility', until: 56 },
    { level: 55, wilderness: false, barcrawlDone: true, script: 'BarbarianAgility', until: 56 },
    { level: 1, wilderness: true, barcrawlDone: false, script: 'GnomeCourse', until: 15 },
    { level: 15, wilderness: true, barcrawlDone: false, script: 'EdgevilleMonkeyBars', until: 52 },
    { level: 51, wilderness: true, barcrawlDone: true, script: 'EdgevilleMonkeyBars', until: 52 },
    { level: 52, wilderness: true, barcrawlDone: false, script: 'WildyAgility', until: 56 },
    { level: 52, wilderness: true, barcrawlDone: true, script: 'WildyAgility', until: 56 }
])('agility $level trains on $script until $until (Wilderness $wilderness, barcrawl $barcrawlDone)', ({ level, wilderness, barcrawlDone, script, until }) => {
    const s = snapshot(level, { wilderness, barcrawlDone });
    const plan = course(s);
    expect(plan.script).toBe(script);
    expect(plan.prerequisiteLevels?.agility ?? s.target).toBe(until);
    expect(!!plan.wilderness).toBe(wilderness && script !== 'GnomeCourse');
    expect(plan.needs).toContainEqual(expect.objectContaining({ item: 'Lobster', count: 24 }));
    expect(resolveActivity(s, plan, emptyMemory(), () => 0)).toMatchObject({ kind: 'activity', plan: { script } });

    const schema = ScriptRegistry.get(script)?.settingsSchema;
    for (const [key, value] of Object.entries(plan.settings)) {
        expect(schema?.[key], `${script}.${key}`).toBeDefined();
        if (schema?.[key].options?.length && !schema[key].optionsFrom) expect(schema[key].options).toContain(String(value));
    }
});

test('the barcrawl is done for the outpost course when the coins and the training left are worth it', () => {
    expect(course(snapshot(40, { stock: { coins: 815, lobster: 100 } })).script).toBe('BrimhavenAgility');
    expect(course(snapshot(40, { stock: { coins: 816, lobster: 100 } })).needs).toContainEqual({ item: 'Coins', count: 816, carry: 816 });
    expect(course(snapshot(40, { target: 42 })).script).toBe('BrimhavenAgility');
    expect(course(snapshot(1, { target: 36 })).prerequisiteLevels).toEqual({ agility: 15 });
});

test('a character past the outpost gate needs the fare and no more', () => {
    const plan = course(snapshot(40, { target: 42, barcrawlDone: true, stock: { coins: 200, lobster: 100 } }));
    expect(plan.script).toBe('BarbarianAgility');
    expect(plan.needs).toEqual([{ item: 'Lobster', count: 24, carry: 20 }, { item: 'Coins', count: 200, carry: 200 }]);
});

test('a barcrawl card in the bank comes along until the barcrawl is done', () => {
    const stock = { coins: 5000, lobster: 100, 'barcrawl card': 1 };
    const card = { item: 'Barcrawl card', count: 1, carry: 1 };
    expect(course(snapshot(40)).needs).not.toContainEqual(card);
    expect(course(snapshot(40, { stock })).needs).toContainEqual(card);
    expect(course(snapshot(40, { stock, barcrawlDone: true })).needs).not.toContainEqual(card);
});

test('a course that failed rests for an hour, then for the session, while the next best one is trained', () => {
    const memory = emptyMemory();
    const at = (now: number) => course(snapshot(54, { wilderness: true, now }), memory);
    const best = at(NOW);
    expect(best.script).toBe('WildyAgility');

    expect(restCourse(best, memory, NOW)).toBe(true);
    expect(at(NOW + 1)).toMatchObject({ script: 'EdgevilleMonkeyBars', prerequisiteLevels: { agility: 55 } });
    expect(at(NOW + HOUR).script).toBe('WildyAgility');

    expect(restCourse(best, memory, NOW + HOUR)).toBe(true);
    expect(at(NOW + 100 * HOUR).script).toBe('EdgevilleMonkeyBars');
});

test('a course that killed the character rests for the session at once', () => {
    const memory = emptyMemory();
    const s = snapshot(40);
    expect(restCourse(course(s), memory, NOW, true)).toBe(true);
    expect(course({ ...s, now: NOW + 100 * HOUR }, memory).script).toBe('BrimhavenAgility');
});

test('with every other course resting Brimhaven is still trained, and it never rests itself', () => {
    const memory = emptyMemory();
    const s = snapshot(54, { wilderness: true });
    const scripts: string[] = [];
    for (let i = 0; i < 4; i++) {
        const plan = course(s, memory);
        scripts.push(plan.script);
        expect(restCourse(plan, memory, NOW)).toBe(plan.script !== 'BrimhavenAgility');
    }
    expect(scripts).toEqual(['WildyAgility', 'EdgevilleMonkeyBars', 'BarbarianAgility', 'BrimhavenAgility']);
    expect(course(s, memory).script).toBe('BrimhavenAgility');
});

test('a crowded course is passed over for the next best one', () => {
    const memory = emptyMemory();
    const s = snapshot(40);
    memory.cooldowns[crowdKey(trainingArea(course(s))!.spot)] = NOW + 1;
    expect(course(s, memory).script).toBe('BrimhavenAgility');
    expect(course({ ...s, now: NOW + 1 }, memory).script).toBe('BarbarianAgility');
});

test('other plans are left to their own cooldowns', () => {
    const memory = emptyMemory();
    expect(restCourse({ ...agilityPlan(snapshot(1), 'agility', memory), id: 'goblins' }, memory, NOW)).toBe(false);
    expect(memory.cooldowns).toEqual({});
});

test('the leveler leaves a course after two failures and goes on with the next one', () => {
    const s = snapshot(40, { target: 60 });
    for (const skill of enabledSkills) if (skill !== 'agility') s.levels[skill] = 60;
    const session = new LevelerSession(emptyMemory());
    const next = () => {
        const decision = planNext(s, session.memory, () => 0);
        if (decision.kind !== 'activity') throw new Error(decision.kind);
        return decision.plan;
    };
    session.start(next(), NOW);
    expect(session.plan?.script).toBe('BarbarianAgility');
    expect(session.failure(NOW)).toBe('reset');
    expect(session.failure(NOW)).toBe('rotate');
    expect(session.memory.cooldowns).toEqual({ 'barbarian-course': NOW + HOUR });
    expect(next().script).toBe('BrimhavenAgility');
});

class Course extends AgilityCourseBot {
    override course = ['rope', 'wall'];
    protected override logResync(): void {}
}

function training(s: LevelerSnapshot) {
    const bot = new AccountLeveler();
    bot['snapshot'] = () => s;
    bot['eat'] = async () => {};
    bot['observe'] = () => {};
    spyOn(Game, 'sceneReady').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(null);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'myName').mockReturnValue(null);
    const work = spyOn(bot['activity'], 'loop').mockResolvedValue(undefined);
    const plan = course(s);
    bot['phase'] = 'train';
    bot['session'].start(plan, Date.now());
    return { bot, plan, work };
}

test.each(['a reached level', 'a crowd'])('%s ends a course between laps, not in the middle of one', async reason => {
    const s = snapshot(40, { target: 60 });
    const { bot, plan, work } = training(s);
    const child = new Course();
    child.bindLog(() => {});
    bot['activity'].child = child;
    child.advance();
    try {
        if (reason === 'a crowd') bot['crowdedPlan'] = plan;
        else s.levels.agility = 60;
        await bot.loop();
        expect(work).toHaveBeenCalledTimes(1);
        expect(bot['session'].plan).toBe(plan);
        child.advance();
        await bot.loop();
        expect(work).toHaveBeenCalledTimes(1);
        expect(bot['session'].plan).toBeNull();
        expect(bot['activity'].child).toBeNull();
    } finally { bot.onStop(); }
});

test('a course out of food is restocked and gone back to without counting as a failure', async () => {
    const { bot, plan } = training(snapshot(52, { wilderness: true, target: 60 }));
    try {
        bot['activity'].outcome = { kind: 'finished', reason: COURSE_OUT_OF_FOOD };
        await bot.loop();
        expect(String(bot['phase'])).toBe('bank');
        expect(bot['retry']).toBe(plan);
        expect(bot['session'].memory).toMatchObject({ objective: 'agility', cooldowns: {} });
    } finally { bot.onStop(); }
});

test('the outpost course is planned again on a bank trip, as the card it was planned with is gone', async () => {
    const stale = course(snapshot(40, { target: 60, stock: { coins: 5000, lobster: 100, 'barcrawl card': 1 } }));
    expect(stale.needs.map(need => need.item)).toContain('Barcrawl card');
    const bot = new AccountLeveler();
    const item = (id: number, name: string, count: number, slot: number) => ({ id, name, count, slot, comId: 5382, ops: [] });
    spyOn(Game, 'myName').mockReturnValue(null);
    spyOn(Game, 'tile').mockReturnValue({ x: 2725, z: 3491, level: 0 });
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'agility' ? 40 : 70);
    spyOn(Bank, 'ready').mockReturnValue(true);
    spyOn(Bank, 'items').mockReturnValue([item(995, 'Coins', 100000, 0), item(379, 'Lobster', 100, 1)]);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(bot['supplies'], 'bank').mockResolvedValue(true);
    spyOn(bot['supplies'], 'deposit').mockRejectedValue(new Error('test bank failure'));
    try {
        bot['wilderness'] = false;
        bot['shoppingChecked'] = true;
        bot['retry'] = stale;
        await expect(bot['selectAndStart']()).rejects.toThrow('test bank failure');
        expect(bot['session'].plan?.script).toBe('BrimhavenAgility');
        expect(bot['session'].plan?.needs.map(need => need.item)).not.toContain('Barcrawl card');
    } finally { bot.onStop(); }
});
