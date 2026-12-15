import { expect, test } from 'bun:test';
import { foodRedrawPlan } from '#/bot/api/ai/quests/engine/provisioning.js';

const state = (drawn: boolean, redrawn: boolean, wanted = true) => ({ drawn, redrawn, wanted });

test('the float itself covers a quest whose food has not been drawn yet', () => {
    expect(foodRedrawPlan(0, 900, 8, state(false, false))).toEqual({ qty: 0 });
});

test('eaten food is drawn once more when the module asks, and only once', () => {
    expect(foodRedrawPlan(0, 900, 8, state(true, false))).toEqual({ qty: 8 });
    expect(foodRedrawPlan(3, 900, 8, state(true, false))).toEqual({ qty: 5 });
    expect(foodRedrawPlan(0, 900, 8, state(true, true))).toEqual({ qty: 0 });
});

test('nothing is redrawn unless asked, and never more than the bank holds', () => {
    expect(foodRedrawPlan(0, 900, 8, state(true, false, false))).toEqual({ qty: 0 });
    expect(foodRedrawPlan(0, 2, 8, state(true, false))).toEqual({ qty: 2 });
    expect(foodRedrawPlan(0, 0, 8, state(true, false))).toEqual({ qty: 0 });
    expect(foodRedrawPlan(8, 900, 8, state(true, false))).toEqual({ qty: 0 });
});
