import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { LegendsConfig } from '#/bot/api/ai/quests/defs/legends/config.js';
import { DefenceLock } from '#/bot/api/combat/defenceLock.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import type { QuestRecord } from '#/bot/api/ai/quests/types.js';
import { SettingsBag, SettingsStore } from '#/bot/runtime/Settings.js';
import { membersTravelReady } from '#/bot/scripts/AccountLeveler/locations.js';
import { emptyMemory, enabledSkills } from '#/bot/scripts/AccountLeveler/planner.js';
import type { ActivityPlan, LevelerSnapshot } from '#/bot/scripts/AccountLeveler/types.js';
import AIOQuester, { AIO_SETTINGS } from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { applyLegendsSettings } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { defenceBarredRows } from '#/bot/scripts/AIOQuester/AIOQuesterPaint.js';
import { ONE_DEFENCE, ONE_DEFENCE_FOOD_QUESTS, ONE_DEFENCE_LOW_HP, defencePayingPlan, oneDefenceExclusions, oneDefenceNote, oneDefenceReadiness } from '#/bot/scripts/AIOQuester/oneDefence.js';
import { planPreparation } from '#/bot/scripts/AIOQuester/preparation.js';
import { planQuestSelection } from '#/bot/scripts/AIOQuester/questSelection.js';
import { snapshotQuestConfig } from './questConfig.fixture.js';

const records = QUEST_DEFS.map(module => module.record);
const NEVER = ['dragon', 'druidspirit', 'grail', 'hero', 'itgronigen', 'legends', 'viking'];

describe('the 1 Defence table', () => {
    test('has a note for every quest def and nothing else', () => {
        expect(Object.keys(ONE_DEFENCE).sort()).toEqual(records.map(record => record.id).sort());
        for (const record of records) expect(oneDefenceNote(record.id)?.note.length ?? 0).toBeGreaterThan(0);
    });

    test('marks exactly the quests whose content pays Defence, or needs one that does, as never', () => {
        expect(Object.entries(ONE_DEFENCE).filter(([, entry]) => entry.verdict === 'never').map(([id]) => id).sort()).toEqual(NEVER);
    });

    test('quotes the Defence xp each fixed reward pays', () => {
        expect(oneDefenceNote('dragon')!.note).toContain('18,650');
        expect(oneDefenceNote('grail')!.note).toContain('15,300');
        expect(oneDefenceNote('hero')!.note).toContain('3,075');
        expect(oneDefenceNote('viking')!.note).toContain('2,812');
        expect(oneDefenceNote('druidspirit')!.note).toContain('2,000');
        expect(oneDefenceNote('itgronigen')!.note).toContain('Virgo');
    });
});

describe('1 Defence exclusions', () => {
    test('bar every never quest that is not complete, with its note as the reason', () => {
        const barred = oneDefenceExclusions(records, new Set());
        expect([...barred.keys()].sort()).toEqual(NEVER);
        expect(barred.get('grail')).toBe(oneDefenceNote('grail')!.note);
    });

    test('leave a never quest the account already finished alone', () => {
        expect(oneDefenceExclusions(records, new Set(['dragon'])).has('dragon')).toBe(false);
    });

    test('bar a quest whose prerequisite pays Defence, naming it', () => {
        const extra: QuestRecord = { id: 'after', name: 'After', questPoints: 1, requirements: { quests: ['druidspirit'] }, items: [] };
        expect(oneDefenceExclusions([...records, extra], new Set()).get('after')).toBe('Needs Nature Spirit, which pays Defence xp.');
    });

    test('paint as Blocked rows', () => {
        expect(defenceBarredRows(new Map([['grail', 'pays Defence']]), { grail: 'Holy Grail' }))
            .toEqual([{ id: 'grail', name: 'Holy Grail', status: 'BLOCKED', reasons: ['1 Defence: pays Defence'] }]);
    });
});

