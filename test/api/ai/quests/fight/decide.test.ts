import { describe, expect, test } from 'bun:test';
import {
    decideFight, fightEatLine, FIGHT_CAST_MS, FIGHT_CLICK_ANY_MS, FIGHT_CLICK_IDLE_MS, FIGHT_CLICK_MIN_MS, FIGHT_RETARGET_STUCK_MS, FIGHT_RETARGET_UNHIT_MS,
    FIGHT_STALL_EATS, FIGHT_STUCK_MS, FIGHT_UNHIT_MS, FIGHT_UNREACHABLE_MS, FightWatch, startGate, type FightReading, type FightView
} from '#/bot/api/ai/quests/fight/decide.js';

const S = 1000;

const healthy: FightReading = {
    hp: 50, maxHp: 60, food: 10, eatLine: 15, eatsSinceProgress: 0, sinceClickMs: 2 * S, ateSinceClick: false, targetInCombat: true,
    unhitMs: 0, stuckMs: 0, swung: true, hitByOther: false, canRetarget: false, unreachableMs: 0, scripted: false, rate: 0, priced: 14,
    race: { elapsedMs: 30 * S, taken: 10, foeHealth: 30, foeTotal: 60, hp: 50, foodHeal: 120, peakHit: 6 }
};

const view: FightView = {
    alive: true, npcId: 1, health: 0, total: 0, inCombat: false, hp: 60, maxHp: 60, food: 10, foodHeal: 120, swung: false, otherAttacker: false, unreachable: false
};

describe('decideFight: sending the attack', () => {
    test('sends the attack again after a bite, but never inside the click gap', () => {
        expect(decideFight({ ...healthy, ateSinceClick: true }).action).toBe('attack');
        expect(decideFight({ ...healthy, ateSinceClick: true, sinceClickMs: FIGHT_CLICK_MIN_MS - 1 }).action).toBe('on');
    });

    test('sends it again when the target goes unhit, and at the latest every 8 seconds', () => {
        expect(decideFight({ ...healthy, targetInCombat: false, sinceClickMs: FIGHT_CLICK_IDLE_MS }).action).toBe('attack');
        expect(decideFight({ ...healthy, sinceClickMs: FIGHT_CLICK_IDLE_MS }).action).toBe('on');
        expect(decideFight({ ...healthy, sinceClickMs: FIGHT_CLICK_ANY_MS }).action).toBe('attack');
        expect(decideFight({ ...healthy, sinceClickMs: FIGHT_CAST_MS, clickLastsMs: FIGHT_CAST_MS }).action).toBe('attack');
        expect(decideFight({ ...healthy, sinceClickMs: FIGHT_CLICK_MIN_MS, levelUp: true }).action).toBe('attack');
        expect(decideFight({ ...healthy, sinceClickMs: FIGHT_CLICK_MIN_MS - 1, levelUp: true }).action).toBe('on');
    });
});

describe('decideFight: leaving', () => {
    test('leaves at the eat line with the last bite kept for the walk', () => {
        const v = decideFight({ ...healthy, hp: 14, food: 1 });
        expect(v.action).toBe('leave');
        expect(v.why).toContain('eat line');
        expect(decideFight({ ...healthy, hp: 14, food: 2 }).action).toBe('on');
    });

    test('leaves after six bites with the bar never falling', () => {
        expect(decideFight({ ...healthy, eatsSinceProgress: FIGHT_STALL_EATS }).action).toBe('leave');
        expect(decideFight({ ...healthy, eatsSinceProgress: FIGHT_STALL_EATS - 1 }).action).toBe('on');
    });

    test('an opening burst over the price at near full health fights on', () => {
        expect(decideFight({ ...healthy, hp: 58, maxHp: 61, rate: 39, priced: 14 }).action).toBe('on');
    });

    test('a rate over the price leaves once the hitpoints are under half or the food under three', () => {
        expect(decideFight({ ...healthy, hp: 25, maxHp: 61, rate: 39, priced: 14 }).action).toBe('leave');
        const late = { ...healthy, hp: 45, maxHp: 69, food: 7, rate: 129, priced: 14 };
        expect(decideFight({ ...late, race: { ...healthy.race, foeHealth: 100, foeTotal: 150 } }).action).toBe('leave');
        expect(decideFight({ ...late, race: { ...healthy.race, foeHealth: 25, foeTotal: 150 } }).action).toBe('on');
        const short = decideFight({ ...healthy, hp: 58, maxHp: 61, food: 2, rate: 39, priced: 14 });
        expect(short.action).toBe('leave');
        expect(short.why).toContain('a price of 14');
    });

    test('a race the pace calls lost leaves only once it threatens the account', () => {
        const losing = { ...healthy.race, elapsedMs: 60 * S, taken: 40, foeHealth: 55, foeTotal: 60, foodHeal: 40 };
        expect(decideFight({ ...healthy, hp: 40, race: { ...losing, hp: 40 } }).action).toBe('on');
        expect(decideFight({ ...healthy, hp: 25, race: { ...losing, hp: 25 } }).action).toBe('leave');
    });

    test("a quest's own leave rule is asked at every look", () => {
        const v = decideFight(healthy, r => (r.hp < 55 ? 'the guard is calling for help' : null));
        expect(v).toEqual({ action: 'leave', why: 'the guard is calling for help' });
    });

    test('a scripted loss is never left, only attacked again', () => {
        const dying = { ...healthy, scripted: true, hp: 3, food: 0, eatsSinceProgress: 9, rate: 200, ateSinceClick: true };
        expect(decideFight(dying, () => 'never asked').action).toBe('attack');
    });
});