describe('queue selection with barred quests', () => {
    const barred = new Set(oneDefenceExclusions(records, new Set()).keys());

    test('drops a chosen never quest and never adds one as a prerequisite', () => {
        const picked = planQuestSelection(new Set(['legends', 'regicide']), new Set(), records, new Set(), 200, barred);
        expect(picked.has('legends')).toBe(false);
        expect(picked.has('hero')).toBe(false);
        expect(picked.has('dragon')).toBe(false);
        expect(picked.has('regicide')).toBe(true);
        expect(picked.has('upass')).toBe(true);
    });

    test('never fills a quest-point gap with a never quest', () => {
        const picked = planQuestSelection(new Set(['blackknight']), new Set(), records, new Set(), 0, barred);
        expect(NEVER.some(id => picked.has(id))).toBe(false);
        expect([...picked].reduce((sum, id) => sum + records.find(r => r.id === id)!.questPoints, 0)).toBeGreaterThanOrEqual(12);
    });

    test('without barred quests the selection is unchanged', () => {
        expect(planQuestSelection(new Set(['legends']), new Set(), records, new Set(), 200).has('hero')).toBe(true);
    });
});

describe('Legends reward', () => {
    afterEach(() => { LegendsConfig.reward = 'Prayer'; });

    test('a 1 Defence account never takes Defence from Radimus', () => {
        expect(applyLegendsSettings({ reward: 'Defence', oneDefence: true })).toBe('Prayer');
        expect(LegendsConfig.reward).toBe('Prayer');
        expect(applyLegendsSettings({ reward: 'Agility', oneDefence: true })).toBe('Agility');
    });

    test('other accounts keep their choice', () => {
        expect(applyLegendsSettings({ reward: 'Defence' })).toBe('Defence');
    });
});

const plan = (overrides: Partial<ActivityPlan>): ActivityPlan => ({ id: 'x', label: 'x', objective: 'prayer', script: 'AutoFighter', settings: {}, needs: [], ...overrides });

describe('defencePayingPlan', () => {
    test('flags training Defence and every style that pays it', () => {
        expect(defencePayingPlan(plan({ objective: 'defence' }))).toBe('would train Defence');
        expect(defencePayingPlan(plan({ prerequisiteLevels: { defence: 40 } }))).toBe('would train Defence');
        expect(defencePayingPlan(plan({ settings: { meleeStyle: 'defence' } }))).toContain('defence style');
        expect(defencePayingPlan(plan({ settings: { meleeStyle: 'controlled' } }))).toContain('controlled style');
        expect(defencePayingPlan(plan({ settings: { combatStyle: 'defensive' } }))).toContain('defence style');
        expect(defencePayingPlan(plan({ settings: { combatStyle: 'range', rangeStyle: 'longrange' } }))).toContain('Longrange');
    });

    test('passes Aggressive, Accurate, Rapid and magic', () => {
        expect(defencePayingPlan(plan({ settings: { combatStyle: 'melee', meleeStyle: 'strength' } }))).toBeNull();
        expect(defencePayingPlan(plan({ settings: { combatStyle: 'melee', meleeStyle: 'attack' } }))).toBeNull();
        expect(defencePayingPlan(plan({ settings: { combatStyle: 'range', rangeStyle: 'rapid' } }))).toBeNull();
        expect(defencePayingPlan(plan({ objective: 'magic', settings: { combatStyle: 'mage' } }))).toBeNull();
    });
});

const pure = (): LevelerSnapshot => ({
    levels: { ...Object.fromEntries(enabledSkills.map(skill => [skill, 40])), defence: 1 },
    stock: { coins: 100000, lobster: 100 }, bankReady: true, quests: {}, target: 60, wilderness: false, now: 1000
});
const prepare = (s: LevelerSnapshot, request: Parameters<typeof planPreparation>[1]) => planPreparation(s, request, emptyMemory(), () => 0);