describe('decideFight: giving a target up', () => {
    test('turns to the npc on the account, and drops the target when it cannot', () => {
        const pinned = { ...healthy, unhitMs: FIGHT_RETARGET_UNHIT_MS, hitByOther: true, race: { ...healthy.race, foeTotal: 0, foeHealth: 0 } };
        expect(decideFight({ ...pinned, canRetarget: true }).action).toBe('retarget');
        expect(decideFight(pinned).action).toBe('on');
        expect(decideFight({ ...pinned, unhitMs: FIGHT_UNHIT_MS }).action).toBe('drop');
        const touched = { ...healthy, stuckMs: FIGHT_RETARGET_STUCK_MS, hitByOther: true, canRetarget: true, race: { ...healthy.race, foeHealth: 60 } };
        expect(decideFight(touched).action).toBe('retarget');
    });

    test('drops a target no hit lands on, blaming the weapon when the account never swung', () => {
        expect(decideFight({ ...healthy, unhitMs: FIGHT_UNHIT_MS }).why).toContain('refused');
        expect(decideFight({ ...healthy, unhitMs: FIGHT_UNHIT_MS, swung: false }).why).toContain('never swung');
        expect(decideFight({ ...healthy, unhitMs: 5 * S, unreachableMs: FIGHT_UNREACHABLE_MS }).action).toBe('drop');
        expect(decideFight({ ...healthy, stuckMs: FIGHT_STUCK_MS }).action).toBe('drop');
    });
});

describe('startGate', () => {
    test('eats up to the start line, goes once there, and refuses at the eat line with no food', () => {
        expect(startGate(60, 60, 0, 6)).toBe('go');
        expect(startGate(30, 60, 4, 6)).toBe('eat');
        expect(startGate(30, 60, 0, 6)).toBe('go');
        expect(startGate(fightEatLine(60, 6), 60, 0, 6)).toBe('refuse');
    });
});

describe('FightWatch', () => {
    test('counts bites from the pack and clears them when the bar falls', () => {
        const watch = new FightWatch(6, 14);
        watch.observe(0, view);
        watch.clicked(0);
        expect(watch.observe(600, { ...view, food: 9 })).toMatchObject({ eatsSinceProgress: 1, ateSinceClick: true });
        const hit = watch.observe(1200, { ...view, food: 9, health: 50, total: 60, inCombat: true });
        expect(hit.eatsSinceProgress).toBe(0);
        expect(hit.race).toMatchObject({ foeHealth: 50, foeTotal: 60 });
    });

    test('reads no rate inside the warm-up, then the whole fight in hitpoints a minute', () => {
        const watch = new FightWatch(6, 14);
        watch.observe(0, view);
        expect(watch.observe(10 * S, { ...view, hp: 50 }).rate).toBe(0);
        expect(watch.observe(30 * S, { ...view, hp: 45 }).rate).toBeCloseTo(30, 6);
    });

    test('reads the scripted loss from the npc id at every look', () => {
        const watch = new FightWatch(0, 0);
        expect(watch.observe(0, { ...view, npcId: 1292 }).scripted).toBe(false);
        expect(watch.observe(600, { ...view, npcId: 1293 }).scripted).toBe(true);
    });

    test('times an unhit target from the first look and a stuck one from its first hitmark', () => {
        const watch = new FightWatch(0, 0);
        watch.observe(0, view);
        expect(watch.observe(5 * S, view).unhitMs).toBe(5 * S);
        const first = watch.observe(6 * S, { ...view, health: 60, total: 60 });
        expect(first).toMatchObject({ unhitMs: 0, stuckMs: 0 });
        expect(watch.observe(9 * S, { ...view, health: 60, total: 60 }).stuckMs).toBe(3 * S);
    });

    test('blames another npc only once the account has lost hitpoints with it there', () => {
        const watch = new FightWatch(0, 0);
        watch.observe(0, view);
        expect(watch.observe(600, { ...view, otherAttacker: true }).hitByOther).toBe(false);
        expect(watch.observe(1200, { ...view, otherAttacker: true, hp: 55 }).hitByOther).toBe(true);
    });
});