describe('1 Defence preparation', () => {
    test('refuses to train Defence', () => {
        expect(prepare(pure(), { skills: [{ skill: 'defence', level: 20 }], oneDefence: true }))
            .toEqual({ kind: 'blocked', reason: '1 Defence account: Defence 20 is never trained' });
    });

    test('trains Prayer 43 by fighting in a style that pays no Defence', () => {
        const unlocked = prepare(pure(), { skills: [{ skill: 'prayer', level: 43 }] });
        expect(unlocked.kind === 'activity' && unlocked.plan.settings.meleeStyle).toBe('defence');
        const locked = prepare(pure(), { skills: [{ skill: 'prayer', level: 43 }], oneDefence: true });
        expect(locked.kind).toBe('activity');
        if (locked.kind !== 'activity') return;
        expect(locked.plan.script).toBe('AutoFighter');
        expect(['attack', 'strength']).toContain(String(locked.plan.settings.meleeStyle));
        expect(locked.queue.every(step => defencePayingPlan(step) === null)).toBe(true);
    });

    test('waives the Defence 20 travel floor so coastal supply sites stay open', () => {
        const s = { ...pure(), levels: { ...pure().levels, attack: 20, strength: 20, hitpoints: 25 } };
        expect(membersTravelReady(s)).toBe(false);
        expect(membersTravelReady({ ...s, oneDefence: true })).toBe(true);
    });

    test('banked supplies still satisfy a request', () => {
        expect(prepare(pure(), { food: { item: 'Lobster', count: 20 }, oneDefence: true }).kind).toBe('complete');
    });
});

describe('AIOQuester 1 Defence setting', () => {
    afterEach(() => {
        sessionStorage.clear();
        localStorage.clear();
    });

    test('defaults to off', () => {
        expect(AIO_SETTINGS.oneDefence.default).toBe(false);
        expect(AIO_SETTINGS.oneDefence.type).toBe('boolean');
    });

    test('leaves the never quests out of the queue and holds the Defence lock while running', async () => {
        const restore = snapshotQuestConfig();
        SettingsStore.save('AIOQuester', 'oneDefence', 'true');
        const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
        const bot = new AIOQuester();
        const lines: string[] = [];
        bot.bindLog(line => lines.push(String(line)));
        bot.settings = new SettingsBag(SettingsStore.resolve('AIOQuester', AIO_SETTINGS));
        try {
            await bot.onStart();
            expect(DefenceLock.on).toBe(true);
            expect(NEVER.some(id => bot.pickedIds().has(id))).toBe(false);
            expect([...bot.defenceBarredIds().keys()].sort()).toEqual(NEVER);
            expect(lines.some(line => line.includes('1 Defence: leaving out Holy Grail'))).toBe(true);
        } finally {
            await bot.onStop();
            bot.disposeSubscriptions();
            login.mockRestore();
            restore();
        }
        expect(DefenceLock.on).toBe(false);
    });
});

describe('oneDefenceReadiness', () => {
    test('warns a fresh account with no food, and names the early fights', () => {
        const warning = oneDefenceReadiness(10, 0);
        expect(warning).not.toBeNull();
        for (const id of ONE_DEFENCE_FOOD_QUESTS) expect(warning).toContain(id);
    });

    test('is quiet with food, at the Hitpoints floor, or before the level is read', () => {
        expect(oneDefenceReadiness(10, 3)).toBeNull();
        expect(oneDefenceReadiness(ONE_DEFENCE_LOW_HP, 0)).toBeNull();
        expect(oneDefenceReadiness(0, 0)).toBeNull();
    });

    test('every quest it names has a safe note that says to carry food or names the lost fight', () => {
        for (const id of ONE_DEFENCE_FOOD_QUESTS) {
            expect(ONE_DEFENCE[id]?.verdict).toBe('safe');
            expect(ONE_DEFENCE[id]!.note).toMatch(/no food/);
        }
    });
});